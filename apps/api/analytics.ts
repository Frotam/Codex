import type { DatabaseSync } from 'node:sqlite'
import type { Router } from 'express'
import { z } from 'zod'
import { groupErrors } from '../../packages/analytics/errors'
import {
  heatmap,
  journeys,
  measurements,
  topElements,
  type Observation,
} from '../../packages/analytics/aggregate'
import { investigation } from './investigation'

const range = z.object({ since: z.coerce.number().int().nonnegative().default(0) })
const route = z.string().startsWith('/').max(512)
const heat = range.extend({
  route,
  device: z.enum(['Desktop', 'Tablet', 'Mobile']).optional(),
  minSamples: z.coerce.number().int().min(1).max(25000).default(1),
})
const path = range.extend({
  sessionId: z.string().max(96).optional(),
  visitorId: z.string().max(96).optional(),
})
const pageSize = 25000

// Bound each detail query independently. Restrict the event categories in SQL
// before applying the cap so pointer samples cannot crowd out error reports.
function sample(
  db: DatabaseSync,
  siteId: string,
  types: string[],
  query: z.infer<typeof heat> | z.infer<typeof path>,
) {
  const sql = ['e.siteId=?', 'e.ts>=?', 'e.type IN (' + types.map(() => '?').join(',') + ')']
  const args: (string | number)[] = [siteId, query.since, ...types]
  if ('route' in query) {
    sql.push('e.route=?')
    args.push(query.route)
    if (query.device) {
      sql.push('s.device=?')
      args.push(query.device)
    }
  } else {
    if (query.sessionId) {
      sql.push('s.id=?')
      args.push(query.sessionId)
    }
    if (query.visitorId) {
      sql.push('s.visitorId=?')
      args.push(query.visitorId)
    }
  }
  const rows = db
    .prepare(
      `SELECT e.*,s.device FROM events e
    INNER JOIN sessions s ON s.siteId=e.siteId AND s.id=e.sessionId
    WHERE ${sql.join(' AND ')} ORDER BY e.ts DESC,e.seq DESC LIMIT ?`,
    )
    .all(...args, pageSize + 1)
  const events = rows
    .slice(0, pageSize)
    .reverse()
    .map((r) => ({ ...r, data: JSON.parse(String(r.data)) })) as Observation[]
  return { events, truncated: rows.length > pageSize }
}

export function analytics(router: Router, db: DatabaseSync) {
  router.get('/analytics', (req, res) => {
    const { since } = range.parse(req.query)
    const siteId = req.site.id
    const totals = db
      .prepare(
        `SELECT count(*) AS sessions, count(DISTINCT visitorId) AS visitors,
      avg(last-start) AS meanDurationMs,avg(activeMs) AS meanActiveMs,
      count(*) FILTER(WHERE errors>0) AS affectedSessions,
      count(DISTINCT visitorId) FILTER(WHERE endedAt=0 AND hidden=0 AND received>=? AND lastActivity>?) AS activeVisitors
      FROM sessions WHERE siteId=? AND last>=?`,
      )
      .get(Date.now() - 45000, Date.now() - 30000, siteId, since)
    const counts = db
      .prepare(
        `SELECT count(*) FILTER(WHERE type IN ('page','route')) AS pageViews,
      count(*) FILTER(WHERE type IN ('click','scroll','form')) AS interactions,
      count(*) FILTER(WHERE type IN ('js_error','network_error')) AS errors
      FROM events WHERE siteId=? AND type!='record' AND ts>=?`,
      )
      .get(siteId, since)
    const pages = db
      .prepare(
        `SELECT route,count(*) AS views,count(DISTINCT sessionId) AS sessions FROM page_views
      WHERE siteId=? AND ts>=? GROUP BY route ORDER BY views DESC LIMIT 100`,
      )
      .all(siteId, since)
    const devices = db
      .prepare(
        `SELECT device,count(*) AS sessions FROM sessions WHERE siteId=? AND last>=?
      GROUP BY device ORDER BY sessions DESC`,
      )
      .all(siteId, since)
    const browsers = db
      .prepare(
        `SELECT browser,count(*) AS sessions FROM sessions WHERE siteId=? AND last>=?
      GROUP BY browser ORDER BY sessions DESC`,
      )
      .all(siteId, since)
    const clicks = sample(db, siteId, ['click'], { since })
    res.json({
      ...totals,
      ...counts,
      pages,
      devices,
      browsers,
      elements: topElements(clicks.events),
      elementsTruncated: clicks.truncated,
    })
  })
  router.get('/heatmap', (req, res) => {
    const q = heat.parse(req.query)
    const { events, truncated } = sample(
      db,
      req.site.id,
      ['click', 'move', 'scroll', 'page', 'route', 'heartbeat'],
      q,
    )
    res.json({ route: q.route, cohorts: heatmap(events, q.minSamples), truncated })
  })
  router.get('/journeys', (req, res) => {
    const q = path.parse(req.query)
    const { events, truncated } = sample(db, req.site.id, ['page', 'route', 'js_error', 'network_error'], q)
    const funnel = z.array(route).max(100).safeParse(req.site.settings.funnel)
    res.json({ ...journeys(events, funnel.success ? funnel.data : []), truncated })
  })
  router.get('/errors', (req, res) => {
    const { events, truncated } = sample(
      db,
      req.site.id,
      ['js_error', 'network_error'],
      range.parse(req.query),
    )
    const closed = Array.isArray(req.site.settings.closed) ? new Set(req.site.settings.closed) : new Set()
    const groups = groupErrors(events).map(({ key, message, type, events }) => ({
      key,
      message,
      type,
      resolved: closed.has(key),
      occurrences: events.length,
      sessions: new Set(events.map((e) => e.sessionId)).size,
      routes: [...new Set(events.map((e) => e.route))],
      first: events[0].ts,
      last: events.at(-1)!.ts,
      latest: events
        .slice(-25)
        .reverse()
        .map((e) => ({ sessionId: e.sessionId, ts: e.ts, route: e.route, device: e.device })),
    }))
    res.json({ groups, truncated })
  })
  router.get('/performance', (req, res) => {
    const { events, truncated } = sample(db, req.site.id, ['metric'], range.parse(req.query))
    res.json({ metrics: measurements(events), truncated })
  })
  router.get('/sessions/:id/investigation', async (req, res) => {
    res.json(await investigation(db, req.site.id, req.params.id))
  })
}
