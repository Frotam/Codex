import type { DatabaseSync } from 'node:sqlite'
import type { Router, RequestHandler } from 'express'
import { errorKey } from '../../packages/analytics/errors'
import { gzipSync } from 'node:zlib'
import { z } from 'zod'
import { safePath, safeText, scrubRecord } from '../../packages/sdk/privacy'
import { ApiError, parseSite, type Site } from './model'
import { atomic } from './db'
import { throttle } from './auth'

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/)
const dimension = z.number().nonnegative().max(1e9)
const coord = z.number().min(-1e9).max(1e9)
const text = (limit: number) =>
  z
    .string()
    .max(8192)
    .transform((s) => safeText(s, limit))
const element = z.object({
  tag: text(64),
  id: text(128).optional(),
  testId: text(128).optional(),
  role: text(64).optional(),
  name: text(120).optional(),
  text: text(120).optional(),
  selector: text(512).optional(),
  interactive: z.boolean().optional(),
  nodeId: z.number().int().optional(),
  classes: z.array(text(96)).max(64).optional(),
  parent: text(100).optional(),
  position: z.number().int().optional(),
})
const dimensions = z.object({
  docW: dimension.optional(),
  docH: dimension.optional(),
  depth: z.number().min(0).max(100).optional(),
})
const hit = dimensions.extend({ x: coord, y: coord, element: element.optional() })
const failure = z.object({
  message: text(512),
  path: z.string().transform(safePath).optional(),
  status: z.number().int().min(0).max(999).optional(),
  stack: text(2048).optional(),
})
const schemas = {
  start: dimensions,
  heartbeat: dimensions,
  page: dimensions,
  route: dimensions,
  click: hit,
  move: hit,
  scroll: hit,
  focus: z.object({ element }),
  blur: z.object({ element }),
  form: z.object({ action: z.enum(['change', 'submit']), element }),
  js_error: failure,
  network_error: failure,
  metric: z.object({
    name: z.enum(['Load', 'DOMContentLoaded', 'Resource', 'CLS', 'LCP', 'FCP', 'INP', 'TTFB']),
    value: z.number().nonnegative(),
  }),
  visibility: z.object({ state: z.enum(['visible', 'hidden']) }),
  custom: z.object({
    name: text(100),
    userId: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  }),
  end: z.object({}),
  record: z.object({
    type: z.number().int(),
    timestamp: z.number(),
    data: z.record(z.string(), z.unknown()),
  }),
}
type EventType = keyof typeof schemas
const incoming = z.object({
  id,
  v: z.literal(1),
  seq: z.number().int().nonnegative(),
  ts: z.number().int().positive(),
  type: z.enum(Object.keys(schemas) as EventType[]),
  route: z.string().startsWith('/').max(2048),
  w: dimension.int(),
  h: dimension.int(),
  data: z.record(z.string(), z.unknown()),
})
const envelope = z.object({
  siteId: id,
  sessionId: id,
  visitorId: id,
  browser: text(64),
  device: z.enum(['Desktop', 'Mobile', 'Tablet']),
  sdkVersion: z.string().regex(/^[\d.\-a-zA-Z]{1,32}$/),
  events: z.array(incoming).min(1).max(100),
})
type Batch = z.infer<typeof envelope>
type Event = Batch['events'][number]
export type Signal = { sessionId: string; types: string[] }
export type Broadcast = (siteId: string, msg: Signal) => void

