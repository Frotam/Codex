import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Maximize,
  Pause,
  Play,
  RotateCcw,
  Workflow,
  Trash2,
  ScanSearch,
  Video,
  Clock,
  TriangleAlert,
  Radio,
} from 'lucide-react'
import type { Detail, Site, Hit } from '../../packages/model'
import { api, Empty, Timeline, type View, dur, time, short, date, ago, useClock } from './lib'
import './replay.css'

const playerOrigin =
  location.protocol +
  '//' +
  (location.hostname === 'localhost' ? '127.0.0.1' : 'localhost') +
  ':' +
  location.port
type FrameProps = {
  site: Site
  sessionId: string
  ts: number
  width?: number
  height?: number
  onUnavailable?: () => void
}
type Capture = { records: any[]; cursor: number; more: boolean }
type Action = {
  action: string
  ms?: number
  value?: any
  records?: any[]
  live?: boolean
  width?: number
  height?: number
}
function useRecording({ site, sessionId, ts, width, height, onUnavailable }: FrameProps, live = false) {
  const begin = useRef(performance.now()),
    [timing, measure] = useState<number>()
  const frame = useRef<HTMLIFrameElement>(null),
    [ready, setReady] = useState(false),
    [error, fail] = useState(''),
    [start, from] = useState(0),
    [total, length] = useState(0),
    [ms, set] = useState(0),
    [playing, play] = useState(false),
    [latest, receive] = useState(0),
    [waiting, wait] = useState(true)
  const handle = useRef(onUnavailable)
  handle.current = onUnavailable
  const send = (m: Action) => frame.current?.contentWindow?.postMessage(m, playerOrigin)
  useEffect(() => {
    const read = (e: MessageEvent) => {
      if (e.origin !== playerOrigin || e.source !== frame.current?.contentWindow) return
      switch (e.data.action) {
        case 'ready':
          setReady(true)
          break
        case 'built':
          wait(false)
          if (!width && new URLSearchParams(location.search).has('timings'))
            requestAnimationFrame(() =>
              requestAnimationFrame(() => measure((v) => v ?? Math.round(performance.now() - begin.current))),
            )
          break
        case 'clock':
          if (Number.isFinite(e.data.ms)) set(Math.max(0, e.data.ms))
          play(e.data.playing)
          break
        case 'finish':
          play(false)
          break
        case 'failure':
          fail('This recording could not be reconstructed.')
          handle.current?.()
      }
    }
    window.addEventListener('message', read)
    return () => window.removeEventListener('message', read)
  }, [])
  useEffect(() => {
    let gone = false,
      cursor = 0,
      next: number,
      initial = true,
      frames: any[] = []
    const missing = () => {
      fail('No usable DOM snapshot. Sampling, privacy rules or a delivery gap may limit replay.')
      handle.current?.()
    }
    const timer = window.setTimeout(() => {
      if (!ready) {
        fail('The isolated player did not load. Check both loopback addresses.')
        handle.current?.()
      }
    }, 12000)
    if (!ready) return () => clearTimeout(timer)
    const fetchRecording = async () => {
      try {
        let pending = true,
          chunk: any[] = []
        while (pending && !gone) {
          const res = await api<Capture>(
            '/sites/' + site.id + '/sessions/' + sessionId + '/recording?after=' + cursor,
          )
          cursor = res.cursor
          pending = res.more
          chunk.push(...res.records)
        }
        if (gone) return
        chunk.sort((a, b) => a.timestamp - b.timestamp)
        if (chunk.length) receive(chunk.at(-1).timestamp)
        if (initial) {
          frames.push(...chunk)
          if (!frames.some((e) => e.type === 2) || !frames.some((e) => e.type === 4)) {
            missing()
            return
          }
          const t0 = frames[0].timestamp,
            t1 = frames.at(-1).timestamp,
            span = Math.max(1, t1 - t0)
          const offset = live ? span + 1 : ts ? Math.min(span + 1, Math.max(1, ts - t0 + 50)) : 1
          from(t0)
          length(span)
          set(offset)
          fail('')
          send({ action: 'init', records: frames, live, ms: offset, width, height })
          frames = []
          initial = false
        } else if (chunk.length) {
          send({ action: 'append', records: chunk })
          fail('')
        }
      } catch (e: any) {
        if (!gone) {
          fail(e.message)
          handle.current?.()
        }
      } finally {
        if (live && !gone) next = window.setTimeout(fetchRecording, 1200)
      }
    }
    void fetchRecording()
    return () => {
      gone = true
      clearTimeout(timer)
      clearTimeout(next)
    }
  }, [ready, site.id, sessionId, ts, live, width, height])
  const viewport = (
    <div className="rp-screen">
      {timing !== undefined && <span className="rp-diagnostic">First reconstruction {timing} ms</span>}
      <iframe
        title="Isolated session recording"
        ref={frame}
        sandbox="allow-scripts allow-same-origin"
        referrerPolicy="no-referrer"
        src={playerOrigin + '/player.html'}
        tabIndex={-1}
      />
      {error ? (
        <div className="rp-mask">
          <Empty title={error} />
        </div>
      ) : (
        waiting && (
          <div className="rp-mask">
            <span>Reconstructing viewport…</span>
          </div>
        )
      )}
    </div>
  )
  return { viewport, send, start, total, ms: Math.min(ms, total), playing, error, latest }
}
export function Snapshot(p: FrameProps) {
  return useRecording(p).viewport
}

