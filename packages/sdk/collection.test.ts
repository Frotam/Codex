import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { build } from 'esbuild'
import { setTimeout as delay } from 'node:timers/promises'

const sdk = (
  await build({
    entryPoints: ['packages/sdk/index.ts'],
    bundle: true,
    format: 'iife',
    minify: true,
    write: false,
  })
).outputFiles[0].text

async function prepare() {
  const dom = new JSDOM(
    `<!doctype html><html>
    <head><style>p { color: red; }</style></head>
    <body><button>Comment</button><p>Initial</p>
    <input type=password value="SECRET_PASSWORD"><textarea>SECRET_TEXTAREA</textarea>
    <input type=text value="SECRET_INPUT">
    <div data-private><b>SECRET_PRIVATE</b></div>
    <div class="sensitive"><span>SECRET_SELECTED</span></div>
    <script src="http://127.0.0.1:4000/sdk.js" data-site-id="SITE_1"></script>
    </body></html>`,
    {
      url: 'http://127.0.0.1:3000/?key=SECRET_QUERY',
      pretendToBeVisual: true,
      runScripts: 'outside-only',
    },
  )
  const w = dom.window
  await new Promise<void>((resolve) => w.addEventListener('load', () => resolve()))
  const batches: any[] = []
  const requests: string[] = []
  const rows = () => batches.flatMap((b) => b.events)
  const config = {
    sampleRate: 1,
    timeoutMinutes: 30,
    moveMs: 100,
    block: ['.sensitive'],
    exclude: ['/billing'],
    maskText: false,
  }
  let offline = false
  Object.assign(w, {
    TextEncoder,
    fetch: async (url: string, options: RequestInit) => {
      requests.push(url)
      if (offline) throw Error('offline')
      if (url.endsWith('/public/config/SITE_1')) return Response.json({ enabled: true, config })
      if (url.endsWith('/public/events')) {
        batches.push(JSON.parse(String(options.body)))
        return Response.json({ accepted: true })
      }
      return new Response('SECRET_RESPONSE', { status: 503 })
    },
  })
  Object.defineProperty(w.document, 'currentScript', {
    get: () => w.document.querySelector('script'),
  })
  w.eval(sdk)
  w.eval(sdk)
  const sdkApi = (w as any).Sidhant
  return {
    w,
    api: sdkApi,
    batches,
    requests,
    rows,
    config,
    offline: () => {
      offline = true
    },
    cleanup: () => {
      sdkApi.stop()
      w.close()
    },
  }
}

test('SDK requires consent, batches page events, tracks SPA navigation and masks recordings', async (t) => {
  const { w, api, batches, requests, rows, cleanup } = await prepare()
  t.after(cleanup)
  assert.equal(requests.length, 0)
  api.start()
  api.start()
  await delay(50)
  const doc = w.document
  doc.querySelector('button')!.click()
  w.history.pushState({}, '', '/shop?code=SECRET_ROUTE')
  doc.querySelector('p')!.textContent = 'Changed'
  doc.querySelector('b')!.textContent = 'SECRET_MUTATION'
  doc.querySelector('.sensitive span')!.textContent = 'SECRET_SELECTED_MUTATION'
  doc.querySelector('textarea')!.value = 'SECRET_EDIT'
  const input = doc.querySelector('input[type=text]') as HTMLInputElement
  input.value = 'SECRET_CHANGE'
  input.dispatchEvent(new w.Event('change', { bubbles: true }))
  w.dispatchEvent(new w.Event('scroll'))
  await delay(1050)
  assert.equal(requests.length, 2)
  const all = rows()
  assert.ok(all.some((e) => e.type === 'page' && e.route === '/'))
  assert.ok(all.some((e) => e.type === 'route' && e.route === '/shop'))
  assert.ok(all.some((e) => e.type === 'click' && e.data.element.name === 'Comment'))
  assert.ok(all.some((e) => e.type === 'form' && e.data.action === 'change'))
  assert.ok(!JSON.stringify(batches).includes('SECRET_'))
  const frames = all.filter((e) => e.type === 'record')
  assert.ok(frames.some((f) => f.data.type === 2 && JSON.stringify(f).includes('Initial')))
  assert.ok(frames.some((f) => f.data.type === 3 && JSON.stringify(f).includes('Changed')))
  assert.ok(all.find((e) => e.type === 'click').data.element.nodeId > 0)
  w.history.pushState({}, '', '/billing')
  doc.querySelector('p')!.textContent = 'SECRET_BILLING'
  doc.querySelector('button')!.click()
  await delay(100)
  w.history.pushState({}, '', '/home')
  doc.querySelector('p')!.textContent = 'Home'
  await delay(1000)
  assert.ok(rows().some((e) => e.route === '/home'))
  assert.ok(!rows().some((e) => e.route.startsWith('/billing')))
  assert.ok(!JSON.stringify(batches).includes('SECRET_'))
})

test('SDK pauses and resumes cleanly and leaves interactions functioning offline', async (t) => {
  const { w, api, batches, requests, rows, config, offline, cleanup } = await prepare()
  t.after(cleanup)
  const button = w.document.querySelector('button')!
  let actions = 0
  button.onclick = () => {
    actions++
  }
  api.start()
  await delay(1000)
  api.pause()
  config.sampleRate = 0
  button.click()
  api.resume()
  await delay(100)
  button.click()
  await delay(1050)
  assert.equal(batches[0].sessionId, batches[1].sessionId)
  assert.equal(rows().filter((e) => e.type === 'click').length, 1)
  assert.ok(batches[0].events.some((e: any) => e.type === 'record'))
  assert.ok(!batches[1].events.some((e: any) => e.type === 'record'))
  const before = requests.length
  offline()
  button.click()
  await delay(1200)
  assert.equal(requests.length, before + 1)
  assert.equal(actions, 3)
  api.stop()
  assert.equal(w.localStorage.length + w.sessionStorage.length, 0)
})

test('Supported errors preserve response semantics and never inspect network bodies', async (t) => {
  const { api, w, batches, rows, cleanup } = await prepare()
  t.after(cleanup)
  const original = w.fetch
  api.start()
  await delay(50)
  const response = await w.fetch('/example?token=SECRET_REQUEST', {
    method: 'POST',
    body: 'SECRET_BODY',
  })
  assert.equal(response.status, 503)
  assert.equal(await response.text(), 'SECRET_RESPONSE')
  w.dispatchEvent(
    new w.ErrorEvent('error', {
      error: new w.Error('Preview unavailable'),
      message: 'Preview unavailable',
    }),
  )
  const rejection = new w.Event('unhandledrejection')
  Object.defineProperty(rejection, 'reason', {
    value: new w.Error('Bad promise'),
  })
  w.dispatchEvent(rejection)
  await delay(1050)
  assert.ok(
    rows().some((e) => e.type === 'network_error' && e.data.path === '/example' && e.data.status === 503),
  )
  assert.ok(rows().some((e) => e.type === 'js_error' && e.data.message.includes('Preview unavailable')))
  assert.ok(rows().some((e) => e.type === 'js_error' && e.data.message.includes('Bad promise')))
  assert.ok(!JSON.stringify(batches).includes('SECRET_'))
  api.stop()
  assert.equal(w.fetch, original)
})
