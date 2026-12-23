import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

export const label = z.string().trim().min(1).max(100)
export const credentials = z.object({
  name: label.min(2).max(64),
  password: z.string().min(8).max(128),
})
const webUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    try {
      const u = new URL(value)
      return ['http:', 'https:'].includes(u.protocol) && !u.password && !u.username && !u.hash && !u.search
    } catch {
      return false
    }
  }, 'Use an HTTP(S) address without credentials, query or fragment')

const config = z.object({
  sampleRate: z.number().min(0).max(1),
  timeoutMinutes: z.number().int().min(1).max(1440),
  moveMs: z.number().int().min(50).max(60000),
  block: z.array(z.string().trim().min(1).max(256)).max(64),
  exclude: z.array(z.string().trim().startsWith('/').max(512)).max(64),
  maskText: z.boolean(),
})
export const defaults: z.infer<typeof config> = {
  sampleRate: 1,
  timeoutMinutes: 30,
  moveMs: 200,
  block: [],
  exclude: [],
  maskText: false,
}

export const siteFields = z
  .object({
    name: label,
    url: webUrl,
    origins: z
      .array(webUrl.transform((v) => new URL(v).origin))
      .min(1)
      .max(32),
    enabled: z.boolean(),
    config: config.partial().strict(),
    settings: z
      .object({
        closed: z.array(z.string().max(128)).optional(),
        rules: z.record(z.string(), z.number()).optional(),
        funnel: z.array(z.string().startsWith('/').max(512)).max(100).optional(),
      })
      .catchall(z.json()),
    retentionDays: z.number().int().min(1).max(3650),
  })
  .partial()
  .strict()
export const registration = siteFields
  .required({ name: true, url: true })
  .extend({ orgId: z.string().max(100) })

export interface Site {
  id: string
  orgId: string
  name: string
  url: string
  origins: string[]
  enabled: boolean
  config: typeof defaults
  retentionDays: number
  settings: Record<string, unknown>
  lastEvent: number | null
}

export type User = { id: string; name: string }

declare global {
  namespace Express {
    interface Request {
      user: User
      site: Site
    }
  }
}

export function parseSite(row: Record<string, unknown>): Site {
  return {
    ...(row as unknown as Site),
    config: JSON.parse(String(row.config)),
    settings: JSON.parse(String(row.settings)),
    origins: JSON.parse(String(row.origins)),
    enabled: Boolean(row.enabled),
  }
}

export function siteFor(db: DatabaseSync, userId: string, siteId: string): Site | undefined {
  const row = db
    .prepare(
      `SELECT s.* FROM sites s JOIN memberships m ON s.orgId=m.orgId
    WHERE m.userId=? AND s.id=?`,
    )
    .get(userId, siteId)
  return row ? parseSite(row) : undefined
}

export function audit(db: DatabaseSync, userId: string, action: string, orgId?: string, siteId?: string) {
  db.prepare('INSERT INTO audit(ts,action,userId,orgId,siteId) VALUES(?,?,?,?,?)').run(
    Date.now(),
    action,
    userId,
    orgId ?? null,
    siteId ?? null,
  )
}

export function workspace(db: DatabaseSync, user: User) {
  const orgs = db
    .prepare('SELECT o.* FROM orgs o JOIN memberships m ON m.orgId=o.id WHERE m.userId=? ORDER BY o.rowid')
    .all(user.id)
  const sites = db
    .prepare(
      'SELECT s.* FROM sites s JOIN memberships m ON m.orgId=s.orgId WHERE m.userId=? ORDER BY s.rowid',
    )
    .all(user.id)
  return { user, orgs, sites: sites.map(parseSite) }
}
