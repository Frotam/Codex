import type { Hit, Summary } from '../model'
import { fingerprint, errorLabel } from './errors'

export const ruleDefinitions = [
  {
    id: 'rage',
    name: 'Rage clicks',
    description: 'Consecutive clicks near the first point on the same page and viewport.',
    limitation: 'This pattern can occur on a control designed for quick clicks.',
    fields: [
      ['rageCount', 'Clicks', 3, 2, 20],
      ['rageMs', 'Window (ms)', 1200, 100, 30000],
      ['radius', 'Radius (px)', 36, 1, 500],
    ],
  },
  {
    id: 'repeat',
    name: 'Repeated clicks',
    description: 'Repeated clicks on the same element fingerprint during one page visit.',
    limitation: 'The same selector can refer to different controls in dynamic content.',
    fields: [
      ['repeatCount', 'Clicks', 4, 2, 100],
      ['repeatMs', 'Window (ms)', 10000, 100, 300000],
    ],
  },
  {
    id: 'dead',
    name: 'Possible dead click',
    description:
      'A click outside a recognised control with no tracked response during the observation window.',
    limitation:
      'DOM-only changes, text selection and background activity can go unobserved. Check the replay.',
    fields: [['quietMs', 'Wait (ms)', 1500, 100, 30000]],
  },
  {
    id: 'navigation',
    name: 'Repeated navigation',
    description: 'The same page was opened multiple times within a short period.',
    limitation: 'Reloads and normal back-and-forth browsing also count.',
    fields: [
      ['visits', 'Visits', 3, 2, 100],
      ['visitMs', 'Window (ms)', 60000, 1000, 3600000],
    ],
  },
  {
    id: 'form',
    name: 'Possible form abandonment',
    description: 'Field changes followed by a page exit or session end without a recorded submit.',
    limitation: 'Forms on the same page share one counter. Autosave and custom submissions may be invisible.',
    fields: [['changes', 'Changes', 1, 1, 100]],
  },
  {
    id: 'script',
    name: 'Repeated JavaScript error',
    description: 'Matching JavaScript errors within one session.',
    limitation: 'Normalised messages may group different failures. Stack frames can be unavailable.',
    fields: [
      ['scriptCount', 'Errors', 2, 2, 100],
      ['scriptMs', 'Window (ms)', 30000, 100, 3600000],
    ],
  },
  {
    id: 'network',
    name: 'Repeated failed request',
    description: 'Matching status and normalised resource path within one session.',
    limitation: 'Automatic retries and intentionally failed requests also count.',
    fields: [
      ['networkCount', 'Failures', 2, 2, 100],
      ['networkMs', 'Window (ms)', 30000, 100, 3600000],
    ],
  },
  {
    id: 'slow',
    name: 'Slow page load',
    description: 'The measured Load timing reached the configured duration.',
    limitation: 'Load timing alone does not establish when the page became usable.',
    fields: [['loadMs', 'Duration (ms)', 4000, 100, 600000]],
  },
] as const

export type RuleId = (typeof ruleDefinitions)[number]['id']
export type Rules = Record<string, number>
export type Finding = { kind: RuleId; hit: Hit; evidence: string; related: Hit[] }

export function thresholds(settings?: Rules) {
  const rules: Rules = {}
  for (const { id, fields } of ruleDefinitions) {
    rules[id] = settings?.[id] === 0 ? 0 : 1
    for (const [key, , initial, min, max] of fields) {
      const raw = settings?.[key]
      rules[key] = raw !== undefined && Number.isInteger(raw) && raw >= min && raw <= max ? raw : initial
    }
  }
  return rules
}

function control(hit: Hit) {
  const f = hit.data.element
  if (!f) return
  if (f.testId) return 'test:' + f.testId
  if (f.id) return 'id:' + f.id
  if (f.selector) return 'selector:' + f.selector
  if (f.role && (f.name || f.text)) return JSON.stringify([f.role, f.name || f.text])
}

function chronological(a: Hit, b: Hit) {
  return a.ts - b.ts || a.seq - b.seq
}

// Disjoint groups prevent overlapping sliding windows from multiplying a
// burst. Bounded thresholds also bound work per incoming observation.
function match(
  pool: Map<string, Hit[]>,
  key: string,
  hit: Hit,
  count: number,
  window: number,
  region?: number,
) {
  let bucket = pool.get(key)
  if (!bucket) {
    bucket = []
    pool.set(key, bucket)
  }
  while (bucket.length && hit.ts - bucket[0].ts > window) bucket.shift()
  bucket.push(hit)
  if (bucket.length < count) return
  const first = bucket[0]
  if (
    region !== undefined &&
    !bucket.every(
      (e) =>
        e.w === first.w &&
        e.h === first.h &&
        (e.data.x - first.data.x) ** 2 + (e.data.y - first.data.y) ** 2 <= region ** 2,
    )
  ) {
    bucket.shift()
    return
  }
  pool.delete(key)
  return bucket
}

