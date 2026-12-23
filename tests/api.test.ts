import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { gunzipSync } from 'node:zlib'
import { randomUUID } from 'node:crypto'
import { platform } from '../apps/api/app'
import { openStore, prune } from '../apps/api/db'
import { defaults, siteFor } from '../apps/api/model'
import { ingest } from '../apps/api/ingest'
import { status } from '../apps/api/sessions'
import { investigation } from '../apps/api/investigation'
import { groupErrors } from '../packages/analytics/errors'
import { heatmap, journeys, measurements } from '../packages/analytics/aggregate'

const now = Date.now()
function hit(seq: number, type: string, data: object = {}, route = '/') {
  return { id: 'e' + seq, v: 1 as const, ts: now - 10000 + seq, seq, type, route, data, w: 1024, h: 768 }
}
function batch(siteId: string, events: unknown[]) {
  return {
    siteId,
    sessionId: 'session',
    visitorId: 'visitor',
    device: 'Desktop',
    browser: 'Chrome',
    sdkVersion: '1.0.0',
    events,
  }
}

test('schema migration preserves existing sessions, fills error signatures and is idempotent', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'sidhant-schema-'))
  const path = join(directory, 'migration.sqlite')
  let db = openStore(path)
  t.after(() => {
    db.close()
    rmSync(directory, { force: true, recursive: true })
  })
  db.exec(`INSERT INTO users VALUES('a','alice','unused'); INSERT INTO orgs VALUES('org','Alpha');
    INSERT INTO memberships VALUES('org','a');`)
  db.prepare(
    `INSERT INTO sites(id,orgId,name,url,origins,config) VALUES('site','org','Test','http://localhost:3000','[]',?)`,
  ).run(JSON.stringify(defaults))
  const site = siteFor(db, 'a', 'site')!
  ingest(db, site, batch(site.id, [hit(1, 'js_error', { message: 'Controlled issue' })]))
  const signature = db.prepare('SELECT signature FROM events').get()!.signature
  assert.equal(typeof signature, 'string')
  db.exec(
    'DROP INDEX event_signature; ALTER TABLE events DROP COLUMN signature; DELETE FROM schema_migrations WHERE version=2;',
  )
  for (let i = 0; i < 2; i++) {
    db.close()
    db = openStore(path)
    assert.equal(db.prepare('SELECT signature FROM events').get()!.signature, signature)
    assert.equal(db.prepare('SELECT errors FROM sessions').get()!.errors, 1)
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0)
  }
})

test('SQL store deduplicates retries, repairs ordering, sanitises before storage and enforces retention', (t) => {
  const db = openStore(':memory:')
  t.after(() => db.close())
  db.exec(`INSERT INTO users VALUES('a','alice','unused'); INSERT INTO orgs VALUES('org','Alpha');
    INSERT INTO memberships VALUES('org','a');`)
  db.prepare(
    `INSERT INTO sites(id,orgId,name,url,origins,config) VALUES('site','org','Test','http://localhost:3000','[]',?)`,
  ).run(JSON.stringify({ ...defaults, exclude: ['/blocked'] }))
  const site = siteFor(db, 'a', 'site')!
  const body = batch('site', [
    hit(40, 'js_error', { message: 'Oops', stack: 'https://localhost/path?secret=BAD' }),
    hit(30, 'click', { x: 10, y: 10, value: 'BAD', element: { tag: 'button', text: 'OK', password: 'BAD' } }),
    hit(35, 'page', {}, '/blocked/BAD'),
    hit(32, 'record', { type: 3, timestamp: now, data: { source: 5, id: 12, text: 'BAD' } }),
  ])
  assert.equal(ingest(db, site, body).types.length, 3)
  assert.equal(ingest(db, site, body).types.length, 0)
  ingest(db, site, batch('site', [hit(10, 'page', {}, '/first?token=BAD'), hit(20, 'route')]))
  const row = db.prepare('SELECT * FROM sessions').get()!
  assert.deepEqual(
    [row.start, row.last, row.entry, row.route, row.pages, row.clicks, row.errors, row.activeMs],
    [now - 9990, now - 9960, '/first', '/', 2, 1, 1, 20],
  )
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM events').all()), /BAD/)
  const chunk = db.prepare('SELECT chunk FROM recordings').get()!.chunk
  const json = JSON.parse(gunzipSync(chunk as Uint8Array).toString())
  assert.equal(json.data.text, '••••')
  assert.throws(() => ingest(db, site, { ...body, visitorId: 'another' }), /Session mismatch/)
  assert.throws(() => ingest(db, site, batch('site', [hit(50, 'click', { x: 1 })])))
  assert.throws(() => ingest(db, site, batch('site', Array(101).fill(hit(60, 'heartbeat')))))
  prune(db, now + 31 * 86400000)
  for (const table of ['recordings', 'events', 'sessions', 'visitors']) {
    assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get()!.n, 0)
  }
})

