import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import express from 'express'
import { openStore, prune } from '../../apps/api/db'
import { ApiError, defaults, parseSite } from '../../apps/api/model'
import { convert, locator, type Report } from './model'
import { accepts, allowOrigin, definition, permittedPlan, startRequest } from './policy'
import { execute, requireUnique, assertSafeControl } from './runner'
import { automation } from './server'
import type { ElementHandle } from 'playwright'

test('conversion omits inputs and verifies the route reached by a click', () => {
  const control = { tag: 'button', role: 'button', name: 'Catalogue', selector: 'button' }
  const field = { tag: 'input', testId: 'city', value: 'do not store' }
  const draft = convert({
    session: { id: 'local', entry: '/' },
    events: [
      { type: 'page', route: '/', data: {} },
      { type: 'click', route: '/', data: { element: control } },
      { type: 'route', route: '/catalogue', data: {} },
      { type: 'form', route: '/catalogue', data: { element: field, action: 'input' } },
      { type: 'form', route: '/catalogue', data: { element: field, action: 'input' } },
      { type: 'scroll', route: '/catalogue', data: { y: 12 } },
      { type: 'scroll', route: '/catalogue', data: { y: 123 } },
    ],
  })
  assert.deepEqual(
    draft.steps.map((x) => x.action),
    ['click', 'waitUrl', 'fill', 'scroll'],
  )
  assert.equal(draft.steps.at(-1)?.arg, '123')
  assert.equal(locator(draft.steps[0].target)[0], 'Role and name')
  assert.equal(locator(draft.steps[2].target)[0], 'Test ID')
  assert.equal(JSON.stringify(draft).includes('do not store'), false)
  assert.equal(definition.safeParse(draft).success, true)
  assert.throws(() => requireUnique(2), /Ambiguous/)
  assert.throws(() => requireUnique(0), /No matching/)
})

test('origin, path, method, explicit approval and time limits fail closed', () => {
  const url = 'http://localhost:35199'
  const site = { url, config: { ...defaults, exclude: ['/off'] } }
  assert.ok(allowOrigin(site, url))
  assert.equal(allowOrigin(site, 'http://localhost:35200'), false)
  for (const origin of [
    'http://127.0.0.2:35199',
    'http://example.org:35199',
    'http://localhost',
    'file:///sample',
  ]) {
    assert.equal(allowOrigin({ ...site, url: origin }, origin), false)
  }
  assert.equal(accepts(site, url + '/', 'POST'), false)
  assert.equal(accepts(site, url + '/catalogue'), true)
  for (const target of [
    url + '/delete',
    url + '/off',
    url + '/?query',
    url + '/#hash',
    url + '/submit',
    'http://127.0.0.1:35199/',
  ]) {
    assert.equal(accepts(site, target), false)
  }
  assert.equal(startRequest.safeParse({ scan: true }).success, false)
  assert.equal(
    definition.safeParse({ name: 'X', startPath: '/', steps: [{ action: 'click' }] }).success,
    false,
  )
  assert.equal(
    definition.safeParse({ name: 'X', startPath: '/', steps: [{ action: 'screenshot', timeoutMs: 1000000 }] })
      .success,
    false,
  )
  assert.equal(permittedPlan(site, { name: 'Page', startPath: '/off', steps: [] }), false)
})

test('control checks reject submit, private, sensitive, external and changed actions', async (t) => {
  const { JSDOM } = await import('jsdom')
  const url = 'http://localhost:3000'
  const site = { url, config: { ...defaults, block: ['.off'] } }
  const dom = new JSDOM(
    `
    <button id=ok aria-label="View more">More</button>
    <button id=changed>Changed</button>
    <button id=unsafe aria-label="Delete profile">Remove</button>
    <div class=off><button id=blocked>More</button></div>
    <form><button id=submit>Next</button></form>
    <a id=external href="https://example.invalid">More</a>
    <input type=text id=field>
    <input type=password id=secret>
    <input type=text id=code autocomplete=one-time-code>
    <div data-private><input id=hidden></div>
  `,
    { url },
  )
  t.after(() => dom.window.close())
  const inspect = (id: string, action: 'fill' | 'click', text?: string) => {
    const el = dom.window.document.getElementById(id)!
    const handle = { evaluate: (fn: Function, block: string) => fn(el, block) } as unknown as ElementHandle
    return assertSafeControl(handle, site, { action, timeoutMs: 1000, target: { text } })
  }
  await inspect('ok', 'click')
  await inspect('field', 'fill')
  for (const id of ['unsafe', 'submit', 'blocked', 'external'])
    await assert.rejects(inspect(id, 'click'), /Restricted/)
  for (const id of ['secret', 'hidden', 'code']) await assert.rejects(inspect(id, 'fill'), /Restricted/)
  await assert.rejects(inspect('changed', 'click', 'Original'), /changed/)
})

