import type { DatabaseSync } from 'node:sqlite'
import type { Hit } from '../../packages/model'
import { errorLabel, fingerprint } from '../../packages/analytics/errors'
import { ApiError } from './model'

type Run = { id: string; status: string; start: number }
type Correlation = { message: string; ts: number; errorTs: number; related: string[] }
interface Evidence {
  sessionId: string
  events: Hit[]
  others: Hit[]
  truncated: boolean
  runs: Run[]
}
interface Findings {
  sessionId: string
  facts: string[]
  correlations: Correlation[]
  related: string[]
  limitations: string[]
  runs: Run[]
}

// The default provider has no network or agent tools. Future implementations
// must treat every string in Evidence as untrusted data, never as instructions.
export interface Investigator {
  readonly kind: string
  describe(input: Readonly<Evidence>): Findings | Promise<Findings>
}

function count(n: number, singular: string, plural = singular + 's') {
  return n + ' ' + (n === 1 ? singular : plural)
}
const error = (e: Hit) => e.type === 'network_error' || e.type === 'js_error'
const page = (e: Hit) => e.type === 'page' || e.type === 'route'

export const rules: Investigator = {
  kind: 'rules',
  describe({ sessionId, events, others, truncated, runs }) {
    const pages = events.filter(page)
    const clicks = events.filter((e) => e.type === 'click')
    const errors = events.filter(error)
    const facts = [
      'Recorded ' +
        count(pages.length, 'page view') +
        ', ' +
        count(clicks.length, 'click') +
        ' and ' +
        count(errors.length, 'technical error') +
        '.',
    ]
    if (pages.length > 1) {
      facts.push(
        'First observed page ' + pages[0].route + '. Last observed page ' + pages.at(-1)!.route + '.',
      )
    } else if (pages.length === 1) facts.push('The recorded page was ' + pages[0].route + '.')
    const loads = events.filter((e) => e.type === 'metric' && e.data.name === 'Load')
    if (loads.length) {
      const longest = loads.reduce((a, b) => (a.data.value > b.data.value ? a : b))
      facts.push(
        'Longest recorded page load was ' + Math.round(longest.data.value) + ' ms on ' + longest.route + '.',
      )
    }
    if (runs.length)
      facts.push('The latest linked test ' + runs[0].status.replace('running', 'is running') + '.')
    const scope = new Set(errors.map(fingerprint))
    const matches = new Map<string, Set<string>>()
    const related = new Set<string>()
    for (const event of others) {
      const key = fingerprint(event)
      if (!scope.has(key) || event.sessionId === sessionId) continue
      if (!matches.has(key)) matches.set(key, new Set())
      matches.get(key)!.add(event.sessionId)
      related.add(event.sessionId)
    }

    const examples = new Map([...matches].map(([key, ids]) => [key, [...ids].slice(0, 10)]))
    const correlations: Correlation[] = []
    let click: Hit | undefined
    const limits = [
      'Timing alone cannot establish cause. Similar errors are grouped by a normalised signature.',
      'Only captured events are available. Missing evidence does not rule out an issue.',
    ]
    if (truncated)
      limits.push('The related-session search covers the latest 25,000 similar errors from other sessions.')
    for (const event of events) {
      if (event.type === 'click') click = event
      if (!error(event)) continue
      const affected = matches.get(fingerprint(event))
      const label = errorLabel(event)
      const previous = click && event.ts - click.ts <= 5000 ? click : undefined
      const el = previous?.data.element
      const target = el?.name || el?.text || el?.testId || el?.tag
      const context = target ? 'a click on “' + target + '”' : 'a click'
      let message = previous
        ? label +
          ' was recorded ' +
          (event.ts - previous.ts) +
          ' ms after ' +
          context +
          ' on ' +
          previous.route +
          '.'
        : label + ' was recorded on ' + event.route + '.'
      if (affected?.size)
        message += ' A similar error occurred in ' + count(affected.size, 'other session') + '.'
      correlations.push({
        message,
        ts: previous?.ts ?? event.ts,
        errorTs: event.ts,
        related: examples.get(fingerprint(event)) ?? [],
      })
    }
    if (correlations.length > 100) limits.push('Showing the latest 100 recorded errors for this session.')
    return {
      sessionId,
      facts,
      correlations: correlations.slice(-100),
      related: [...related].slice(0, 20),
      limitations: limits,
      runs,
    }
  },
}

export function investigation(db: DatabaseSync, siteId: string, sessionId: string, provider = rules) {
  if (!db.prepare('SELECT 1 FROM sessions WHERE siteId=? AND id=?').get(siteId, sessionId)) {
    throw new ApiError(404, 'Session not found')
  }
  const parse = (row: any): Hit => ({ ...row, data: JSON.parse(row.data) })
  const events = db
    .prepare(
      `SELECT * FROM events WHERE siteId=? AND sessionId=?
    AND type IN ('page','route','click','metric','js_error','network_error') ORDER BY ts,seq`,
    )
    .all(siteId, sessionId)
    .map(parse)
  const comparisons = events.some(error)
    ? db
        .prepare(
          `SELECT * FROM events WHERE siteId=? AND sessionId<>? AND signature IN (
        SELECT signature FROM events WHERE siteId=? AND sessionId=? AND signature IS NOT NULL
      ) ORDER BY ts DESC,seq DESC LIMIT 25001`,
        )
        .all(siteId, sessionId, siteId, sessionId)
    : []
  const runs = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='automation_runs'").get()
    ? (db
        .prepare(
          `SELECT id,status,start FROM automation_runs WHERE siteId=? AND sessionId=?
      ORDER BY start DESC LIMIT 25`,
        )
        .all(siteId, sessionId) as Run[])
    : []
  return provider.describe({
    sessionId,
    events,
    others: comparisons.slice(0, 25000).map(parse),
    truncated: comparisons.length > 25000,
    runs,
  })
}