test('analytics respects device cohorts, repeat journeys, percentiles and tenant-scoped correlations', async (t) => {
  const db = openStore(':memory:')
  t.after(() => db.close())
  db.exec(`INSERT INTO users VALUES('a','alice','unused'); INSERT INTO orgs VALUES('org','Alpha');
    INSERT INTO memberships VALUES('org','a');`)
  const sample = [
    hit(1, 'page', { depth: 30 }),
    hit(2, 'click', { x: 25, y: 25, docW: 100, docH: 200 }),
    hit(3, 'network_error', { message: 'HTTP 500', status: 500, path: '/api/catalog' }),
    hit(4, 'route', {}, '/shop'),
    hit(5, 'route'),
    hit(6, 'route', {}, '/done'),
    hit(7, 'metric', { name: 'Load', value: 90 }),
    hit(8, 'metric', { name: 'Load', value: 120 }),
  ]
  for (const id of ['site', 'other']) {
    db.prepare(
      `INSERT INTO sites(id,orgId,name,url,origins,config) VALUES(?,'org','Test','http://localhost:3000','[]',?)`,
    ).run(id, JSON.stringify(defaults))
    const site = siteFor(db, 'a', id)!
    ingest(db, site, { ...batch(id, sample), sessionId: id })
    if (id === 'site')
      ingest(db, site, {
        ...batch(id, [hit(20, 'network_error', { message: 'HTTP 500', status: 500, path: '/api/catalog' })]),
        sessionId: 'similar',
      })
  }
  const report = await investigation(db, 'site', 'site')
  assert.deepEqual(report.related, ['similar'])
  assert.equal(report.correlations[0].ts, sample[1].ts)
  assert.equal(report.correlations[0].errorTs, sample[2].ts)
  assert.throws(() => investigation(db, 'site', 'other'), /not found/)
  const observations = sample.map((e) => ({ ...e, received: now, sessionId: 'site', device: 'Desktop' }))
  const maps = heatmap(
    [...observations, { ...observations[1], device: 'Mobile', w: 320, sessionId: 'other' }],
    1,
  )
  assert.equal(maps.length, 2)
  assert('clicks' in maps[0])
  assert.equal(maps[0].clicks?.points[0].x, 0.25)
  assert.equal(maps[0].clicks?.points[0].y, 0.125)
  assert.equal(heatmap(observations, 2)[0].insufficient, true)
  const journey = journeys(observations, ['/', '/done'])
  assert.equal(journey.nodes.find((n) => n.route === '/')?.repeats, 1)
  assert.equal(journey.edges[0].errors, 1)
  assert.equal(journey.funnel[1].fraction, 1)
  assert.deepEqual(
    measurements(observations).map((m) => [m.p50, m.p75, m.p95]),
    [[90, 120, 120]],
  )
  const errors = groupErrors([...observations, { ...observations[2], id: 'new' }])
  assert.equal(errors.length, 1)
  assert.equal(errors[0].events.length, 2)
})

test('visitor status distinguishes estimated idle, disconnect, timeout and explicit end', () => {
  const clock = { lastActivity: now, received: now, endedAt: 0, hidden: 0 }
  assert.equal(status(clock, 1, now), 'active')
  assert.equal(status({ ...clock, hidden: 1 }, 1, now), 'idle')
  assert.equal(status(clock, 1, now + 30000), 'idle')
  assert.equal(status(clock, 1, now + 46000), 'disconnected')
  assert.equal(status(clock, 1, now + 61000), 'ended')
  assert.equal(status({ ...clock, endedAt: now }, 30, now), 'ended')
})

