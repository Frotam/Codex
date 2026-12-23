import React, { useMemo, useState } from 'react'
import {
  Bug,
  ChevronsUpDown,
  ChevronDown,
  ChevronRight,
  FilePenLine,
  Flame,
  Gauge,
  Info,
  MousePointer2,
  MousePointerClick,
  Play,
  RadioTower,
  RotateCcw,
  Route,
  SlidersHorizontal,
} from 'lucide-react'
import {
  friction,
  ruleDefinitions,
  thresholds,
  type RuleId,
  type Finding,
} from '../../packages/analytics/friction'
import { Empty, Modal, elementName, n, date, short, time, type View } from './lib'
import './interactions.css'

const definitions = Object.fromEntries(ruleDefinitions.map((d) => [d.id, d])) as Record<
  RuleId,
  (typeof ruleDefinitions)[number]
>
const icons = {
  rage: Flame,
  repeat: MousePointerClick,
  dead: MousePointer2,
  navigation: Route,
  form: FilePenLine,
  script: Bug,
  network: RadioTower,
  slow: Gauge,
}
const limit = 10

function Settings({ site, save, close }: Pick<View, 'site' | 'save'> & { close: () => void }) {
  const [rules, set] = useState(() => thresholds(site.settings.rules))
  const [busy, pending] = useState(false)
  const [error, fail] = useState('')
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    pending(true)
    fail('')
    try {
      await save({
        settings: { ...site.settings, rules: { ...site.settings.rules, ...thresholds(rules) } },
      })
      close()
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Could not save detection rules.')
    } finally {
      pending(false)
    }
  }
  return (
    <Modal title="Detection rules" close={close} wide>
      <form className="fi-form" onSubmit={submit}>
        <p>
          Changes apply to the current website and recalculate existing findings. All times are in
          milliseconds.
        </p>
        {ruleDefinitions.map((rule) => (
          <div className="fi-rule" key={rule.id}>
            <div>
              <label className="row">
                <input
                  type="checkbox"
                  checked={!!rules[rule.id]}
                  onChange={(e) => set({ ...rules, [rule.id]: Number(e.target.checked) })}
                />
                {rule.name}
              </label>
              <p>{rule.description}</p>
            </div>
            <div className="row wrap">
              {rule.fields.map(([key, name, , min, max]) => (
                <label key={key}>
                  {name}
                  <input
                    aria-label={rule.name + ' ' + name}
                    type="number"
                    step="1"
                    min={min}
                    max={max}
                    required
                    disabled={!rules[rule.id]}
                    value={Number.isFinite(rules[key]) ? rules[key] : ''}
                    onChange={(e) => set({ ...rules, [key]: e.target.valueAsNumber })}
                  />
                </label>
              ))}
            </div>
          </div>
        ))}
        {error && <div role="alert">{error}</div>}
        <footer className="row spread wrap">
          <button type="button" disabled={busy} onClick={() => set(thresholds())}>
            <RotateCcw />
            Restore defaults
          </button>
          <div className="row">
            <button type="button" onClick={close}>
              Cancel
            </button>
            <button className="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save rules'}
            </button>
          </div>
        </footer>
      </form>
    </Modal>
  )
}

