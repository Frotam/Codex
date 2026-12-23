import type { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'
import type { Router } from 'express'
import { z } from 'zod'
import { ApiError, audit, type Site } from './model'
import { atomic } from './db'

type SessionClock = { endedAt: number; lastActivity: number; received: number; hidden: number }
export function status(row: SessionClock, timeoutMinutes: number, now = Date.now()) {
  const inactive = now - row.lastActivity
  if (row.endedAt || inactive >= timeoutMinutes * 60000) return 'ended'
  if (now - row.received > 45000) return 'disconnected'
  if (row.hidden || inactive >= 30000) return 'idle'
  return 'active'
}

function session(site: Site, row: any) {
  const { siteId, lastSeq, endedAt, hidden, ...rest } = row
  return { ...rest, status: status(row, site.config.timeoutMinutes) }
}
function event(row: any) {
  return { ...row, data: JSON.parse(row.data) }
}

const since = z.coerce.number().int().nonnegative().default(0)
const filters = z.object({
  since,
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: since,
  minMs: since,
  minClicks: since,
  maxMs: z.coerce.number().int().nonnegative().default(Number.MAX_SAFE_INTEGER),
  device: z.enum(['Desktop', 'Mobile', 'Tablet']).optional(),
  errors: z.enum(['yes', 'no']).optional(),
  route: z.string().max(512).optional(),
  q: z.string().trim().max(128).default(''),
})

export function sessionRoutes(router: Router, db: DatabaseSync) {
  router.get('/summary', (req, res) => {
    const site = req.site
    const start = since.parse(req.query.since)
    const sessions = db
      .prepare('SELECT * FROM sessions WHERE siteId=? AND last>=? ORDER BY last DESC LIMIT 2001')
      .all(site.id, start)
    const events = db
      .prepare(
        `SELECT * FROM events WHERE siteId=? AND ts>=? AND type!='record'
      ORDER BY ts DESC,seq DESC LIMIT 25001`,
      )
      .all(site.id, start)
    res.json({
      sessions: sessions.slice(0, 2000).map((s) => session(site, s)),
      events: events.slice(0, 25000).reverse().map(event),
      truncated: sessions.length > 2000 || events.length > 25000,
    })
  })
  router.get('/sessions', (req, res) => {
    const f = filters.parse(req.query)
    const where = `FROM sessions s WHERE siteId=? AND last>=? AND (last-start) BETWEEN ? AND ? AND clicks>=?
      AND (? IS NULL OR device=?) AND (? IS NULL OR (errors>0)=?)
      AND (? IS NULL OR EXISTS (SELECT 1 FROM events e WHERE e.siteId=s.siteId AND e.sessionId=s.id AND e.route=?))
      AND instr(lower(id||' '||visitorId||' '||browser||' '||route||' '||entry),lower(?))>0`
    const args = [
      req.site.id,
      f.since,
      f.minMs,
      f.maxMs,
      f.minClicks,
      f.device ?? null,
      f.device ?? null,
      f.errors ?? null,
      Number(f.errors === 'yes'),
      f.route ?? null,
      f.route ?? null,
      f.q,
    ]
    const sessions = db
      .prepare('SELECT * ' + where + ' ORDER BY last DESC LIMIT ? OFFSET ?')
      .all(...args, f.limit, f.offset)
    const total = db.prepare('SELECT count(*) AS count ' + where).get(...args)!.count
    res.json({ sessions: sessions.map((row) => session(req.site, row)), total })
  })
  router.get('/live', (req, res) => {
    const sessions = db
      .prepare(
        `SELECT * FROM sessions WHERE siteId=? AND received>=? AND endedAt=0
      ORDER BY received DESC LIMIT 2000`,
      )
      .all(req.site.id, Date.now() - 45000)
    res.json({ sessions: sessions.map((s) => session(req.site, s)).filter((s) => s.status !== 'ended') })
  })
  router.get('/sessions/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM sessions WHERE siteId=? AND id=?').get(req.site.id, req.params.id)
    if (!row) throw new ApiError(404, 'Session not found')
    const events = db
      .prepare(
        `SELECT * FROM events WHERE siteId=? AND sessionId=? AND type!='record'
      ORDER BY ts,seq`,
      )
      .all(req.site.id, req.params.id)
    res.json({ session: session(req.site, row), events: events.map(event) })
  })
  router.get('/sessions/:id/recording', (req, res) => {
    const key = [req.site.id, req.params.id]
    if (!db.prepare('SELECT 1 FROM sessions WHERE siteId=? AND id=?').get(...key))
      throw new ApiError(404, 'Session not found')
    let cursor = since.parse(req.query.after)
    const rows = db
      .prepare(
        `SELECT cursor,chunk FROM recordings
      WHERE siteId=? AND sessionId=? AND cursor>? ORDER BY cursor LIMIT 501`,
      )
      .iterate(...key, cursor)
    const records = []
    let bytes = 0
    let more = false
    for (const row of rows) {
      if (records.length >= 500 || bytes > 2_000_000) {
        more = true
        break
      }
      const chunk = gunzipSync(row.chunk as Uint8Array)
      bytes += chunk.length
      cursor = Number(row.cursor)
      records.push(JSON.parse(chunk.toString('utf8')))
    }
    res.json({ records, cursor, more })
  })
  router.delete('/sessions/:id', (req, res) => {
    const { id, orgId } = req.site
    atomic(db, () => {
      const change = db.prepare('DELETE FROM sessions WHERE siteId=? AND id=?').run(id, req.params.id)
      if (!change.changes) throw new ApiError(404, 'Session not found')
      db.prepare(
        `DELETE FROM visitors WHERE siteId=? AND NOT EXISTS (
        SELECT 1 FROM sessions s WHERE s.siteId=visitors.siteId AND s.visitorId=visitors.id)`,
      ).run(id)
      audit(db, req.user.id, 'session.delete', orgId, id)
    })
    res.json({ ok: true })
  })
}