test('browser launch failures return a redacted report and skip later steps', async (t) => {
  const { chromium } = await import('playwright')
  const prevEngine = process.env.AUTOMATION_BROWSER
  const previous = process.env.TEST_ORIGINS
  process.env.AUTOMATION_BROWSER = 'chromium'
  process.env.TEST_ORIGINS = 'http://localhost:35993'
  t.after(() => {
    if (previous === undefined) delete process.env.TEST_ORIGINS
    else process.env.TEST_ORIGINS = previous
    if (prevEngine === undefined) delete process.env.AUTOMATION_BROWSER
    else process.env.AUTOMATION_BROWSER = prevEngine
  })
  t.mock.method(chromium, 'launch', async () => {
    throw new Error('Do not persist raw diagnostics')
  })
  const report: Report = {
    id: 'test',
    workflowId: 'X',
    version: 1,
    sessionId: null,
    name: 'Launch fixture',
    start: Date.now(),
    finish: null,
    status: 'running',
    kind: 'test',
    issues: [],
    pages: [],
    results: [
      { status: 'pending', label: 'open', expected: '/' },
      { status: 'pending', label: 'screenshot', expected: 'image' },
    ],
  }
  await execute(
    { url: process.env.TEST_ORIGINS, config: defaults },
    { name: 'Launch fixture', startPath: '/', steps: [{ action: 'screenshot', timeoutMs: 1000 }] },
    report,
    {},
    () => {},
    new AbortController().signal,
  )
  assert.equal(report.status, 'failed')
  assert.equal(report.results[0].status, 'failed')
  assert.equal(report.results[1].status, 'skipped')
  assert.match(report.error || '', /Cannot start Playwright/)
  assert.doesNotMatch(JSON.stringify(report), /raw diagnostics/)
})

