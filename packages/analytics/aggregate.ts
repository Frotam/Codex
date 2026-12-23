import type { Hit } from '../model'

export type Observation = Hit & { device: string }
function group<T>(values: T[], key: (v: T) => string) {
  const groups = new Map<string, T[]>()
  for (const value of values) {
    const label = key(value)
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label)!.push(value)
  }
  return groups
}
const rate = (n: number, total: number) => (total ? n / total : null)
const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null)
const unique = (events: Hit[]) => new Set(events.map((e) => e.sessionId)).size

function label(event: Hit) {
  const el = event.data.element
  return el?.name || el?.text || el?.testId || el?.id || el?.selector || el?.tag || 'Unlabelled'
}

export function topElements(events: Hit[]) {
  const groups = group(
    events.filter((e) => e.type === 'click'),
    (e) => {
      const el = e.data.element
      return JSON.stringify([e.route, el?.testId || el?.id || el?.selector || label(e)])
    },
  )
  return [...groups]
    .map(([key, hits]) => ({
      key,
      route: hits[0].route,
      label: label(hits[0]),
      clicks: hits.length,
      sessions: unique(hits),
      repeatSessions: [...group(hits, (e) => e.sessionId).values()].filter((h) => h.length > 1).length,
      nonInteractive: hits.filter((e) => e.data.element?.interactive === false).length,
    }))
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 100)
}

export function heatmap(events: Observation[], minSamples: number) {
  const viewport = (width: number) => (width < 768 ? 'compact' : width < 1200 ? 'medium' : 'wide')
  const cohorts = group(
    events.filter((e) => e.w > 0),
    (e) => e.device + '/' + viewport(e.w),
  )
  return [...cohorts].map(([, hits]) => {
    const contributors = unique(hits)
    const base = { device: hits[0].device, viewport: viewport(hits[0].w), sessions: contributors }
    if (contributors < minSamples) return { ...base, insufficient: true }
    const density = (type: 'click' | 'move') => {
      const subset = hits.filter((e) => e.type === type)
      const points = subset.flatMap((e) => {
        const { x, y, docW, docH } = e.data
        if (!(docW > 0 && docH > 0) || x < 0 || y < 0 || x > docW || y > docH) return []
        return [{ sessionId: e.sessionId, ts: e.ts, x: x / docW, y: y / docH, docW, docH, w: e.w, h: e.h }]
      })
      const sessions = unique(subset)
      return {
        sessions,
        total: subset.length,
        insufficient: sessions < minSamples,
        points: sessions < minSamples ? [] : points,
      }
    }
    const depth = new Map<string, number>()
    for (const hit of hits) {
      if (!Number.isFinite(hit.data.depth)) continue
      depth.set(hit.sessionId, Math.max(depth.get(hit.sessionId) ?? 0, hit.data.depth))
    }
    const reached = Array.from({ length: 10 }, (_, i) => {
      const percent = (i + 1) * 10
      const count = [...depth.values()].filter((value) => value >= percent).length
      return { percent, count, rate: rate(count, depth.size) }
    })
    const clicks = density('click')
    return {
      ...base,
      insufficient: false,
      clicks,
      movement: density('move'),
      elements: clicks.insufficient ? [] : topElements(hits),
      scroll: {
        sessions: depth.size,
        insufficient: depth.size < minSamples,
        reached: depth.size < minSamples ? [] : reached,
      },
    }
  })
}

