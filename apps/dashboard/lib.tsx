import React, { useState, useEffect } from 'react'
import {
  Activity,
  ChevronRight,
  Globe2,
  Laptop,
  Smartphone,
  Tablet,
  X,
  Play,
  Copy,
  Check,
} from 'lucide-react'
import type { Site, Visit, Summary, Hit } from '../../packages/model'
export type View = {
  site: Site
  summary: Summary
  go: (page: string) => void
  replay: (id: string, ts?: number, live?: boolean) => void
  save: (changes: Partial<Site>) => Promise<void>
  connected: boolean
  revision: number
  range: number
}
export async function api<T = any>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    cache: 'no-store',
    ...(data !== undefined
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
      : {}),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (response.status === 401 && path.startsWith('/sites')) window.dispatchEvent(new Event('logout'))
    throw new Error(body.error || 'Request failed (' + response.status + ')')
  }
  return body
}
export function useClock(period = 3000) {
  const [t, set] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => set(Date.now()), period)
    return () => clearInterval(timer)
  }, [period])
  return t
}
export const n = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 1 })
export const dur = (ms: number) => {
  const sec = Math.floor(Math.max(0, ms) / 1000)
  return (
    (sec >= 3600 ? Math.floor(sec / 3600) + 'h ' : '') +
    (sec >= 60 ? Math.floor((sec % 3600) / 60) + 'm ' : '') +
    (sec % 60) +
    's'
  )
}
export const date = (t: number) =>
  new Date(t).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
export const time = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour12: false })
export const ago = (t?: number | null) =>
  !t ? 'Never' : Date.now() - t < 5000 ? 'Just now' : dur(Date.now() - t).split(' ')[0] + ' ago'
