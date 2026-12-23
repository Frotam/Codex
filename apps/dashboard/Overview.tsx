import { useState } from 'react'
import {
  Users,
  Layers,
  Eye,
  Timer,
  ArrowRight,
  MonitorSmartphone,
  AlertCircle,
  BarChart3,
  Laptop,
  Smartphone,
  Tablet,
  Radio,
} from 'lucide-react'
import { type View, n, dur, SessionsTable, Empty, ago, hitName, time, device } from './lib'
import { topElements } from '../../packages/analytics/aggregate'
import './overview.css'
export const colors = ['#599bff', '#ac90ff', '#38d5af', '#f4b556', '#fb7d86']
function counts(a: string[]) {
  const items = new Map<string, number>()
  for (const v of a) items.set(v, 1 + (items.get(v) || 0))
  return [...items].sort((a, b) => b[1] - a[1])
}
export function List({ items, fmt = n }: { items: [string, number][]; fmt?: (v: number) => string }) {
  const max = Math.max(...items.map((v) => v[1]), 1)
  return !items.length ? (
    <Empty title="No data in this period" />
  ) : (
    <div className="rank">
      {items.slice(0, 6).map(([k, v], i) => (
        <div key={k + i}>
          <b style={{ width: (v / max) * 100 + '%' }} />
          <div>
            <span title={k}>{k}</span>
            <strong>{fmt(v)}</strong>
          </div>
        </div>
      ))}
    </div>
  )
}
function plot(y: number[], width: number, height: number, max: number) {
  const points = y.map((v, i) => [(i * width) / (y.length - 1), height - (v * height) / max])
  return points
    .map(([x, y], i) => {
      if (!i) return 'M0 ' + y
      const [px, py] = points[i - 1]
      const dx = (x - px) * 0.44
      return 'C' + (px + dx) + ' ' + py + ' ' + (x - dx) + ' ' + y + ' ' + x + ' ' + y
    })
    .join(' ')
}
function Spark({ values, tint, id }: { values: number[]; tint: string; id: number }) {
  const path = plot(values, 102, 29, Math.max(...values, 1))
  return (
    <svg className="spark" viewBox="0 0 102 32" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={'spark' + id} x2="0" y2="1">
          <stop stopColor={tint} stopOpacity=".24" />
          <stop offset="1" stopColor={tint} stopOpacity=".015" />
        </linearGradient>
      </defs>
      <path d={path + 'V32H0Z'} fill={'url(#spark' + id + ')'} />
      <path d={path} stroke={tint} fill="none" strokeWidth="1.7" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
function Trends({ series, labels }: { series: number[][]; labels: string[] }) {
  const [off, toggle] = useState<number[]>([3]),
    [hover, point] = useState(-1)
  const seriesNames = ['Sessions', 'Page views', 'Active visitors', 'Errors']
  const max = Math.max(4, Math.ceil(Math.max(0, ...series.filter((_, i) => !off.includes(i)).flat()) / 4) * 4)
  return (
    <div className="panel trends">
      <header>
        <h2>Traffic over time</h2>
        <div className="row wrap">
          {seriesNames.map((s, i) => (
            <button
              className={'legend ' + (off.includes(i) ? 'dim' : '')}
              key={s}
              aria-label={'Toggle ' + s}
              aria-pressed={!off.includes(i)}
              onClick={() =>
                toggle(off.includes(i) ? off.filter((v) => v !== i) : off.length === 3 ? off : [...off, i])
              }
            >
              <i className="dot" style={{ background: colors[i] }} />
              {s}
            </button>
          ))}
        </div>
      </header>
      <div className="trendbox">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="gridline" style={{ top: i * 25 + '%' }}>
            <span>{n((max * (4 - i)) / 4)}</span>
          </div>
        ))}
        <svg
          viewBox="0 0 720 190"
          width="100%"
          height="100%"
          preserveAspectRatio="none"
          aria-label="Time series"
        >
          {series.map((s, i) => {
            if (off.includes(i)) return null
            const path = plot(s, 720, 190, max)
            return (
              <g key={i}>
                <defs>
                  <linearGradient id={'area' + i} x2="0" y2="1">
                    <stop stopColor={colors[i]} stopOpacity=".23" />
                    <stop offset="1" stopColor={colors[i]} stopOpacity=".015" />
                  </linearGradient>
                </defs>
                <path d={path + ' V190H0Z'} fill={'url(#area' + i + ')'} />
                <path
                  d={path}
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  stroke={colors[i]}
                  fill="none"
                />
              </g>
            )
          })}
        </svg>
        <div className="axisX">{labels.map((s, i) => i % 4 === 0 && <span key={i}>{s}</span>)}</div>
        <div
          className="hoverTarget"
          onPointerMove={(e) => {
            let rect = e.currentTarget.getBoundingClientRect()
            point(
              Math.max(
                0,
                Math.min(
                  labels.length - 1,
                  Math.round(((e.clientX - rect.x) / rect.width) * (labels.length - 1)),
                ),
              ),
            )
          }}
          onPointerLeave={() => point(-1)}
        >
          {hover >= 0 && (
            <div className="cross" style={{ left: (hover / (labels.length - 1)) * 100 + '%' }}>
              <div className="hint" style={hover > labels.length / 2 ? { right: 9 } : { left: 9 }}>
                <strong>{labels[hover]}</strong>
                {seriesNames.map((name, i) => (
                  <div key={i} className="row">
                    <i className="dot" style={{ background: colors[i] }} />
                    {name}
                    <b>{series[i][hover]}</b>
                  </div>
                ))}
              </div>
              {series.map(
                (s, i) =>
                  !off.includes(i) && (
                    <i key={i} style={{ top: 100 - (100 * s[hover]) / max + '%', background: colors[i] }} />
                  ),
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
function Devices({ items }: { items: string[] }) {
  const [tab, set] = useState(false)
  const table = ['Desktop', 'Mobile', 'Tablet'].map((d) => items.filter((x) => x === d).length)
  let start = 0
  return (
    <div className="panel devices">
      <header>
        <h2>Devices</h2>
        <button title="Toggle counts and percentages" className="icon" onClick={() => set(!tab)}>
          <BarChart3 />
        </button>
      </header>
      <div className="donut">
        <svg viewBox="0 0 134 134">
          <circle cx="67" cy="67" r="55" stroke="#252b34" fill="none" strokeWidth="14" />
          {table.map((v, i) => {
            const length = items.length ? (v / items.length) * 100 : 0
            const at = start
            start += length
            return (
              <circle
                key={i}
                cx="67"
                cy="67"
                r="55"
                stroke={colors[i]}
                fill="none"
                strokeWidth="14"
                pathLength={100}
                strokeDasharray={
                  Math.max(0, length - (length < 100 ? Math.min(length * 0.08, 0.7) : 0)) + ' 100'
                }
                strokeDashoffset={-at}
                transform="rotate(-90 67 67)"
              />
            )
          })}
        </svg>
        <div>
          <strong>{n(items.length)}</strong>Sessions
        </div>
      </div>
      <div className="deviceList">
        {['Desktop', 'Mobile', 'Tablet'].map((name, i) => {
          const Icon = device(name)
          return (
            <div className="row" key={name}>
              <i className="dot" style={{ background: colors[i] }} />
              <Icon size={15} className="muted" />
              {name}
              <span>{tab ? '' : n(table[i])}</span>
              <strong>
                {tab ? n(table[i]) : items.length ? n((100 * table[i]) / items.length) + '%' : '—'}
              </strong>
            </div>
          )
        })}
      </div>
    </div>
  )
}
export default function Overview({ summary: { events, sessions }, go, replay, range }: View) {
  const now = Date.now(),
    start = range === 5256000 ? Math.min(now - 60000, ...sessions.map((s) => s.start)) : now - range * 60000
  const group = (ts: number) => Math.max(0, Math.min(24, Math.floor(((ts - start) / (now - start)) * 25)))
  const series = Array.from({ length: 5 }, () => Array<number>(25).fill(0)),
    visitors = series[0].map(() => new Set<string>()),
    lengths = series[0].slice()
  const owners = new Map(sessions.map((s) => [s.id, s.visitorId]))
  const labels = series[0].map((_, i) => {
    const t = start + ((now - start) * i) / 25
    return now - start > 86400000
      ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric' })
      : time(t).slice(0, now - start < 1800000 ? 8 : 5)
  })
  const pages = events.filter((e) => ['page', 'route'].includes(e.type)),
    issues = events.filter((e) => e.type.includes('_error'))
  for (const s of sessions) {
    if (s.start >= start) {
      const i = group(s.start)
      series[0][i]++
      lengths[i] += s.last - s.start
    }
  }
  for (const e of events) {
    const i = group(e.ts)
    if (e.type === 'page' || e.type === 'route') series[1][i]++
    if (e.type.endsWith('_error')) series[3][i]++
    const owner = owners.get(e.sessionId)
    if (
      owner &&
      ['start', 'page', 'route', 'click', 'scroll', 'move', 'focus', 'blur', 'form', 'custom'].includes(
        e.type,
      )
    )
      visitors[i].add(owner)
  }
  series[2] = visitors.map((s) => s.size)
  series[4] = lengths.map((v, i) => v / Math.max(1, series[0][i]))
  const unique = new Set(sessions.map((s) => s.visitorId)).size,
    active = new Set(sessions.filter((s) => s.status === 'active').map((s) => s.visitorId)).size
  const avg = (key: 'active' | 'duration') =>
    sessions.length
      ? dur(
          sessions.reduce((t, s) => t + (key === 'active' ? s.activeMs : s.last - s.start), 0) /
            sessions.length,
        )
      : '—'
  const stats = [
    ['Visitors', n(unique), Users, 2, active + ' active now'],
    ['Sessions', n(sessions.length), Layers, 0, n(sessions.filter((s) => s.errors).length) + ' with errors'],
    [
      'Page views',
      n(pages.length),
      Eye,
      1,
      n(events.filter((e) => ['click', 'scroll', 'form'].includes(e.type)).length) + ' interactions',
    ],
    ['Avg. duration', avg('duration'), Timer, 4, avg('active') + ' active time'],
  ] as const
  const durations = sessions.map((s) => s.last - s.start)
  return (
    <div className="stack">
      <div className="stats">
        {stats.map(([label, value, Icon, j, sub], i) => (
          <article className="panel" key={label}>
            <div className="row">
              <Icon size={17} color={colors[i]} />
              {label}
            </div>
            <strong>{value}</strong>
            <div className="row caption">
              {!i && <i className="dot ok" />}
              {sub}
            </div>
            <Spark values={series[j]} tint={colors[i]} id={i} />
          </article>
        ))}
      </div>
      <div className="gridMain">
        <Trends series={series.slice(0, 4)} labels={labels} />
        <Devices items={sessions.map((s) => s.device)} />
      </div>
      <div className="gridMain">
        <div className="panel">
          <header>
            <h2>Recent sessions</h2>
            <button className="link" onClick={() => go('sessions')}>
              View all <ArrowRight />
            </button>
          </header>
          <SessionsTable compact rows={sessions.slice(0, 5)} replay={replay} />
        </div>
        <div className="panel">
          <header>
            <h2>Top pages</h2>
            <small className="muted">Views</small>
          </header>
          <List items={counts(pages.map((e) => e.route))} />
        </div>
      </div>
      <div className="gridMain">
        <div className="panel">
          <header>
            <h2>Recent issues</h2>
            <button className="link" onClick={() => go('errors')}>
              View errors <ArrowRight />
            </button>
          </header>
          {issues.length ? (
            issues
              .slice(-5)
              .reverse()
              .map((e) => (
                <button key={e.id} className="issue" onClick={() => replay(e.sessionId, e.ts)}>
                  <AlertCircle className="red" />
                  <span>{hitName(e)}</span>
                  <time>{ago(e.ts)}</time>
                </button>
              ))
          ) : (
            <Empty title="No errors observed" />
          )}
        </div>
        <div className="panel">
          <header>
            <h2>Most clicked elements</h2>
            <small className="muted">Clicks</small>
          </header>
          <List items={topElements(events).map((v) => [v.label + ' · ' + v.route, v.clicks])} />
        </div>
      </div>
      <div className="grid2">
        <div className="panel">
          <header>
            <h2>Session duration</h2>
          </header>
          <List
            items={[
              [0, 10, 'Under 10s'],
              [10, 60, '10s – 1m'],
              [60, 300, '1m – 5m'],
              [300, 1800, '5m – 30m'],
              [1800, Infinity, '30m or more'],
            ].map(([a, b, label]) => [
              String(label),
              durations.filter((t) => t >= +a * 1000 && t < +b * 1000).length,
            ])}
          />
        </div>
        <div className="panel">
          <header>
            <h2>Browsers</h2>
          </header>
          <List items={counts(sessions.map((s) => s.browser))} />
        </div>
      </div>
    </div>
  )
}
