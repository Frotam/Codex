import React, { useMemo, useState, useRef } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ChevronRight,
  Filter,
  GitBranch,
  LogIn,
  LogOut,
  PenLine,
  Play,
  Plus,
  Repeat2,
  Trash2,
} from 'lucide-react'
import { journeys } from '../../packages/analytics/aggregate'
import { Avatar, Empty, Modal, date, dur, n, short, type View } from './lib'
import './journeys.css'

type Journey = ReturnType<typeof journeys>
type Edge = Journey['edges'][number]
const pct = (v: number | null) => (v === null ? '—' : n(v * 100) + '%')
const elapsed = (ms: number) =>
  ms < 1000 ? n(Math.round(ms)) + ' ms' : ms < 60000 ? n(ms / 1000) + ' s' : dur(ms)
const quantity = (count: number, noun: string) => n(count) + ' ' + noun + (count === 1 ? '' : 's')

function Flow({ model }: { model: Journey }) {
  const [choice, select] = useState('')
  const options = model.nodes.slice().sort((a, b) => b.visits - a.visits)
  const node = options.find((item) => item.route === choice) || options[0]
  if (!node)
    return (
      <div className="panel">
        <Empty title="No page views in this period">
          Widen the time range or select a different visitor.
        </Empty>
      </div>
    )
  const inbound = model.edges.filter((edge) => edge.to === node.route)
  const outbound = model.edges.filter((edge) => edge.from === node.route)
  const y = (index: number, size: number, height: number) => height / 2 + (index - (size - 1) / 2) * 76
  const size = (edges: Edge[], end: number) => Math.min(4, edges.length) + Number(end > 0)
  const count = Math.max(3, size(inbound, node.entries), size(outbound, node.lastSeen))
  const height = count * 76 + 16
  function side(edges: Edge[], terminal: number, left: boolean) {
    const rows: Array<{ route: string; weight: number; edge?: Edge }> = edges.slice(0, 4).map((edge) => ({
      route: left ? edge.from : edge.to,
      weight: edge.count,
      edge,
    }))
    if (terminal) rows.push({ route: left ? 'Session entry' : 'Last observed', weight: terminal })
    return (
      <div className={'jy-side ' + (left ? 'jy-in' : 'jy-out')}>
        <svg aria-hidden="true" viewBox={'0 0 100 ' + height} preserveAspectRatio="none">
          {rows.map(({ weight, edge }, i) => {
            const outside = y(i, rows.length, height)
            const centre = height / 2 + (i - (rows.length - 1) / 2) * 21
            const d = left
              ? 'M0 ' + outside + ' C50 ' + outside + ' 50 ' + centre + ' 100 ' + centre
              : 'M0 ' + centre + ' C50 ' + centre + ' 50 ' + outside + ' 100 ' + outside
            return (
              <path
                key={i}
                d={d}
                strokeWidth={2 + 18 * Math.sqrt(weight / node.visits)}
                fill="none"
                stroke={edge ? (left ? '#5f9dff' : '#45d5b2') : '#8892a6'}
                opacity={edge?.count ? 0.55 : 0.32}
              />
            )
          })}
        </svg>
        {rows.map(({ route, weight, edge }, i) => {
          const item = { style: { top: y(i, rows.length, height) - 31 } }
          if (!edge)
            return (
              <div key="terminal" {...item} className="jy-node jy-terminal">
                <div className="row">
                  {left ? <LogIn size={15} /> : <LogOut size={15} />}
                  <span>{route}</span>
                  <b>{n(weight)}</b>
                </div>
                <small>{pct(weight / node.visits)} of visits</small>
              </div>
            )
          const detail = quantity(edge.sessions, 'session') + ' · ' + elapsed(edge.meanMs) + ' avg'
          return (
            <button
              key={route}
              {...item}
              className="jy-node"
              onClick={() => select(route)}
              title={
                route +
                ' · ' +
                quantity(edge.count, 'transition') +
                ' · ' +
                detail +
                ' · ' +
                quantity(edge.errors, 'error')
              }
              aria-label={'Focus on ' + route}
            >
              <span className="row">
                {route === node.route && <Repeat2 size={14} />}
                <span className="mono">{route}</span>
                <b>{n(weight)}</b>
              </span>
              <small>{detail}</small>
            </button>
          )
        })}
      </div>
    )
  }
  return (
    <section className="panel">
      <header>
        <div className="row">
          <GitBranch size={17} className="blueText" />
          <h2>Page flow</h2>
        </div>
        <select
          className="jy-select"
          aria-label="Focus page"
          value={node.route}
          onChange={(e) => select(e.target.value)}
        >
          {options.map((item) => (
            <option key={item.route}>{item.route}</option>
          ))}
        </select>
      </header>
      <div className="scroll">
        <div className="jy-map">
          <div className="jy-labels">
            <span>Previous page</span>
            <ArrowRight size={14} />
            <span>Focus page</span>
            <ArrowRight size={14} />
            <span>Next page</span>
          </div>
          <div className="jy-graph" style={{ height }}>
            {side(inbound, node.entries, true)}
            <div className="jy-focus">
              <span className="mono" title={node.route}>
                {node.route}
              </span>
              <strong>
                {n(node.visits)} <small>{node.visits === 1 ? 'visit' : 'visits'}</small>
              </strong>
              <span>
                {quantity(node.repeats, 'revisit')} ·{' '}
                <span className={node.errors ? 'red' : ''}>{quantity(node.errors, 'error')}</span>
              </span>
            </div>
            {side(outbound, node.lastSeen, false)}
          </div>
        </div>
      </div>
      <div className="jy-caption">
        Wider lines show more visits.{' '}
        {inbound.length > 4 || outbound.length > 4 ? 'Showing up to four routes on each side. ' : ''}The last
        observed page may still be open.
      </div>
    </section>
  )
}