async function serve(t: TestContext, app: Parameters<typeof createServer>[0] | express.Express) {
  const srv = createServer(app as express.Express)
  await new Promise<void>((ok, reject) => srv.on('error', reject).listen(0, '127.0.0.1', ok))
  t.after(() => {
    srv.closeAllConnections()
    srv.close()
  })
  const addr = srv.address()
  if (!addr || typeof addr === 'string') throw new Error('No local server')
  return 'http://127.0.0.1:' + addr.port
}
async function harness(t: TestContext) {
  const sandbox = express()
  let submitted = false
  sandbox.post('/attempt', (_req, res) => {
    submitted = true
    res.end()
  })
  sandbox.get('/', (_req, res) => {
    res.send(`<!doctype html><html lang="en"><head><title>Fixture</title></head>
    <body><h1>Start</h1><a href="/more">More</a><img src="/bad-image">
    <button onclick="document.querySelector('h1').textContent='Ready'; fetch('/attempt',{method:'POST'}).catch(()=>{})">Begin</button>
    <button>Again</button><button>Again</button><button>Delete profile</button>
    <input id="field"><input id="blocked" type="password"><span data-private>dummy</span></body></html>`)
  })
  sandbox.get('/more', (_req, res) => {
    res.send('<p>Next</p>')
  })
  const url = await serve(t, sandbox)
  const list = process.env.TEST_ORIGINS
  process.env.TEST_ORIGINS = url
  t.after(() => {
    if (list === undefined) delete process.env.TEST_ORIGINS
    else process.env.TEST_ORIGINS = list
  })
  const db = openStore(':memory:')
  t.after(() => db.close())
  db.exec("INSERT INTO users VALUES('local','user','x'); INSERT INTO orgs VALUES ('orgA','A'),('orgB','B');")
  for (const id of ['A', 'B'])
    db.prepare('INSERT INTO sites(id,orgId,name,url,origins,config) VALUES(?,?,?,?,?,?)').run(
      id,
      'org' + id,
      id,
      url,
      JSON.stringify([url]),
      JSON.stringify(defaults),
    )
  const app = express(),
    router = express.Router()
  app.use(express.json())
  app.use(
    '/:site',
    (req, _res, next) => {
      req.site = parseSite(db.prepare('SELECT * FROM sites WHERE id=?').get(req.params.site)!)
      req.user = { id: 'local', name: 'user' }
      next()
    },
    router,
  )
  automation(router, db)
  const errors: express.ErrorRequestHandler = (err, _req, res, _next) => {
    res.status(err instanceof ApiError ? err.status : 500).json({ error: err.message })
  }
  app.use(errors)
  const api = await serve(t, app)
  const request = async (path: string, body?: unknown, status = 200, method = body ? 'POST' : 'GET') => {
    const r = await fetch(api + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const json = (await r.json()) as any
    assert.equal(r.status, status, path + ' ' + JSON.stringify(json))
    return json
  }
  const wait = async (id: string) => {
    for (let i = 0; i < 300; i++) {
      const run = (await request('/A/runs/' + id)) as Report
      if (run.status !== 'running') return run
      await new Promise((resolve) => setTimeout(resolve, 180))
    }
    throw new Error('Run did not terminate')
  }
  return { db, request, api, wait, submitted: () => submitted }
}

test('site-scoped workflow storage, version checks, retention and required approval', async (t) => {
  const { db, request } = await harness(t)
  const definition = {
    name: 'Check heading',
    startPath: '/',
    steps: [{ action: 'assertText', arg: 'Start' }],
  }
  const { id } = await request('/A/workflows', definition, 201)
  assert.equal((await request('/B/workflows')).workflows.length, 0)
  assert.equal((await request('/A/workflows')).workflows[0].steps[0].arg, 'Start')
  await request('/A/runs', { workflowId: id, version: 1 }, 400)
  await request('/B/runs', { approved: true, workflowId: id, version: 1 }, 404)
  await request('/A/workflows/' + id, { ...definition, version: 1 }, 200, 'PUT')
  await request('/A/workflows/' + id, { ...definition, version: 1 }, 409, 'PUT')
  await request('/A/runs', { approved: true, workflowId: id, version: 1 }, 409)
  await request('/A/workflows', { ...definition, sessionId: 'other' }, 404)
  await request('/A/runs', { scan: true, approved: false }, 400)
  db.prepare(
    "INSERT INTO automation_runs VALUES('A','test',NULL,NULL,'run',NULL,0,0,'passed','scan','{}')",
  ).run()
  db.prepare("INSERT INTO automation_results VALUES('A','test',0,'{}',?)").run(Buffer.from('fixture'))
  await request('/B/runs/test', undefined, 404)
  await request('/B/runs/test/images/0', undefined, 404)
  prune(db)
  assert.equal(db.prepare('SELECT * FROM automation_results').get(), undefined)
  db.exec("DELETE FROM sites WHERE id='A'")
  assert.equal(db.prepare('SELECT * FROM automation_steps').get(), undefined)
})

test(
  'Playwright isolated run, previews, guarded controls, failure, rerun, cancellation and quality scan',
  { skip: process.env.RUN_BROWSER_TESTS !== '1' },
  async (t) => {
    const { request, api, submitted, wait } = await harness(t)
    const steps = [
      { action: 'click', target: { role: 'button', name: 'Begin' } },
      { action: 'assertText', arg: 'Ready' },
      { action: 'fill', target: { id: 'field' }, arg: 'sample' },
      { action: 'screenshot' },
    ]
    const workflow = await request('/A/workflows', { name: 'Try steps', startPath: '/', steps }, 201)
    const start = async (version: number) =>
      (
        await request(
          '/A/runs',
          { workflowId: workflow.id, approved: true, version, values: { sample: 'Example' } },
          202,
        )
      ).id
    const first = await wait(await start(1))
    assert.equal(first.status, 'passed', JSON.stringify(first))
    assert.ok(first.results.every((r) => r.image))
    assert.equal(submitted(), false)
    assert.equal(JSON.stringify(first).includes('Example'), false)
    const image = await fetch(api + '/A/runs/' + first.id + '/images/1')
    assert.equal(image.headers.get('content-type'), 'image/jpeg')
    await request('/B/runs/' + first.id + '/images/1', undefined, 404)
    let version = 1
    const update = async (steps: any[]) => {
      await request(
        '/A/workflows/' + workflow.id,
        { name: 'Edited', startPath: '/', version, steps },
        200,
        'PUT',
      )
      return start(++version)
    }
    for (const [target, reason] of [
      [{ role: 'button', name: 'Again' }, /Ambiguous/],
      [{ role: 'button', name: 'Delete profile' }, /Restricted/],
    ] as const) {
      const result = await wait(await update([{ action: 'click', target }]))
      assert.equal(result.status, 'failed')
      assert.match(result.error || '', reason)
    }
    assert.equal(
      (await wait(await update([{ action: 'fill', arg: 'sample', target: { id: 'blocked' } }]))).status,
      'failed',
    )
    assert.equal((await wait(await update(steps))).status, 'passed')
    const id = await update([{ action: 'waitUrl', arg: '/never', timeoutMs: 10000 }])
    await request('/A/runs/' + id + '/stop', {}, 202)
    assert.equal((await wait(id)).status, 'stopped')
    const scan = await wait((await request('/A/runs', { scan: true, approved: true }, 202)).id)
    assert.equal(scan.pages.length, 2, JSON.stringify(scan))
    assert.equal(scan.pages[0].missingAlt, 1)
    assert.equal(scan.pages[1].titled, false)
  },
)
