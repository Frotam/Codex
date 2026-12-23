import { useRef, useState } from 'react'
import {
  Globe,
  Minus,
  Plus,
  Maximize,
  Pause,
  Play,
  LocateFixed,
  Radio,
  X,
  MousePointer2,
  FileText,
} from 'lucide-react'
import { type View, Timeline, short, dur, ago, Avatar, SessionsTable, Empty } from './lib'
import type { Visit, Summary } from '../../packages/model'
import './live.css'

function Network({
  view,
  rows,
  pick,
  selected,
  filter,
  pause,
}: {
  view: View
  rows: Visit[]
  pick: (id: string) => void
  selected?: string
  filter: (route: string) => void
  pause: boolean
}) {
  const [zoom, setZoom] = useState(1),
    [offset, move] = useState({ x: 0, y: 0 }),
    [intensity, set] = useState(1)
  const el = useRef<HTMLDivElement>(null),
    drag = useRef<{ x: number; y: number } | null>(null)
  const groups = new Map<string, Visit[]>()
  for (const s of rows) {
    if (!groups.has(s.route)) groups.set(s.route, [])
    groups.get(s.route)!.push(s)
  }
  const list = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(0, 70)
  const sum = rows.length > 18
  const height = Math.max(420, (sum ? list.length : rows.length) * 68 + 48)
  let top = 20
  const map = list.map(([route, sessions]) => {
    const center = top + (sum ? 1 : sessions.length) * 34
    const y = top + 34
    top += (sum ? 1 : sessions.length) * 68
    return {
      center: height === 420 ? center + 190 - (sum ? list.length : rows.length) * 34 : center,
      route,
      sessions,
      y: height === 420 ? y + 190 - (sum ? list.length : rows.length) * 34 : y,
    }
  })
  const recent = new Map<string, { ts: number; type: string; id: string }>()
  const now = Date.now()
  for (const e of view.summary.events)
    if (now - e.received < 3300 && ['click', 'route', 'js_error', 'network_error'].includes(e.type))
      recent.set(e.sessionId, e)
  const rootY = height / 2
  const pan = (e: React.PointerEvent) => {
    if (!drag.current) return
    const r = e.currentTarget.getBoundingClientRect()
    const scale = Math.max(780 / r.width, 420 / r.height)
    move({ x: e.clientX * scale - drag.current.x, y: e.clientY * scale - drag.current.y })
  }
  const key = (cb: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') cb()
  }
  return (
    <div ref={el} className="network">
      <div className="graph-tools">
        <button title="Zoom in" onClick={() => setZoom((z) => Math.min(3, z * 1.25))}>
          <Plus />
        </button>
        <button title="Zoom out" onClick={() => setZoom((z) => Math.max(0.1, z / 1.25))}>
          <Minus />
        </button>
        <button
          title="Fit graph"
          onClick={() => {
            setZoom(Math.min(1, 420 / height))
            move({ x: 0, y: 0 })
          }}
        >
          <LocateFixed />
        </button>
        <button
          title="Fullscreen graph"
          onClick={() =>
            document.fullscreenElement ? document.exitFullscreen() : el.current?.requestFullscreen()
          }
        >
          <Maximize />
        </button>
      </div>
      <svg
        viewBox="0 0 780 420"
        aria-label="Live website, pages and visitors"
        onPointerDown={(e) => {
          if ((e.target as Element).closest('[role=button]')) return
          const r = e.currentTarget.getBoundingClientRect()
          const factor = Math.max(780 / r.width, 420 / r.height)
          drag.current = { x: e.clientX * factor - offset.x, y: e.clientY * factor - offset.y }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={pan}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        <g
          transform={
            'translate(' +
            (390 + offset.x) +
            ' ' +
            (210 + offset.y) +
            ') scale(' +
            zoom +
            ') translate(-390 ' +
            -rootY +
            ')'
          }
        >
          {map.map((p) => (
            <g key={p.route}>
              <path
                d={'M205 ' + rootY + ' C268 ' + rootY + ' 253 ' + p.center + ' 318 ' + p.center}
                stroke="#466598"
                strokeWidth={2}
                fill="none"
              />
              {p.sessions.slice(0, sum ? 1 : p.sessions.length).map((s, i) => {
                const y = p.y + i * 68,
                  members = sum ? p.sessions : [s],
                  idle = members.every((v) => v.status === 'idle'),
                  faults = members.some((v) => v.errors > 0),
                  hot = pause
                    ? undefined
                    : members.reduce<ReturnType<typeof recent.get>>((latest, v) => {
                        const event = recent.get(v.id)
                        return event && (!latest || event.ts > latest.ts) ? event : latest
                      }, undefined)
                const path = 'M480 ' + p.center + ' C548 ' + p.center + ' 544 ' + y + ' 595 ' + y
                return (
                  <g key={s.id} opacity={idle ? 0.57 : 1}>
                    <path d={path} stroke={faults ? '#a75a64' : '#385884'} strokeWidth={1.6} fill="none" />
                    {!!intensity && hot && (
                      <path
                        className="transfer"
                        key={hot.id}
                        d={path}
                        stroke={faults ? '#ff8192' : '#87bcff'}
                        strokeWidth={intensity + 1}
                        fill="none"
                      />
                    )}
                    <g
                      transform={'translate(595 ' + y + ')'}
                      className="gv"
                      tabIndex={0}
                      role="button"
                      aria-label={sum ? 'Filter ' + p.route : 'Visitor ' + short(s.visitorId)}
                      onKeyDown={key(() => (sum ? filter(p.route) : pick(s.id)))}
                      onClick={() => (sum ? filter(p.route) : pick(s.id))}
                    >
                      <rect
                        x="0"
                        y="-20"
                        width="149"
                        height="40"
                        rx="20"
                        fill={selected === s.id ? '#1d375c' : '#181f2a'}
                        stroke={faults ? '#8b4a59' : '#36455b'}
                      />
                      <circle cx="20" cy="0" r="6" fill={faults ? '#ff7f89' : idle ? '#f6bc68' : '#41d9a4'} />
                      {hot && !!intensity && (
                        <circle
                          key={hot.id}
                          className="pulse"
                          cx="20"
                          cy="0"
                          r={9 + intensity * 3}
                          fill="none"
                          stroke={faults ? '#ff7f89' : '#41d9a4'}
                        />
                      )}
                      <text x="37" y="5">
                        {sum ? p.sessions.length + ' sessions' : short(s.visitorId)}
                      </text>
                      {!sum && s.errors > 0 && (
                        <text x="128" y="5" style={{ fill: '#ff8794' }}>
                          !
                        </text>
                      )}
                    </g>
                  </g>
                )
              })}
              <g
                className="gv"
                role="button"
                tabIndex={0}
                onClick={() => filter(p.route)}
                onKeyDown={key(() => filter(p.route))}
                transform={'translate(318 ' + p.center + ')'}
              >
                <title>{p.route}</title>
                <rect x="0" y="-23" width="162" height="46" rx="9" fill="#182333" stroke="#335278" />
                <FileText x={14} y={-9} size={18} color="#71acff" />
                <text x="42" y="5">
                  {p.route.length > 15 ? p.route.slice(0, 14) + '…' : p.route}
                </text>
              </g>
            </g>
          ))}
          <g
            transform={
              'translate(' + (rows.length ? 34 : 305) + ' ' + (rows.length ? rootY : rootY - 35) + ')'
            }
            className="gv"
            role="button"
            tabIndex={0}
            onClick={() => filter('')}
            onKeyDown={key(() => filter(''))}
          >
            <rect y="-30" width="171" height="60" rx="13" fill="#172d50" stroke="#4475bc" />
            <Globe x="15" y="-12" size={24} color="#81baff" />
            <text x="52" y="-2">
              {view.site.name.slice(0, 13)}
            </text>
            <text x="52" y="15" style={{ fontSize: 11, fill: '#9fbbdf' }}>
              {rows.length} session{rows.length !== 1 ? 's' : ''}
            </text>
          </g>
        </g>
        {!rows.length && (
          <text x="390" y="250" textAnchor="middle" style={{ fill: '#98a6bb' }}>
            Waiting for matching visitors
          </text>
        )}
      </svg>
      <div className="graph-legend row spread wrap">
        <div className="row">
          <i className="dot ok" />
          Active
          <i className="dot" style={{ background: '#f6bc68' }} />
          Idle
          <i className="dot bad" />
          Error
        </div>
        <label className="row">
          Motion
          <select value={intensity} onChange={(e) => set(+e.target.value)}>
            <option value={0}>Off</option>
            <option value={1}>Subtle</option>
            <option value={2}>High</option>
          </select>
        </label>
      </div>
      {sum && <div className="graph-cap">Grouped by route · Showing up to 70 routes</div>}
    </div>
  )
}
export default function Live(props: View) {
  const [paused, freeze] = useState<Summary>(),
    [query, find] = useState(''),
    [route, filter] = useState(''),
    [state, status] = useState(''),
    [id, pick] = useState('')
  const summary = paused || props.summary,
    view = { ...props, summary }
  const current = summary.sessions.filter((s) => s.status === 'active' || s.status === 'idle')
  const rows = current.filter(
    (s) =>
      (!state || s.status === state) &&
      (!route || s.route === route) &&
      [s.visitorId, s.id, s.route, s.browser].join(' ').toLowerCase().includes(query.toLowerCase()),
  )
  const selected = summary.sessions.find((s) => s.id === id)
  const ids = new Set(rows.map((s) => s.id))
  const events = summary.events
    .filter(
      (e) =>
        !['heartbeat', 'move'].includes(e.type) &&
        (id ? e.sessionId === id : (!query && !route && !state) || ids.has(e.sessionId)),
    )
    .slice(-100)
    .reverse()
  return (
    <div className="stack">
      <div className="row spread wrap">
        <div className="row wrap">
          <input
            aria-label="Find visitor"
            placeholder="Search visitor or page"
            value={query}
            onChange={(e) => find(e.target.value)}
          />
          <select aria-label="Live page" value={route} onChange={(e) => filter(e.target.value)}>
            <option value="">All pages</option>
            {[...new Set([...current.map((s) => s.route), route].filter(Boolean))].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select aria-label="Visitor state" value={state} onChange={(e) => status(e.target.value)}>
            <option value="">All states</option>
            <option value="active">Active</option>
            <option value="idle">Idle</option>
          </select>
        </div>
        <button onClick={() => freeze(paused ? undefined : summary)}>
          {paused ? <Play /> : <Pause />}
          {paused ? 'Resume live' : 'Pause updates'}
        </button>
      </div>
      <div className="liveGrid">
        <div className="panel">
          <header>
            <h2 className="row">
              <i className={'dot ' + (!paused && view.connected ? 'ok' : '')} />
              {paused ? 'Paused' : 'Visitor graph'}
            </h2>
            <span className="muted">
              {rows.length} open session{rows.length !== 1 ? 's' : ''} · Drag to pan
            </span>
          </header>
          <Network view={view} rows={rows} pick={pick} selected={id} filter={filter} pause={!!paused} />
        </div>
        <section className="panel liveFeed">
          <header>
            <h2>{selected ? 'Visitor details' : 'Event stream'}</h2>
            {selected ? (
              <button aria-label="Close visitor" className="icon" onClick={() => pick('')}>
                <X />
              </button>
            ) : (
              <Radio size={18} color="var(--blue)" />
            )}
          </header>
          {selected && (
            <div className="visitor">
              <div className="row">
                <Avatar id={selected.visitorId} />
                <strong>{short(selected.visitorId)}</strong>
                <span className={'status ' + selected.status}>{selected.status}</span>
              </div>
              <p>
                {selected.route} · {selected.browser} · {dur(selected.last - selected.start)}
              </p>
              <p>
                {selected.clicks} click{selected.clicks !== 1 ? 's' : ''} · {selected.errors} error
                {selected.errors !== 1 ? 's' : ''} · Last activity {ago(selected.lastActivity)}
              </p>
              <button
                className="primary"
                onClick={() => view.replay(selected.id, 0, ['active', 'idle'].includes(selected.status))}
              >
                <Play />
                Watch session
              </button>
            </div>
          )}
          <Timeline
            events={events}
            choose={(e) => (id ? view.replay(e.sessionId, e.ts) : pick(e.sessionId))}
          />
        </section>
      </div>
      <section className="panel">
        <header>
          <h2>Live visitors</h2>
          <span className="muted">Select a visitor to inspect their timeline</span>
        </header>
        <SessionsTable rows={rows} replay={(i) => pick(i)} />
      </section>
    </div>
  )
}