function inspect(rows: Hit[], ended: boolean, r: Rules, output: Finding[]) {
  const local = new Map<string, Hit[]>()
  const session = new Map<string, Hit[]>()
  let pending: Hit | undefined
  let changes: Hit[] = []
  function add(kind: RuleId, hit: Hit, evidence: string, related: Hit[] = [hit]) {
    output.push({ kind, hit, evidence, related })
  }
  function exit(reason: string, boundary?: Hit) {
    if (r.form && changes.length >= r.changes) {
      const last = changes[changes.length - 1]
      const evidence =
        changes.length +
        ' field change' +
        (changes.length === 1 ? '' : 's') +
        ' before ' +
        reason +
        ' without a submit event.'
      add('form', last, evidence, boundary ? [changes[0], last, boundary] : [changes[0], last])
    }
    changes = []
    local.clear()
    pending = undefined
  }
  let path: string | undefined
  for (const hit of rows) {
    if (pending) {
      const elapsed = hit.ts - pending.ts
      if (elapsed > r.quietMs) {
        add(
          'dead',
          pending,
          'No tracked response for ' +
            r.quietMs +
            ' ms. Another event arrived ' +
            elapsed +
            ' ms after the click.',
          [pending, hit],
        )
        pending = undefined
      } else if (!['move', 'metric', 'heartbeat'].includes(hit.type) || hit.route !== path)
        pending = undefined
    }
    if (hit.type === 'page' || hit.type === 'route' || (path !== undefined && path !== hit.route))
      exit('leaving the page', hit)
    path = hit.route
    switch (hit.type) {
      case 'page':
      case 'route': {
        if (!r.navigation) break
        const visits = match(session, 'page:' + path, hit, r.visits, r.visitMs)
        if (visits)
          add(
            'navigation',
            hit,
            visits.length + ' visits to this page in ' + (hit.ts - visits[0].ts) + ' ms.',
            visits,
          )
        break
      }
      case 'click': {
        if (r.rage) {
          const burst = match(local, 'burst', hit, r.rageCount, r.rageMs, r.radius)
          if (burst)
            add(
              'rage',
              hit,
              burst.length +
                ' clicks within ' +
                r.radius +
                ' px of the first in ' +
                (hit.ts - burst[0].ts) +
                ' ms.',
              burst,
            )
        }
        const selector = control(hit)
        if (r.repeat && selector) {
          const same = match(local, 'control:' + selector, hit, r.repeatCount, r.repeatMs)
          if (same)
            add(
              'repeat',
              hit,
              same.length + ' clicks on this fingerprint in ' + (hit.ts - same[0].ts) + ' ms.',
              same,
            )
        }
        if (r.dead && hit.data.element?.interactive === false) pending = hit
        break
      }
      case 'form':
        if (hit.data.action === 'change') changes.push(hit)
        if (hit.data.action === 'submit') changes = []
        break
      case 'end':
        exit('session end', hit)
        break
      case 'js_error':
      case 'network_error': {
        const kind = hit.type === 'js_error' ? 'script' : 'network'
        if (!r[kind]) break
        const errors = match(session, 'error:' + fingerprint(hit), hit, r[kind + 'Count'], r[kind + 'Ms'])
        if (errors)
          add(
            kind,
            hit,
            errors.length + ' occurrences in ' + (hit.ts - errors[0].ts) + ' ms · ' + errorLabel(hit),
            errors,
          )
        break
      }
      case 'metric':
        if (
          r.slow &&
          hit.data.name === 'Load' &&
          Number.isFinite(hit.data.value) &&
          hit.data.value >= r.loadMs
        )
          add(
            'slow',
            hit,
            'Load measured ' + Math.round(hit.data.value) + ' ms against a ' + r.loadMs + ' ms threshold.',
          )
        break
    }
  }
  if (ended) exit('session expiry')
}

export function friction(summary: Summary, settings?: Rules): Finding[] {
  const r = thresholds(settings)
  const sessions = new Map(summary.sessions.map((s) => [s.id, s.status]))
  const groups = new Map<string, Hit[]>()
  for (const hit of summary.events) {
    if (!sessions.has(hit.sessionId)) continue
    let group = groups.get(hit.sessionId)
    if (!group) {
      group = []
      groups.set(hit.sessionId, group)
    }
    group.push(hit)
  }
  const findings: Finding[] = []
  for (const [id, rows] of groups)
    inspect(rows.sort(chronological), sessions.get(id) === 'ended', r, findings)
  return findings.sort((a, b) => chronological(b.hit, a.hit))
}