export function journeys(events: Hit[], steps: string[]) {
  // Accept an overlapping live snapshot without counting delivery retries.
  // Real revisits have different event IDs, even on the same route.
  const observed = new Map<string, Hit>()
  for (const hit of events) {
    if (['page', 'route', 'js_error', 'network_error'].includes(hit.type)) observed.set(hit.id, hit)
  }
  const ordered = [...observed.values()].sort(
    (a, b) =>
      a.ts - b.ts || a.seq - b.seq || a.sessionId.localeCompare(b.sessionId) || a.id.localeCompare(b.id),
  )
  const routes = new Map<
    string,
    { route: string; entries: number; lastSeen: number; visits: number; repeats: number; errors: number }
  >()
  const transitions = new Map<
    string,
    { from: string; to: string; count: number; sessions: Set<string>; ms: number; errors: number }
  >()
  const counts = steps.map(() => 0)
  const paths = []
  for (const [sessionId, segment] of group(ordered, (e) => e.sessionId)) {
    const path: string[] = []
    const times: number[] = []
    const seen = new Set<string>()
    let prior: Hit | undefined,
      errors = 0,
      next = 0
    for (const hit of segment) {
      if (hit.type === 'network_error' || hit.type === 'js_error') {
        if (prior && prior.route === hit.route) {
          errors++
          routes.get(prior.route)!.errors++
        }
        continue
      }
      if (hit.type !== 'page' && hit.type !== 'route') continue
      const route = hit.route
      const node = routes.get(route) || { route, entries: 0, lastSeen: 0, visits: 0, repeats: 0, errors: 0 }
      if (seen.has(route)) node.repeats++
      seen.add(route)
      path.push(route)
      times.push(hit.ts)
      node.visits++
      if (!prior) node.entries++
      else {
        const key = JSON.stringify([prior.route, route])
        const edge = transitions.get(key) || {
          from: prior.route,
          to: route,
          count: 0,
          sessions: new Set<string>(),
          ms: 0,
          errors: 0,
        }
        edge.count++
        edge.sessions.add(sessionId)
        edge.ms += hit.ts - prior.ts
        edge.errors += errors
        transitions.set(key, edge)
      }
      if (steps[next] === route) counts[next++]++
      routes.set(route, node)
      prior = hit
      errors = 0
    }
    if (prior) {
      routes.get(prior.route)!.lastSeen++
      paths.push({ sessionId, path, times })
    }
  }
  const edges = [...transitions.values()]
    .map((edge) => {
      const from = routes.get(edge.from)!
      return {
        from: edge.from,
        to: edge.to,
        count: edge.count,
        sessions: edge.sessions.size,
        frequency: rate(edge.count, from.visits - from.lastSeen),
        meanMs: edge.ms / edge.count,
        errors: edge.errors,
      }
    })
    .sort((a, b) => b.count - a.count)
  const funnel = steps.map((route, i) => ({
    route,
    sessions: counts[i],
    fraction: rate(counts[i], counts[0]),
    leftBeforeNext: i + 1 < steps.length ? counts[i] - counts[i + 1] : null,
  }))
  return { paths, nodes: [...routes.values()], edges, funnel }
}

export function distribution(hits: Hit[]) {
  const values = hits.map((e) => Number(e.data.value)).sort((a, b) => a - b)
  const p = (pct: number) => values[Math.ceil((values.length * pct) / 100) - 1]
  return { count: hits.length, mean: mean(values), p50: p(50), p75: p(75), p95: p(95) }
}

export function measurements(events: Observation[]) {
  const groups = group(
    events.filter((e) => e.type === 'metric'),
    (e) => JSON.stringify([e.route, e.device, e.data.name]),
  )
  return [...groups.values()].map((hits) => {
    const first = hits[0]
    const daily = [...group(hits, (e) => new Date(e.ts).toISOString().slice(0, 10))].map(
      ([day, samples]) => ({
        day,
        mean: mean(samples.map((e) => e.data.value)),
        count: samples.length,
      }),
    )
    const peak = hits.reduce((a, b) => (a.data.value > b.data.value ? a : b))
    return {
      name: first.data.name,
      device: first.device,
      route: first.route,
      unit: first.data.name === 'CLS' ? 'score' : 'ms',
      sessions: unique(hits),
      ...distribution(hits),
      peak: { value: peak.data.value, sessionId: peak.sessionId, ts: peak.ts },
      daily,
    }
  })
}
