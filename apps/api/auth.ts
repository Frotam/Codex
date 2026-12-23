import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import type { RequestHandler, Router } from 'express'
import { ApiError, audit, credentials, workspace, type User } from './model'
import { atomic } from './db'

const derive = promisify(scrypt)
const age = 12 * 60 * 60 * 1000
const cookie = 'sidhant_admin'
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
export const tokenDigest = (header = '') =>
  digest(header.match(/(?:^|;\s*)sidhant_admin=([0-9a-f]{64})(?:;|$)/)?.[1] || '')

export function signedIn(db: DatabaseSync, tokenHash: string): User | undefined {
  return db
    .prepare(
      `SELECT users.id, users.name FROM users JOIN logins ON users.id=logins.userId
    WHERE digest=? AND expires>?`,
    )
    .get(tokenHash, Date.now()) as User | undefined
}

// Fixed windows. Use the socket address only, never client-supplied proxy headers.
export function throttle(max: number, key?: (site: any) => string): RequestHandler {
  const windows = new Map<string, number>()
  let reset = 0
  return (req, res, next) => {
    if (Date.now() >= reset) {
      reset = Date.now() + 60_000
      windows.clear()
    }
    const id = req.socket.remoteAddress + (key?.(req.body) || '')
    const n = (windows.get(id) || 0) + 1
    if (n > max) {
      res.set('Retry-After', String(Math.ceil((reset - Date.now()) / 1000)))
      return next(new ApiError(429, 'Too many requests. Try again shortly.'))
    }
    windows.set(id, n)
    next()
  }
}

export function authRoutes(router: Router, db: DatabaseSync) {
  const limit = throttle(30)
  for (const mode of ['register', 'login']) {
    router.post('/' + mode, limit, async (req, res) => {
      const { name, password } = credentials.parse(req.body)
      const row = db.prepare('SELECT * FROM users WHERE name=?').get(name)
      const [salt, hash] = row ? String(row.passwordHash).split(':') : [randomBytes(16).toString('hex'), '']
      const derived = (await derive(password, salt, 64)) as Buffer
      const token = randomBytes(32).toString('hex')
      const user = atomic(db, () => {
        let user: User
        if (mode === 'register') {
          user = { id: randomUUID(), name }
          const created = db
            .prepare('INSERT OR IGNORE INTO users VALUES (?,?,?)')
            .run(user.id, name, salt + ':' + derived.toString('hex'))
          if (!created.changes) throw new ApiError(409, 'That account name is already taken')
        } else {
          if (!row || !timingSafeEqual(derived, Buffer.from(hash, 'hex')))
            throw new ApiError(401, 'Incorrect account name or password')
          user = { id: String(row.id), name: String(row.name) }
        }
        db.prepare('DELETE FROM logins WHERE digest=?').run(tokenDigest(req.headers.cookie))
        db.prepare('INSERT INTO logins VALUES(?,?,?)').run(digest(token), user.id, Date.now() + age)
        audit(db, user.id, mode)
        return user
      })
      res.cookie(cookie, token, { httpOnly: true, sameSite: 'strict', path: '/api', maxAge: age })
      res.status(mode === 'register' ? 201 : 200).json(workspace(db, user))
    })
  }

  router.use((req, _res, next) => {
    const user = signedIn(db, tokenDigest(req.headers.cookie))
    if (!user) return next(new ApiError(401, 'Sign in to continue'))
    req.user = user
    next()
  })
  router.get('/me', (req, res) => {
    res.json(workspace(db, req.user))
  })
  router.post('/logout', (req, res) => {
    db.prepare('DELETE FROM logins WHERE digest=?').run(tokenDigest(req.headers.cookie))
    audit(db, req.user.id, 'logout')
    res.clearCookie(cookie, { path: '/api', sameSite: 'strict', httpOnly: true }).json({ ok: true })
  })
}