function filter(batch: Batch, site: Site, now: number): Event[] {
  const { maskText, exclude } = site.config
  return batch.events
    .filter((event) => {
      if (event.ts > now + 60_000 || event.ts < now - 86400000 * site.retentionDays) return false
      const allowedPath = (path: string) => {
        try {
          const decoded = decodeURIComponent(path)
          return !exclude.some((prefix) => path.startsWith(prefix) || decoded.startsWith(prefix))
        } catch {
          return false
        }
      }
      if (!allowedPath(event.route)) return false
      event.route = safePath(event.route)
      const data = schemas[event.type].parse(event.data)
      if (event.type === 'record') {
        if (site.config.sampleRate === 0) return false
        const record = scrubRecord(data, maskText)
        if (!record || Math.abs(event.ts - record.timestamp) > 60_000) return false
        event.data = record
        return true
      }
      if ('path' in data && data.path && !allowedPath(data.path)) return false
      if (maskText && event.type === 'js_error' && 'message' in data) {
        data.message = data.message.startsWith('Unhandled rejection')
          ? 'Unhandled rejection'
          : 'JavaScript error'
        delete data.stack
      }
      if (maskText && 'element' in data && data.element) {
        delete data.element.text
        delete data.element.name
      }
      event.data = data
      return true
    })
    .sort((a, b) => a.ts - b.ts || a.seq - b.seq)
}

const activity = new Set([
  'start',
  'page',
  'route',
  'click',
  'scroll',
  'move',
  'focus',
  'blur',
  'form',
  'custom',
])

// Incrementally project newly accepted events into one session summary.
// For late arrivals, rebuild only the affected timeline from compact metadata.
type Projection = {
  start: number
  last: number
  lastSeq: number
  lastActivity: number
  activeMs: number
  entry: string
  route: string
  pages: number
  clicks: number
  scrolls: number
  errors: number
  endedAt: number
  hidden: number
}
type Moment = Pick<Event, 'ts' | 'seq' | 'route' | 'type'> & { state?: string }
function project(summary: Projection | undefined, events: Moment[]): Projection {
  const first = events[0]
  const s = summary || {
    start: first.ts,
    last: first.ts,
    lastSeq: -1,
    lastActivity: first.ts,
    activeMs: 0,
    entry: first.route,
    route: first.route,
    pages: 0,
    clicks: 0,
    scrolls: 0,
    errors: 0,
    endedAt: 0,
    hidden: 0,
  }
  for (const e of events) {
    s.last = e.ts
    s.lastSeq = e.seq
    s.route = e.route
    if (activity.has(e.type)) {
      s.activeMs += Math.min(30000, e.ts - s.lastActivity)
      s.lastActivity = e.ts
    }
    switch (e.type) {
      case 'page':
      case 'route':
        s.hidden = 0
        s.pages++
        break
      case 'click':
        s.clicks++
        break
      case 'scroll':
        s.scrolls++
        break
      case 'js_error':
      case 'network_error':
        s.errors++
        break
      case 'end':
        s.endedAt = e.ts
        break
      case 'visibility':
        s.hidden = e.state === 'hidden' ? 1 : 0
        break
    }
  }
  return s
}

