import type { Hit } from '../model'

export interface ErrorGroup<T extends Hit = Hit> {
  key: string
  message: string
  type: string
  events: T[]
}

type ErrorInput = Pick<Hit, 'type' | 'data'>
export function errorLabel(event: ErrorInput) {
  if (event.type === 'network_error') {
    const detail = event.data.status ? 'HTTP ' + event.data.status : 'Network failure'
    return detail + (event.data.path ? ' · ' + event.data.path : '')
  }
  return String(event.data.message || 'JavaScript error')
}

// The path is deliberately retained for network failures. Two responses
// with the same HTTP code from different resources need separate review.
export function fingerprint(event: ErrorInput) {
  if (event.type === 'network_error') {
    const resource = String(event.data.path || '').replace(/\/\d+(?=\/|$)/g, '/:id')
    return JSON.stringify([event.type, event.data.status || 0, resource])
  }
  const frame = String(event.data.stack || '')
    .split('\n', 1)[0]
    .replace(/:\d+(:\d+)?$/, '')
  const normal = errorLabel(event)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\b(?:0x[0-9a-f]+|\d+)\b/g, '#')
  return JSON.stringify([event.type, normal, frame])
}

// Store only a compact identifier in site settings when marking a group
// resolved. This is a display key, never a credential or an access check.
function displayKey(identity: string) {
  let h = 0xcbf29ce484222325n
  for (let i = 0; i < identity.length; i++)
    h = BigInt.asUintN(64, (h ^ BigInt(identity.charCodeAt(i))) * 0x100000001b3n)
  return h.toString(16).padStart(16, '0')
}
export function errorKey(event: ErrorInput) {
  return displayKey(fingerprint(event))
}

export function groupErrors<T extends Hit>(events: T[]): ErrorGroup<T>[] {
  const groups = new Map<string, ErrorGroup<T>>()
  for (const event of events) {
    if (!['network_error', 'js_error'].includes(event.type)) continue
    const key = fingerprint(event)
    const group: ErrorGroup<T> = groups.get(key) || {
      key: displayKey(key),
      type: event.type,
      message: errorLabel(event),
      events: [],
    }
    group.events.push(event)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    group.events.sort((a, b) => a.ts - b.ts || a.seq - b.seq)
    group.message = errorLabel(group.events.at(-1)!)
  }
  return [...groups.values()].sort((a, b) => b.events.at(-1)!.ts - a.events.at(-1)!.ts)
}