function Controls({ view, detail, live, ts }: { view: View; detail: Detail; live: boolean; ts: number }) {
  const { session: s, events } = detail
  const { viewport, send, total, start, ms, playing, error, latest } = useRecording(
    { site: view.site, sessionId: s.id, ts },
    live,
  )
  const wrap = useRef<HTMLDivElement>(null)
  const [filter, choose] = useState(''),
    [speed, change] = useState(1),
    [skip, enable] = useState(true)
  const seek = (time: number) => send({ action: 'seek', ms: Math.max(1, Math.min(total + 1, time)) })
  const list = events.filter((e) => e.type !== 'heartbeat' && e.type !== 'move')
  const current = live ? Date.now() : start + ms
  const at = list.findLast((e) => e.ts <= current)
  const rows = filter ? list.filter((e) => e.type === filter) : list
  const onSelect = (e: Hit) => (live ? view.replay(s.id, e.ts) : seek(e.ts - start + 50))
  return (
    <div className="rp-grid">
      <div className="stack">
        <div className="panel rp-stage" ref={wrap}>
          <div className="rp-info row spread">
            <span className="row">
              <Video />
              {at?.route || s.entry}
            </span>
            {live ? (
              <span>
                <i className={'dot ' + (view.connected ? 'ok' : '')} />{' '}
                {view.connected ? 'Connected' : 'Reconnecting'} · Last receipt {ago(s.received)}
              </span>
            ) : (
              <span>Read only</span>
            )}
          </div>
          <div className="rp-holder">{viewport}</div>
          <div className="rp-foot">
            {live ? (
              <div className="row spread">
                <span className="row">
                  <Radio size={16} className="green" />
                  {s.status} · {latest ? 'Last recorded frame ' + ago(latest) : 'Waiting for frames'}
                </span>
                <button onClick={() => view.replay(s.id)}>Open replay</button>
              </div>
            ) : (
              <>
                <div className="rp-track">
                  {list
                    .filter((e) => e.type.endsWith('error') || ['route', 'page', 'click'].includes(e.type))
                    .map((e) => (
                      <i
                        key={e.id}
                        style={{
                          left: Math.min(100, Math.max(0, ((e.ts - start) * 100) / total)) + '%',
                          background: e.type.includes('error')
                            ? 'var(--red)'
                            : e.type === 'click'
                              ? '#78869a'
                              : 'var(--green)',
                        }}
                      />
                    ))}
                  <input
                    aria-label="Playback position"
                    type="range"
                    min={0}
                    max={total || 1}
                    disabled={!total}
                    value={ms}
                    onChange={(e) => seek(+e.target.value)}
                  />
                </div>
                <div className="row spread wrap">
                  <div className="row">
                    <button className="icon" title="Restart" disabled={!total} onClick={() => seek(1)}>
                      <RotateCcw />
                    </button>
                    <button
                      className="primary"
                      aria-label={playing ? 'Pause' : 'Play'}
                      disabled={!total || !!error}
                      onClick={() =>
                        send({ action: playing ? 'pause' : 'play', ms: ms >= total - 1 ? 0 : ms })
                      }
                    >
                      {playing ? <Pause /> : <Play fill="currentColor" />}
                    </button>
                    <span className="mono">
                      {dur(ms)} / {dur(total)}
                    </span>
                  </div>
                  <div className="row">
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={skip}
                        onChange={(e) => {
                          enable(e.target.checked)
                          send({ action: 'skip', value: e.target.checked })
                        }}
                      />
                      Skip idle
                    </label>
                    <select
                      aria-label="Speed"
                      value={speed}
                      onChange={(e) => {
                        change(+e.target.value)
                        send({ action: 'speed', value: +e.target.value })
                      }}
                    >
                      {[0.5, 1, 2, 4].map((s) => (
                        <option key={s} value={s}>
                          {s}×
                        </option>
                      ))}
                    </select>
                    <button
                      className="icon"
                      title="Fullscreen"
                      onClick={() =>
                        document.fullscreenElement
                          ? document.exitFullscreen()
                          : wrap.current?.requestFullscreen()
                      }
                    >
                      <Maximize />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
        <p className="rp-note">
          Reconstructed DOM · External resources, private fields, embeds and canvas are omitted. Layout and
          timing may differ from the original.
          {live &&
            ' Live frames are polled every 1.2 seconds after batching. An unchanged page may have no new frames.'}
        </p>
      </div>
      <div className="panel rp-events">
        <header>
          <h2>Event timeline</h2>
          <select aria-label="Filter timeline" value={filter} onChange={(e) => choose(e.target.value)}>
            <option value="">All events</option>
            {[...new Set(list.map((e) => e.type))].map((k) => (
              <option key={k} value={k}>
                {k.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </header>
        <Timeline events={live ? rows.slice().reverse() : rows} choose={onSelect} selected={at?.id} />
      </div>
    </div>
  )
}
export function Findings({ view, id }: { view: View; id: string }) {
  const [data, show] = useState<any>(),
    [error, fail] = useState('')
  useEffect(() => {
    let gone = false
    api('/sites/' + view.site.id + '/sessions/' + id + '/investigation')
      .then((v) => {
        if (!gone) show(v)
      })
      .catch((e) => {
        if (!gone) fail(e.message)
      })
    return () => {
      gone = true
    }
  }, [view.site.id, id, view.revision])
  if (error) return <div role="alert">{error}</div>
  if (!data) return <div className="loading" />
  return (
    <section className="panel pad stack">
      <div className="row spread">
        <h2 className="row">
          <ScanSearch size={18} />
          Investigation
        </h2>
        <span className="status">Rule-based</span>
      </div>
      <div className="grid2">
        <div className="stack">
          <h3>Observed facts</h3>
          {data.facts.map((f: string) => (
            <p key={f}>{f}</p>
          ))}
          {data.runs.length > 0 && <button onClick={() => view.go('history')}>See test history</button>}
        </div>
        <div className="stack">
          <h3>Correlated events</h3>
          {data.correlations.length === 0 && <p>No recorded technical errors to correlate.</p>}
          {data.correlations.map((c: any, i: number) => (
            <div key={i}>
              <p>{c.message}</p>
              <button className="link" onClick={() => view.replay(id, c.errorTs)}>
                Inspect {time(c.errorTs)}
              </button>
            </div>
          ))}
        </div>
      </div>
      {data.related.length > 0 && (
        <div className="row wrap">
          Related sessions{' '}
          {data.related.map((i: string) => (
            <button key={i} onClick={() => view.replay(i)}>
              {short(i)}
            </button>
          ))}
        </div>
      )}
      <p>{data.limitations.join(' ')}</p>
    </section>
  )
}
export default function Replay({
  view,
  target,
  create,
}: {
  view: View
  target: { id: string; ts: number; live: boolean }
  create: (d: Detail) => void
}) {
  const { id, ts, live } = target
  const [d, show] = useState<Detail>(),
    [err, fail] = useState('')
  const tick = useClock(live ? 2000 : 60000)
  useEffect(() => {
    let stop = false
    api('/sites/' + view.site.id + '/sessions/' + id)
      .then((v) => {
        if (!stop) {
          show(v)
          fail('')
        }
      })
      .catch((e) => {
        if (!stop) fail(e.message)
      })
    return () => {
      stop = true
    }
  }, [id, view.site.id, live ? tick : 0])
  if (err) return <div role="alert">{err}</div>
  if (!d) return <div className="loading" />
  const s = d.session
  return (
    <div className="stack">
      <div className="row wrap spread">
        <div className="row wrap">
          <button
            aria-label="Back to sessions"
            className="icon"
            onClick={() => view.go(live ? 'live' : 'sessions')}
          >
            <ArrowLeft />
          </button>
          <strong title={s.id}>{short(s.id)}</strong>
          <span className="muted">
            {view.site.name} · {date(s.start)} · {s.browser} / {s.device}
          </span>
        </div>
        <div className="row">
          <button onClick={() => create(d)} className="primary">
            <Workflow />
            Draft workflow
          </button>
          <button
            title="Delete session"
            className="icon"
            onClick={async () => {
              if (confirm('Delete this session, its recording and linked drafts and runs permanently?'))
                try {
                  await api('/sites/' + view.site.id + '/sessions/' + id, 'DELETE')
                  view.go('sessions')
                  window.dispatchEvent(new Event('refresh-site'))
                } catch (e: any) {
                  fail(e.message)
                }
            }}
          >
            <Trash2 />
          </button>
        </div>
      </div>
      <div className="row wrap muted">
        <Clock size={15} />
        {dur(s.last - s.start)} · {s.pages} page view{s.pages !== 1 ? 's' : ''} · {s.clicks} click
        {s.clicks !== 1 ? 's' : ''} ·{' '}
        <span className={s.errors ? 'red' : ''}>
          {s.errors} error{s.errors !== 1 ? 's' : ''}
        </span>
        <span className={'status ' + s.status}>{s.status}</span>
      </div>
      <Controls key={id + ':' + ts + ':' + live} view={view} detail={d} live={live} ts={ts} />
      <Findings view={view} id={id} />
    </div>
  )
}
