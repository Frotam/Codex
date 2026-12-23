import { onCLS, onFCP, onINP, onLCP, onTTFB } from 'web-vitals'
import { safePath, safeText } from './privacy'
import type { EventData } from './transport'

type Emit = (type: string, data: EventData) => void
type Report = (name: string, value: number) => void
const attempt = (fn: () => void) => {
  try {
    fn()
  } catch {
    /* Optional browser capability. */
  }
}
let observedVitals = false
let reportVital: Report | undefined

function timings(base: string, report: Report) {
  // web-vitals observers are document-wide. Register them once and disable
  // reporting on pause instead of accumulating observers on every resume.
  reportVital = report
  if (!observedVitals && typeof PerformanceObserver !== 'undefined') {
    observedVitals = true
    for (const watch of [onTTFB, onLCP, onFCP, onCLS, onINP])
      attempt(() =>
        watch((metric) => {
          attempt(() => reportVital?.(metric.name, metric.value))
        }),
      )
  }

  let pending = 0
  function onLoad() {
    pending = window.setTimeout(() => {
      attempt(() => {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
        if (nav && nav.domContentLoadedEventEnd > 0) report('DOMContentLoaded', nav.domContentLoadedEventEnd)
        if (nav && nav.loadEventEnd > 0) report('Load', nav.loadEventEnd)
        const resources = performance
          .getEntriesByType('resource')
          .filter((r) => !r.name.startsWith(base + '/') && r.duration > 0)
        if (resources.length)
          report('Resource', resources.reduce((total, r) => total + r.duration, 0) / resources.length)
      })
    }, 0)
  }
  if (document.readyState === 'complete') onLoad()
  else window.addEventListener('load', onLoad, { once: true })
  return () => {
    reportVital = undefined
    window.clearTimeout(pending)
    window.removeEventListener('load', onLoad)
  }
}

// Never inspect request headers, request bodies, response bodies, rejection
// objects, cookies or storage. Retain only the pathname and a status class.
export function technical(base: string, emit: Emit, mask: () => boolean, exclude: (path: string) => boolean) {
  let active = true
  const mayRecord = () => active && !exclude(location.pathname)
  const resourcePath = (value: unknown) => {
    try {
      if (!mayRecord()) return
      const raw =
        typeof value === 'string'
          ? value
          : value instanceof URL
            ? value.href
            : value instanceof Request
              ? value.url
              : ''
      if (!raw) return
      const url = new URL(raw, location.href)
      if (!['http:', 'https:'].includes(url.protocol) || url.origin === base || exclude(url.pathname)) return
      return safePath(url.pathname)
    } catch {
      return
    }
  }
  const network = (path: string | undefined, status: number) =>
    attempt(() => {
      if (!path || !mayRecord() || (status > 0 && status < 400)) return
      emit('network_error', {
        path,
        status,
        message: status ? 'HTTP ' + status : 'Network request failed',
      })
    })
  function error(kind: string, message: unknown, stack: unknown) {
    if (!mayRecord()) return
    const clean = !mask() && typeof message === 'string' ? safeText(message.slice(0, 1024), 320) : ''
    const data: EventData = { message: clean ? kind + ': ' + clean : kind }
    if (!mask() && typeof stack === 'string') {
      // Only URL/line/column locations, never arguments or source.
      const frames = stack
        .split('\n')
        .slice(1, 9)
        .flatMap((line) => {
          const m = /(https?:\/\/[^\s()]+):(\d+):(\d+)/.exec(line)
          const path = m && resourcePath(m[1])
          return path && m ? [path + ':' + m[2] + ':' + m[3]] : []
        })
      if (frames.length) data.stack = frames.join('\n')
    }
    emit('js_error', data)
  }
  function runtime(e: ErrorEvent) {
    attempt(() => {
      if (e.message) error('JavaScript', e.message, e.error instanceof Error ? e.error.stack : '')
    })
  }
  function rejected(e: PromiseRejectionEvent) {
    attempt(() => {
      const reason = e.reason instanceof Error ? e.reason : undefined
      error('Unhandled rejection', reason?.message, reason?.stack)
    })
  }
  window.addEventListener('error', runtime)
  window.addEventListener('unhandledrejection', rejected)

  const original = window.fetch
  function observed(this: Window, ...args: Parameters<typeof fetch>) {
    const result = original.apply(this, args)
    const path = resourcePath(args[0])
    if (!path) return result
    return result.then(
      (response) => {
        attempt(() => {
          if (response.status >= 400) network(path, response.status)
        })
        return response
      },
      (reason) => {
        attempt(() => {
          if (reason?.name !== 'AbortError') network(path, 0)
        })
        throw reason
      },
    )
  }
  attempt(() => {
    window.fetch = observed
  })

  const open = XMLHttpRequest.prototype.open
  const previous = new WeakMap<XMLHttpRequest, () => void>()
  function observedOpen(this: XMLHttpRequest, ...args: Parameters<typeof open>) {
    // Preserve the original arguments, including optional async mode.
    open.apply(this, args)
    attempt(() => {
      previous.get(this)?.()
      const path = resourcePath(args[1])
      if (!path) return
      const complete = () => {
        if (this.status >= 400) network(path, this.status)
      }
      const failed = () => network(path, 0)
      const clear = () => {
        this.removeEventListener('load', complete)
        this.removeEventListener('error', failed)
        this.removeEventListener('timeout', failed)
        this.removeEventListener('loadend', clear)
        previous.delete(this)
      }
      previous.set(this, clear)
      this.addEventListener('load', complete)
      this.addEventListener('error', failed)
      this.addEventListener('timeout', failed)
      this.addEventListener('loadend', clear)
    })
  }
  attempt(() => {
    XMLHttpRequest.prototype.open = observedOpen as typeof open
  })
  const page = location.pathname
  const endMetrics = timings(base, (name, value) => {
    if (active && page === location.pathname && !exclude(page) && Number.isFinite(value) && value >= 0) {
      emit('metric', { name, value: Math.round(value * 10000) / 10000 })
    }
  })
  return () => {
    active = false
    window.removeEventListener('error', runtime)
    window.removeEventListener('unhandledrejection', rejected)
    attempt(() => {
      if (window.fetch === observed) window.fetch = original
    })
    attempt(() => {
      if (XMLHttpRequest.prototype.open === observedOpen) XMLHttpRequest.prototype.open = open
    })
    endMetrics()
  }
}
