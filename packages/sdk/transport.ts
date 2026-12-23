export type EventData = Record<string, unknown>
export interface WireEvent {
  id: string
  v: 1
  seq: number
  ts: number
  type: string
  route: string
  w: number
  h: number
  data: EventData
}
export interface Context {
  siteId: string
  sessionId: string
  visitorId: string
  browser: string
  device: string
  sdkVersion: string
}
type Pending = { context: Context; body: string; bytes: number }

const BATCH_BYTES = 2_000_000
const MAX_BYTES = 4_000_000
const MAX_EVENTS = 300
const MAX_ATTEMPTS = 6

// Only serialized, scrubbed events enter this memory-only queue. Retries keep
// original IDs so a lost ACK cannot count an interaction twice.
export class Transport {
  private queue: Pending[] = []
  private bytes = 0
  private attempts = 0
  private timer = 0
  private controller?: AbortController
  private gap = false
  private stopped = false
  private retryAfter = 0
  private readonly encoder = new TextEncoder()
  constructor(
    private url: string,
    private request: typeof fetch,
    private onDisabled: () => void,
    private onGap: () => void,
  ) {}

  enqueue(context: Context, event: WireEvent) {
    if (this.stopped) return
    let body: string
    try {
      body = JSON.stringify(event)
    } catch {
      return
    }
    const bytes = this.encoder.encode(body).length + 1
    // A snapshot that can never fit should not trigger recursive snapshots.
    if (bytes > BATCH_BYTES) return
    if (this.bytes + bytes > MAX_BYTES || this.queue.length >= MAX_EVENTS) {
      this.gap = true
      return
    }
    this.queue.push({ context, body, bytes })
    this.bytes += bytes
    this.schedule()
  }

  private schedule() {
    if (this.timer || this.stopped || this.controller || !this.queue.length) return
    const delay = Math.max(this.retryAfter - Date.now(), this.queue.length > 40 ? 40 : 900)
    this.timer = window.setTimeout(() => {
      this.timer = 0
      void this.flush()
    }, delay)
  }

  async flush(leaving = false) {
    if (this.controller || this.stopped || !this.queue.length || this.retryAfter > Date.now()) return
    window.clearTimeout(this.timer)
    this.timer = 0
    const context = this.queue[0].context
    let size = 0
    const events: string[] = []
    for (const item of this.queue) {
      if (events.length === 100 || item.context !== context || size + item.bytes > BATCH_BYTES) break
      events.push(item.body)
      size += item.bytes
    }
    const body = JSON.stringify(context).slice(0, -1) + ',"events":[' + events.join(',') + ']}'
    const controller = (this.controller = new AbortController())
    const timer = window.setTimeout(() => controller.abort(), 8_000)
    let retry = true
    try {
      const response = await this.request(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: controller.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        keepalive: leaving && size < 60_000,
        redirect: 'error',
      })
      if ([403, 404, 410].includes(response.status)) {
        if (!this.stopped) this.onDisabled()
        return
      }
      retry = !response.ok && (response.status >= 500 || [408, 429].includes(response.status))
    } catch {
      /* Temporary offline or CORS failure. */
    } finally {
      window.clearTimeout(timer)
      this.controller = undefined
    }
    if (this.stopped) return
    if (retry && ++this.attempts < MAX_ATTEMPTS) {
      this.retryAfter = Date.now() + Math.min(30_000, 1_000 * 2 ** (this.attempts - 1))
    } else {
      this.queue.splice(0, events.length)
      this.bytes -= size
      this.attempts = 0
      this.retryAfter = 0
      if (retry) this.gap = true
      else if (this.gap && this.bytes < MAX_BYTES / 2 && this.queue.length < MAX_EVENTS / 2) {
        this.gap = false
        try {
          this.onGap()
        } catch {
          /* Recording can continue without a checkpoint. */
        }
      }
    }
    this.schedule()
  }

  discard() {
    this.stopped = true
    this.controller?.abort()
    window.clearTimeout(this.timer)
    this.queue = []
    this.bytes = 0
  }
}
