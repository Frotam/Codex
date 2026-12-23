// Shared by the isolated browser checks. The dashboard login stays in Node.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { Server } from 'node:http'
import { WebSocket } from 'ws'
import type { Site } from '../packages/model'
export const loopback = '127.0.0.1'
export const origin = (port: number) => 'http://' + loopback + ':' + port
export const cleanup: Array<() => void | Promise<void>> = []
export async function listen(server: Server) {
  server.listen(0, loopback)
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  return addr.port
}
export async function register(base: string, name: string, url: string) {
  const registration = await fetch(base + '/api/register', {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ name, password: randomUUID() }),
  })
  assert.equal(registration.status, 201)
  const cookie = registration.headers.get('set-cookie')?.split(';')[0]
  assert.ok(cookie)
  const headers = { cookie, origin: base, 'content-type': 'application/json' }
  async function request<T = any>(path: string, body?: unknown, expected?: number): Promise<T> {
    const response = await fetch(base + '/api' + path, {
      headers,
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    })
    assert.equal(response.status, expected ?? (body ? 201 : 200), path + ' returned ' + response.status)
    return (await response.json()) as T
  }
  const org = await request('/orgs', { name })
  const site = await request<Site>('/sites', {
    orgId: org.id,
    url,
    name,
    config: { block: ['.restricted'], exclude: ['/excluded'], moveMs: 100, sampleRate: 1 },
  })
  const path = '/sites/' + site.id
  const api = <T = any>(suffix: string, body?: unknown, expected?: number) =>
    request<T>(path + suffix, body, expected)
  return { site, path, api, request, headers }
}
export type Admin = Awaited<ReturnType<typeof register>>
type Signal = { types: string[]; sessionId: string; at: number }
export async function connect(base: string, admin: Admin, siteId = admin.site.id, denied = false) {
  const url = base.replace(/^http/, 'ws') + '/api/ws?siteId=' + siteId
  const socket = new WebSocket(url, {
    origin: base,
    headers: { cookie: admin.headers.cookie },
    handshakeTimeout: 5000,
  })
  const signals: Signal[] = []
  cleanup.push(() => {
    if (socket.readyState === WebSocket.OPEN) socket.terminate()
  })
  socket.on('message', (data) => signals.push({ ...JSON.parse(data.toString()), at: Date.now() }))
  if (denied) {
    await assert.rejects(once(socket, 'open'), /403/)
  } else {
    await once(socket, 'open')
    socket.on('error', () => {})
  }
  return signals
}
