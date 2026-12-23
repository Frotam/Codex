// Opt-in integration suite. Only generated accounts, ephemeral loopback servers
// and the two repository fixtures participate. No installed browser profiles.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { listen, origin, loopback, cleanup, register, connect, type Admin } from './local-browser'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium, firefox, webkit, type Browser, type Page } from 'playwright'
import { platform } from '../apps/api/app'
import { convert, step, type Report, type Workflow } from '../packages/automation/model'
import type { Detail, Summary } from '../packages/model'
import type { Context, WireEvent } from '../packages/sdk/transport'

const browserType =
  process.env.AUTOMATION_BROWSER === 'firefox'
    ? firefox
    : process.env.AUTOMATION_BROWSER === 'webkit'
      ? webkit
      : chromium
const round = (ms: number) => Math.round(ms * 10) / 10
const ok = (check: string) => console.log('PASS  ' + check)
const privateData = /PRIVATE_FIXTURE_XY|CUSTOM_BLOCK_XY|NEVER_STORE_TOKEN|QA_DUMMY_|\/excluded/
const assertRedacted = (raw: string) =>
  assert.ok(!privateData.test(raw), 'A privacy marker was present in collected data')
const measurements: Record<string, unknown> = { engine: browserType.name() }

async function waitFor<T>(reason: string, fn: () => T | undefined | Promise<T | undefined>, ms = 14000) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    const result = await fn()
    if (result !== undefined) return result
    await sleep(100)
  }
  throw new Error('Timed out waiting for ' + reason)
}
async function fixtures(port: number) {
  // Obtain two different ports without touching services on 3100 or 3001.
  const reservations = [createServer(), createServer()]
  const [store, notes] = await Promise.all(reservations.map(listen)).finally(() => {
    reservations.forEach((s) => s.close())
  })
  const child = spawn(process.execPath, ['fixtures/serve.mjs'], {
    env: { PORT: String(port), STORE_PORT: String(store), NOTES_PORT: String(notes) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let startup = '',
    failed = false
  child.stdout.on('data', (chunk) => {
    startup += chunk
  })
  child.stderr.on('data', (chunk) => {
    process.stderr.write(chunk)
  })
  child.once('error', () => {
    failed = true
  })
  cleanup.push(async () => {
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      const stopped = once(child, 'exit')
      child.kill('SIGTERM')
      await stopped
    }
  })
  await waitFor('both fixture listeners', () => {
    if (failed || child.exitCode !== null) throw new Error('Could not start the disposable fixtures')
    return startup.includes('store ·') && startup.includes('notes ·') ? true : undefined
  })
  return { store: origin(store), notes: origin(notes) }
}

type Batch = Context & { events: WireEvent[] }
async function visit(browser: Browser, api: string, url: string, admin: Admin) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
  page.setDefaultTimeout(10000)
  const posts: string[] = [],
    failedRequests: string[] = [],
    statuses: number[] = []
  let configRequests = 0
  page.on('request', (r) => {
    if (r.url().startsWith(api + '/public/config/')) configRequests++
    if (r.url() === api + '/public/events' && r.method() === 'POST') posts.push(r.postData() || '')
  })
  page.on('response', (r) => {
    if (r.url() === api + '/public/events' && r.request().method() === 'POST') statuses.push(r.status())
  })
  page.on('requestfailed', (r) => {
    if (r.url() === api + '/public/events') failedRequests.push(r.method())
  })
  const [sdk] = await Promise.all([
    page.waitForResponse((r) => r.url() === api + '/sdk.js'),
    page.goto(url + '/?site=' + admin.site.id + '&token=QA_DUMMY_QUERY'),
  ])
  const script = await sdk.body()
  const consent = page.getByRole('button', { name: 'Allow recording' })
  await consent.waitFor()
  assert.equal(await consent.isEnabled(), true, 'SDK did not become ready')
  assert.equal(configRequests, 0, 'Config fetched before consent')
  assert.equal(posts.length, 0, 'Events transmitted before consent')
  await page.evaluate(() => {
    const state = {
      at: 0,
      tasks: [] as number[],
      supported:
        typeof PerformanceObserver !== 'undefined' &&
        Boolean(PerformanceObserver.supportedEntryTypes?.includes('longtask')),
    }
    Object.assign(window, { testTiming: state })
    document.querySelector('#consent')!.addEventListener(
      'click',
      () => {
        state.at = Date.now()
      },
      { once: true, capture: true },
    )
    if (state.supported)
      new PerformanceObserver((list) =>
        state.tasks.push(...list.getEntries().map((t) => t.duration)),
      ).observe({ type: 'longtask' })
  })
  await consent.click()
  const batches = () => posts.map((p) => JSON.parse(p) as Batch)
  const all = () => batches().flatMap((b) => b.events)
  const snapshot = await waitFor('first full DOM snapshot', () =>
    all().find((e) => e.type === 'record' && e.data.type === 2),
  )
  assert.equal(configRequests, 1)
  assert.ok(all().some((e) => e.type === 'page' && e.route === '/'))
  assert.equal(batches()[0].siteId, admin.site.id)
  const { sessionId, visitorId } = batches()[0]
  const clickTime = await page.evaluate(() => (window as any).testTiming.at as number)
  return {
    page,
    posts,
    all,
    failedRequests,
    statuses,
    script,
    sessionId,
    visitorId,
    initialMs: snapshot.ts - clickTime,
  }
}
type Visit = Awaited<ReturnType<typeof visit>>
async function recordings(admin: Admin, sessionId: string) {
  const begin = performance.now()
  const records: any[] = []
  let cursor = 0
  for (;;) {
    const chunk = await admin.api('/sessions/' + sessionId + '/recording?after=' + cursor)
    records.push(...chunk.records)
    if (!chunk.more) break
    assert.ok(chunk.cursor > cursor)
    cursor = chunk.cursor
  }
  const elapsed = round(performance.now() - begin)
  assert.ok(
    records.some((r) => r.type === 2),
    'No recorded full snapshot',
  )
  assert.ok(
    records.some((r) => r.type === 3 && r.data.source === 0),
    'No DOM mutation',
  )
  assertRedacted(JSON.stringify(records))
  return { elapsed, records }
}

async function triggerIssues(page: Page) {
  await page.mouse.move(180, 400, { steps: 8 })
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await page.getByLabel('Sample note').fill('QA_DUMMY_NOTE')
  await page.getByLabel('Sample note').press('Tab')
  await page.getByLabel('Dummy password').fill('QA_DUMMY_PASSWORD')
  await page.evaluate(() => {
    document.querySelector('[data-private]')!.textContent = 'QA_DUMMY_MUTATION'
    document.querySelector('.restricted')!.textContent = 'QA_DUMMY_SELECTOR'
  })
  await page.getByRole('button', { name: 'Trigger JS error' }).click()
  await page.getByRole('button', { name: 'Test failed request' }).click()
}

async function checkAutomation(admin: Admin, other: Admin, recording: Detail) {
  // Approve only this exact sequence from the disposable test fixture.
  const draft = convert(recording)
  const actions = draft.steps.filter((s) => s.action !== 'scroll')
  assert.deepEqual(
    actions.map((s) => [s.action, s.target?.name || s.arg]),
    [
      ['click', 'Save Horizon'],
      ['click', 'Saved'],
      ['waitUrl', '/saved'],
    ],
  )
  assert.equal(draft.startPath, '/')
  actions.push({ ...step('assertText'), arg: 'Saved prints' })
  const workflow = await admin.api<Workflow>('/workflows', { ...draft, steps: actions })
  const job = { workflowId: workflow.id, version: workflow.version }
  await admin.api('/runs', job, 400)
  const { id } = await admin.api('/runs', { ...job, approved: true }, 202)
  const finished = (id: string) =>
    waitFor(
      'browser report',
      async () => {
        const r = await admin.api<Report>('/runs/' + id)
        return r.status === 'running' ? undefined : r
      },
      60000,
    )
  const report = await finished(id)
  assert.equal(report.status, 'passed', report.error || 'Workflow did not pass')
  assert.equal(report.results.length, actions.length + 1)
  assert.ok(
    report.results.every((r) => r.status === 'passed' && r.image),
    'Missing successful steps or screenshots',
  )
  await other.request(admin.path + '/runs/' + id, undefined, 404)
  assert.equal((await admin.api('/runs?sessionId=' + recording.session.id)).runs[0].id, id)
  measurements.workflowMs = report.finish! - report.start
  const scan = await admin.api('/runs', { scan: true, approved: true }, 202)
  const checked = await finished(scan.id)
  assert.equal(checked.status, 'passed', checked.error || 'Page check failed')
  assert.ok(checked.pages.length >= 2 && checked.pages.length <= 4)
  assert.ok(checked.pages.every((p) => p.titled && p.language && p.headings === 1))
  measurements.pagesChecked = checked.pages.length
  ok('Reviewed recording to isolated browser, screenshots, outcome assertion and page checks')
}

async function main() {
  const browser = await browserType.launch({ timeout: 15000 })
  cleanup.push(() => browser.close())
  measurements.version = browser.version()
  const directory = await mkdtemp(join(tmpdir(), 'sidhant-e2e-'))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const outfile = join(directory, 'sdk.js')
  await build({
    entryPoints: ['packages/sdk/index.ts'],
    outfile,
    minify: true,
    bundle: true,
    format: 'iife',
    target: 'es2021',
  })
  const bundle = await readFile(outfile)
  measurements.sdkBytes = bundle.length
  measurements.sdkGzipBytes = gzipSync(bundle).length
  const service = platform(join(directory, 'test.sqlite'), directory)
  async function offline() {
    if (!service.server.listening) return
    const closed = once(service.server, 'close')
    service.close()
    service.server.closeAllConnections()
    await closed
  }
  cleanup.push(offline)
  const port = await listen(service.server)
  const endpoints = await fixtures(port)
  process.env.PORT = String(port)
  process.env.TEST_ORIGINS = endpoints.store + ',' + endpoints.notes
  const base = origin(port)
  const shop = await register(base, 'Shop', endpoints.store)
  const journal = await register(base, 'Journal', endpoints.notes)
  const stream = await connect(base, shop)
  await connect(base, journal, shop.site.id, true)
  await journal.request(shop.path + '/summary', undefined, 404)

  const actors = await Promise.all([
    visit(browser, base, endpoints.store, shop),
    visit(browser, base, endpoints.store, shop),
    visit(browser, base, endpoints.notes, journal),
  ])
  const [first, second, third] = actors
  assert.ok(
    actors.every((v) => v.script.equals(bundle)),
    'Sites received different SDK builds',
  )
  assert.equal(new Set(actors.map((v) => v.sessionId)).size, 3)
  assert.equal(new Set(actors.map((v) => v.visitorId)).size, 3)
  await waitFor('independent live sessions', async () => {
    const active = (await shop.api('/live')).sessions
    if (active.length === 2 && (await journal.api('/live')).sessions.length === 1) return true
  })
  measurements.consentToSnapshotMs = actors.map((v) => v.initialMs)
  ok('Two organisations, one SDK, no pre-consent events and three live profiles')

  await first.page.bringToFront()
  await first.page.getByRole('link', { name: 'Collection' }).click()
  await first.page.getByRole('button', { name: 'Save Horizon' }).click()
  assert.equal(await first.page.locator('output').innerText(), 'Horizon saved to your collection')
  await triggerIssues(first.page)
  await second.page.bringToFront()
  await second.page.getByRole('button', { name: 'Save Horizon' }).click()
  await second.page.getByRole('link', { name: 'Saved' }).click()
  await third.page.bringToFront()
  await third.page.getByText('Coastal paths').click()
  await third.page.getByRole('button', { name: 'Read the guide' }).click()
  const detail = (a: Admin, v: Visit) => a.api<Detail>('/sessions/' + v.sessionId)
  const session = await waitFor('scroll, form, runtime and HTTP failure events', async () => {
    const d = await detail(shop, first)
    if (
      ['route', 'click', 'scroll', 'form', 'js_error', 'network_error', 'metric'].every((type) =>
        d.events.some((e) => e.type === type),
      )
    )
      return d
  })
  assert.ok(
    session.events.some(
      (e) => e.type === 'network_error' && e.data.status === 503 && e.data.path === '/unavailable',
    ),
  )
  assert.ok(
    session.events.some(
      (e) => e.type === 'click' && e.data.element?.name === 'Save Horizon' && e.data.element?.nodeId > 0,
    ),
  )
  assert.ok(session.events.some((e) => e.type === 'scroll' && e.data.depth > 50))
  const clean = await waitFor('navigation and clicks', async () => {
    const d = await detail(shop, second)
    return d.session.route === '/saved' && d.session.clicks === 2 ? d : undefined
  })
  const notes = await waitFor('second website navigation', async () => {
    const d = await detail(journal, third)
    return d.session.route === '/field-guide' ? d : undefined
  })
  assert.equal(notes.session.errors, 0)
  const signal = await waitFor('WebSocket click signal', () =>
    stream.find((s) => s.sessionId === first.sessionId && s.types.includes('click')),
  )
  const click = session.events.find((e) => e.type === 'click')!
  measurements.clickToSignalMs = signal.at - click.ts
  assert.ok(stream.every((s) => [first.sessionId, second.sessionId].includes(s.sessionId)))
  await journal.request(shop.path + '/sessions/' + first.sessionId, undefined, 404)
  await journal.request(shop.path + '/sessions/' + first.sessionId + '/recording', undefined, 404)
  assert.ok((await shop.api('')).lastEvent > 0)
  const summaryStart = performance.now()
  const summary = await shop.api<Summary>('/summary')
  measurements.summaryFetchMs = round(performance.now() - summaryStart)
  assert.equal(summary.sessions.length, 2)
  assert.ok(summary.events.every((e) => e.sessionId !== third.sessionId))
  assert.equal((await journal.api<Summary>('/summary')).sessions.length, 1)
  ok('Cross-site isolation, scoped WebSocket, navigation, element identity, form, scroll, metrics and errors')

  await first.page.evaluate(() => {
    history.pushState({}, '', '/excluded')
    document.querySelector('h1')!.textContent = 'QA_DUMMY_PRIVATE_PAGE'
    window.Sidhant!.track('QA_DUMMY_IGNORED')
  })
  await first.page.evaluate(() => {
    document.querySelector('h1')!.textContent = 'Back to gallery'
    history.pushState({}, '', '/return')
  })
  await waitFor('exit from excluded path', async () =>
    (await detail(shop, first)).session.route === '/return' ? true : undefined,
  )
  const frames = await Promise.all([
    recordings(shop, first.sessionId),
    recordings(shop, second.sessionId),
    recordings(journal, third.sessionId),
  ])
  assert.ok(
    JSON.stringify(frames[0].records).includes('Horizon saved to your collection'),
    'Store mutation missing',
  )
  assert.ok(JSON.stringify(frames[2].records).includes('Field guide'), 'Guide mutation missing')
  measurements.recordingFetchMs = frames.map((f) => f.elapsed)
  measurements.gzipRecordingBytes = actors.map((v) =>
    Number(
      service.db
        .prepare('SELECT SUM(length(chunk)) AS bytes FROM recordings WHERE siteId=? AND sessionId=?')
        .get(v === third ? journal.site.id : shop.site.id, v.sessionId)!.bytes,
    ),
  )
  for (const v of actors) {
    assertRedacted(v.posts.join(''))
    assert.ok(v.statuses.length > 0 && v.statuses.every((code) => code === 200))
    const wire = v.all()
    assert.ok(v.posts.length < wire.length)
    assert.ok(v.posts.every((raw) => JSON.parse(raw).events.length <= 100))
    const stored = await detail(v === third ? journal : shop, v)
    assertRedacted(JSON.stringify(stored))
    assert.equal(new Set(stored.events.map((e) => e.id)).size, stored.events.length)
  }
  const stats = await Promise.all(
    actors.map(async (v) => {
      const timing = await v.page.evaluate(
        () => (window as any).testTiming as { at: number; supported: boolean; tasks: number[] },
      )
      const events = v.all()
      return {
        posts: v.posts.length,
        events: events.length,
        eventsPerSecond: round((events.length * 1000) / Math.max(1, Date.now() - timing.at)),
        longTasks: timing.supported ? timing.tasks.length : null,
        longTaskMs: timing.supported ? round(timing.tasks.reduce((sum, ms) => sum + ms, 0)) : null,
      }
    }),
  )
  measurements.activity = stats
  ok('Native DOM snapshots and mutations, batching and redaction on the wire and after retrieval')

  // Close our own API while the customer website remains open.
  await offline()
  const before = first.posts.length
  await first.page.bringToFront()
  await first.page.getByRole('link', { name: 'Prints' }).click()
  await first.page.getByRole('button', { name: 'Save Offset' }).click()
  await first.page.evaluate(() => {
    for (let i = 0; i < 800; i++) window.Sidhant!.track('localEvent')
  })
  await waitFor(
    'a failed delivery attempt while offline',
    () => (first.failedRequests.length ? true : undefined),
    12000,
  )
  await sleep(2350)
  assert.equal(await first.page.locator('output').innerText(), 'Offset saved to your collection')
  const retryPosts = first.posts.length - before
  assert.ok(retryPosts <= 5, 'Offline retry burst exceeded bound')
  assert.ok(first.posts.every((raw) => JSON.parse(raw).events.length <= 100))
  measurements.outagePostAttempts = retryPosts
  await Promise.all(actors.map((v) => v.page.getByRole('button', { name: 'Stop recording' }).click()))
  ok('Customer interactions during outage and bounded retry traffic')

  // Re-open this temporary database only. Workflow execution uses a fresh context.
  const restart = platform(join(directory, 'test.sqlite'), directory)
  cleanup.push(async () => {
    if (!restart.server.listening) return
    const done = once(restart.server, 'close')
    restart.close()
    restart.server.closeAllConnections()
    await done
  })
  restart.server.listen(port, loopback)
  await once(restart.server, 'listening')
  assert.equal((await shop.api<Summary>('/summary')).sessions.length, 2)
  ok('Session persistence across restart')
  await checkAutomation(shop, journal, clean)
}

try {
  await main()
  console.log('Measurements for shop 1, shop 2 and journal in visitor order')
  console.log(JSON.stringify(measurements, null, 2))
} finally {
  for (const close of cleanup.reverse()) await close()
}
