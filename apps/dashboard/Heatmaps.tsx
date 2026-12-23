import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  ChevronRight,
  Grid3X3,
  Image,
  MousePointer2,
  MousePointerClick,
  Play,
  Route,
} from 'lucide-react'
import type { Hit, Summary } from '../../packages/model'
import { type View, Empty, device, elementName, n } from './lib'
import { Snapshot } from './Replay'
import './heatmaps.css'

type Mode = 'click' | 'move' | 'scroll'
const modes = [
  { id: 'click', name: 'Clicks', Icon: MousePointerClick },
  { id: 'scroll', name: 'Scroll depth', Icon: ArrowDownToLine },
  { id: 'move', name: 'Movement', Icon: MousePointer2 },
] as const
const STEP = 10
const palette = [
  [65, 93, 255],
  [19, 193, 251],
  [69, 230, 164],
  [252, 230, 65],
  [255, 140, 27],
  [253, 48, 65],
]
type Sample = { hit: Hit; device: string; w: number; h: number; key: string }
type Area = {
  label: string
  rows: Hit[]
  sessions: Set<string>
  plain: boolean
}

function eligible(summary: Summary, mode: Mode): Sample[] {
  const devices = new Map(summary.sessions.map((s) => [s.id, s.device]))
  const result: Sample[] = []
  for (const hit of summary.events) {
    const kind = devices.get(hit.sessionId)
    const { docW: w, docH: h, x, y, depth } = hit.data
    if (!kind || !hit.w || !hit.h || !Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) continue
    if (mode === 'scroll') {
      if (
        !['page', 'route', 'scroll', 'heartbeat', 'click', 'move'].includes(hit.type) ||
        !Number.isFinite(depth) ||
        depth < 0 ||
        depth > 100
      )
        continue
    } else if (
      hit.type !== mode ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      x > w ||
      y < 0 ||
      y > h
    )
      continue
    result.push({
      hit,
      device: kind,
      w,
      h,
      key: [hit.w, hit.h, w, h].join('-'),
    })
  }
  return result
}

