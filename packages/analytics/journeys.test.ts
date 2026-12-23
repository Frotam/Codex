import { test } from 'node:test'
import assert from 'node:assert/strict'
import { journeys } from './aggregate'
import type { Hit } from '../model'

function hit(sessionId: string, seq: number, route: string, type = seq === 1 ? 'page' : 'route'): Hit {
  return {
    id: sessionId + '-' + seq,
    sessionId,
    v: 1,
    type,
    ts: seq * 1000,
    received: seq * 1000 + 50,
    seq,
    route,
    data: {},
    w: 1280,
    h: 768,
  }
}

test('journey counts are stable across duplicated refreshes, out-of-order arrivals and real loops', () => {
  const events = [
    hit('a', 1, '/'),
    hit('a', 2, '/', 'js_error'),
    hit('a', 3, '/store'),
    hit('a', 4, '/'),
    hit('a', 5, '/store'),
    hit('b', 1, '/'),
    hit('b', 2, '/help'),
    hit('b', 3, '/help'),
    hit('b', 4, '/', 'network_error'),
  ]
  const expected = journeys(events, [])
  assert.deepEqual(journeys([...events, ...events].reverse(), []), expected)
  assert.deepEqual(journeys(events, []), expected)
  assert.deepEqual(expected.funnel, [])
  assert.equal(expected.paths.length, 2)
  assert.deepEqual(expected.paths[0].times, [1000, 3000, 4000, 5000])
  assert.deepEqual(expected.edges[0], {
    from: '/',
    to: '/store',
    sessions: 1,
    count: 2,
    frequency: 2 / 3,
    meanMs: 1500,
    errors: 1,
  })
  assert.equal(expected.nodes.find((node) => node.route === '/')?.repeats, 1)
  assert.equal(expected.nodes.find((node) => node.route === '/help')?.lastSeen, 1)
  assert.equal(expected.edges.find((edge) => edge.from === edge.to)?.count, 1)
})

test('funnel matches ordered subsequences within one session and preserves duplicate steps', () => {
  const events = [
    hit('a', 1, '/'),
    hit('a', 2, '/help'),
    hit('a', 3, '/store'),
    hit('a', 4, '/store'),
    hit('b', 1, '/store'),
    hit('b', 2, '/'),
    hit('b', 3, '/store'),
    hit('c', 1, '/store'),
  ]
  const funnel = journeys(events, ['/', '/store', '/store']).funnel
  assert.deepEqual(
    funnel.map((step) => step.sessions),
    [2, 2, 1],
  )
  assert.deepEqual(
    funnel.map((step) => step.fraction),
    [1, 1, 0.5],
  )
  assert.deepEqual(
    funnel.map((step) => step.leftBeforeNext),
    [0, 1, null],
  )
  assert.deepEqual(
    journeys(events, ['/missing', '/store']).funnel.map((step) => step.fraction),
    [null, null],
  )
  assert.equal(journeys([], []).paths.length, 0)
})
