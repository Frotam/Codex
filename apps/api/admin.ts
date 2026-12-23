import express from 'express'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { authRoutes } from './auth'
import { atomic, prune } from './db'
import { ApiError, audit, label, defaults, registration, siteFields, siteFor } from './model'
import { sessionRoutes } from './sessions'
import { analytics } from './analytics'
import { extensions } from './extensions'

export function adminRoutes(db: DatabaseSync) {
  const router = express.Router()
  authRoutes(router, db)
  router.post('/orgs', (req, res) => {
    const { name } = z.object({ name: label }).parse(req.body)
    const id = randomUUID()
    atomic(db, () => {
      db.prepare('INSERT INTO orgs VALUES (?,?)').run(id, name)
      db.prepare('INSERT INTO memberships VALUES (?,?)').run(id, req.user.id)
      audit(db, req.user.id, 'org.create', id)
    })
    res.status(201).json({ id, name })
  })
  router.get('/audit', (req, res) => {
    const entries = db
      .prepare(
        `SELECT a.* FROM audit a WHERE (a.userId=? AND orgId IS NULL)
      OR orgId IN (SELECT orgId FROM memberships WHERE userId=?) ORDER BY id DESC LIMIT 200`,
      )
      .all(req.user.id, req.user.id)
    res.json({ entries })
  })
  router.post('/sites', (req, res) => {
    const fields = registration.parse(req.body)
    const { orgId, name, url } = fields
    if (!db.prepare('SELECT 1 FROM memberships WHERE orgId=? AND userId=?').get(orgId, req.user.id)) {
      throw new ApiError(404, 'Organisation not found')
    }
    const id = 'site_' + randomUUID().replaceAll('-', '')
    const origins = fields.origins ?? [new URL(url).origin]
    atomic(db, () => {
      db.prepare(
        `INSERT INTO sites(id,name,url,orgId,origins,config,settings,enabled,retentionDays)
        VALUES (?,?,?,?,?,?,?,?,?)`,
      ).run(
        id,
        name,
        url,
        orgId,
        JSON.stringify(origins),
        JSON.stringify({ ...defaults, ...fields.config }),
        JSON.stringify(fields.settings ?? {}),
        Number(fields.enabled ?? true),
        fields.retentionDays ?? 30,
      )
      audit(db, req.user.id, 'site.create', orgId, id)
    })
    res.status(201).json(siteFor(db, req.user.id, id))
  })

  // Mount every site endpoint under one membership guard, including extensions.
  const scoped = express.Router({ mergeParams: true })
  router.use(
    '/sites/:siteId',
    (req, _res, next) => {
      const site = siteFor(db, req.user.id, req.params.siteId)
      if (!site) return next(new ApiError(404, 'Site not found'))
      req.site = site
      next()
    },
    scoped,
  )
  scoped.get('/', (req, res) => {
    res.json(req.site)
  })
  scoped.patch('/', (req, res) => {
    const patch = siteFields.parse(req.body)
    const s = { ...req.site, ...patch }
    const config = { ...req.site.config, ...patch.config }
    if (patch.url && !patch.origins && new URL(req.site.url).origin !== new URL(patch.url).origin) {
      s.origins = [new URL(patch.url).origin]
    }
    atomic(db, () => {
      db.prepare(
        `UPDATE sites SET name=?,url=?,origins=?,config=?,settings=?,enabled=?,retentionDays=? WHERE id=? AND orgId=?`,
      ).run(
        s.name,
        s.url,
        JSON.stringify(s.origins),
        JSON.stringify(config),
        JSON.stringify(s.settings),
        Number(s.enabled),
        s.retentionDays,
        s.id,
        s.orgId,
      )
      audit(db, req.user.id, 'site.update', s.orgId, s.id)
    })
    if (s.retentionDays < req.site.retentionDays) prune(db)
    res.json(siteFor(db, req.user.id, s.id))
  })
  scoped.delete('/', (req, res) => {
    const { id, orgId } = req.site
    atomic(db, () => {
      audit(db, req.user.id, 'site.delete', orgId, id)
      db.prepare('DELETE FROM sites WHERE id=? AND orgId=?').run(id, orgId)
    })
    res.json({ ok: true })
  })
  sessionRoutes(scoped, db)
  analytics(scoped, db)
  extensions(scoped, db)
  return router
}