function ranked(samples: Sample[], field: 'device' | 'key' | 'route') {
  const counts = new Map<string, number>()
  for (const sample of samples) {
    const value = field === 'route' ? sample.hit.route : sample[field]
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

function analyse(samples: Sample[], mode: Mode) {
  const maxDepth = new Map<string, Hit>()
  const areas = new Map<string, Area>()
  for (const { hit, w, h } of samples) {
    const prev = maxDepth.get(hit.sessionId)
    if (!prev || prev.data.depth < hit.data.depth) maxDepth.set(hit.sessionId, hit)
    if (mode === 'scroll') continue
    const f = hit.data.element
    const cellX = Math.min(3, Math.floor((4 * hit.data.x) / w))
    const cellY = Math.min(3, Math.floor((4 * hit.data.y) / h))
    const cell = String.fromCharCode(65 + cellX) + (cellY + 1)
    const label = mode === 'click' ? String(elementName(hit)) : 'Region ' + cell
    const key = mode === 'click' ? JSON.stringify([f?.testId, f?.id, f?.role, label, f?.selector]) : cell
    let area = areas.get(key)
    if (!area) {
      area = {
        label,
        rows: [],
        sessions: new Set(),
        plain: mode === 'click' && f?.interactive === false,
      }
      areas.set(key, area)
    }
    area.rows.push(hit)
    area.sessions.add(hit.sessionId)
  }
  const levels = Array.from({ length: 100 / STEP }, (_, i) => {
    const depth = (i + 1) * STEP
    const reached = Array.from(maxDepth.values()).filter((e) => e.data.depth >= depth)
    return {
      depth,
      count: reached.length,
      ratio: reached.length / Math.max(1, maxDepth.size),
      example: reached[0],
    }
  })
  return {
    maxDepth,
    levels,
    areas: [...areas.values()].sort((a, b) => b.rows.length - a.rows.length),
  }
}

function colour(density: number) {
  const p = Math.min(1, Math.max(0, density)) * (palette.length - 1)
  const start = Math.floor(p),
    fraction = p - start
  return palette[start].map((value, i) =>
    Math.round(value + ((palette[start + 1]?.[i] ?? value) - value) * fraction),
  )
}

// Each sample adds a radial kernel at the recorded document location.
// Accumulate into floating-point bins before normalisation to avoid alpha clipping.
function draw(
  canvas: HTMLCanvasElement,
  samples: Sample[],
  mode: Mode,
  analysis: ReturnType<typeof analyse>,
  radius: number,
  intensity = 100,
) {
  const { w, h } = samples[0]
  const scale = Math.min(1, 1280 / w, 3200 / h)
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width, height } = canvas
  if (mode === 'scroll') {
    const depths = Array.from(analysis.maxDepth.values(), (e) => e.data.depth)
    const hist = new Uint32Array(101)
    for (const value of depths) hist[Math.floor(value)]++
    let reached = depths.length
    for (let i = 1; i <= 100; i++) {
      reached -= hist[i - 1]
      if (!reached) break
      ctx.fillStyle = 'rgb(' + colour(reached / depths.length).join(',') + ')'
      const start = Math.round((height * (i - 1)) / 100)
      ctx.fillRect(0, start, width, Math.round((height * i) / 100) - start)
    }
    return
  }
  // Use a coarser working raster for large radii, then scale it in CSS.
  const reduce = Math.max(1, (radius * scale) / 18)
  const W = (canvas.width = Math.max(1, Math.round(width / reduce)))
  const H = (canvas.height = Math.max(1, Math.round(height / reduce)))
  const r = Math.max(2, Math.ceil((radius * scale) / reduce))
  const density = new Float32Array(W * H)
  const kernel: { x: number; y: number; value: number }[] = []
  for (let y = -r; y <= r; y++)
    for (let x = -r; x <= r; x++) {
      const square = (x * x + y * y) / (r * r)
      if (square < 1) kernel.push({ x, y, value: (1 - square) ** 3 })
    }
  let peak = 0
  for (const { hit } of samples) {
    const x = Math.min(W - 1, Math.floor((hit.data.x * W) / w)),
      y = Math.min(H - 1, Math.floor((hit.data.y * H) / h))
    for (const k of kernel) {
      const xx = x + k.x,
        yy = y + k.y
      if (xx < 0 || xx >= W || yy < 0 || yy >= H) continue
      const index = yy * W + xx
      density[index] += k.value
      peak = Math.max(peak, density[index])
    }
  }
  const table = Array.from({ length: 256 }, (_, i) => colour(i / 255))
  const image = ctx.createImageData(W, H)
  for (let pos = 0; pos < density.length; pos++) {
    if (!density[pos]) continue
    const fraction = Math.min(1, (Math.sqrt(density[pos] / peak) * intensity) / 100)
    const shade = table[Math.round(fraction * 255)]
    const index = pos * 4
    image.data[index] = shade[0]
    image.data[index + 1] = shade[1]
    image.data[index + 2] = shade[2]
    image.data[index + 3] = Math.min(255, Math.round(fraction * 490))
  }
  ctx.putImageData(image, 0, 0)
}

function MapView({
  site,
  replay,
  samples,
  mode,
}: {
  site: View['site']
  replay: View['replay']
  samples: Sample[]
  mode: Mode
}) {
  const [opacity, setOpacity] = useState(76)
  const [radius, setRadius] = useState(64)
  const [snapshot, setSnapshot] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [intensity, setIntensity] = useState(100)
  const fallback = React.useCallback(() => setUnavailable(true), [])
  const [hover, setHover] = useState<{ x: number; y: number; label: string }>()
  const canvas = useRef<HTMLCanvasElement>(null)
  const analysis = useMemo(() => analyse(samples, mode), [samples, mode])
  const { maxDepth, levels, areas } = analysis
  const { hit, w, h } = samples[0]
  const scroll = mode === 'scroll'
  const supported = w <= 5000 && h <= 24000 && h / w <= 35 && w / h <= 10
  const showSnapshot = snapshot && supported && !unavailable
  const plain = areas.reduce((count, a) => count + (a.plain ? a.rows.length : 0), 0)
  const repeated = areas.reduce((count, a) => count + a.rows.length - a.sessions.size, 0)
  const scrollCount = samples.filter((s) => s.hit.type === 'scroll').length
  const average = scroll
    ? Array.from(maxDepth.values()).reduce((sum, e) => sum + e.data.depth, 0) / maxDepth.size
    : 0
  const top = areas[0]
  useEffect(() => {
    if (canvas.current) draw(canvas.current, samples, mode, analysis, radius, intensity)
    setHover(undefined)
  }, [samples, mode, analysis, radius, intensity])
  const selected = useRef<Hit | undefined>(undefined)
  const inspect = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - bounds.left) / bounds.width,
      y = (e.clientY - bounds.top) / bounds.height
    let count = 0,
      nearest = Infinity
    selected.current = undefined
    if (scroll) {
      for (const row of maxDepth.values())
        if (row.data.depth >= Math.ceil(y * 100)) {
          count++
          selected.current ??= row
        }
    } else {
      for (const { hit: row } of samples) {
        const distance = (row.data.x - w * x) ** 2 + (row.data.y - h * y) ** 2
        if (distance > radius ** 2) continue
        count++
        if (distance < nearest) {
          nearest = distance
          selected.current = row
        }
      }
    }
    const location = scroll
      ? Math.ceil(y * 100) + '% depth'
      : Math.round(w * x) + ', ' + Math.round(h * y) + ' px'
    const value = scroll
      ? n(count) + ' of ' + n(maxDepth.size) + ' sessions'
      : n(count) + (mode === 'click' ? ' clicks' : ' samples') + ' within ' + radius + ' px'
    setHover({ x, y, label: location + ' · ' + value })
  }

  return (
    <div className="hm-columns">
      <section className="panel hm-frame">
        <div className="hm-bar row spread">
          <div className="row hm-clip">
            <Route size={15} className="muted" />
            <strong title={hit.route}>{hit.route}</strong>
          </div>
          <div className="hm-tabs">
            <button
              aria-pressed={showSnapshot}
              title={supported ? 'Show recorded page' : 'Document too large to preview'}
              disabled={!supported}
              onClick={() => {
                setUnavailable(false)
                setSnapshot(true)
              }}
            >
              <Image size={14} />
              Snapshot
            </button>
            <button
              aria-pressed={!showSnapshot}
              title="Show document coordinates"
              onClick={() => setSnapshot(false)}
            >
              <Grid3X3 size={14} />
              Grid
            </button>
          </div>
        </div>
        <div className="hm-controls row">
          <label>
            Opacity{' '}
            <input
              aria-label="Overlay opacity"
              type="range"
              min="5"
              max="100"
              value={opacity}
              onChange={(e) => setOpacity(+e.target.value)}
            />
            <output>{opacity}%</output>
          </label>
          {!scroll && (
            <label>
              Radius{' '}
              <input
                aria-label="Heatmap radius"
                type="range"
                min="12"
                max="150"
                value={radius}
                onChange={(e) => setRadius(+e.target.value)}
              />
              <output>{radius}px</output>
            </label>
          )}
          {!scroll && (
            <label>
              Intensity{' '}
              <input
                aria-label="Heatmap intensity"
                type="range"
                min="25"
                max="200"
                value={intensity}
                onChange={(e) => setIntensity(+e.target.value)}
              />
              <output>{intensity}%</output>
            </label>
          )}
          <div className="row hm-scale">
            {scroll ? '0%' : 'Low'} <i /> {scroll ? '100%' : 'High'}
          </div>
        </div>
        <div className="hm-stage">
          <div
            className="hm-sheet"
            style={{
              aspectRatio: supported ? w + '/' + h : '1/2',
              maxWidth: Math.max(320, w),
            }}
          >
            <div className="hm-grid">
              {Array.from({ length: 16 }, (_, i) => (
                <span key={i}>{String.fromCharCode(65 + (i % 4)) + String(Math.floor(i / 4) + 1)}</span>
              ))}
            </div>
            {showSnapshot && (
              <div className="hm-shot">
                <Snapshot
                  site={site}
                  sessionId={hit.sessionId}
                  ts={hit.ts}
                  width={w}
                  height={h}
                  onUnavailable={fallback}
                />
              </div>
            )}
            <canvas
              ref={canvas}
              aria-label={
                scroll
                  ? 'Share of sessions reaching each document depth'
                  : 'Relative density from ' + samples.length + ' recorded points'
              }
              style={{
                opacity: opacity / 100,
                cursor: hover && selected.current ? 'pointer' : 'crosshair',
              }}
              onPointerMove={inspect}
              onPointerDown={inspect}
              onPointerLeave={() => {
                selected.current = undefined
                setHover(undefined)
              }}
              onClick={() => {
                const event = selected.current
                if (event) replay(event.sessionId, event.ts)
              }}
            />
            {scroll &&
              levels.slice(0, -1).map((level) => (
                <div className="hm-mark" key={level.depth} style={{ top: level.depth + '%' }}>
                  <span>{level.depth}%</span>
                </div>
              ))}
            {hover && (
              <div
                className="hm-tip"
                style={{
                  left: hover.x * 100 + '%',
                  top: hover.y * 100 + '%',
                  transform:
                    'translate(' +
                    (hover.x > 0.5 ? 'calc(-100% - 12px)' : '12px') +
                    ', ' +
                    (hover.y > 0.85 ? 'calc(-100% - 12px)' : '12px') +
                    ')',
                }}
              >
                {hover.label}
              </div>
            )}
          </div>
        </div>
        <div className="hm-foot row spread">
          <span>
            {n(w)} × {n(h)} px ·{' '}
            {showSnapshot
              ? 'Sampled page at first observation'
              : unavailable
                ? 'Snapshot unavailable · Document coordinates'
                : 'Document coordinates'}
          </span>
          <span>Choose a recorded point to replay</span>
        </div>
      </section>
      <aside className="stack hm-aside">
        <section className="panel hm-summary">
          <h3>Sample details</h3>
          <dl>
            <div>
              <dt>Sessions</dt>
              <dd>{n(maxDepth.size)}</dd>
            </div>
            <div>
              <dt>{scroll ? 'Scroll events' : mode === 'click' ? 'Clicks' : 'Pointer samples'}</dt>
              <dd>{n(scroll ? scrollCount : samples.length)}</dd>
            </div>
            {mode === 'click' && (
              <>
                <div title="Further clicks on the same fingerprint during a session">
                  <dt>Repeat clicks</dt>
                  <dd>{n(repeated)}</dd>
                </div>
                <div title="Clicks on elements with no recognised interactive semantics">
                  <dt>Non-control clicks</dt>
                  <dd>{n(plain)}</dd>
                </div>
              </>
            )}
            {scroll && (
              <>
                <div>
                  <dt>Average reach</dt>
                  <dd>{n(average)}%</dd>
                </div>
                <div>
                  <dt>Reached the end</dt>
                  <dd>{n(levels.at(-1)!.ratio * 100)}%</dd>
                </div>
              </>
            )}
          </dl>
          <p>
            {scroll
              ? 'Each session contributes its furthest observed depth, including the initial viewport.'
              : mode === 'move'
                ? 'Samples reflect pointer movement. They cannot establish where someone looked.'
                : 'Heat shows relative density within this layout. Dynamic or sticky elements can shift between visits.'}
          </p>
        </section>
        <section className="panel hm-details">
          <h3>{scroll ? 'Scroll reach' : mode === 'click' ? 'Top elements' : 'Top regions'}</h3>
          {scroll ? (
            <div className="hm-levels">
              {levels.map((level) => (
                <button
                  key={level.depth}
                  disabled={!level.example}
                  onClick={() => replay(level.example.sessionId, level.example.ts)}
                  title={level.count + ' sessions reached this depth'}
                >
                  <span>{level.depth}%</span>
                  <i>
                    <b style={{ width: level.ratio * 100 + '%' }} />
                  </i>
                  <strong>{n(100 * level.ratio)}%</strong>
                </button>
              ))}
            </div>
          ) : (
            <div className="hm-areas">
              {areas.slice(0, 10).map((area, i) => (
                <button
                  key={i}
                  onClick={() => replay(area.rows[0].sessionId, area.rows[0].ts)}
                  title={area.label + ' · Open a contributing session'}
                >
                  <div>
                    <div className="row spread">
                      <strong>{area.label}</strong>
                      <span>{n(area.rows.length)}</span>
                    </div>
                    <div className="muted">
                      {n(area.sessions.size)} {area.sessions.size === 1 ? 'session' : 'sessions'}
                      {area.plain ? ' · Non-control' : ''}
                    </div>
                    <i>
                      <b
                        style={{
                          width: (100 * area.rows.length) / top.rows.length + '%',
                        }}
                      />
                    </i>
                  </div>
                  <ChevronRight size={14} />
                </button>
              ))}
            </div>
          )}
          <button className="hm-replay" onClick={() => replay(hit.sessionId, hit.ts)}>
            <Play size={14} />
            Open sample replay
          </button>
        </section>
      </aside>
    </div>
  )
}

