import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { build } from 'esbuild'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port
}

test(
  'Consent, page events, SPA, private regions, per-tab sessions and SDK outage',
  { timeout: 30_000 },
  async (t) => {
    const sdk = (
      await build({
        entryPoints: ['packages/sdk/index.ts'],
        bundle: true,
        format: 'iife',
        minify: true,
        write: false,
      })
    ).outputFiles[0].text
    const batches: any[] = []
    let configs = 0
    const api = createServer(async (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
      if (req.method === 'OPTIONS') {
        res.end()
        return
      }
      if (req.url === '/sdk.js') {
        res.setHeader('Content-Type', 'text/javascript')
        res.end(sdk)
        return
      }
      if (req.url === '/public/config/test') {
        configs++
        res.end(
          JSON.stringify({
            enabled: true,
            config: {
              sampleRate: 1,
              timeoutMinutes: 30,
              moveMs: 80,
              block: ['.confidential'],
              exclude: ['/billing'],
              maskText: false,
            },
          }),
        )
        return
      }
      let raw = ''
      for await (const part of req) raw += part
      batches.push(JSON.parse(raw))
      res.end('{}')
    })
    const origin = await listen(api)
    const site = createServer((req, res) => {
      res.setHeader('Content-Type', 'text/html')
      res.end(`<!doctype html><html><head><style>body{height:2000px}</style></head>
      <body><button>Open</button><input type=password value="SECRET_PASSWORD">
      <input type=text value="SECRET_INPUT"><div data-private><b>SECRET_PRIVATE</b></div>
      <div class="confidential"><span>SECRET_SELECTOR</span></div><p>Ready</p>
      <script src="${origin}/sdk.js" data-site-id="test"></script>
      <script src="${origin}/sdk.js" data-site-id="test"></script>
      <script>document.querySelector("button").onclick=()=>{history.pushState({},'',"/shop?key=SECRET_KEY");document.querySelector("p").textContent="Changed"}</script></body></html>`)
    })
    const siteUrl = await listen(site)
    t.after(() => {
      site.close()
      api.close()
    })
    const browser = await chromium.launch()
    t.after(() => browser.close())
    const page = await browser.newPage()
    const rows = () => batches.flatMap((batch) => batch.events)
    const waitFor = async (fn: () => boolean) => {
      for (let i = 0; i < 60 && !fn(); i++) await new Promise((resolve) => setTimeout(resolve, 75))
      assert.ok(fn(), String(fn))
    }
    await page.goto(siteUrl + '/?s=SECRET_QUERY')
    assert.equal(configs, 0)
    await page.evaluate(() => {
      window.Sidhant!.start()
      window.Sidhant!.start()
    })
    await waitFor(() => rows().some((e) => e.type === 'start'))
    assert.equal(configs, 1)
    assert.equal(rows().filter((e) => e.type === 'page').length, 1)
    await page.click('button')
    await page.fill('[type=text]', 'SECRET_TYPED')
    await page.evaluate(() => {
      document.querySelector('b')!.textContent = 'SECRET_MUTATION'
      document.querySelector('.confidential span')!.textContent = 'SECRET_MUTATION'
      scrollTo(0, 960)
    })
    await waitFor(() => rows().some((e) => e.type === 'scroll'))
    assert.ok(rows().some((e) => e.type === 'click' && e.data.element.name === 'Open'))
    assert.ok(rows().some((e) => e.type === 'route' && e.route === '/shop'))
    await page.evaluate(() => {
      history.pushState({}, '', '/billing')
      document.querySelector('p')!.textContent = 'SECRET_ROUTE'
    })
    await page.waitForTimeout(100)
    await page.evaluate(() => {
      history.pushState({}, '', '/return')
      document.querySelector('p')!.textContent = 'Returned'
    })
    await waitFor(() => rows().some((e) => e.route === '/return'))
    assert.ok(!JSON.stringify(batches).includes('SECRET_'))
    const first = batches[0]
    const childPromise = page.context().waitForEvent('page')
    await page.evaluate(() => {
      window.open('/other')
    })
    const child = await childPromise
    await child.waitForLoadState()
    await child.evaluate(() => window.Sidhant!.start())
    await waitFor(() => batches.some((b) => b.sessionId !== first.sessionId))
    assert.ok(batches.every((b) => b.visitorId === first.visitorId))
    await child.close()
    await page.reload()
    await page.evaluate(() => window.Sidhant!.start())
    await waitFor(() => rows().filter((e) => e.type === 'page').length === 3)
    assert.equal(batches.at(-1).sessionId, first.sessionId)
    api.close()
    await page.click('button')
    await page.waitForTimeout(1100)
    assert.equal(await page.locator('p').innerText(), 'Changed')
  },
)
