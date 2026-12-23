import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Transport } from './transport'

test('The offline queue remains bounded, retries stable IDs after backoff and recovers', async (t) => {
  // Trigger each drain explicitly so elapsed time and failure order are deterministic.
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { setTimeout: () => 1, clearTimeout: () => {} },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  let now = 1_000_000
  t.mock.method(Date, 'now', () => now)
  const batches: unknown[][] = []
  let checkpoints = 0,
    disabled = 0
  const transport = new Transport(
    'https://test.invalid',
    async (_url, init) => {
      batches.push(JSON.parse(String(init?.body)).events)
      if (batches.length <= 2) throw new Error('offline')
      return Response.json({ accepted: true })
    },
    () => disabled++,
    () => checkpoints++,
  )
  const context = {
    siteId: 'test',
    visitorId: 'v',
    sessionId: 's',
    device: 'Desktop',
    browser: 'Test',
    sdkVersion: '1',
  }
  for (let seq = 0; seq < 900; seq++)
    transport.enqueue(context, {
      type: 'page',
      id: String(seq),
      seq,
      ts: now,
      v: 1,
      route: '/',
      w: 800,
      h: 600,
      data: {},
    })
  await transport.flush()
  now += 999
  await transport.flush()
  assert.equal(batches.length, 1)
  now += 1
  await transport.flush()
  now += 1999
  await transport.flush()
  assert.equal(batches.length, 2)
  now += 1
  for (let i = 0; i < 6; i++) await transport.flush()
  assert.deepEqual(batches[0], batches[1])
  assert.deepEqual(batches[1], batches[2])
  assert.equal(batches.slice(2).flat().length, 300)
  assert.equal(checkpoints, 1)
  assert.equal(disabled, 0)
  transport.discard()
})
