import test from 'node:test'
import assert from 'node:assert/strict'
import type { Hit, Summary, Visit } from '../model'
import { friction, thresholds, ruleDefinitions } from './friction'

function hit(type: string, ts: number, data: Hit['data'] = {}, route = '/', sessionId = 'a'): Hit {
  return {
    id: type + ts + sessionId,
    v: 1,
    ts,
    seq: ts,
    received: ts,
    type,
    data,
    route,
    sessionId,
    w: 1024,
    h: 700,
  }
}
const click = (ts: number, x = 30, interactive = true) =>
  hit('click', ts, { x, y: 100, element: { testId: 'fixture', interactive } })
function summary(events: Hit[], status: Visit['status'] = 'active'): Summary {
  const sessions = ['a', 'b'].map((id) => ({ id, status }) as Visit)
  return { events, sessions, truncated: false }
}
test('Click bursts are chronological, spatial, session-scoped and distinct from repetition', () => {
  const rows = [click(190), click(40), click(85), click(600, 350)]
  const found = friction(summary(rows))
  assert.deepEqual(
    found.map((v) => v.kind),
    ['repeat', 'rage'],
  )
  assert.deepEqual(
    found[1].related.map((e) => e.ts),
    [40, 85, 190],
  )
  assert.equal(friction(summary(rows), { rage: 0, repeatCount: 6 }).length, 0)
  assert.equal(friction(summary([click(1), click(2, 100), click(3)])).length, 0)
  assert.equal(friction(summary([click(1), click(2), { ...click(3), sessionId: 'b' }])).length, 0)
  assert.equal(friction(summary([click(1), click(2), hit('page', 3), click(4)])).length, 0)
})

test('Possible dead clicks require follow-up observation and no tracked response', () => {
  const action = click(50, 100, false)
  assert.equal(friction(summary([action])).length, 0)
  assert.equal(friction(summary([action, hit('heartbeat', 1600)]))[0].kind, 'dead')
  assert.equal(friction(summary([action, hit('route', 160, {}, '/done'), hit('heartbeat', 2000)])).length, 0)
  assert.equal(friction(summary([action, hit('heartbeat', 1900)]), { quietMs: 2000 }).length, 0)
  assert.equal(friction(summary([click(50), hit('heartbeat', 1600)])).length, 0)
})

test('Forms need an observed exit or expiry and are cleared by submit', () => {
  const changed = hit('form', 10, { action: 'change' })
  const leave = hit('route', 20, {}, '/next')
  assert.equal(friction(summary([changed], 'disconnected')).length, 0)
  assert.equal(friction(summary([changed], 'ended'))[0].kind, 'form')
  assert.equal(friction(summary([changed, hit('form', 11, { action: 'submit' }), leave])).length, 0)
  assert.equal(friction(summary([changed, leave]))[0].kind, 'form')
  assert.equal(friction(summary([changed, leave]), { changes: 2 }).length, 0)
})

test('Page visits, normalised failures and actual Load observations can be configured independently', () => {
  const events = [
    hit('page', 1),
    hit('route', 10, {}, '/b'),
    hit('route', 20),
    hit('route', 30, {}, '/b'),
    hit('route', 40),
    hit('network_error', 50, { path: '/test', status: 503 }),
    hit('network_error', 60, { path: '/different', status: 503 }),
    hit('network_error', 70, { path: '/test', status: 503 }),
    hit('js_error', 80, { message: 'Test 1' }),
    hit('js_error', 90, { message: 'Test 2' }),
    hit('metric', 100, { name: 'Load', value: 4020 }),
    hit('metric', 110, { name: 'LCP', value: 12000 }),
  ]
  const rows = summary(events)
  assert.deepEqual(
    friction(rows).map((f) => f.kind),
    ['slow', 'script', 'network', 'navigation'],
  )
  assert.equal(friction(rows, { loadMs: 5000, scriptCount: 3, network: 0, visits: 4 }).length, 0)
  assert.equal(friction(rows, Object.fromEntries(ruleDefinitions.map((d) => [d.id, 0]))).length, 0)
  assert.equal(thresholds({ rageCount: 1, radius: NaN }).rageCount, 3)
  assert.equal(thresholds({ radius: NaN }).radius, 36)
})
