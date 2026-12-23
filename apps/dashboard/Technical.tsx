import React, { useMemo, useState } from 'react'
import {
  Activity,
  Bug,
  CheckCheck,
  CircleCheck,
  CircleDot,
  ChevronRight,
  Globe2,
  Play,
  RadioTower,
  Search,
  Undo2,
  UsersRound,
} from 'lucide-react'
import type { Hit } from '../../packages/model'
import { distribution, measurements } from '../../packages/analytics/aggregate'
import { errorLabel, groupErrors, type ErrorGroup } from '../../packages/analytics/errors'
import { Empty, ago, date, n, short, type View } from './lib'
import './technical.css'

const distinctSessions = (hits: Hit[]) => new Set(hits.map((e) => e.sessionId)).size
const source = (type: string) => (type === 'network_error' ? 'Network' : 'JavaScript')

function Pager({
  count,
  start,
  move,
  limit = 8,
}: {
  count: number
  start: number
  move: (v: number) => void
  limit?: number
}) {
  if (count <= limit) return null
  return (
    <div className="row spread tk-pager">
      <span>
        {start + 1}–{Math.min(start + limit, count)} of {n(count)}
      </span>
      <div className="row">
        <button disabled={!start} onClick={() => move(start - limit)}>
          Previous
        </button>
        <button disabled={start + limit >= count} onClick={() => move(start + limit)}>
          Next
        </button>
      </div>
    </div>
  )
}

