import { safePath, safeText } from './privacy'
import { blockSelector, fingerprint, privateNode } from './elements'
import { Transport, type Context, type EventData } from './transport'
import { capture, type Capture } from './recording'
import { technical } from './technical'

type Config = {
  sampleRate: number
  timeoutMinutes: number
  moveMs: number
  block: string[]
  exclude: string[]
  maskText: boolean
}
type Session = { id: string; seq: number; active: number }
type Cleanup = () => void
type Sdk = {
  start: Cleanup
  pause: Cleanup
  resume: Cleanup
  stop: Cleanup
  identify: (opaqueId: string) => void
  track: (eventName: string) => void
}
declare global {
  interface Window {
    Sidhant?: Sdk
  }
}

const VERSION = '1.0.0'
const uuid = () => crypto.randomUUID()
const read = (kind: 'sessionStorage' | 'localStorage', key: string) => {
  try {
    return window[kind].getItem(key)
  } catch {
    return null
  }
}
const write = (kind: 'sessionStorage' | 'localStorage', key: string, value?: string) => {
  try {
    if (value == null) window[kind].removeItem(key)
    else window[kind].setItem(key, value)
  } catch {
    /* Memory only. */
  }
}
const safe =
  <T extends any[]>(fn: (...args: T) => void) =>
  (...args: T) => {
    try {
      fn(...args)
    } catch {
      /* Never stop the host app. */
    }
  }
const browser = () =>
  /Edg/.test(navigator.userAgent)
    ? 'Edge'
    : /Firefox|FxiOS/.test(navigator.userAgent)
      ? 'Firefox'
      : /Chrome|CriOS/.test(navigator.userAgent)
        ? 'Chrome'
        : /Safari/.test(navigator.userAgent)
          ? 'Safari'
          : 'Other'
const device = () =>
  /iPad|Tablet|Android(?!.*Mobile)/i.test(navigator.userAgent)
    ? 'Tablet'
    : /Mobile|iPhone/i.test(navigator.userAgent)
      ? 'Mobile'
      : 'Desktop'
function dimensions() {
  const docW = Math.max(innerWidth, document.documentElement.scrollWidth, 1)
  const docH = Math.max(innerHeight, document.documentElement.scrollHeight, 1)
  return {
    docW,
    docH,
    depth: Math.max(0, Math.min(100, Math.round((100 * (scrollY + innerHeight)) / docH))),
  }
}

