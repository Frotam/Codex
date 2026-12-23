import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { errorKey } from '../../packages/analytics/errors'

export function atomic<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

// Migrations run once, in order. Each site belongs to exactly one organisation.
// Composite foreign keys prevent an event from pointing to another site's session.
const migrations = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY, name TEXT COLLATE NOCASE UNIQUE NOT NULL, passwordHash TEXT NOT NULL
  ) STRICT;
  CREATE TABLE logins (
    digest TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
    expires INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX login_expiry ON logins(expires);
  CREATE TABLE orgs (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
  CREATE TABLE memberships (
    orgId TEXT NOT NULL REFERENCES orgs ON DELETE CASCADE,
    userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
    PRIMARY KEY (orgId,userId)
  ) STRICT;
  CREATE INDEX user_org ON memberships(userId,orgId);
  CREATE TABLE sites (
    id TEXT PRIMARY KEY,
    orgId TEXT NOT NULL REFERENCES orgs ON DELETE CASCADE,
    name TEXT NOT NULL, url TEXT NOT NULL,
    origins TEXT NOT NULL CHECK(json_valid(origins)),
    enabled INTEGER NOT NULL DEFAULT 1,
    config TEXT NOT NULL CHECK(json_valid(config)),
    settings TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(settings)),
    retentionDays INTEGER NOT NULL DEFAULT 30,
    lastEvent INTEGER
  ) STRICT;
  CREATE INDEX site_org ON sites(orgId);
  CREATE TABLE audit (
    id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, action TEXT NOT NULL,
    userId TEXT NOT NULL REFERENCES users ON DELETE CASCADE,
    orgId TEXT REFERENCES orgs ON DELETE CASCADE, siteId TEXT REFERENCES sites ON DELETE SET NULL
  ) STRICT;
  CREATE INDEX audit_org ON audit(orgId,ts);
  CREATE TABLE visitors (
    siteId TEXT NOT NULL REFERENCES sites ON DELETE CASCADE,
    id TEXT NOT NULL, PRIMARY KEY (siteId,id)
  ) STRICT;
  CREATE TABLE sessions (
    siteId TEXT NOT NULL, id TEXT NOT NULL, visitorId TEXT NOT NULL,
    browser TEXT NOT NULL, device TEXT NOT NULL, sdkVersion TEXT NOT NULL,
    start INTEGER NOT NULL, last INTEGER NOT NULL, received INTEGER NOT NULL,
    lastActivity INTEGER NOT NULL, activeMs INTEGER NOT NULL DEFAULT 0,
    pages INTEGER NOT NULL DEFAULT 0, clicks INTEGER NOT NULL DEFAULT 0,
    scrolls INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0,
    entry TEXT NOT NULL, route TEXT NOT NULL,
    endedAt INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
    lastSeq INTEGER NOT NULL DEFAULT -1,
    PRIMARY KEY(siteId,id),
    FOREIGN KEY (siteId,visitorId) REFERENCES visitors(siteId,id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX session_by_time ON sessions(siteId,last DESC);
  CREATE INDEX session_by_visitor ON sessions(siteId,visitorId);
  CREATE TABLE events (
    siteId TEXT NOT NULL, id TEXT NOT NULL, sessionId TEXT NOT NULL,
    v INTEGER NOT NULL, seq INTEGER NOT NULL, ts INTEGER NOT NULL, received INTEGER NOT NULL,
    type TEXT NOT NULL, route TEXT NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL,
    data TEXT NOT NULL CHECK(json_valid(data)),
    PRIMARY KEY (siteId,id),
    FOREIGN KEY (siteId,sessionId) REFERENCES sessions(siteId,id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX event_session ON events(siteId,sessionId,ts,seq);
  CREATE INDEX event_analytics ON events(siteId,ts DESC,seq DESC) WHERE type != 'record';
  CREATE INDEX event_type ON events(siteId,type,ts DESC);
  CREATE INDEX event_page ON events(siteId,route,ts DESC);
  CREATE TABLE recordings (
    cursor INTEGER PRIMARY KEY AUTOINCREMENT, siteId TEXT NOT NULL,
    sessionId TEXT NOT NULL, eventId TEXT NOT NULL, chunk BLOB NOT NULL,
    FOREIGN KEY (siteId,eventId) REFERENCES events(siteId,id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX recording_session ON recordings(siteId,sessionId,cursor);
  CREATE INDEX recording_event ON recordings(siteId,eventId);
  CREATE VIEW page_views AS SELECT * FROM events WHERE type IN ('page','route');
  CREATE VIEW performance_metrics AS
    SELECT siteId, sessionId, route, ts, data->>'name' AS metric, data->>'value' AS value
    FROM events WHERE type='metric';
  CREATE VIEW error_occurrences AS
    SELECT * FROM events WHERE type IN ('js_error','network_error');
`,
  `
  ALTER TABLE events ADD COLUMN signature TEXT;
  UPDATE events SET signature = error_key(type, data) WHERE type IN ('js_error','network_error');
  CREATE INDEX event_signature ON events(siteId,signature,ts DESC) WHERE signature IS NOT NULL;
  `,
]

export function openStore(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path)
  db.function('error_key', { deterministic: true }, (type, raw) =>
    errorKey({ type: String(type), data: JSON.parse(String(raw)) }),
  )
  db.exec(
    'PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;',
  )
  atomic(db, () => {
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY) STRICT')
    const { version } = db.prepare('SELECT coalesce(max(version),0) AS version FROM schema_migrations').get()!
    if (Number(version) > migrations.length) throw new Error('Database requires a newer server')
    for (let i = Number(version); i < migrations.length; i++) {
      db.exec(migrations[i]!)
      db.prepare('INSERT INTO schema_migrations VALUES (?)').run(i + 1)
    }
  })
  return db
}

export function prune(db: DatabaseSync, now = Date.now()) {
  atomic(db, () => {
    db.prepare('DELETE FROM logins WHERE expires <= ?').run(now)
    // Session deletion cascades to event metadata and recording chunks. If it
    // straddles the retention boundary, remove the whole session so no expired
    // entry route or counters remain in the summary.
    db.prepare(
      `DELETE FROM sessions WHERE start < ? - 86400000 *
      (SELECT retentionDays FROM sites WHERE id=sessions.siteId)`,
    ).run(now)
    db.exec(`DELETE FROM visitors WHERE NOT EXISTS (
      SELECT 1 FROM sessions s WHERE s.siteId=visitors.siteId AND s.visitorId=visitors.id
    )`)
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='automation_runs'").get()) {
      db.prepare(
        `DELETE FROM automation_runs WHERE start < ? - 86400000 *
        (SELECT retentionDays FROM sites WHERE id=automation_runs.siteId)`,
      ).run(now)
    }
    db.prepare('DELETE FROM audit WHERE ts < ?').run(now - 90 * 86400000)
  })
}