test(
  'loopback API isolates two tenants, protects admin and publishes only authorised signals',
  { timeout: 15000 },
  async (t) => {
    const service = platform(':memory:')
    service.server.listen(0, '127.0.0.1')
    await once(service.server, 'listening')
    t.after(() => service.close())
    const port = (service.server.address() as { port: number }).port
    const origin = 'http://127.0.0.1:' + port
    const customer = 'http://localhost:3000'
    const call = async (
      path: string,
      method = 'GET',
      body?: unknown,
      cookie = '',
      from = origin,
      expected = 200,
    ) => {
      const res = await fetch(origin + path, {
        method,
        headers: { Origin: from, Cookie: cookie, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      const data = await res.json()
      assert.equal(res.status, expected, method + ' ' + path + ' ' + JSON.stringify(data))
      return { data, cookie: res.headers.get('set-cookie')?.split(';')[0] || '' }
    }
    const account = async (name: string) => {
      const password = randomUUID()
      const { cookie } = await call('/api/register', 'POST', { name, password }, '', origin, 201)
      const { data: org } = await call('/api/orgs', 'POST', { name }, cookie, origin, 201)
      const { data: site } = await call(
        '/api/sites',
        'POST',
        { name, orgId: org.id, url: customer },
        cookie,
        origin,
        201,
      )
      return { cookie, org, site, password }
    }
    const alice = await account('Alice')
    const bob = await account('Bob')
    const site = alice.site.id
    const path = '/api/sites/' + site
    const payload = batch(site, [
      hit(1, 'page'),
      hit(2, 'record', { type: 4, timestamp: now, data: { href: customer, width: 1024, height: 768 } }),
    ])
    await call('/api/me', 'GET', undefined, '', origin, 401)
    await call('/api/me', 'GET', undefined, alice.cookie, customer, 403)
    await call(
      '/api/sites',
      'POST',
      { name: 'No access', orgId: alice.org.id, url: customer },
      bob.cookie,
      origin,
      404,
    )
    await call('/public/config/' + site, 'GET', undefined, '', customer)
    await call('/public/events', 'POST', payload, '', 'http://localhost:3999', 403)
    const options = await fetch(origin + '/public/events', {
      method: 'OPTIONS',
      headers: { Origin: customer },
    })
    assert.equal(options.status, 204)
    assert.equal(options.headers.get('access-control-allow-origin'), customer)
    const subscribe = (cookie: string, from = origin) =>
      new WebSocket('ws://127.0.0.1:' + port + '/api/ws?siteId=' + site, {
        origin: from,
        headers: { Cookie: cookie },
      })
    for (const socket of [() => subscribe(bob.cookie), () => subscribe(alice.cookie, customer)]) {
      const [e] = await once(socket(), 'error')
      assert.match(e.message, /403/)
    }
    const client = subscribe(alice.cookie)
    await once(client, 'open')
    const signal = once(client, 'message')
    await call('/public/events', 'POST', payload, '', customer)
    assert.deepEqual(JSON.parse((await signal)[0].toString()), {
      sessionId: 'session',
      types: ['page', 'record'],
    })
    const details = path + '/sessions/session'
    const recording = details + '/recording'
    for (const target of [
      path,
      path + '/summary',
      details,
      recording,
      path + '/live',
      path + '/analytics',
      path + '/errors',
      path + '/journeys',
      path + '/heatmap?route=%2F',
      path + '/performance',
      details + '/investigation',
    ]) {
      await call(target, 'GET', undefined, bob.cookie, origin, 404)
    }
    const owned = async (target: string) => (await call(target, 'GET', undefined, alice.cookie)).data
    assert.equal((await owned(path + '/summary')).events.length, 1)
    assert.equal((await owned(path + '/sessions?route=%2F')).total, 1)
    assert.equal((await owned(details)).session.id, 'session')
    assert.equal((await owned(recording)).records.length, 1)
    assert.equal((await owned(recording + '?after=1')).records.length, 0)
    assert.equal(
      (await call('/api/sites/' + bob.site.id + '/summary', 'GET', undefined, bob.cookie)).data.sessions
        .length,
      0,
    )
    await call('/public/events', 'POST', { ...payload, padding: 'x'.repeat(2100000) }, '', customer, 413)
    await call(
      '/public/events',
      'POST',
      batch(site, [
        hit(4, 'click', { x: 1, y: 2, docW: 100, docH: 200 }),
        hit(5, 'js_error', { message: 'Controlled failure' }),
        hit(6, 'metric', { name: 'Load', value: 120 }),
      ]),
      '',
      customer,
    )
    assert.equal((await owned(path + '/analytics')).pageViews, 1)
    assert.equal((await owned(path + '/errors')).groups[0].occurrences, 1)
    assert.equal((await owned(path + '/performance')).metrics[0].p75, 120)
    assert.equal((await owned(path + '/journeys')).nodes[0].route, '/')
    assert.equal((await owned(path + '/heatmap?route=%2F')).cohorts[0].clicks.total, 1)
    assert.equal((await owned(details + '/investigation')).correlations[0].errorTs, now - 9995)
    await call(path, 'PATCH', { enabled: false }, alice.cookie)
    await call('/public/events', 'POST', payload, '', customer, 403)
    await call(path, 'PATCH', { enabled: true }, alice.cookie)
    await call('/api/logout', 'POST', {}, alice.cookie)
    const closed = once(client, 'close')
    await call('/public/events', 'POST', batch(site, [hit(3, 'heartbeat')]), '', customer)
    assert.equal((await closed)[0], 1008)
    await call('/api/me', 'GET', undefined, alice.cookie, origin, 401)
    const refreshed = await call('/api/login', 'POST', { name: 'Alice', password: alice.password })
    await call(path, 'DELETE', undefined, refreshed.cookie)
    assert.equal(service.db.prepare('SELECT count(*) n FROM recordings').get()!.n, 0)
  },
)