function install(siteId: string, base: string, consent: boolean) {
  const key = 'sidhant:v1:' + siteId
  const request = window.fetch.bind(window)
  let generation = 0,
    running = false,
    suspendDom = false
  let controller: AbortController | undefined,
    retry = 0
  let session: Session | undefined, context: Context | undefined, transport: Transport | undefined
  let recording: Capture | undefined, release: Cleanup | undefined
  const cleanups: Cleanup[] = []
  let visitorId = '',
    config: Config,
    blocked = '',
    path = ''
  function save() {
    if (session) write('sessionStorage', key, JSON.stringify(session))
  }
  function stopRecorder() {
    const r = recording
    recording = undefined
    if (r) safe(r.stop)()
  }
  function teardown() {
    running = false
    generation++
    controller?.abort()
    window.clearTimeout(retry)
    stopRecorder()
    transport?.discard()
    transport = undefined
    for (const cleanup of cleanups.splice(0)) safe(cleanup)()
    save()
    release?.()
    release = undefined
    session = undefined
    context = undefined
    path = ''
  }
  function stop() {
    teardown()
    write('sessionStorage', key)
    write('localStorage', key)
    visitorId = ''
  }
  function excluded(pathname = location.pathname) {
    let decoded: string
    try {
      decoded = decodeURIComponent(pathname)
    } catch {
      return true
    }
    return config.exclude.some((prefix) => pathname.startsWith(prefix) || decoded.startsWith(prefix))
  }

  // A tab may inherit sessionStorage from its opener. Only one document may
  // resume a given session. A clone immediately starts its own timeline.
  async function reserve(id: string, ticket: number) {
    if (!navigator.locks)
      return (
        !window.opener ||
        performance
          .getEntriesByType('navigation')
          .some((n) => (n as PerformanceNavigationTiming).type === 'reload')
      )
    return new Promise<boolean>((resolve) => {
      navigator.locks
        .request(key + ':' + id, { ifAvailable: true }, (lock) => {
          if (!lock || generation !== ticket) {
            resolve(false)
            return
          }
          return new Promise<void>((done) => {
            release = done
            resolve(true)
          })
        })
        .catch(() => resolve(false))
    })
  }

  function emit(type: string, data: EventData = {}) {
    if (!running || !session || !context || !transport || excluded() || path !== location.pathname) return
    const ts = Date.now()
    if (type !== 'end' && ts - session.active >= config.timeoutMinutes * 60_000) return
    transport.enqueue(context, {
      v: 1,
      id: uuid(),
      seq: ++session.seq,
      ts,
      type,
      route: safePath(path),
      w: innerWidth,
      h: innerHeight,
      data,
    })
  }
  function startRecorder() {
    if (
      !suspendDom &&
      !recording &&
      running &&
      session &&
      // A UUID provides stable sampling across pages, including config updates.
      parseInt(session.id.slice(0, 8), 16) / 0x100000000 < config.sampleRate &&
      !excluded() &&
      document.readyState !== 'loading'
    ) {
      recording = capture(blocked, config.maskText, config.moveMs, (data) => emit('record', data))
    }
  }
  function connect(previous?: Session) {
    if (!running || excluded()) return
    session = previous ?? {
      id: uuid(),
      seq: 0,
      active: Date.now(),
    }
    if (!previous) void reserve(session.id, generation)
    session.active = Date.now()
    context = {
      siteId,
      visitorId,
      sessionId: session.id,
      browser: browser(),
      device: device(),
      sdkVersion: VERSION,
    }
    path = location.pathname
    if (!previous) emit('start', dimensions())
    emit('page', dimensions())
    save()
    startRecorder()
  }
  function expire() {
    if (!session) return
    emit('end')
    stopRecorder()
    session = undefined
    context = undefined
    release?.()
    release = undefined
    write('sessionStorage', key)
    void transport?.flush()
  }
  function activity() {
    if (!running || excluded()) return false
    if (session && Date.now() - session.active >= config.timeoutMinutes * 60_000) expire()
    if (!session) connect()
    if (!session) return false
    session.active = Date.now()
    return true
  }
  function routeChanged() {
    if (path === location.pathname) return
    path = location.pathname
    if (excluded()) {
      // SPA navigation can keep a private screen mounted after the URL changes.
      // Re-arm DOM capture only on a fresh load or explicit pause/resume.
      suspendDom = true
      stopRecorder()
      return
    }
    const current = session
    if (!activity() || current !== session) return
    emit('route', dimensions())
    save()
  }
  function listen(obj: EventTarget, event: string, fn: (e: any) => void) {
    const handler = safe(fn)
    obj.addEventListener(event, handler, { capture: true, passive: true })
    cleanups.push(() => obj.removeEventListener(event, handler, true))
  }
  function observe() {
    for (const method of ['pushState', 'replaceState'] as const) {
      const original = history[method]
      function observed(this: History, ...args: Parameters<History['pushState']>) {
        const result = original.apply(this, args)
        safe(routeChanged)()
        return result
      }
      try {
        history[method] = observed
        cleanups.push(() => {
          if (history[method] === observed) history[method] = original
        })
      } catch {
        /* Heartbeat also checks the current path. */
      }
    }
    listen(window, 'popstate', routeChanged)
    listen(window, 'hashchange', routeChanged)
    listen(document, 'DOMContentLoaded', startRecorder)
    const elementOf = (el: Element) =>
      fingerprint(el, blocked, config.maskText, (n) => recording?.id(n) ?? -1)
    for (const type of ['click', 'focus', 'blur', 'change', 'submit']) {
      listen(document, type, (event: MouseEvent) => {
        const el = event.composedPath()[0] ?? event.target
        if (!(el instanceof Element) || privateNode(el, blocked) || !activity()) return
        const element = elementOf(el)
        if (!element) return
        if (type === 'click')
          emit(type, {
            element,
            x: Math.round(event.pageX),
            y: Math.round(event.pageY),
            ...dimensions(),
          })
        else if (type === 'change' || type === 'submit') emit('form', { action: type, element })
        else emit(type, { element })
      })
    }
    let moved = 0,
      scrolled = 0
    listen(document, 'pointermove', (event: PointerEvent) => {
      const now = Date.now()
      if (now - moved < config.moveMs) return
      moved = now
      if (privateNode(event.target as Node, blocked) || !activity()) return
      emit('move', {
        x: Math.round(event.pageX),
        y: Math.round(event.pageY),
        ...dimensions(),
      })
    })
    let scrollTimer = 0
    const scroll = safe(() => {
      if (!activity()) return
      scrolled = Date.now()
      emit('scroll', {
        x: Math.round(scrollX),
        y: Math.round(scrollY),
        ...dimensions(),
      })
    })
    listen(document, 'scroll', (event: Event) => {
      if (event.target !== document) return
      window.clearTimeout(scrollTimer)
      const wait = 150 - (Date.now() - scrolled)
      if (wait <= 0) scroll()
      else scrollTimer = window.setTimeout(scroll, wait)
    })
    cleanups.push(() => window.clearTimeout(scrollTimer))
    listen(document, 'visibilitychange', () => {
      emit('visibility', { state: document.visibilityState })
      save()
      if (document.hidden) void transport?.flush(true)
    })
    listen(window, 'pagehide', (e: PageTransitionEvent) => {
      save()
      stopRecorder()
      release?.()
      release = undefined
      void transport?.flush(true)
      if (e.persisted) running = false
    })
    listen(window, 'pageshow', (e: PageTransitionEvent) => {
      if (e.persisted) {
        // A later page owns the storage checkpoint now.
        session = undefined
        teardown()
        start()
      }
    })
    const timer = window.setInterval(
      safe(() => {
        routeChanged()
        if (!session) return
        if (Date.now() - session.active >= config.timeoutMinutes * 60_000) expire()
        else {
          emit('heartbeat', dimensions())
          save()
        }
      }),
      10_000,
    )
    cleanups.push(() => window.clearInterval(timer))
    const ticket = generation
    cleanups.push(
      technical(
        base,
        (type, data) => {
          if (generation === ticket) emit(type, data)
        },
        () => config.maskText,
        excluded,
      ),
    )
  }

  async function init(ticket: number, attempt = 0) {
    const abort = (controller = new AbortController())
    const timeout = window.setTimeout(() => abort.abort(), 7_000)
    try {
      const response = await request(base + '/public/config/' + encodeURIComponent(siteId), {
        signal: abort.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        redirect: 'error',
      })
      if (ticket !== generation) return
      if (!response.ok) {
        if (response.status >= 500 || response.status === 429) throw Error()
        return teardown()
      }
      const project = await response.json()
      if (ticket !== generation) return
      if (!project.enabled) return teardown()
      config = project.config
      blocked = blockSelector(config.block)
      suspendDom = excluded()
    } catch {
      if (ticket === generation && attempt < 5)
        retry = window.setTimeout(() => void init(ticket, attempt + 1), 1000 * 2 ** attempt)
      else if (ticket === generation) teardown()
      return
    } finally {
      window.clearTimeout(timeout)
    }
    try {
      visitorId = read('localStorage', key) || visitorId || uuid()
      if (!/^[\da-f-]{36}$/i.test(visitorId)) visitorId = uuid()
      write('localStorage', key, visitorId)
      let old: Session | undefined
      try {
        old = JSON.parse(read('sessionStorage', key) ?? 'null')
      } catch {
        /* Discard invalid checkpoints. */
      }
      if (
        old &&
        (!/^[\da-f-]{36}$/i.test(old.id) ||
          !Number.isSafeInteger(old.seq) ||
          !(old.active <= Date.now() && Date.now() - old.active < config.timeoutMinutes * 60_000) ||
          excluded() ||
          !(await reserve(old.id, ticket)))
      )
        old = undefined
      if (ticket !== generation) return
      transport = new Transport(base + '/public/events', request, teardown, () => recording?.checkpoint())
      observe()
      connect(old)
    } catch {
      if (ticket === generation) teardown()
    }
  }

  function start() {
    if (running) return
    running = true
    void init(++generation)
  }
  window.Sidhant = {
    start,
    pause: teardown,
    resume: start,
    stop,
    track: safe((name: string) => {
      if (running && session && typeof name === 'string' && /^[a-z][\w. -]{0,63}$/i.test(name))
        emit('custom', { name: safeText(name, 64) })
    }),
    identify: safe((opaque: string) => {
      if (!running || !session || typeof opaque !== 'string' || !opaque || opaque.length > 256) return
      const current = session
      void crypto.subtle
        .digest('SHA-256', new TextEncoder().encode(siteId + ':' + opaque))
        .then((bytes) => {
          if (current === session)
            emit('custom', {
              name: 'identify',
              userId: Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join(
                '',
              ),
            })
        })
        .catch(() => {})
    }),
  }
  if (consent) start()
  window.dispatchEvent(new Event('sidhant:ready'))
}

safe(() => {
  const script = document.currentScript as HTMLScriptElement | null
  const siteId = script?.dataset.siteId
  if (script?.src && siteId && !window.Sidhant && typeof crypto.randomUUID === 'function') {
    install(siteId, new URL(script.src).origin, script.dataset.consent === 'granted')
  }
})()
