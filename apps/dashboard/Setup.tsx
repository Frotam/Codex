import { useState } from 'react'
import { ArrowRight, ShieldCheck, LockKeyhole, UserRound, Globe2, Check, Plus } from 'lucide-react'
import { Brand, Install, api, CopyButton, date } from './lib'
import type { View } from './lib'
import type { Workspace, Site } from '../../packages/model'
function Signal() {
  const line = (j: number) =>
    Array.from({ length: 152 }, (_, i) => {
      const x = i * 6 - 50,
        z = j / 70
      const y =
        301 +
        z * 180 +
        Math.sin(i / 19 - z * 3) * 73 -
        155 * Math.exp(-(((i - 88 + 32 * z) / 18) ** 2)) +
        49 * Math.sin(i / 12 + z * 2)
      return (i ? 'L' : 'M') + x + ' ' + y.toFixed(1)
    }).join('')
  return (
    <svg aria-hidden className="signal" viewBox="0 0 800 670" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="wave">
          <stop stopColor="#1e499d" />
          <stop offset=".26" stopColor="#4e89ff" />
          <stop offset=".56" stopColor="#70edff" />
          <stop offset=".78" stopColor="#417cff" />
          <stop offset="1" stopColor="#435af4" />
        </linearGradient>
        <pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse">
          <circle fill="#627eb1" opacity=".38" cx="12" cy="12" r="1" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#dots)" />
      {Array.from({ length: 71 }, (_, j) => (
        <path
          key={j}
          d={line(j)}
          fill="none"
          stroke="url(#wave)"
          strokeWidth=".95"
          opacity={0.35 + 0.48 * Math.sin((Math.PI * j) / 75)}
        />
      ))}
      {[
        [42, 20],
        [79, 16],
        [110, 40],
      ].map(([i, j]) => {
        const [x, y] = line(j).split(/[ML]/)[i + 1].split(' ').map(Number)
        return (
          <g key={i}>
            <path d={'M' + x + ' ' + (y - 110) + 'v110'} stroke="#6aabff" strokeDasharray="3 4" />
            <circle cx={x} cy={y} r="15" fill="#439bff50" />
            <circle cx={x} cy={y} r="5" stroke="white" strokeWidth="2" fill="#2783ff" />
            <path
              transform={'translate(' + x + ' ' + (y - 110) + ')'}
              d="M0 0l25 12-11 3-4 11Z"
              stroke="#fff"
              strokeWidth="1.5"
              fill="#307ffc"
            />
          </g>
        )
      })}
    </svg>
  )
}
export function Auth({ enter }: { enter: (w: Workspace) => void }) {
  const [register, mode] = useState(!localStorage.getItem('sidhant:visited')),
    [busy, set] = useState(false),
    [err, error] = useState('')
  return (
    <div className="auth">
      <section>
        <Brand />
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault()
            set(true)
            error('')
            const data = Object.fromEntries(new FormData(e.currentTarget))
            try {
              enter(await api(register ? '/register' : '/login', 'POST', data))
              localStorage.setItem('sidhant:visited', '1')
            } catch (e: any) {
              error(e.message)
            } finally {
              set(false)
            }
          }}
        >
          <h1>{register ? 'Create your workspace' : 'Welcome back'}</h1>
          <p>
            {register
              ? 'Create a local admin account to connect your first website.'
              : 'Sign in to your local workspace.'}
          </p>
          <label>
            Username
            <div className="inputIcon">
              <UserRound />
              <input
                name="name"
                minLength={2}
                maxLength={64}
                placeholder="Your username"
                autoComplete="username"
                required
              />
            </div>
          </label>
          <label>
            Password
            <div className="inputIcon">
              <LockKeyhole />
              <input
                name="password"
                type="password"
                minLength={8}
                maxLength={128}
                autoComplete={register ? 'new-password' : 'current-password'}
                required
                placeholder={register ? 'At least 8 characters' : 'Your password'}
              />
            </div>
          </label>
          {err && <div role="alert">{err}</div>}
          <button disabled={busy} className="primary">
            {register ? 'Create account' : 'Sign in'}
            <ArrowRight />
          </button>
          <p className="center">
            {register ? 'Already have an account?' : 'New here?'}{' '}
            <button
              type="button"
              className="link"
              onClick={() => {
                mode(!register)
                error('')
              }}
            >
              {register ? 'Sign in' : 'Create account'}
            </button>
          </p>
        </form>
        <p className="row">
          <ShieldCheck size={16} /> Local installation · Data stays on this computer
        </p>
      </section>
      <aside>
        <Signal />
        <div>
          <small>WEBSITE INTELLIGENCE</small>
          <h2>
            See how visitors
            <br />
            use your site.
          </h2>
        </div>
      </aside>
    </div>
  )
}
export function AddSite({ workspace, done }: { workspace: Workspace; done: (id: string) => void }) {
  const [created, remember] = useState<Workspace['orgs']>([]),
    [err, error] = useState(''),
    [busy, set] = useState(false),
    [org, change] = useState(workspace.orgs[0]?.id || ''),
    [sample, pick] = useState(0)
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault()
        set(true)
        const data = new FormData(e.currentTarget)
        try {
          let orgId = org
          if (!orgId) {
            orgId = (await api('/orgs', 'POST', { name: data.get('org') })).id
            remember([...created, { id: orgId, name: String(data.get('org')) }])
            change(orgId)
          }
          const site = await api('/sites', 'POST', {
            orgId,
            name: sample
              ? (sample === 3100 ? 'Forma Supply' : 'Field Notes') + ' · Sample'
              : data.get('name'),
            url: sample ? 'http://localhost:' + sample : data.get('url'),
            ...(sample ? { config: { block: ['.restricted'], exclude: ['/secret'] } } : {}),
          })
          done(site.id)
        } catch (e: any) {
          error(e.message)
        } finally {
          set(false)
        }
      }}
    >
      {workspace.orgs.length + created.length > 0 && (
        <label>
          Organisation
          <select value={org} onChange={(e) => change(e.target.value)}>
            {[...workspace.orgs, ...created].map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
            <option value="">+ New organisation</option>
          </select>
        </label>
      )}
      {!org && (
        <label>
          Organisation name
          <input name="org" placeholder="Your team" required maxLength={100} />
        </label>
      )}
      <label>
        Website
        <select value={sample} onChange={(e) => pick(Number(e.target.value))}>
          <option value={0}>Connect my own website</option>
          <option value={3100}>Try Forma Supply · Sample storefront</option>
          <option value={3001}>Try Field Notes · Sample journal</option>
        </select>
      </label>
      {sample ? (
        <p>
          Open the sample after registration and choose “Allow recording” to collect your own interactions.
          Requires the sample servers from <code>npm run local</code> or <code>npm run fixtures</code>.
        </p>
      ) : (
        <>
          <label>
            Website name
            <input required name="name" placeholder="Acme Studio" maxLength={100} />
          </label>
          <label>
            Website URL
            <input required name="url" type="url" placeholder="http://localhost:3000" />
          </label>
          <p>Only this origin can send events by default. Manage permitted origins in Settings.</p>
        </>
      )}
      {err && <div role="alert">{err}</div>}
      <button disabled={busy} className="primary">
        <Plus />
        Register website
      </button>
    </form>
  )
}
export function Settings({
  site,
  save,
  remove,
  org,
}: {
  site: Site
  save: View['save']
  remove: () => void
  org: string
}) {
  const [msg, notify] = useState(''),
    [log, show] = useState<any[]>([])
  const c = site.config
  return (
    <div className="grid2">
      <form
        className="panel pad stack"
        onSubmit={async (e) => {
          e.preventDefault()
          const f = new FormData(e.currentTarget)
          const lines = (a: string) =>
            String(f.get(a))
              .split('\n')
              .map((t) => t.trim())
              .filter(Boolean)
          try {
            for (const selector of lines('block')) document.querySelector(selector)
            if (
              Number(f.get('days')) < site.retentionDays &&
              !confirm('Shortening retention permanently removes older sessions. Continue?')
            )
              return
            await save({
              name: String(f.get('name')),
              url: String(f.get('url')),
              enabled: !!f.get('on'),
              origins: lines('origins'),
              retentionDays: Number(f.get('days')),
              config: {
                sampleRate: Number(f.get('rate')) / 100,
                moveMs: Number(f.get('move')),
                timeoutMinutes: Number(f.get('timeout')),
                block: lines('block'),
                exclude: lines('exclude'),
                maskText: !!f.get('mask'),
              },
            })
            notify('Saved. Reload the tracked page to apply changes.')
          } catch (e: any) {
            notify(e.message)
          }
        }}
      >
        <h2>Website settings</h2>
        <p>{org}</p>
        <label>
          Name
          <input name="name" required defaultValue={site.name} />
        </label>
        <label>
          URL
          <input name="url" required type="url" defaultValue={site.url} />
        </label>
        <label>
          Allowed origins · one per line
          <textarea name="origins" required defaultValue={site.origins.join('\n')} />
        </label>
        <label className="row">
          <input type="checkbox" name="on" defaultChecked={site.enabled} />
          Tracking enabled
        </label>
        <h3>Privacy and retention</h3>
        <label className="row">
          <input type="checkbox" name="mask" defaultChecked={c.maskText} />
          Mask all page text
        </label>
        <p>
          Inputs are always masked. Block sensitive areas with <code>data-private</code> or{' '}
          <code>data-recording-block</code>.
        </p>
        <label>
          Blocked CSS selectors · one per line
          <textarea name="block" defaultValue={c.block.join('\n')} placeholder=".private-panel" />
        </label>
        <label>
          Excluded path prefixes · one per line
          <textarea name="exclude" defaultValue={c.exclude.join('\n')} placeholder="/account" />
        </label>
        <div className="grid2">
          {[
            ['days', 'Retention (days)', site.retentionDays, 1, 3650],
            ['timeout', 'Idle timeout (min)', c.timeoutMinutes, 1, 1440],
            ['move', 'Pointer interval (ms)', c.moveMs, 50, 60000],
            ['rate', 'Recording sample (%)', c.sampleRate * 100, 0, 100],
          ].map(([key, label, value, min, max]) => (
            <label key={key}>
              {label}
              <input name={String(key)} type="number" min={min} max={max} defaultValue={value} required />
            </label>
          ))}
        </div>
        <button className="primary">
          <Check />
          Save changes
        </button>
        {msg && <p role="status">{msg}</p>}
      </form>
      <div className="stack">
        <div className="panel stack pad">
          <h2 className="row">
            <Globe2 />
            SDK integration
          </h2>
          <div className="row spread">
            <code>{site.id}</code>
            <CopyButton text={site.id} />
          </div>
          <Install site={site} />
        </div>
        <div className="panel pad stack">
          <div className="row spread">
            <h3>Workspace audit</h3>
            <button
              onClick={async () => {
                try {
                  show((await api('/audit')).entries)
                } catch (e: any) {
                  notify(e.message)
                }
              }}
            >
              Load activity
            </button>
          </div>
          {log.slice(0, 15).map((l) => (
            <div key={l.id} className="row spread">
              {l.action}
              <span className="muted">{date(l.ts)}</span>
            </div>
          ))}
        </div>
        <div className="panel pad stack">
          <h3>Delete website</h3>
          <p>All sessions, recordings and workflows for this website will be permanently deleted.</p>
          <button className="danger" onClick={remove}>
            Delete website
          </button>
        </div>
      </div>
    </div>
  )
}