export const short = (id: string) => id.slice(0, 8)
export const device = (v: string) => (v === 'Mobile' ? Smartphone : v === 'Tablet' ? Tablet : Laptop)
export function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 36 36" width="32" aria-hidden>
        <defs>
          <linearGradient id="mark" x1="0" x2="1" y1="0" y2="1">
            <stop stopColor="#7ee1ff" />
            <stop offset=".55" stopColor="#438fff" />
            <stop offset="1" stopColor="#4660f8" />
          </linearGradient>
        </defs>
        <g fill="url(#mark)">
          <path d="M10 3h24L28 11H4zM8 14h19l-6 8H2zM9 25h23l-6 8H3z" />
        </g>
      </svg>
      <strong>
        Sidhant<span>.com</span>
      </strong>
    </div>
  )
}
export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <Activity size={23} />
      <strong>{title}</strong>
      {children && <div>{children}</div>}
    </div>
  )
}
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: React.ReactNode
  wide?: boolean
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [close])
  return (
    <div
      className="backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div role="dialog" aria-label={title} className={'panel modal ' + (wide ? 'wide' : '')}>
        <header>
          <h2>{title}</h2>
          <button aria-label="Close" className="icon" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </div>
  )
}
export function CopyButton({ text }: { text: string }) {
  const [copied, set] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          set(true)
          setTimeout(() => set(false), 1600)
        } catch {
          window.prompt('Copy this text', text)
        }
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}
export function Install({ site }: { site: Site }) {
  const snippet =
    '<script async crossorigin="anonymous" referrerpolicy="no-referrer" src="' +
    location.origin +
    '/sdk.js" data-site-id="' +
    site.id +
    '"></script>'
  return (
    <div className="stack">
      <div className="row spread">
        <h3>Install the SDK</h3>
        <CopyButton text={snippet} />
      </div>
      <code className="block">{snippet}</code>
      <p>
        Paste once in your site’s head. After permission, call <code>window.Sidhant.start()</code> when the
        SDK is ready. Use the <code>sidhant:ready</code> event for async loading.
      </p>
      <details className="integration">
        <summary>Consent example</summary>
        <p>
          Call this function when your own consent setting changes. Check your visitor’s preference again
          after every page load.
        </p>
        <code className="block">{`let allowed = false
function setRecordingConsent(value) {
  allowed = value === true
  if (!window.Sidhant) return
  if (allowed) window.Sidhant.start()
  else window.Sidhant.stop()
}
window.addEventListener('sidhant:ready', () => {
  if (allowed) window.Sidhant.start()
})`}</code>
      </details>
      <div className="row">
        <span className={'dot ' + (site.enabled && site.lastEvent ? 'ok' : '')} />
        {!site.enabled
          ? 'Tracking disabled'
          : site.lastEvent
            ? 'Last event ' + ago(site.lastEvent)
            : 'Waiting for the first event'}
      </div>
      {fixture(site) && (
        <a className="button primary" target="_blank" rel="noreferrer" href={fixture(site)}>
          <Globe2 />
          Open sample site <ChevronRight />
        </a>
      )}
    </div>
  )
}
export function fixture(site: Site) {
  return /^http:\/\/localhost:(3100|3001)\/?$/.test(site.url) && site.name.endsWith(' · Sample')
    ? site.url.replace(/\/$/, '') + '/?site=' + encodeURIComponent(site.id)
    : undefined
}
export function Avatar({ id }: { id: string }) {
  let hash = 177
  for (const c of id) hash = (hash * 31 + c.charCodeAt(0)) >>> 0
  return (
    <svg viewBox="0 0 7 7" className="avatar" style={{ color: 'hsl(' + (hash % 360) + ',77%,72%)' }}>
      {Array.from({ length: 25 }, (_, i) => {
        const x = i % 5,
          y = Math.floor(i / 5)
        return hash & (1 << (y * 3 + Math.min(4 - x, x))) ? (
          <rect key={i} x={1 + x} y={1 + y} width="1" height="1" fill="currentColor" />
        ) : null
      })}
    </svg>
  )
}
export function SessionsTable({
  rows,
  replay,
  compact = false,
}: {
  rows: Visit[]
  replay: View['replay']
  compact?: boolean
}) {
  if (!rows.length)
    return <Empty title="No sessions in this view">Try a wider time range or check SDK installation.</Empty>
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>{compact ? 'Visitor' : 'Visitor / session'}</th>
            <th>Last page</th>
            <th>Device</th>
            <th>Duration</th>
            {!compact && (
              <>
                <th>Activity</th>
                <th>Clicks</th>
                <th>Errors</th>
                <th>Status</th>
              </>
            )}
            <th>{compact ? 'Last seen' : 'Started'}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => {
            const Icon = device(s.device)
            return (
              <tr key={s.id} onClick={() => replay(s.id)}>
                <td>
                  <div className="row mono">
                    <Avatar id={s.visitorId} />
                    <span title={s.visitorId}>{short(s.visitorId)}</span>
                    {!compact && (
                      <span title={s.id} className="muted">
                        / {short(s.id)}
                      </span>
                    )}
                  </div>
                </td>
                <td title={s.route} className="limit">
                  {s.route}
                </td>
                <td>
                  <div className="row">
                    <Icon size={15} />
                    {compact ? s.browser : s.browser + ' · ' + s.device}
                  </div>
                </td>
                <td>{dur(s.last - s.start)}</td>
                {!compact && (
                  <>
                    <td>{ago(s.lastActivity)}</td>
                    <td>{s.clicks}</td>
                    <td className={s.errors ? 'red' : ''}>{s.errors}</td>
                    <td>
                      <span className={'status ' + s.status}>{s.status}</span>
                    </td>
                  </>
                )}
                <td>{compact ? ago(s.last) : date(s.start)}</td>
                <td>
                  <button className="icon play" aria-label={'Replay ' + short(s.id)}>
                    <Play size={13} fill="currentColor" />
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
export const elementName = (e: Hit) => {
  const f = e.data.element
  return f?.name || f?.text || f?.testId || f?.id || f?.selector || f?.tag || 'Unlabelled'
}
export const hitName = (e: Hit) =>
  e.data.message ||
  (e.type === 'metric'
    ? e.data.name + ' · ' + n(e.data.value)
    : e.data.element
      ? elementName(e)
      : e.type === 'scroll'
        ? Math.round(e.data.depth || 0) + '% depth'
        : e.data.name || e.route)
export function Timeline({
  events,
  choose,
  selected,
}: {
  events: Hit[]
  choose: (e: Hit) => void
  selected?: string
}) {
  return (
    <div className="timeline">
      {events.map((e) => (
        <button
          className={'event ' + (selected === e.id ? 'chosen' : '')}
          onClick={() => choose(e)}
          key={e.id}
        >
          <i className={'dot ' + (e.type.includes('error') ? 'bad' : e.type === 'click' ? 'ok' : 'blue')} />
          <div>
            <strong>{e.type.replaceAll('_', ' ')}</strong>
            <span title={hitName(e)}>{hitName(e)}</span>
          </div>
          <time>{time(e.ts)}</time>
        </button>
      ))}
      {!events.length && <Empty title="No matching events" />}
    </div>
  )
}