export function ingest(db: DatabaseSync, site: Site, input: unknown, now = Date.now()): Signal {
  if (!site.enabled) throw new ApiError(403, 'Tracking is disabled')
  const batch = envelope.parse(input)
  if (batch.siteId !== site.id) throw new ApiError(403, 'Unknown site')
  const events = filter(batch, site, now)
  const { siteId, sessionId, visitorId, device, browser, sdkVersion } = batch
  const result: Signal = { sessionId, types: [] }
  if (!events.length) return result
  return atomic(db, () => {
    const prior = db.prepare('SELECT * FROM sessions WHERE siteId=? AND id=?').get(siteId, sessionId)
    if (prior && prior.visitorId !== visitorId) throw new ApiError(409, 'Session mismatch')
    if (!prior) {
      db.prepare('INSERT OR IGNORE INTO visitors VALUES (?,?)').run(siteId, visitorId)
      const first = events[0]
      db.prepare(
        `INSERT INTO sessions(siteId,id,visitorId,browser,device,sdkVersion,start,last,received,lastActivity,entry,route)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        siteId,
        sessionId,
        visitorId,
        browser,
        device,
        sdkVersion,
        first.ts,
        first.ts,
        now,
        first.ts,
        first.route,
        first.route,
      )
    }
    const insert =
      db.prepare(`INSERT INTO events(siteId,id,sessionId,v,seq,ts,received,type,route,w,h,data,signature)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(siteId,id) DO NOTHING`)
    const chunk = db.prepare('INSERT INTO recordings(siteId,sessionId,eventId,chunk) VALUES (?,?,?,?)')
    let accepted: Moment[] = []
    for (const e of events) {
      const record = e.type === 'record'
      const body = JSON.stringify(e.data)
      if (
        !insert.run(
          siteId,
          e.id,
          sessionId,
          e.v,
          e.seq,
          e.ts,
          now,
          e.type,
          e.route,
          e.w,
          e.h,
          record ? '{}' : body,
          e.type === 'js_error' || e.type === 'network_error' ? errorKey(e) : null,
        ).changes
      )
        continue
      if (record) chunk.run(siteId, sessionId, e.id, gzipSync(body, { level: 1 }))
      accepted.push({ ts: e.ts, seq: e.seq, type: e.type, route: e.route, state: e.data.state as string })
    }
    if (!accepted.length) {
      if (!prior) throw new ApiError(409, 'Event IDs already belong to a different session')
      return result
    }
    result.types = accepted.map((e) => e.type)
    const first = accepted[0]
    let summary = prior as unknown as Projection | undefined
    if (summary && (first.ts < summary.last || (first.ts === summary.last && first.seq < summary.lastSeq))) {
      accepted = db
        .prepare(
          `SELECT ts,seq,type,route,data->>'state' AS state FROM events
        WHERE siteId=? AND sessionId=? ORDER BY ts,seq`,
        )
        .all(siteId, sessionId) as Moment[]
      summary = undefined
    }
    const s = project(summary, accepted)
    db.prepare(
      `UPDATE sessions SET start=?,last=?,lastSeq=?,received=?,lastActivity=?,activeMs=?,
      entry=?,route=?,pages=?,clicks=?,scrolls=?,errors=?,endedAt=?,hidden=? WHERE siteId=? AND id=?`,
    ).run(
      s.start,
      s.last,
      s.lastSeq,
      now,
      s.lastActivity,
      s.activeMs,
      s.entry,
      s.route,
      s.pages,
      s.clicks,
      s.scrolls,
      s.errors,
      s.endedAt,
      s.hidden,
      siteId,
      sessionId,
    )
    db.prepare('UPDATE sites SET lastEvent=? WHERE id=?').run(now, siteId)
    return result
  })
}

export function publicRoutes(router: Router, db: DatabaseSync, parse: RequestHandler, broadcast: Broadcast) {
  router.use(throttle(1200))
  router.use((req, res, next) => {
    const origin = req.headers.origin
    res.vary('Origin')
    if (
      !origin ||
      !db.prepare(`SELECT 1 FROM sites,json_each(sites.origins) AS o WHERE o.value=? LIMIT 1`).get(origin)
    ) {
      return next(new ApiError(403, 'Origin is not registered'))
    }
    res.set('Access-Control-Allow-Origin', origin)
    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.set('Access-Control-Allow-Headers', 'Content-Type')
    res.set('Access-Control-Max-Age', '300')
    if (req.method === 'OPTIONS') {
      res.sendStatus(204)
      return
    }
    next()
  })
  const get = (id: unknown, origin?: string) => {
    const row = typeof id === 'string' && db.prepare('SELECT * FROM sites WHERE id=?').get(id)
    if (!row || !origin) throw new ApiError(404, 'Site not found')
    const site = parseSite(row)
    if (!site.origins.includes(origin)) throw new ApiError(403, 'Origin denied')
    return site
  }
  router.get('/config/:id', (req, res) => {
    const { enabled, config } = get(req.params.id, req.headers.origin)
    res.json({ enabled, config })
  })
  router.post(
    '/events',
    parse,
    throttle(600, (body) => (typeof body?.siteId === 'string' ? body.siteId.slice(0, 96) : '')),
    (req, res) => {
      const site = get(req.body?.siteId, req.headers.origin)
      const signal = ingest(db, site, req.body)
      if (signal.types.length) broadcast(site.id, signal)
      res.json({ accepted: signal.types.length })
    },
  )
}
