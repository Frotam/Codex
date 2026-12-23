import { createServer, type IncomingMessage } from 'node:http'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import express, { type ErrorRequestHandler } from 'express'
import { WebSocketServer, WebSocket } from 'ws'
import { ZodError } from 'zod'
import { ApiError, siteFor } from './model'
import { openStore, prune } from './db'
import { signedIn, tokenDigest } from './auth'
import { adminRoutes } from './admin'
import { publicRoutes, type Broadcast } from './ingest'

function local(req: IncomingMessage) {
  const host = req.headers.host
  const port = req.socket.localPort === 80 ? '' : ':' + req.socket.localPort
  return host === '127.0.0.1' + port || host === 'localhost' + port
}

function adminOrigin(req: IncomingMessage) {
  return req.headers.origin === 'http://' + req.headers.host
}

export function platform(path: string, dist = resolve('dist')) {
  const db = openStore(path)
  const app = express()
  const server = createServer(app)
  const ws = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const subscribers = new Map<WebSocket, { siteId: string; tokenHash: string; userId: string }>()

  server.on('upgrade', (req, socket, head) => {
    const deny = () => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    if (!local(req) || !adminOrigin(req)) return deny()
    let url: URL
    try {
      url = new URL(req.url!, 'http://localhost')
    } catch {
      return deny()
    }
    const siteId = url.searchParams.get('siteId')
    const tokenHash = tokenDigest(req.headers.cookie)
    const user = signedIn(db, tokenHash)
    if (url.pathname !== '/api/ws' || !siteId || !user || !siteFor(db, user.id, siteId)) return deny()
    ws.handleUpgrade(req, socket, head, (client) => {
      subscribers.set(client, { siteId, userId: user.id, tokenHash })
      client.on('message', () => client.close(1008, 'Read only'))
      client.on('error', () => client.terminate())
      client.on('close', () => subscribers.delete(client))
    })
  })

  // Revalidate both membership and the expiring login before each signal.
  const broadcast: Broadcast = (siteId, msg) => {
    for (const [client, subscription] of subscribers) {
      if (siteId && subscription.siteId !== siteId) continue
      if (client.readyState !== WebSocket.OPEN) continue
      const { userId, tokenHash } = subscription
      if (signedIn(db, tokenHash)?.id !== userId || !siteFor(db, userId, subscription.siteId)) {
        client.close(1008, 'Access expired')
      } else if (siteId && client.bufferedAmount < 64 * 1024) client.send(JSON.stringify(msg))
      else if (!siteId) client.ping()
    }
  }
  const check = setInterval(() => broadcast('', { sessionId: '', types: [] }), 30000).unref()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    if (!local(req)) return next(new ApiError(403, 'Invalid host'))
    const port = req.socket.localPort
    const hosts = `http://127.0.0.1:${port} http://localhost:${port}`
    const csp =
      req.path === '/player.html'
        ? `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'self' about:; form-action 'none'; base-uri 'none'; frame-ancestors ${hosts}`
        : `default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src 'self'; frame-src 'self' ${hosts}; connect-src 'self' ws://${req.headers.host}`
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': csp,
    })
    next()
  })
  const publicApi = express.Router()
  publicRoutes(publicApi, db, express.json({ limit: '2mb', inflate: false }), broadcast)
  app.use('/public', publicApi)

  app.use(
    '/api',
    (req, _res, next) => {
      if (
        (req.headers.origin && !adminOrigin(req)) ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
      ) {
        return next(new ApiError(403, 'Cross-origin administration denied'))
      }
      next()
    },
    express.json({ limit: '256kb', inflate: false }),
    adminRoutes(db),
  )

  app.use(['/api', '/public'], (_req, _res, next) => next(new ApiError(404, 'Endpoint not found')))
  app.get('/sdk.js', (req, res, next) => {
    res.vary('Accept-Encoding')
    const compressed = !!req.acceptsEncodings('gzip') && existsSync(resolve(dist, 'sdk.js.gz'))
    if (compressed) res.set('Content-Encoding', 'gzip')
    res.type('application/javascript').set('Access-Control-Allow-Origin', '*')
    res.sendFile(resolve(dist, compressed ? 'sdk.js.gz' : 'sdk.js'), (err) => {
      if (err) next(err)
    })
  })
  app.use(express.static(dist, { index: 'index.html' }))
  app.get('/{*path}', (req, res, next) => {
    if (!req.accepts('html')) return next(new ApiError(404, 'File not found'))
    res.sendFile(resolve(dist, 'index.html'))
  })
  const errors: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error)
    if (error instanceof ZodError) {
      const issue = error.issues[0]
      res
        .status(400)
        .json({ error: 'Invalid ' + (issue.path.join('.') || 'request') + ' — ' + issue.message })
    } else if (error instanceof ApiError) res.status(error.status).json({ error: error.message })
    else if (error.status >= 400 && error.status < 500) {
      res.status(error.status).json({ error: error.status === 413 ? 'Request too large' : 'Invalid request' })
    } else {
      console.error('Internal request failure', error?.code ?? error?.name)
      res.status(500).json({ error: 'Internal request failure' })
    }
  }
  app.use(errors)
  prune(db)
  const retention = setInterval(() => prune(db), 3600000).unref()
  server.on('close', () => {
    clearInterval(check)
    clearInterval(retention)
    ws.close()
    db.close()
  })
  return {
    app,
    server,
    db,
    close() {
      for (const client of subscribers.keys()) client.terminate()
      server.close()
    },
  }
}
