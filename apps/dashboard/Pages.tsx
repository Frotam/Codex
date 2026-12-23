import Journeys from './Journeys'
import Interactions from './Interactions'
import { lazy, Suspense, useState, useEffect } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { Detail, Visit } from '../../packages/model'
import { type View, api, SessionsTable, short, date, Empty } from './lib'
import Replay, { Findings } from './Replay'
import Live from './Live'
import Heatmaps from './Heatmaps'
import Technical from './Technical'
const Automation = lazy(() => import('../../packages/automation/Automation'))
function Library({ site, range, summary, revision, replay }: View) {
  const [filter, set] = useState<Record<string, string>>({}),
    [page, num] = useState(0),
    [result, show] = useState<{ sessions: Visit[]; total: number }>(),
    [error, fail] = useState('')
  const update = (key: string, value: string) => {
    set({ ...filter, [key]: value })
    num(0)
  }
  const fields = [
    ['device', 'All devices', 'Desktop', 'Mobile', 'Tablet'],
    ['route', 'All pages', ...new Set(summary.events.map((e) => e.route))],
  ]
  useEffect(() => {
    let closed = false
    const timer = setTimeout(() => {
      const query = new URLSearchParams({
        since: String(Math.max(0, Date.now() - range * 60000)),
        limit: '15',
        offset: String(page * 15),
      })
      for (const [k, v] of Object.entries(filter)) if (v) query.set(k, v)
      api('/sites/' + site.id + '/sessions?' + query)
        .then((r) => {
          if (!closed) {
            fail('')
            show(r)
            if (!r.sessions.length && page) num(0)
          }
        })
        .catch((e) => {
          if (!closed) fail(e.message)
        })
    }, 110)
    return () => {
      clearTimeout(timer)
      closed = true
    }
  }, [site.id, revision, range, page, filter])
  return (
    <div className="stack">
      <div className="row wrap">
        <input
          value={filter.q || ''}
          aria-label="Search sessions"
          placeholder="Find visitor, session or page"
          onChange={(e) => update('q', e.target.value)}
        />
        {fields.map(([key, label, ...options]) => (
          <select
            key={key}
            aria-label={label}
            value={filter[key] || ''}
            onChange={(e) => update(key, e.target.value)}
          >
            <option value="">{label}</option>
            {options.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        ))}
        <select
          aria-label="Error filter"
          value={filter.errors || ''}
          onChange={(e) => update('errors', e.target.value)}
        >
          <option value="">Any errors</option>
          <option value="yes">With errors</option>
          <option value="no">No errors</option>
        </select>
        <input
          aria-label="Minimum seconds"
          style={{ width: 114 }}
          type="number"
          min="0"
          placeholder="Min seconds"
          value={filter.minMs ? Number(filter.minMs) / 1000 : ''}
          onChange={(e) => update('minMs', e.target.value ? String(+e.target.value * 1000) : '')}
        />
        <input
          aria-label="Minimum clicks"
          style={{ width: 103 }}
          type="number"
          min="0"
          placeholder="Min clicks"
          value={filter.minClicks || ''}
          onChange={(e) => update('minClicks', e.target.value)}
        />
        <button
          className="link"
          onClick={() => {
            set({})
            num(0)
          }}
        >
          Clear
        </button>
      </div>
      {error ? (
        <div role="alert">{error}</div>
      ) : result ? (
        <div className="panel">
          <header>
            <h2>Recordings</h2>
            <span className="muted">
              {result.total} session{result.total !== 1 ? 's' : ''}
            </span>
          </header>
          <SessionsTable rows={result.sessions} replay={replay} />
          <div className="row pad spread">
            <span className="muted">
              Page {page + 1} of {Math.max(1, Math.ceil(result.total / 15))}
            </span>
            <div className="row">
              <button disabled={!page} onClick={() => num(page - 1)}>
                <ChevronLeft /> Previous
              </button>
              <button disabled={result.total <= (page + 1) * 15} onClick={() => num(page + 1)}>
                Next <ChevronRight />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="loading" />
      )}
    </div>
  )
}
function Investigations({ view }: { view: View }) {
  const [id, select] = useState('')
  const rows = view.summary.sessions
  const s = rows.find((s) => s.id === id) || rows.find((s) => s.errors) || rows[0]
  if (!s) return <Empty title="No sessions to investigate" />
  return (
    <div className="stack">
      <div className="row spread wrap">
        <select aria-label="Investigate session" value={s.id} onChange={(e) => select(e.target.value)}>
          {rows.map((s) => (
            <option key={s.id} value={s.id}>
              {date(s.start)} · {short(s.id)} · {s.errors} errors
            </option>
          ))}
        </select>
        <button onClick={() => view.replay(s.id)}>Open session replay</button>
      </div>
      <Findings key={s.id} id={s.id} view={view} />
    </div>
  )
}
export default function Pages({
  view,
  page,
  target,
  draft,
  create,
}: {
  view: View
  page: string
  target: { id: string; ts: number; live: boolean }
  draft?: Detail
  create: (d: Detail) => void
}) {
  switch (page) {
    case 'sessions':
      return <Library {...view} />
    case 'live':
      return <Live {...view} />
    case 'replay':
      return <Replay key={target.id} view={view} target={target} create={create} />
    case 'investigations':
      return <Investigations view={view} />
    case 'heatmaps':
      return <Heatmaps {...view} />
    case 'journeys':
      return <Journeys {...view} />
    case 'friction':
      return <Interactions {...view} />
    case 'errors':
    case 'performance':
      return <Technical mode={page} {...view} />
    case 'workflows':
    case 'history':
    case 'scanner':
      return (
        <Suspense fallback={<div className="loading" />}>
          <Automation site={view.site} draft={draft} mode={page} onNavigate={view.go} />
        </Suspense>
      )
    default:
      return <Empty title="In development" />
  }
}
