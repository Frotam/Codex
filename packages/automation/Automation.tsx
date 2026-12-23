import { useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Camera,
  Check,
  Circle,
  CircleAlert,
  Copy,
  FileCheck2,
  FolderClock,
  Globe2,
  Hourglass,
  Layers,
  LoaderCircle,
  MonitorPlay,
  Play,
  Plus,
  RotateCcw,
  Save,
  ScanLine,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react'
import { api, date, Empty, Modal } from '../../apps/dashboard/lib'
import {
  actions,
  convert,
  description,
  locator,
  maxSteps,
  paths,
  states,
  step,
  targets,
  testKeys,
  type Action,
  type Definition,
  type Draft,
  type Report,
  type Run,
  type Status,
  type Step,
  type Target,
  type Workflow,
} from './model'
import './automation.css'

type Props = {
  site: { id: string; name: string; url: string }
  draft?: Draft
  mode: 'workflows' | 'scanner' | 'history'
  onNavigate: (page: string) => void
}

function Badge({ status }: { status: Status }) {
  const Icon = {
    running: LoaderCircle,
    passed: Check,
    failed: CircleAlert,
    stopped: Square,
    pending: Circle,
    skipped: Hourglass,
  }[status]
  return (
    <span className={'wf-badge wf-' + status}>
      <Icon size={13} />
      {status}
    </span>
  )
}

function TargetEditor({ target, onChange }: { target: Target; onChange: (t: Target) => void }) {
  const [initial] = locator(target)
  const [method, choose] = useState(initial === 'No locator' ? 'Role and name' : initial)
  const fields: Record<string, [keyof Target, string][]> = {
    'Role and name': [
      ['role', 'button'],
      ['name', 'Open details'],
    ],
    'Test ID': [['testId', 'details-link']],
    'Element ID': [['id', 'details']],
    'Exact text': [['text', 'Open details']],
    CSS: [['selector', '#details']],
  }
  return (
    <>
      <label>
        Find by
        <select
          value={method}
          onChange={(e) => {
            choose(e.target.value)
            onChange({})
          }}
        >
          {Object.keys(fields).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </label>
      {fields[method].map(([key, example]) => (
        <label key={key}>
          {key === 'name' ? 'Accessible name' : key === 'role' ? 'Role' : 'Locator'}
          <input
            placeholder={example}
            value={target[key] || ''}
            onChange={(e) =>
              onChange(
                Object.fromEntries(fields[method].map(([k]) => [k, k === key ? e.target.value : target[k]])),
              )
            }
          />
        </label>
      ))}
      {Object.keys(target).length > fields[method].length && (
        <details className="wf-locators">
          <summary>Recorded candidates</summary>
          {Object.entries(target).map(([k, v]) => (
            <div key={k}>
              <span>{k}</span> {v}
            </div>
          ))}
        </details>
      )}
      <small>Requires one unique match. Positional selectors cannot activate a control.</small>
    </>
  )
}

function Inspector({ value, index, edit }: { value: Step; index: number; edit: (s: Step) => void }) {
  const { action, target, arg } = value
  const names: Partial<Record<Action, string>> = {
    fill: 'Test value key',
    select: 'Option key',
    assertText: 'Expected text',
    scroll: 'Scroll to Y (px)',
  }
  return (
    <section className="wf-card">
      <div className="wf-bar">
        <h3>Step {index + 1}</h3>
        <span className="wf-mute">Edit action</span>
      </div>
      <div className="wf-stack">
        <label>
          Action
          <select value={action} onChange={(e) => edit(step(e.target.value as Action))}>
            {Object.entries(actions).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {targets.includes(action) && (
          <TargetEditor
            key={action}
            target={target || {}}
            onChange={(target) => edit({ ...value, target })}
          />
        )}
        {(paths.includes(action) || names[action]) && (
          <label>
            {names[action] || 'Path'}
            <input
              value={arg || ''}
              placeholder={['fill', 'select'].includes(action) ? 'testCity' : 'Enter a value'}
              onChange={(e) => edit({ ...value, arg: e.target.value })}
            />
          </label>
        )}
        {['fill', 'select'].includes(action) && (
          <small>Supply a synthetic value at approval. Only this key is stored.</small>
        )}
        {action === 'assertState' && (
          <label>
            Expected state
            <select value={arg} onChange={(e) => edit({ ...value, arg: e.target.value })}>
              {states.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
        )}
        <label>
          Wait limit (ms)
          <input
            type="number"
            min="500"
            max="10000"
            step="500"
            value={value.timeoutMs || ''}
            onChange={(e) => edit({ ...value, timeoutMs: Number(e.target.value) })}
          />
        </label>
        <small>One attempt per action. A failed step stops the test.</small>
      </div>
    </section>
  )
}

function Approval({
  flow,
  site,
  close,
  run,
}: {
  flow: Workflow | null
  site: Props['site']
  close: () => void
  run: (values: Record<string, string>) => Promise<void>
}) {
  const [checked, check] = useState(false),
    [sending, send] = useState(false),
    [error, setError] = useState('')
  const [values, fill] = useState<Record<string, string>>({})
  return (
    <Modal title={flow ? 'Review test' : 'Review website check'} close={close}>
      <form
        autoComplete="off"
        className="wf-stack"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!checked || sending) return
          send(true)
          try {
            await run(values)
          } catch (err) {
            setError((err as Error).message)
            send(false)
          }
        }}
      >
        <strong>{flow ? flow.name + ' · current revision ' + flow.version : 'Page quality check'}</strong>
        <code>{new URL(site.url).origin + (flow?.startPath || new URL(site.url).pathname)}</code>
        {flow ? (
          <ol className="wf-review">
            {flow.steps.map((s, i) => (
              <li key={i}>
                {description(s)}
                <small>
                  {s.target ? locator(s.target)[0] + ' · ' : ''}
                  {s.timeoutMs} ms
                </small>
              </li>
            ))}
          </ol>
        ) : (
          <p>
            Opens this page and up to three same-site links one level deep. Checks HTTP status, titles, page
            language, headings, image alternatives and browser errors.
          </p>
        )}
        {flow &&
          testKeys(flow.steps).map((key) => (
            <label key={key}>
              Synthetic value for {key}
              <input
                autoComplete="off"
                required
                maxLength={200}
                value={values[key] || ''}
                onChange={(e) => fill({ ...values, [key]: e.target.value })}
              />
            </label>
          ))}
        <small>
          Runs in a fresh browser for up to 45 seconds. Only same-origin GET requests are allowed. Page
          scripts can still run. Screenshots may show visible content.
        </small>
        <label className="wf-check">
          <input type="checkbox" checked={checked} onChange={(e) => check(e.target.checked)} />I control this
          disposable site and approve these actions. It contains no sensitive or production data.
        </label>
        {error && (
          <div role="alert" className="wf-note wf-error">
            {error}
          </div>
        )}
        <button type="submit" disabled={sending || !checked} className="primary">
          <Play />
          {sending ? 'Starting…' : flow ? 'Approve and run' : 'Approve and check'}
        </button>
      </form>
    </Modal>
  )
}

function History({ runs, open }: { runs: Run[]; open: (id: string) => void }) {
  return (
    <section className="wf-card">
      <div className="wf-bar">
        <h3>Execution history</h3>
        <span className="wf-mute">Latest {runs.length} runs</span>
      </div>
      {!runs.length ? (
        <Empty title="No runs yet">Approved browser tests and page checks appear here.</Empty>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Type</th>
                <th>Started</th>
                <th>Duration</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} onClick={() => open(r.id)}>
                  <td>
                    <strong>{r.name}</strong>
                  </td>
                  <td>{r.kind === 'scan' ? 'Page check' : 'Test · v' + r.version}</td>
                  <td>{date(r.start)}</td>
                  <td>{r.finish ? ((r.finish - r.start) / 1000).toFixed(1) + 's' : '—'}</td>
                  <td>
                    <Badge status={r.status} />
                  </td>
                  <td>
                    <button>View report</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Execution({
  base,
  id,
  back,
  review,
  canRun,
}: {
  base: string
  id: string
  back: () => void
  review: (run: Report) => void
  canRun: boolean
}) {
  const [report, set] = useState<Report>(),
    [error, fail] = useState(''),
    [selected, select] = useState<number>()
  useEffect(() => {
    let closed = false,
      timer: ReturnType<typeof setTimeout>
    async function update() {
      try {
        const report = await api<Report>(base + '/runs/' + id)
        if (closed) return
        set(report)
        if (report.status === 'running') timer = setTimeout(update, 500)
      } catch (e) {
        if (!closed) fail((e as Error).message)
      }
    }
    void update()
    return () => {
      closed = true
      clearTimeout(timer)
    }
  }, [id, base])
  const prev = report?.results.findLastIndex((r) => r.image) ?? -1
  const shown = selected ?? prev
  const running = report?.status === 'running'
  return (
    <>
      <div className="wf-row">
        <button onClick={back}>
          <ArrowLeft />
          Back
        </button>
        {report && (
          <>
            <h3>{report.name}</h3>
            <Badge status={report.status} />
            <span className="wf-mute">
              {((Number(report.finish || Date.now()) - report.start) / 1000).toFixed(1)}s
            </span>
            {running ? (
              <button
                className="wf-end"
                onClick={() => api(base + '/runs/' + id + '/stop', 'POST', {}).catch((e) => fail(e.message))}
              >
                <Square />
                Stop
              </button>
            ) : (
              <button className="wf-end" disabled={!canRun} onClick={() => review(report)}>
                <RotateCcw />
                Review rerun
              </button>
            )}
          </>
        )}
      </div>
      {error && <div className="wf-note wf-error">{error}</div>}
      {!report && !error && <div className="wf-note">Loading report…</div>}
      {report && (
        <>
          {report.error && <div className="wf-note wf-error">{report.error}</div>}
          {report.status === 'passed' && (
            <div className="wf-note">
              <ShieldCheck />
              {report.kind === 'scan'
                ? 'Page requests succeeded. Review individual findings for quality issues.'
                : 'Configured steps passed in this test environment. Check observations separately. Other conditions remain unverified.'}
            </div>
          )}
          <div className="wf-grid wf-execution">
            <section className="wf-card">
              <div className="wf-bar">
                <h3>Execution timeline</h3>
                <span>
                  {report.results.filter((r) => r.status === 'passed').length} / {report.results.length}{' '}
                  passed
                </span>
              </div>
              <div className="wf-timeline">
                {report.results.map((r, i) => (
                  <button
                    className={'wf-result ' + (i === shown ? 'wf-selected' : '')}
                    key={i}
                    onClick={() => select(i)}
                  >
                    <span className="wf-line">
                      <strong>{r.label}</strong>
                      <Badge status={r.status} />
                    </span>
                    <span>{r.expected}</span>
                    {r.actual && <small>{r.actual}</small>}
                    <small>
                      {r.locator && r.locator + ' · '}
                      {r.ms !== undefined && r.ms + ' ms'}
                    </small>
                  </button>
                ))}
              </div>
            </section>
            <section className="wf-card">
              <div className="wf-bar">
                <h3>Browser preview</h3>
                <span className="wf-mute">{shown >= 0 && 'Step ' + (shown + 1)}</span>
              </div>
              {report.results[shown]?.image ? (
                <img
                  className="wf-image"
                  alt={'Browser after step ' + (shown + 1)}
                  src={'/api' + base + '/runs/' + id + '/images/' + shown}
                />
              ) : (
                <Empty title={running ? 'Waiting for screenshot' : 'No preview available'} />
              )}
              <div className="wf-stack">
                <h3>Observations</h3>
                {report.issues.length === 0 ? (
                  <small>No technical issues reported.</small>
                ) : (
                  [...new Set(report.issues)].map((issue) => (
                    <div key={issue}>
                      {issue} × {report.issues.filter((x) => x === issue).length}
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
          {report.pages.length > 0 && (
            <section className="wf-card scroll">
              <table>
                <thead>
                  <tr>
                    <th>Page</th>
                    <th>HTTP</th>
                    <th>Title</th>
                    <th>Language</th>
                    <th>H1 tags</th>
                    <th>Missing alt</th>
                    <th>Local links</th>
                  </tr>
                </thead>
                <tbody>
                  {report.pages.map((p) => (
                    <tr key={p.path}>
                      <td>{p.path}</td>
                      <td>{p.status}</td>
                      <td>{p.titled ? 'Present' : 'Missing'}</td>
                      <td>{p.language ? 'Set' : 'Missing'}</td>
                      <td>{p.headings}</td>
                      <td>
                        {p.missingAlt} / {p.images}
                      </td>
                      <td>{p.links}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </>
  )
}

const fresh = (site: Props['site']): Definition => ({
  name: 'New workflow',
  startPath: new URL(site.url).pathname,
  steps: [step('screenshot')],
})
type Editing = Definition & { id?: string; version?: number }

export default function Automation({ site, draft, mode, onNavigate }: Props) {
  const base = '/sites/' + site.id
  const [flows, setFlows] = useState<Workflow[]>([]),
    [runs, setRuns] = useState<Run[]>([]),
    [allowed, allow] = useState(false)
  const [editing, set] = useState<Editing>(() => (draft ? convert(draft) : fresh(site)))
  const [dirty, touch] = useState(true),
    [current, select] = useState(0)
  const [error, fail] = useState(''),
    [working, busy] = useState(false),
    [loading, load] = useState(true)
  const [approval, review] = useState<Workflow | null>(),
    [report, show] = useState('')
  const move = (flow: Editing) => {
    set(flow)
    select(0)
    touch(!flow.id)
    fail('')
  }
  useEffect(() => {
    let stale = false
    Promise.all([
      api<{ workflows: Workflow[]; allowed: boolean }>(base + '/workflows'),
      api<{ runs: Run[] }>(base + '/runs'),
    ])
      .then(([w, r]) => {
        if (stale) return
        setFlows(w.workflows)
        allow(w.allowed)
        setRuns(r.runs)
        move(draft ? convert(draft) : w.workflows[0] || fresh(site))
      })
      .catch((e) => {
        if (!stale) fail(e.message)
      })
      .finally(() => {
        if (!stale) load(false)
      })
    return () => {
      stale = true
    }
  }, [base, site.url, draft?.session.id, mode])
  const modify = (patch: Partial<Editing>) => {
    set({ ...editing, ...patch })
    touch(true)
    fail('')
  }
  const change = (steps: Step[], index: number) => {
    modify({ steps })
    select(index)
  }
  const shift = (offset: number) => {
    const steps = [...editing.steps]
    const [moved] = steps.splice(current, 1)
    steps.splice(current + offset, 0, moved)
    change(steps, current + offset)
  }
  async function save() {
    busy(true)
    try {
      const { name, startPath, sessionId, steps, id, version } = editing
      const saved = await api<Workflow>(base + '/workflows' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', {
        name,
        startPath,
        sessionId,
        steps,
        version,
      })
      setFlows([saved, ...flows.filter((f) => f.id !== saved.id)])
      set(saved)
      touch(false)
      fail('')
    } catch (e) {
      fail((e as Error).message)
    } finally {
      busy(false)
    }
  }
  const back = () => {
    show('')
    api(base + '/runs')
      .then((r) => setRuns(r.runs))
      .catch((e) => fail(e.message))
  }
  const canStart = allowed && !working && !dirty
  const { steps } = editing
  const origin = new URL(site.url).origin
  return (
    <div className="wf">
      {error && (
        <div className="wf-note wf-error" role="alert">
          {error}
        </div>
      )}
      {approval !== undefined && (
        <Approval
          site={site}
          flow={approval}
          close={() => review(undefined)}
          run={async (values) => {
            const body = approval
              ? { approved: true, workflowId: approval.id, version: approval.version, values }
              : { approved: true, scan: true }
            const { id } = await api<{ id: string }>(base + '/runs', 'POST', body)
            review(undefined)
            show(id)
            fail('')
          }}
        />
      )}
      {loading ? (
        <div className="wf-note">Loading workflows…</div>
      ) : report ? (
        <Execution
          key={report}
          id={report}
          base={base}
          back={back}
          canRun={allowed}
          review={(r) => {
            if (r.kind === 'scan') return review(null)
            const flow = flows.find((f) => f.id === r.workflowId)
            if (flow) review(flow)
            else fail('Workflow no longer available. Open the builder to create a new one.')
          }}
        />
      ) : (
        <>
          {!allowed && mode !== 'history' && (
            <div className="wf-note">
              <ShieldCheck />
              Browser tests are off for {origin}. Register an authorised loopback sandbox in TEST_ORIGINS to
              enable them.
            </div>
          )}
          {mode === 'scanner' && (
            <>
              <section className="wf-card">
                <div className="wf-bar">
                  <h3>Local page quality</h3>
                  <span className="wf-mute">Up to four pages · 45 seconds</span>
                </div>
                <div className="wf-stack">
                  <div className="wf-row">
                    <Globe2 />
                    <code>{site.url}</code>
                    <button className="primary wf-end" disabled={!allowed} onClick={() => review(null)}>
                      <ScanLine />
                      Review check
                    </button>
                  </div>
                  <p>
                    Inspect the registered page and up to three internal links for HTTP failures, title and
                    language metadata, headings, missing image alternatives and browser errors.
                  </p>
                </div>
              </section>
              <History runs={runs.filter((r) => r.kind === 'scan')} open={show} />
            </>
          )}
          {mode === 'history' && <History runs={runs} open={show} />}
          {mode === 'workflows' && (
            <>
              <div className="wf-row">
                <select
                  disabled={working}
                  aria-label="Saved workflows"
                  className="wf-list"
                  value={editing.id || ''}
                  onChange={(e) => move(flows.find((f) => f.id === e.target.value) || fresh(site))}
                >
                  {!editing.id && <option value="">Unsaved draft</option>}
                  {flows.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <button onClick={() => move(fresh(site))}>
                  <Plus />
                  New
                </button>
                <button
                  onClick={() =>
                    move({ ...editing, name: editing.name + ' copy', id: undefined, version: undefined })
                  }
                >
                  <Copy />
                  Duplicate
                </button>
                <button className="wf-end" onClick={() => onNavigate('history')}>
                  <FolderClock />
                  History
                </button>
                <button disabled={!dirty || working} onClick={save}>
                  {dirty ? <Save /> : <Check />}
                  {working ? 'Saving…' : dirty ? 'Save workflow' : 'Saved'}
                </button>
                <button
                  className="primary"
                  disabled={!canStart}
                  onClick={() => review(flows.find((f) => f.id === editing.id))}
                >
                  <Play />
                  Review run
                </button>
              </div>
              {editing.sessionId && (
                <div className="wf-note">
                  <FileCheck2 />
                  From session {editing.sessionId.slice(0, 8)} · Review up to {maxSteps} supported steps. Form
                  values are omitted. Add an assertion to check the outcome.
                </div>
              )}
              <div className="wf-grid">
                <section className="wf-card">
                  <div className="wf-bar">
                    <h3>Workflow builder</h3>
                    <span className="wf-mute">
                      {steps.length} / {maxSteps} steps
                    </span>
                  </div>
                  <div className="wf-stack">
                    <label>
                      Workflow name
                      <input
                        value={editing.name}
                        placeholder="Workflow name"
                        onChange={(e) => modify({ name: e.target.value })}
                      />
                    </label>
                    <label>
                      Start at
                      <div className="wf-path">
                        <code>{origin}</code>
                        <input
                          value={editing.startPath}
                          onChange={(e) => modify({ startPath: e.target.value })}
                        />
                      </div>
                    </label>
                    <div className="wf-steps">
                      {steps.map((s, i) => (
                        <button
                          key={i}
                          onClick={() => select(i)}
                          className={'wf-step ' + (i === current ? 'wf-selected' : '')}
                        >
                          <b>{String(i + 1).padStart(2, '0')}</b>
                          {s.action === 'screenshot' ? (
                            <Camera />
                          ) : paths.includes(s.action) ? (
                            <Globe2 />
                          ) : (
                            <Layers />
                          )}
                          <span>{description(s)}</span>
                        </button>
                      ))}
                    </div>
                    <div className="wf-row">
                      <button
                        disabled={steps.length >= maxSteps}
                        onClick={() => change([...steps, step('click')], steps.length)}
                      >
                        <Plus />
                        Add step
                      </button>
                      <button
                        className="wf-end"
                        aria-label="Move step up"
                        disabled={!current}
                        onClick={() => shift(-1)}
                      >
                        <ArrowUp />
                      </button>
                      <button
                        aria-label="Move step down"
                        disabled={current >= steps.length - 1}
                        onClick={() => shift(1)}
                      >
                        <ArrowDown />
                      </button>
                      <button
                        aria-label="Remove step"
                        disabled={steps.length === 1}
                        onClick={() =>
                          change(
                            steps.filter((_, i) => i !== current),
                            Math.max(0, current - 1),
                          )
                        }
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </div>
                </section>
                <Inspector
                  key={editing.id + '-' + current + '-' + steps[current].action}
                  value={steps[current]}
                  index={current}
                  edit={(s) => modify({ steps: steps.map((v, i) => (current === i ? s : v)) })}
                />
              </div>
              <div className="wf-note">
                <MonitorPlay />
                Every run starts in a fresh browser. Use only disposable sites, public labels and synthetic
                data. Save edits before approval.
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}