function Detail({ finding, replay }: { finding: Finding; replay: View['replay'] }) {
  const { hit, kind, evidence, related } = finding
  const element = hit.data.element
  const examples = [...new Map(related.map((row) => [row.id, row])).values()]
  return (
    <div className="fi-detail">
      <div className="stack">
        <div>
          <strong>Observed evidence</strong>
          <p>{evidence}</p>
        </div>
        <div>
          <strong>Interpretation limits</strong>
          <p>{definitions[kind].limitation}</p>
        </div>
        {element && (
          <div>
            <strong>Element fingerprint</strong>
            <code className="block">
              {[
                element.tag && '<' + element.tag + '>',
                element.role,
                element.name || element.text,
                element.testId && 'data-testid=' + element.testId,
                element.id && 'id=' + element.id,
                element.selector,
                element.nodeId && 'Recording node ' + element.nodeId,
              ]
                .filter(Boolean)
                .join('  ·  ')}
            </code>
          </div>
        )}
        <div className="row wrap">
          <span>Session</span>
          <code>{hit.sessionId}</code>
        </div>
      </div>
      <div className="fi-moments">
        <strong>Related events</strong>
        <div>
          {examples.map((example) => (
            <button
              key={example.id}
              title={'Replay ' + example.route}
              onClick={() => replay(example.sessionId, example.ts)}
            >
              <Play size={12} />
              <span>{example.type.replaceAll('_', ' ')}</span>
              <time>
                {time(example.ts)}.{String(example.ts % 1000).padStart(3, '0')}
              </time>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

export default function Interactions({ site, summary, save, replay }: View) {
  const [editor, open] = useState(false)
  const [category, choose] = useState<RuleId | ''>('')
  const [route, filter] = useState('')
  const [offset, page] = useState(0)
  const [expanded, expand] = useState('')
  const rules = useMemo(() => thresholds(site.settings.rules), [site.settings.rules])
  const findings = useMemo(() => friction(summary, rules), [summary, rules])
  const routes = useMemo(() => [...new Set(findings.map((f) => f.hit.route))].sort(), [findings])
  const current = routes.includes(route) ? route : ''
  const scoped = current ? findings.filter((f) => f.hit.route === current) : findings
  const selected = category && rules[category] ? category : ''
  const rows = selected ? scoped.filter((f) => f.kind === selected) : scoped
  const affected = new Set(rows.map((f) => f.hit.sessionId)).size
  const count = new Map<RuleId, number>()
  for (const row of scoped) count.set(row.kind, (count.get(row.kind) ?? 0) + 1)
  const peak = Math.max(1, ...count.values())
  const start = offset >= rows.length ? 0 : offset
  function select(kind: RuleId | '') {
    choose(kind)
    page(0)
    expand('')
  }
  return (
    <div className="stack fi-root">
      <div className="row spread wrap">
        <div className="row fi-count">
          <strong>{n(rows.length)}</strong>
          {rows.length === 1 ? 'finding' : 'findings'}
          <span>in</span>
          <strong>{n(affected)}</strong>
          {affected === 1 ? 'session' : 'sessions'}
        </div>
        <div className="row wrap">
          <select
            aria-label="Filter findings by page"
            value={current}
            onChange={(e) => {
              filter(e.target.value)
              page(0)
              expand('')
            }}
          >
            <option value="">All pages</option>
            {routes.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <button onClick={() => open(true)}>
            <SlidersHorizontal />
            Detection rules
          </button>
        </div>
      </div>
      <div className="fi-layout">
        <section className="panel fi-categories">
          <header>
            <h2>Patterns</h2>
            <span className="muted">Count</span>
          </header>
          <button aria-pressed={!selected} onClick={() => select('')}>
            <ChevronsUpDown />
            All patterns<span>{n(scoped.length)}</span>
          </button>
          {ruleDefinitions.map((d) => {
            const Icon = icons[d.id]
            const value = count.get(d.id) ?? 0
            return (
              <button
                key={d.id}
                aria-pressed={selected === d.id}
                disabled={!rules[d.id]}
                title={d.description}
                onClick={() => select(d.id)}
              >
                <Icon />
                {d.name}
                <span>{rules[d.id] ? n(value) : 'Off'}</span>
                {value > 0 && (
                  <i>
                    <b style={{ width: (100 * value) / peak + '%' }} />
                  </i>
                )}
              </button>
            )
          })}
        </section>
        <section className="panel fi-findings">
          <header>
            <h2>{selected ? definitions[selected].name : 'Recent findings'}</h2>
            <span className="row muted">
              <Info size={14} />
              Rule-based indicators
            </span>
          </header>
          {selected && <p className="fi-description">{definitions[selected].description}</p>}
          {rows.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Pattern</th>
                    <th>Page</th>
                    <th>Session</th>
                    <th>Observed</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(start, start + limit).map((f) => {
                    const { kind, hit } = f
                    const key = kind + ':' + hit.id
                    const show = key === expanded
                    const Arrow = show ? ChevronDown : ChevronRight
                    const toggle = () => expand(show ? '' : key)
                    return (
                      <React.Fragment key={key}>
                        <tr className={show ? 'fi-active' : ''} onClick={toggle}>
                          <td>
                            <button className="fi-label" aria-expanded={show}>
                              <Arrow />
                              <span>
                                {definitions[kind].name}
                                {hit.data.element && (
                                  <small title={elementName(hit)}>{elementName(hit)}</small>
                                )}
                              </span>
                            </button>
                          </td>
                          <td title={hit.route} className="limit">
                            {hit.route}
                          </td>
                          <td className="mono" title={hit.sessionId}>
                            {short(hit.sessionId)}
                          </td>
                          <td title={new Date(hit.ts).toLocaleString()}>{date(hit.ts)}</td>
                          <td>
                            <button
                              aria-label={'Replay ' + definitions[kind].name + ' in ' + short(hit.sessionId)}
                              title="Replay this moment"
                              className="icon play"
                              onClick={(e) => {
                                e.stopPropagation()
                                replay(hit.sessionId, hit.ts)
                              }}
                            >
                              <Play fill="currentColor" />
                            </button>
                          </td>
                        </tr>
                        {show && (
                          <tr className="fi-expanded">
                            <td colSpan={5}>
                              <Detail finding={f} replay={replay} />
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No matching findings">Review the thresholds or choose a wider time range.</Empty>
          )}
          {rows.length > limit && (
            <footer className="row spread">
              <span className="muted">
                {n(start + 1)}–{n(Math.min(start + limit, rows.length))} of {n(rows.length)}
              </span>
              <div className="row">
                <button disabled={start === 0} onClick={() => page(Math.max(0, start - limit))}>
                  Previous
                </button>
                <button disabled={start + limit >= rows.length} onClick={() => page(start + limit)}>
                  Next
                </button>
              </div>
            </footer>
          )}
        </section>
      </div>
      <p className="fi-note">
        A pattern can have several explanations. Expand a finding to review the evidence and replay the
        relevant moments. A single interaction can match multiple rules.
        {summary.truncated ? ' The current summary is truncated, so some observations may be missing.' : ''}
      </p>
      {editor && <Settings site={site} save={save} close={() => open(false)} />}
    </div>
  )
}