function Editor({ view, close, routes }: { view: View; close: () => void; routes: string[] }) {
  const initial = view.site.settings.funnel
  const [steps, edit] = useState(() => (initial?.length ? [...initial] : ['', '']))
  const [busy, pending] = useState(false),
    [failure, fail] = useState('')
  const inFlight = useRef(false)
  function shift(i: number, delta: number) {
    const copy = [...steps]
    copy[i] = steps[i + delta]
    copy[i + delta] = steps[i]
    edit(copy)
  }
  async function commit(funnel: string[]) {
    if (inFlight.current) return
    if (funnel.some((route) => !/^\/(?!\/)[^\s?#]*$/.test(route))) {
      fail('Enter a page path beginning with / and omit query strings and fragments.')
      return
    }
    inFlight.current = true
    pending(true)
    fail('')
    try {
      await view.save({ settings: { ...view.site.settings, funnel } })
      close()
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Could not save this funnel.')
    } finally {
      pending(false)
      inFlight.current = false
    }
  }
  return (
    <Modal
      title={initial?.length ? 'Edit funnel' : 'Create funnel'}
      close={() => {
        if (!inFlight.current) close()
      }}
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          void commit(steps.map((s) => s.trim()))
        }}
      >
        <p>
          Choose at least two exact page paths. Each session must visit them in order. Other pages can appear
          between steps.
        </p>
        <datalist id="jy-routes">
          {routes.map((route) => (
            <option key={route} value={route} />
          ))}
        </datalist>
        {steps.map((step, i) => (
          <div key={i} className="row jy-step">
            <span>{i + 1}</span>
            <input
              type="text"
              list="jy-routes"
              autoComplete="off"
              aria-label={'Step ' + (i + 1) + ' route'}
              placeholder="Choose or type a path"
              maxLength={512}
              required
              value={step}
              onChange={(e) => edit(steps.map((s, j) => (j === i ? e.target.value : s)))}
            />
            <button
              type="button"
              className="icon"
              aria-label={'Move step ' + (i + 1) + ' up'}
              disabled={!i || busy}
              onClick={() => shift(i, -1)}
            >
              <ArrowUp />
            </button>
            <button
              type="button"
              className="icon"
              aria-label={'Move step ' + (i + 1) + ' down'}
              disabled={i === steps.length - 1 || busy}
              onClick={() => shift(i, 1)}
            >
              <ArrowDown />
            </button>
            <button
              type="button"
              className="icon"
              aria-label={'Remove step ' + (i + 1)}
              disabled={steps.length <= 2 || busy}
              onClick={() => edit(steps.filter((_, j) => j !== i))}
            >
              <Trash2 />
            </button>
          </div>
        ))}
        <button type="button" onClick={() => edit([...steps, ''])} disabled={busy || steps.length >= 100}>
          <Plus />
          Add step
        </button>
        {failure && <div role="alert">{failure}</div>}
        <div className="row spread">
          {initial?.length ? (
            <button
              type="button"
              className="link red"
              disabled={busy}
              onClick={() => {
                if (confirm('Remove this funnel configuration? Your recorded activity will stay intact.'))
                  void commit([])
              }}
            >
              Remove funnel
            </button>
          ) : (
            <span />
          )}
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save funnel'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function Funnel({ model, configure }: { model: Journey; configure: () => void }) {
  const final = model.funnel.at(-1)
  return (
    <section className="panel">
      <header>
        <h2>Conversion funnel</h2>
        <button onClick={configure}>
          {final ? (
            <>
              <PenLine />
              Edit funnel
            </>
          ) : (
            <>
              <Plus />
              Create funnel
            </>
          )}
        </button>
      </header>
      {final ? (
        <div className="jy-funnel stack">
          <div className="row wrap">
            <strong>{pct(final.fraction)}</strong>
            <span className="muted">
              {n(final.sessions)} of {quantity(model.funnel[0].sessions, 'session')} reached the final step
            </span>
          </div>
          {model.funnel.map((step, i) => (
            <div key={i} className="jy-level">
              <div className="row">
                <span className="jy-number">{i + 1}</span>
                <span className="mono" title={step.route}>
                  {step.route}
                </span>
                <b>{n(step.sessions)}</b>
                <span>{pct(step.fraction)}</span>
              </div>
              <div className="jy-track">
                <i style={{ width: (step.fraction ?? 0) * 100 + '%' }} />
              </div>
              {step.leftBeforeNext !== null && (
                <small>{n(step.leftBeforeNext)} did not reach the next step in this view</small>
              )}
            </div>
          ))}
          <p>Percentages use sessions that reached step one. A session can still be in progress.</p>
        </div>
      ) : (
        <div className="jy-callout">
          <Filter size={23} />
          <h3>Define a sequence of pages</h3>
          <p>Choose the routes that matter to your site to see how many sessions reach each step.</p>
        </div>
      )}
    </section>
  )
}

const tabs = ['Common paths', 'Transitions', 'Pages', 'Sessions'] as const
type Tab = (typeof tabs)[number]

function PathTable({ model, view }: { model: Journey; view: View }) {
  const [tab, select] = useState<Tab>('Common paths'),
    [skip, move] = useState(0)
  const visits = new Map(view.summary.sessions.map((s) => [s.id, s]))
  const recent = model.paths.slice().sort((a, b) => b.times[0] - a.times[0])
  const common = new Map<string, typeof recent>()
  for (const entry of recent) {
    const key = JSON.stringify(entry.path)
    if (!common.has(key)) common.set(key, [])
    common.get(key)!.push(entry)
  }
  const ranked = [...common.values()].sort((a, b) => b.length - a.length)
  const total =
    tab === 'Common paths'
      ? ranked.length
      : tab === 'Transitions'
        ? model.edges.length
        : tab === 'Pages'
          ? model.nodes.length
          : recent.length
  const index = skip < total ? skip : 0,
    limit = 8
  const windowed = <T,>(items: T[]) => items.slice(index, index + limit)
  function trail(entry: Journey['paths'][number]) {
    const visited = new Set<string>()
    return (
      <div className="jy-trail">
        {entry.path.slice(0, 20).map((route, i) => {
          const repeated = visited.has(route)
          visited.add(route)
          return (
            <React.Fragment key={i}>
              {i > 0 && <ChevronRight size={13} />}
              <button
                className="mono"
                onClick={() => view.replay(entry.sessionId, entry.times[i])}
                title={'Replay ' + route + ' · ' + date(entry.times[i])}
              >
                {repeated && <Repeat2 />}
                {route}
              </button>
            </React.Fragment>
          )
        })}
        {entry.path.length > 20 && (
          <button className="link" onClick={() => view.replay(entry.sessionId, entry.times[20])}>
            +{n(entry.path.length - 20)} in replay
          </button>
        )}
      </div>
    )
  }
  function play(entry: Journey['paths'][number]) {
    return (
      <button
        className="icon play"
        aria-label={'Replay session ' + short(entry.sessionId)}
        onClick={() => view.replay(entry.sessionId, entry.times[0])}
      >
        <Play fill="currentColor" />
      </button>
    )
  }
  return (
    <section className="panel jy-table">
      <header>
        <div className="row wrap">
          {tabs.map((t) => (
            <button
              key={t}
              aria-pressed={t === tab}
              onClick={() => {
                select(t)
                move(0)
              }}
            >
              {t}
            </button>
          ))}
        </div>
        <span className="muted">{n(total)} total</span>
      </header>
      {!total ? (
        <Empty title="No transitions recorded">
          A session needs at least two page views to show a transition.
        </Empty>
      ) : (
        <div className="scroll">
          {tab === 'Common paths' ? (
            <table>
              <thead>
                <tr>
                  <th>Observed sequence</th>
                  <th>Sessions</th>
                  <th>Share</th>
                  <th>Latest</th>
                </tr>
              </thead>
              <tbody>
                {windowed(ranked).map((list) => (
                  <tr key={list[0].sessionId}>
                    <td>{trail(list[0])}</td>
                    <td>{n(list.length)}</td>
                    <td>{pct(list.length / model.paths.length)}</td>
                    <td>{play(list[0])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : tab === 'Transitions' ? (
            <table>
              <thead>
                <tr>
                  <th>From</th>
                  <th>To</th>
                  <th>Sessions</th>
                  <th>Transitions</th>
                  <th>Outgoing share</th>
                  <th>Avg. elapsed</th>
                  <th>Errors</th>
                </tr>
              </thead>
              <tbody>
                {windowed(model.edges).map((e) => (
                  <tr key={JSON.stringify([e.from, e.to])}>
                    <td className="limit mono" title={e.from}>
                      {e.from}
                    </td>
                    <td className="limit mono" title={e.to}>
                      {e.to}
                    </td>
                    <td>{n(e.sessions)}</td>
                    <td>{n(e.count)}</td>
                    <td>{pct(e.frequency)}</td>
                    <td>{elapsed(e.meanMs)}</td>
                    <td className={e.errors ? 'red' : ''}>{n(e.errors)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : tab === 'Pages' ? (
            <table>
              <thead>
                <tr>
                  <th>Page</th>
                  <th>Visits</th>
                  <th>Entries</th>
                  <th>Last observed</th>
                  <th>Revisits</th>
                  <th>Errors</th>
                </tr>
              </thead>
              <tbody>
                {windowed(model.nodes).map((node) => (
                  <tr key={node.route}>
                    <td className="limit mono" title={node.route}>
                      {node.route}
                    </td>
                    <td>{n(node.visits)}</td>
                    <td>{n(node.entries)}</td>
                    <td>{n(node.lastSeen)}</td>
                    <td>{n(node.repeats)}</td>
                    <td className={node.errors ? 'red' : ''}>{n(node.errors)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Visitor</th>
                  <th>Started</th>
                  <th>Observed sequence</th>
                  <th>Duration</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {windowed(recent).map((entry) => {
                  const visit = visits.get(entry.sessionId)
                  return (
                    <tr key={entry.sessionId}>
                      <td>
                        <div className="row mono">
                          {visit && <Avatar id={visit.visitorId} />}
                          {visit ? short(visit.visitorId) : '—'}
                        </div>
                      </td>
                      <td>{date(visit?.start ?? entry.times[0])}</td>
                      <td>{trail(entry)}</td>
                      <td>{visit ? dur(visit.last - visit.start) : '—'}</td>
                      <td>{play(entry)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
      {total > limit && (
        <div className="row spread jy-caption">
          <span>
            {index + 1}–{Math.min(index + limit, total)} of {n(total)}
          </span>
          <div className="row">
            <button disabled={index === 0} onClick={() => move(index - limit)}>
              Previous
            </button>
            <button disabled={index + limit >= total} onClick={() => move(index + limit)}>
              Next
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

export default function Journeys(view: View) {
  const { site, summary } = view
  const [visitor, choose] = useState(''),
    [editing, edit] = useState(false)
  const visitors = [...new Set(summary.sessions.map((s) => s.visitorId))]
  const routes = [
    ...new Set(summary.events.filter((e) => e.type === 'page' || e.type === 'route').map((e) => e.route)),
  ]
  const model = useMemo(() => {
    const ids = new Set(summary.sessions.filter((v) => v.visitorId === visitor).map((v) => v.id))
    const events = visitor ? summary.events.filter((e) => ids.has(e.sessionId)) : summary.events
    return journeys(events, site.settings.funnel ?? [])
  }, [summary, visitor, site.settings.funnel])
  return (
    <div className="stack">
      <div className="row spread wrap">
        <div className="row muted">
          {quantity(model.paths.length, 'session')} · {quantity(model.nodes.length, 'page')} ·{' '}
          {quantity(
            model.edges.reduce((sum, e) => sum + e.count, 0),
            'transition',
          )}
        </div>
        <select
          className="jy-select"
          aria-label="Journey visitor"
          value={visitor}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">All visitors</option>
          {visitor && !visitors.includes(visitor) && (
            <option value={visitor}>{short(visitor)} · outside range</option>
          )}
          {visitors.map((id) => (
            <option value={id} key={id}>
              Visitor {short(id)}
            </option>
          ))}
        </select>
      </div>
      <div className="jy-layout">
        <Flow model={model} />
        <Funnel model={model} configure={() => edit(true)} />
      </div>
      {!!model.paths.length && <PathTable key={visitor + ':' + view.range} view={view} model={model} />}
      {editing && <Editor view={view} close={() => edit(false)} routes={routes} />}
    </div>
  )
}
