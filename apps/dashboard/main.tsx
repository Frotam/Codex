import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  Radio,
  Clapperboard,
  ScanSearch,
  Flame,
  Route,
  MousePointerClick,
  TriangleAlert,
  Gauge,
  ScanLine,
  Workflow,
  History,
  Settings2,
  PanelLeft,
  Search,
  ChevronsUpDown,
  LogOut,
  Plus,
  Globe2,
  ArrowUpRight,
  ChevronRight,
  RefreshCw,
  CalendarDays,
  Check,
  Activity,
} from 'lucide-react'
import '@fontsource-variable/inter'
import './style.css'
import { api, Brand, Modal, Install, short, fixture, Empty, type View } from './lib'
import { Auth, AddSite, Settings } from './Setup'
import type { Summary, Workspace, Site, Detail } from '../../packages/model'
import Overview from './Overview'
import Pages from './Pages'
const nav = [
  [
    'Workspace',
    [
      ['overview', 'Overview', LayoutDashboard],
      ['live', 'Live visitors', Radio],
      ['sessions', 'Session replay', Clapperboard],
      ['investigations', 'Investigations', ScanSearch],
    ],
  ],
  [
    'Behaviour',
    [
      ['heatmaps', 'Heatmaps', Flame],
      ['journeys', 'Journeys & funnels', Route],
      ['friction', 'Interactions', MousePointerClick],
    ],
  ],
  [
    'Technical',
    [
      ['errors', 'Errors', TriangleAlert],
      ['performance', 'Performance', Gauge],
      ['scanner', 'Site checks', ScanLine],
    ],
  ],
  [
    'Automation',
    [
      ['workflows', 'Workflows', Workflow],
      ['history', 'Run history', History],
    ],
  ],
] as const
const links = [...nav.flatMap((g) => [...g[1]]), ['settings', 'Settings', Settings2] as const]
const ranges = [
  [5, 'Last 5 minutes'],
  [30, 'Last 30 minutes'],
  [60, 'Last hour'],
  [1440, 'Last 24 hours'],
  [10080, 'Last 7 days'],
  [43200, 'Last 30 days'],
  [5256000, 'All time'],
] as const
function App() {
  const [w, enter] = useState<Workspace | null>(),
    [failed, fail] = useState('')
  useEffect(() => {
    api('/me')
      .then(enter)
      .catch((e) => {
        enter(null)
        if (e.message !== 'Sign in to continue') fail(e.message)
      })
    const logout = () => enter(null)
    addEventListener('logout', logout)
    return () => removeEventListener('logout', logout)
  }, [])
  if (w === undefined) return <div className="loading" />
  if (failed)
    return (
      <Empty title={failed}>
        <button onClick={() => location.reload()}>Reconnect</button>
      </Empty>
    )
  if (!w) return <Auth enter={enter} />
  return <Shell workspace={w} enter={enter} />
}
function Shell({ workspace: w, enter }: { workspace: Workspace; enter: (w: Workspace | null) => void }) {
  const [siteId, select] = useState(localStorage.getItem('sidhant:site') || ''),
    [modal, open] = useState(''),
    [query, search] = useState(''),
    [collapse, shrink] = useState(false)
  const measured = useRef(false),
    [timing, benchmark] = useState<number>()
  useEffect(() => {
    if (data && !measured.current && new URLSearchParams(location.search).has('timings')) {
      measured.current = true
      requestAnimationFrame(() => requestAnimationFrame(() => benchmark(Math.round(performance.now()))))
    }
  })
  const [page, setPage] = useState('overview'),
    [range, period] = useState(60),
    [target, watch] = useState({ id: '', ts: 0, live: false }),
    [draft, edit] = useState<Detail>()
  const [data, setData] = useState<Summary>(),
    [error, fail] = useState(''),
    [connected, connect] = useState(false),
    [revision, update] = useState(0),
    [spin, refresh] = useState(0)
  const site = w.sites.find((s) => s.id === siteId) || w.sites[0],
    id = site?.id
  const go = (p: string) => {
    setPage(p)
    open('')
    search('')
    edit(undefined)
    window.scrollTo(0, 0)
  }
  function replay(id: string, ts = 0, live = false) {
    watch({ id, ts, live })
    go('replay')
  }
  function switchTo(i: string) {
    localStorage.setItem('sidhant:site', i)
    select(i)
    if (i !== id) setData(undefined)
    go('overview')
  }
  const register = async (i: string) => {
    try {
      enter(await api('/me'))
      switchTo(i)
      open('install')
    } catch (e: any) {
      fail(e.message)
    }
  }
  const logout = async () => {
    await api('/logout', 'POST', {})
    enter(null)
  }
  const save = async (changes: Partial<Site>) => {
    const v = await api('/sites/' + id, 'PATCH', changes)
    enter({ ...w, sites: w.sites.map((s) => (s.id === id ? v : s)) })
    refresh((x) => x + 1)
  }
  const remove = async () => {
    if (prompt('Enter website name to permanently delete ' + site.name + ' and its data.') !== site.name)
      return
    try {
      await api('/sites/' + id, 'DELETE')
      enter(await api('/me'))
      switchTo('')
    } catch (e: any) {
      fail(e.message)
    }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        open('search')
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    if (!id) return
    let closed = false,
      ws: WebSocket,
      timeout: number,
      delay = 0
    const emit = () => {
      if (!delay)
        delay = window.setTimeout(() => {
          delay = 0
          update((x) => x + 1)
        }, 240)
    }
    function start() {
      ws = new WebSocket('ws://' + location.host + '/api/ws?siteId=' + encodeURIComponent(id))
      ws.onopen = () => {
        if (!closed) {
          connect(true)
          emit()
        }
      }
      ws.onmessage = emit
      ws.onclose = () => {
        if (!closed) {
          connect(false)
          timeout = window.setTimeout(start, 3500)
        }
      }
    }
    start()
    addEventListener('refresh-site', emit)
    const tick = setInterval(emit, 10000)
    return () => {
      removeEventListener('refresh-site', emit)
      closed = true
      clearInterval(tick)
      clearTimeout(timeout)
      clearTimeout(delay)
      ws.close()
      connect(false)
    }
  }, [id])
  useEffect(() => {
    if (!id) return
    let ignore = false
    api('/sites/' + id + '/summary?since=' + Math.max(0, Date.now() - range * 60000))
      .then((v) => {
        if (!ignore) {
          setData(v)
          fail('')
        }
      })
      .catch((e) => {
        if (!ignore) fail(e.message)
      })
    return () => {
      ignore = true
    }
  }, [id, range, revision, spin])
  if (!site)
    return (
      <div className="start">
        <Brand />
        <div className="panel pad stack">
          <h1>Connect a website</h1>
          <AddSite workspace={w} done={register} />
        </div>
        <button onClick={logout} className="link">
          Sign out
        </button>
      </div>
    )
  const last = Math.max(site.lastEvent || 0, data?.sessions[0]?.received || 0) || null
  const summary = data || { events: [], sessions: [], truncated: false }
  const view: View = {
    site: { ...site, lastEvent: last },
    summary,
    go,
    replay,
    connected,
    save,
    revision,
    range,
  }
  const title = links.find((l) => l[0] === page)?.[1] || 'Session viewer'
  const active = new Set(summary.sessions.filter((s) => s.status === 'active').map((s) => s.visitorId)).size
  const found = query.trim().toLowerCase()
  return (
    <div className={'shell ' + (collapse ? 'thin' : '')}>
      <aside className="sidebar">
        <Brand />
        <button className="sitepick" onClick={() => open('sites')} title={site.name}>
          <span className="siteicon">
            <Globe2 />
          </span>
          <div>
            <strong>{site.name}</strong>
            <small>{new URL(site.url).host}</small>
          </div>
          <ChevronsUpDown />
        </button>
        <nav>
          {nav.map(([group, items]) => (
            <section key={group}>
              <h4>{group}</h4>
              {items.map(([key, label, Icon]) => (
                <button
                  key={key}
                  title={label}
                  className={(page === 'replay' ? 'sessions' : page) === key ? 'selected' : ''}
                  onClick={() => go(key)}
                >
                  <Icon />
                  <span>{label}</span>
                  {key === 'live' && <small className="count">{active}</small>}
                </button>
              ))}
            </section>
          ))}
        </nav>
        <footer>
          <button
            className={page === 'settings' ? 'selected' : ''}
            onClick={() => go('settings')}
            title="Settings"
          >
            <Settings2 />
            <span>Settings</span>
          </button>
          <button className="account" onClick={() => open('account')}>
            <b>{w.user.name.substring(0, 2).toUpperCase()}</b>
            <div>
              <strong>{w.user.name}</strong>
              <small>{w.orgs.find((o) => o.id === site.orgId)?.name}</small>
            </div>
            <ChevronsUpDown />
          </button>
        </footer>
      </aside>
      <main>
        <header className="topbar">
          <div className="row">
            <button className="icon" aria-label="Toggle sidebar" onClick={() => shrink(!collapse)}>
              <PanelLeft />
            </button>
            <span className="divider" />
            <span className="muted crumb">
              {nav.find((g) => g[1].some((l) => l[0] === page))?.[0] || 'Workspace'}
            </span>
            <ChevronRight size={14} className="muted crumb" />
            {title}
          </div>
          <div className="row">
            <button className="search" onClick={() => open('search')}>
              <Search />
              <span>Search</span>
              <kbd>⌘ K</kbd>
            </button>
            <span className="divider" />
            <div className="row connection" title="Dashboard WebSocket">
              <i className={'dot ' + (connected ? 'ok' : '')} />
              {connected ? 'Connected' : 'Reconnecting'}
            </div>
          </div>
        </header>
        <div className="content">
          {timing !== undefined && (
            <p className="muted">Local measurement · First dashboard render {timing} ms from navigation</p>
          )}
          <div className="heading">
            <h1>{title}</h1>
            <div className="row wrap">
              {page !== 'settings' &&
                page !== 'replay' &&
                page !== 'live' &&
                !['workflows', 'history', 'scanner'].includes(page) && (
                  <label className="range">
                    <CalendarDays />
                    <select aria-label="Time range" value={range} onChange={(e) => period(+e.target.value)}>
                      {ranges.map(([v, label]) => (
                        <option key={v} value={v}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              {page === 'overview' && (
                <>
                  <button
                    className="icon bordered"
                    aria-label="Refresh"
                    onClick={() => refresh((x) => x + 1)}
                  >
                    <RefreshCw key={spin} className={spin ? 'refresh' : ''} />
                  </button>
                  <button className="primary" onClick={() => go('live')}>
                    <Radio />
                    View live
                  </button>
                </>
              )}
              {page === 'settings' && (
                <button onClick={() => open('add')}>
                  <Plus />
                  Add website
                </button>
              )}
            </div>
          </div>
          {error && (
            <div role="alert">
              {error} <button onClick={() => refresh((x) => x + 1)}>Retry</button>
            </div>
          )}
          {summary.truncated && (
            <p className="notice">
              Showing up to 2,000 recent sessions and 25,000 recent events. Narrow the time range for complete
              totals.
            </p>
          )}
          {!site.enabled && <p className="notice">Tracking is disabled for this site.</p>}
          {page === 'overview' && !last && (
            <div className="notice row spread">
              Waiting for your first visit.{' '}
              {fixture(site) ? (
                <a className="button" href={fixture(site)} rel="noreferrer" target="_blank">
                  Open sample <ArrowUpRight />
                </a>
              ) : (
                <button onClick={() => open('install')}>Install SDK</button>
              )}
            </div>
          )}
          <div key={id + page}>
            {!data && !error ? (
              <div className="loading" />
            ) : page === 'overview' ? (
              <Overview {...view} />
            ) : page === 'settings' ? (
              <Settings
                site={view.site}
                save={save}
                remove={remove}
                org={w.orgs.find((o) => o.id === site.orgId)?.name || ''}
              />
            ) : (
              <Pages
                view={view}
                page={page}
                target={target}
                draft={draft}
                create={(d: Detail) => {
                  go('workflows')
                  edit(d)
                }}
              />
            )}
          </div>
        </div>
      </main>
      {modal && (
        <Modal
          close={() => open('')}
          title={
            (
              {
                account: 'Your account',
                sites: 'Websites',
                add: 'Register website',
                install: 'Connect ' + site.name,
                search: 'Search workspace',
              } as any
            )[modal]
          }
        >
          {modal === 'install' ? (
            <Install site={view.site} />
          ) : modal === 'account' ? (
            <div className="stack">
              <h3>{w.user.name}</h3>
              <p>Local administrator · {w.orgs.map((o) => o.name).join(', ')}</p>
              <button onClick={logout}>
                <LogOut />
                Sign out
              </button>
            </div>
          ) : modal === 'add' ? (
            <AddSite workspace={w} done={register} />
          ) : modal === 'sites' ? (
            <div className="stack">
              {w.sites.map((s) => (
                <button className="spread" key={s.id} onClick={() => switchTo(s.id)}>
                  {s.name} · {w.orgs.find((o) => o.id === s.orgId)?.name}
                  {s.id === id && <Check />}
                </button>
              ))}
              <button className="primary" onClick={() => open('add')}>
                <Plus />
                Add website
              </button>
            </div>
          ) : (
            <div className="stack">
              <input
                autoFocus
                placeholder="Find a page, visitor, session or route"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <div className="results">
                {links
                  .filter((l) => l[1].toLowerCase().includes(found))
                  .map(([p, label, Icon]) => (
                    <button key={p} onClick={() => go(p)}>
                      <Icon />
                      {label}
                    </button>
                  ))}
                {summary.sessions
                  .filter((s) =>
                    [s.visitorId, s.id, s.route, s.entry].some((v) => v.toLowerCase().includes(found)),
                  )
                  .slice(0, 15)
                  .map((s) => (
                    <button key={s.id} onClick={() => replay(s.id)}>
                      <Activity />
                      {short(s.visitorId)} · {s.route}
                    </button>
                  ))}
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