function Occurrences({ group, view, resolved }: { group: ErrorGroup; view: View; resolved: boolean }) {
  const { summary, site, save, replay } = view
  const [saving, pending] = useState(false),
    [failure, fail] = useState(''),
    [skip, page] = useState(0)
  const visits = new Map(summary.sessions.map((s) => [s.id, s]))
  const latest = group.events.at(-1)!
  const recent = group.events.slice().reverse()
  const start = recent.length > skip ? skip : 0
  const resolve = async () => {
    pending(true)
    fail('')
    try {
      const closed = new Set(site.settings.closed)
      if (resolved) closed.delete(group.key)
      else closed.add(group.key)
      await save({ settings: { ...site.settings, closed: [...closed] } })
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Could not save this status.')
    } finally {
      pending(false)
    }
  }
  return (
    <section className="panel">
      <div className="pad stack">
        <div className="row spread wrap">
          <div className={'row ' + (resolved ? 'green' : 'red')}>
            {resolved ? <CircleCheck size={16} /> : <CircleDot size={16} />}
            {resolved ? 'Resolved' : 'Open'}
            <span className="muted">· {source(group.type)}</span>
          </div>
          <button onClick={resolve} disabled={saving}>
            {resolved ? <Undo2 /> : <CheckCheck />}
            {saving ? 'Saving…' : resolved ? 'Reopen' : 'Mark resolved'}
          </button>
        </div>
        {failure && <div role="alert">{failure}</div>}
        <h2 className="tk-message">{group.message}</h2>
        <div className="tk-details">
          <div>
            <span>First seen</span>
            <strong>{date(group.events[0].ts)}</strong>
          </div>
          <div>
            <span>Last seen</span>
            <strong>{date(latest.ts)}</strong>
          </div>
          <div>
            <span>Pages</span>
            <strong>{n(new Set(group.events.map((e) => e.route)).size)}</strong>
          </div>
        </div>
        {latest.data.stack && (
          <div>
            <h3>Latest stack locations</h3>
            <code className="block tk-stack">{latest.data.stack}</code>
          </div>
        )}
        <div className="row spread wrap">
          <h3>Occurrences</h3>
          <button className="primary" onClick={() => replay(latest.sessionId, latest.ts)}>
            <Play />
            Replay latest
          </button>
        </div>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Session</th>
              <th>Page</th>
              <th>Browser</th>
              <th>Observed</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {recent.slice(start, start + 8).map((e) => {
              const visit = visits.get(e.sessionId)
              const open = () => replay(e.sessionId, e.ts)
              return (
                <tr key={e.id} onClick={open} title={errorLabel(e)}>
                  <td className="mono">{short(e.sessionId)}</td>
                  <td className="limit">{e.route}</td>
                  <td>{visit ? visit.browser + ' · ' + visit.device : '—'}</td>
                  <td title={date(e.ts)}>{ago(e.ts)}</td>
                  <td>
                    <button aria-label={'Replay occurrence ' + short(e.sessionId)} className="icon play">
                      <Play fill="currentColor" />
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <Pager count={recent.length} start={start} move={page} />
    </section>
  )
}

function Errors(view: View) {
  const { summary, site } = view
  const [query, search] = useState(''),
    [sourceType, setSource] = useState(''),
    [state, setState] = useState('')
  const [chosen, choose] = useState(''),
    [skip, page] = useState(0)
  const groups = useMemo(() => groupErrors(summary.events), [summary.events])
  const closed = new Set(site.settings.closed)
  const term = query.toLowerCase().trim()
  const shown = groups.filter(
    (g) =>
      (!sourceType || g.type === sourceType) &&
      (!state || (state === 'resolved') === closed.has(g.key)) &&
      (!term ||
        g.events.some((e) =>
          [e.route, e.sessionId, errorLabel(e)].some((s) => s.toLowerCase().includes(term)),
        )),
  )
  const start = skip < shown.length ? skip : 0
  const rows = shown.slice(start, start + 8)
  const selected = rows.find((g) => g.key === chosen) || rows[0]
  const all = groups.flatMap((g) => g.events)
  const js = all.filter((e) => e.type === 'js_error').length
  const metrics = [
    { label: 'Open groups', value: groups.filter((g) => !closed.has(g.key)).length, icon: CircleDot },
    { label: 'Affected sessions', value: distinctSessions(all), icon: UsersRound },
    { label: 'JavaScript errors', value: js, icon: Bug },
    { label: 'Network failures', value: all.length - js, icon: RadioTower },
  ]
  return (
    <div className="stack">
      <div className="panel tk-summary">
        {metrics.map(({ label, value, icon: Icon }) => (
          <div key={label}>
            <div className="row muted">
              <Icon size={15} />
              {label}
            </div>
            <strong>{n(value)}</strong>
          </div>
        ))}
      </div>
      {groups.length === 0 ? (
        <div className="panel">
          <Empty title="No errors recorded">
            JavaScript exceptions and failed requests will appear here when the SDK observes them.
          </Empty>
        </div>
      ) : (
        <>
          <div className="row wrap tk-filter">
            <label className="inputIcon">
              <Search />
              <input
                type="search"
                aria-label="Search errors"
                placeholder="Search messages, routes or sessions"
                value={query}
                onChange={(e) => {
                  search(e.target.value)
                  page(0)
                }}
              />
            </label>
            <select
              aria-label="Error source"
              value={sourceType}
              onChange={(e) => {
                setSource(e.target.value)
                page(0)
              }}
            >
              <option value="">All sources</option>
              <option value="js_error">JavaScript</option>
              <option value="network_error">Network</option>
            </select>
            <select
              aria-label="Resolution status"
              value={state}
              onChange={(e) => {
                setState(e.target.value)
                page(0)
              }}
            >
              <option value="">All statuses</option>
              <option value="open">Open</option>
              <option value="resolved">Resolved</option>
            </select>
          </div>
          {selected ? (
            <div className="tk-columns">
              <section className="panel">
                <header>
                  <h2>Error groups</h2>
                  <span className="muted">{n(shown.length)} total</span>
                </header>
                {rows.map((g) => {
                  const resolved = closed.has(g.key)
                  const Icon = g.type === 'js_error' ? Bug : Globe2
                  return (
                    <button
                      key={g.key}
                      className="tk-issue"
                      aria-pressed={g === selected}
                      onClick={() => choose(g.key)}
                    >
                      <Icon className={resolved ? 'green' : 'red'} />
                      <span>
                        <span className="row spread">
                          <span>
                            {source(g.type)} · {resolved ? 'Resolved' : 'Open'}
                          </span>
                          <span>{ago(g.events.at(-1)!.ts)}</span>
                        </span>
                        <strong>{g.message}</strong>
                        <span>
                          {n(g.events.length)} {g.events.length === 1 ? 'event' : 'events'} ·{' '}
                          {n(distinctSessions(g.events))}{' '}
                          {distinctSessions(g.events) === 1 ? 'session' : 'sessions'}
                        </span>
                      </span>
                      <ChevronRight />
                    </button>
                  )
                })}
                <Pager count={shown.length} start={start} move={page} />
              </section>
              <Occurrences
                key={selected.key}
                group={selected}
                view={view}
                resolved={closed.has(selected.key)}
              />
            </div>
          ) : (
            <Empty title="No matching errors">
              <button
                onClick={() => {
                  search('')
                  setSource('')
                  setState('')
                  page(0)
                }}
              >
                Reset filters
              </button>
            </Empty>
          )}
          <p>
            Resolution status is set manually. Similar messages can share a group even when their causes
            differ.
          </p>
        </>
      )}
    </div>
  )
}

const descriptions: Record<string, string> = {
  Load: 'Time from navigation start to the end of the page load event.',
  LCP: 'Largest Contentful Paint measures when the largest visible content appeared.',
  FCP: 'First Contentful Paint measures when the browser first drew text or an image.',
  INP: 'Interaction to Next Paint measures responsiveness to browser interactions.',
  CLS: 'Cumulative Layout Shift measures unexpected movement of visible content. It has no time unit.',
  TTFB: 'Time to First Byte measures how long the initial response took to begin.',
  DOMContentLoaded: 'Time from navigation start to the end of the DOMContentLoaded event.',
  Resource: 'Mean load duration of measured resources on a page, excluding the SDK.',
}
const format = (name: string, value: number) =>
  name === 'CLS' ? String(+value.toFixed(4)) : n(value) + ' ms'

function Trend({ events, name, replay }: { events: Hit[]; name: string; replay: View['replay'] }) {
  const [hover, show] = useState<number>()
  const start = events[0].ts,
    end = events.at(-1)!.ts
  const bins = Array.from({ length: start === end ? 1 : Math.min(24, events.length) }, (): Hit[] => [])
  for (const e of events) {
    const index = Math.floor(((e.ts - start) / (end - start + 1)) * bins.length)
    bins[index].push(e)
  }
  const bars = bins.map((hits) => {
    if (!hits.length) return null
    const p75 = distribution(hits).p75
    return { hit: hits.find((h) => h.data.value === p75)!, p75, count: hits.length }
  })
  const max = Math.max(0, ...bars.map((b) => b?.p75 || 0))
  const active = hover === undefined ? null : bars[hover]
  return (
    <section className="panel pad stack">
      <div className="row spread wrap">
        <h2>Trend over time</h2>
        <span className="muted">75th percentile</span>
      </div>
      <div className="tk-bars">
        {bars.map((b, i) =>
          b ? (
            <button
              key={i}
              onPointerEnter={() => show(i)}
              onPointerLeave={() => show(undefined)}
              onFocus={() => show(i)}
              onBlur={() => show(undefined)}
              onClick={() => replay(b.hit.sessionId, b.hit.ts)}
              aria-label={'Replay ' + name + ' at ' + date(b.hit.ts) + ' · ' + format(name, b.p75)}
            >
              <i style={{ height: (max ? (b.p75 / max) * 100 : 0) + '%' }} />
            </button>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
      <div className="row spread muted tk-caption">
        {active ? (
          <>
            <span>
              {date(active.hit.ts)} · {active.count} samples
            </span>
            <strong>{format(name, active.p75)}</strong>
          </>
        ) : (
          <>
            <span>{date(start)}</span>
            {start !== end && <span>{date(end)}</span>}
          </>
        )}
      </div>
    </section>
  )
}

function Performance(view: View) {
  const { summary, replay } = view
  const [metric, select] = useState('Load'),
    [device, filter] = useState(''),
    [route, choose] = useState(''),
    [skip, page] = useState(0)
  const visits = new Map(summary.sessions.map((s) => [s.id, s]))
  const measured = summary.events
    .filter((e) => e.type === 'metric')
    .map((e) => ({ ...e, device: visits.get(e.sessionId)?.device ?? 'Unknown' }))
  const names = [...new Set<string>(measured.map((e) => e.data.name))]
  const name = names.includes(metric) ? metric : names[0]
  if (!name)
    return (
      <div className="panel">
        <Empty title="No browser timings recorded">
          Select a longer time range or visit a tracked page. Some metrics arrive when the page is hidden.
        </Empty>
      </div>
    )
  const samples = measured.filter((e) => e.data.name === name)
  const filtered = samples.filter((e) => (!device || e.device === device) && (!route || e.route === route))
  const stats = distribution(filtered)
  const rows = measurements(filtered).sort((a, b) => b.p75 - a.p75)
  const start = skip < rows.length ? skip : 0
  const highest = rows[0]?.p75
  const formatValue = (v: number) => format(name, v)
  return (
    <div className="stack">
      <div className="row spread wrap tk-filter">
        <div className="row">
          <Activity size={17} className="blueText" />
          <select
            aria-label="Performance metric"
            value={name}
            onChange={(e) => {
              select(e.target.value)
              filter('')
              choose('')
              page(0)
            }}
          >
            {names.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </div>
        <div className="row wrap">
          <select
            aria-label="Performance device"
            value={device}
            onChange={(e) => {
              filter(e.target.value)
              page(0)
            }}
          >
            <option value="">All devices</option>
            {[...new Set(samples.map((e) => e.device))].map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
          <select
            aria-label="Performance page"
            value={route}
            onChange={(e) => {
              choose(e.target.value)
              page(0)
            }}
          >
            <option value="">All pages</option>
            {[...new Set(samples.map((e) => e.route))].map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </div>
      </div>
      <p>{descriptions[name] || name} Only metrics reported by the browser are available.</p>
      {!rows.length ? (
        <Empty title="No matching measurements">
          <button
            onClick={() => {
              filter('')
              choose('')
              page(0)
            }}
          >
            Reset filters
          </button>
        </Empty>
      ) : (
        <>
          <div className="grid2">
            <section className="panel pad stack">
              <div className="row spread">
                <h2>Distribution</h2>
                <span className="muted">
                  {n(stats.count)} {stats.count === 1 ? 'sample' : 'samples'}
                </span>
              </div>
              <div className="tk-dist">
                {[
                  ['Median', stats.p50],
                  ['75th percentile', stats.p75],
                  ['95th percentile', stats.p95],
                ].map(([label, value]) => (
                  <div key={label}>
                    <div className="row spread">
                      <span className="muted">{label}</span>
                      <strong>{formatValue(+value)}</strong>
                    </div>
                    <div className="tk-track">
                      <i style={{ width: (stats.p95 ? (+value / stats.p95) * 100 : 0) + '%' }} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="row spread muted tk-caption">
                <span>
                  {n(distinctSessions(filtered))} {distinctSessions(filtered) === 1 ? 'session' : 'sessions'}
                </span>
                <span>Mean · {formatValue(stats.mean!)}</span>
              </div>
            </section>
            <Trend events={filtered} name={name} replay={replay} />
          </div>
          <section className="panel">
            <header>
              <h2>Pages by 75th percentile</h2>
              <span className="muted">Replay opens the highest observed value</span>
            </header>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Page</th>
                    <th>Device</th>
                    <th>Samples</th>
                    <th>Median</th>
                    <th>75th percentile</th>
                    <th>Peak</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(start, start + 8).map((row) => {
                    const open = () => replay(row.peak.sessionId, row.peak.ts)
                    return (
                      <tr key={row.route + row.device} onClick={open}>
                        <td title={row.route} className="limit">
                          {row.route}
                        </td>
                        <td>{row.device}</td>
                        <td>{n(row.count)}</td>
                        <td>{formatValue(row.p50)}</td>
                        <td>
                          <div className="row">
                            <span className="tk-track">
                              <i style={{ width: (highest ? (row.p75 / highest) * 100 : 0) + '%' }} />
                            </span>
                            {formatValue(row.p75)}
                          </div>
                        </td>
                        <td>{formatValue(row.peak.value)}</td>
                        <td>
                          <button aria-label={'Replay peak on ' + row.route} className="icon play">
                            <Play fill="currentColor" />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <Pager count={rows.length} start={start} move={page} />
          </section>
          <p>
            The chart groups samples into equal time intervals between the first and last measurements. Select
            a bar to replay its 75th percentile sample.
          </p>
        </>
      )}
    </div>
  )
}

export default function Technical(props: View & { mode: 'errors' | 'performance' }) {
  return props.mode === 'errors' ? <Errors {...props} /> : <Performance {...props} />
}