export default function Heatmaps({ site, summary, replay }: View) {
  const [mode, setMode] = useState<Mode>('click')
  const [route, setRoute] = useState('')
  const [kind, setKind] = useState('')
  const [key, setKey] = useState('')
  const [minimum, setMinimum] = useState(1)
  const samples = useMemo(() => eligible(summary, mode), [summary, mode])
  const routes = useMemo(() => ranked(samples, 'route'), [samples])
  const page = routes.some(([r]) => r === route) ? route : routes[0]?.[0]
  const visits = useMemo(() => samples.filter((s) => s.hit.route === page), [samples, page])
  const devices = useMemo(() => ranked(visits, 'device'), [visits])
  const currentDevice = devices.some(([d]) => d === kind) ? kind : devices[0]?.[0]
  const sameDevice = useMemo(() => visits.filter((s) => s.device === currentDevice), [visits, currentDevice])
  const layouts = useMemo(() => ranked(sameDevice, 'key'), [sameDevice])
  const currentKey = layouts.some(([k]) => k === key) ? key : layouts[0]?.[0]
  const focus = useMemo(() => sameDevice.filter((s) => s.key === currentKey), [sameDevice, currentKey])
  const count = useMemo(() => new Set(focus.map((s) => s.hit.sessionId)).size, [focus])
  const Device = device(currentDevice ?? 'Desktop')
  return (
    <div className="stack hm-root">
      <div className="row spread hm-heading">
        <div className="hm-tabs" aria-label="Heatmap type">
          {modes.map(({ id, name, Icon }) => (
            <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>
              <Icon size={16} />
              {name}
            </button>
          ))}
        </div>
        <label className="hm-min row muted">
          Minimum sessions{' '}
          <input
            type="number"
            min={1}
            max={2000}
            value={minimum || ''}
            onChange={(e) => setMinimum(Math.min(2000, Math.max(0, Math.floor(+e.target.value))))}
            onBlur={() => setMinimum(minimum || 1)}
          />
        </label>
      </div>
      {!!routes.length && (
        <div className="row hm-filters">
          <label>
            Page
            <select
              value={page}
              onChange={(e) => {
                setRoute(e.target.value)
                setKey('')
              }}
            >
              {routes.map(([r]) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="row">
              <Device size={13} />
              Device
            </span>
            <select
              value={currentDevice}
              onChange={(e) => {
                setKind(e.target.value)
                setKey('')
              }}
            >
              {devices.map(([d]) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
          <label>
            Viewport · document
            <select value={currentKey} onChange={(e) => setKey(e.target.value)}>
              {layouts.map(([k]) => {
                const [w, h, dw, dh] = k.split('-')
                return (
                  <option key={k} value={k}>
                    {w} × {h} · {dw} × {dh}
                  </option>
                )
              })}
            </select>
          </label>
        </div>
      )}
      {!focus.length ? (
        <section className="panel">
          <Empty
            title={
              mode === 'scroll'
                ? 'No depth measurements'
                : mode === 'click'
                  ? 'No recorded clicks'
                  : 'No pointer samples'
            }
          >
            Interact with an enabled site or expand the date range to view this map.
          </Empty>
        </section>
      ) : count < minimum ? (
        <section className="panel">
          <Empty title="More sessions needed">
            {n(count)} of {n(minimum)} required sessions match this page and layout. Lower the minimum or
            expand the date range.
          </Empty>
        </section>
      ) : (
        <MapView
          key={[site.id, mode, page, currentKey, currentDevice].join(':')}
          samples={focus}
          site={site}
          replay={replay}
          mode={mode}
        />
      )}
      {summary.truncated && (
        <small className="muted">
          This view uses the latest available events. Narrow the date range to include fewer sessions.
        </small>
      )}
    </div>
  )
}
