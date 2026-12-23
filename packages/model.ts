export type Org = { id: string; name: string }
export type Config = {
  sampleRate: number
  timeoutMinutes: number
  moveMs: number
  block: string[]
  exclude: string[]
  maskText: boolean
}
export type Site = Org & {
  orgId: string
  url: string
  origins: string[]
  enabled: boolean
  config: Config
  retentionDays: number
  lastEvent: number | null
  settings: { funnel?: string[]; rules?: Record<string, number>; closed?: string[] }
}
export type Workspace = { user: Org; orgs: Org[]; sites: Site[] }
export type Visit = {
  id: string
  visitorId: string
  browser: string
  device: string
  start: number
  last: number
  received: number
  lastActivity: number
  activeMs: number
  pages: number
  clicks: number
  scrolls: number
  errors: number
  entry: string
  route: string
  status: 'active' | 'idle' | 'disconnected' | 'ended'
}
export type Hit = {
  id: string
  v: 1
  sessionId: string
  seq: number
  ts: number
  received: number
  type: string
  route: string
  w: number
  h: number
  data: Record<string, any>
}
export type Summary = { sessions: Visit[]; events: Hit[]; truncated: boolean }
export type Detail = { session: Visit; events: Hit[] }
