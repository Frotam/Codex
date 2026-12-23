// One isolated, permissioned microbenchmark. No production DB, analytics or login is used.
import { createServer } from 'node:http'
import { gunzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { platform } from '../apps/api/app'
import { connect, listen, origin, register } from './local-browser'

const app = platform(':memory:')
const requests = { script: 0, configuration: 0, preflight: 0, batches: 0 }
app.server.prependListener('request', (req) => {
  if (req.url === '/sdk.js') requests.script++
  if (req.url?.startsWith('/public/config/')) requests.configuration++
  if (req.url === '/public/events') {
    if (req.method === 'POST') requests.batches++
    if (req.method === 'OPTIONS') requests.preflight++
  }
})
const api = origin(await listen(app.server))
const template = readFileSync(new URL('benchmark.html', import.meta.url), 'utf8')
let ready = false
const test = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Frame-Options', 'DENY')
  if (!ready || req.method !== 'GET' || req.headers.host !== new URL(address).host) {
    res.writeHead(403).end()
    return
  }
  if (req.url === '/') {
    res.setHeader('Content-Type', 'text/html;charset=utf-8')
    res.end(template.replace('SDK_URL', api + '/sdk.js').replace('SITE_ID', admin.site.id))
    return
  }
  if (req.url === '/result') {
    const db = app.db
    const frames = db.prepare('SELECT chunk FROM recordings ORDER BY cursor').all()
    const snapshot = frames
      .map((f) => JSON.parse(gunzipSync(f.chunk as Uint8Array).toString()))
      .find((f) => f.type === 2)
    const stats = db
      .prepare(
        "SELECT count(*) events, count(DISTINCT sessionId) sessions, count(*) FILTER(WHERE type='click') clicks, min(ts) FILTER(WHERE type='click') firstClick FROM events",
      )
      .get()!
    const signal = signals.find((s) => s.types.includes('click'))
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({
        requests,
        events: stats.events,
        clicks: stats.clicks,
        sessions: stats.sessions,
        frames: frames.length,
        snapshot: snapshot?.timestamp,
        clickToSignalMs: signal && stats.firstClick ? signal.at - Number(stats.firstClick) : null,
      }),
    )
    return
  }
  res.writeHead(404).end()
})
const address = origin(await listen(test))
const admin = await register(api, 'Local benchmark', address)
const signals = await connect(api, admin)
ready = true
console.log(
  'Open this one-use test in a foreground tab and choose Run benchmark. Press Control-C when finished.\n' +
    address,
)
