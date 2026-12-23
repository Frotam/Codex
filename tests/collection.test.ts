import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { JSDOM } from 'jsdom'
import { build } from 'esbuild'
import { platform } from '../apps/api/app'
import type { Summary } from '../packages/model'

test(
  'two independent DOM environments run one SDK against real HTTP, with offline backoff and recovery',
  { timeout: 20000 },
  async (t) => {
    const source = (
      await build({
        entryPoints: ['packages/sdk/index.ts'],
        format: 'iife',
        target: 'es2021',
        bundle: true,
        minify: true,
        write: false,
      })
    ).outputFiles[0].text
    const app = platform(':memory:')
    const http = createServer(app.app)
    http.listen(0, '127.0.0.1')
    await once(http, 'listening')
    const address = http.address()
    assert.ok(address && typeof address !== 'string')
    const base = 'http://127.0.0.1:' + address.port
    let cookie = ''
    const call = async (path: string, body?: object) => {
      const r = await fetch(base + '/api' + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, origin: base, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie')!.split(';')[0]
      assert.ok(r.ok, path + ' returned ' + r.status)
      return r.json()
    }
    await call('/register', { name: 'integration', password: randomUUID() })
    const org = await call('/orgs', { name: 'Test' })
    const origin = 'http://localhost:43217'
    const site = await call('/sites', {
      orgId: org.id,
      url: origin,
      name: 'Sandbox',
      config: { block: ['.private'] },
    })
    const api = '/sites/' + site.id
    const summary = async () => (await call(api + '/summary')) as Summary
    async function create() {
      const dom = new JSDOM(
        '<button>Expand</button><p>Collapsed</p><div class="private">hidden_marker</div><input type="password" value="hidden_marker"><script src="' +
          base +
          '/sdk.js" data-site-id="' +
          site.id +
          '"></script>',
        { url: origin, runScripts: 'outside-only', pretendToBeVisual: true },
      )
      const w = dom.window
      await new Promise<void>((ok) => w.addEventListener('load', () => ok()))
      let attempts = 0,
        failures = 0
      Object.assign(w, {
        TextEncoder,
        AbortController,
        fetch: async (url: string, opts: RequestInit) => {
          if (opts.body) {
            attempts++
            assert.equal(String(opts.body).includes('hidden_marker'), false)
          }
          try {
            const r = await fetch(url, { ...opts, headers: { ...opts.headers, origin } })
            return r
          } catch (e) {
            failures++
            throw e
          }
        },
      })
      Object.defineProperty(w.document, 'currentScript', { get: () => w.document.querySelector('script') })
      const button = w.document.querySelector('button')!
      let counter = 0
      button.onclick = () => {
        w.document.querySelector('p')!.textContent = 'Expanded ' + ++counter
      }
      w.eval(source)
      const sdk = (w as any).Sidhant
      return {
        w,
        button,
        sdk,
        stats: () => ({ attempts, failures }),
        close() {
          sdk.stop()
          w.close()
        },
      }
    }
    const [a, b] = await Promise.all([create(), create()])
    t.after(() => {
      a.close()
      b.close()
      http.close()
      app.close()
    })
    assert.equal((await summary()).sessions.length, 0)
    a.sdk.start()
    b.sdk.start()
    const until = async (predicate: () => Promise<boolean>) => {
      for (let i = 0; i < 80; i++) {
        if (await predicate()) return
        await wait(100)
      }
      assert.fail('No matching server state')
    }
    await until(async () => (await summary()).sessions.length === 2)
    a.button.click()
    b.w.history.pushState({}, '', '/journal')
    await until(async () => (await summary()).events.some((e) => e.type === 'click'))
    const s = await summary()
    assert.equal(new Set(s.sessions.map((v) => v.visitorId)).size, 2)
    assert.equal(new Set(s.sessions.map((v) => v.id)).size, 2)
    const id = s.sessions.find((v) => v.clicks === 1)!.id
    const frames = await call(api + '/sessions/' + id + '/recording')
    assert.match(JSON.stringify(frames), /Expanded 1/)
    assert.doesNotMatch(JSON.stringify(frames), /hidden_marker/)
    // Stop the single HTTP listener and leave the in-memory store open.
    const closed = once(http, 'close')
    http.close()
    http.closeAllConnections()
    await closed
    a.button.click()
    await until(async () => a.stats().failures > 0)
    assert.equal(a.w.document.querySelector('p')!.textContent, 'Expanded 2')
    assert.ok(a.stats().failures <= 2)
    http.listen(address.port, '127.0.0.1')
    await once(http, 'listening')
    await until(async () => (await summary()).sessions.some((v) => v.clicks === 2 && v.id === id))
    assert.equal((await summary()).sessions.length, 2)
  },
)
