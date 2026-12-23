import type { Browser, ElementHandle, Page, Locator } from 'playwright'
import { setTimeout as sleep } from 'node:timers/promises'
import { locator, type Definition, type Report, type Result, type Step, type Target } from './model'
import { accepts, irreversible, permittedPlan, privateSelectors, sensitive, type Sandbox } from './policy'

class Observation extends Error {}
const browserPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "frame-src 'none'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "worker-src 'none'",
].join('; ')
const denied = 'Restricted control. Use a reversible action outside private and submit regions.'
const readOnly = ['waitElement', 'assertState']

// Resolve one high-confidence candidate. Never fall through from a missing or
// ambiguous candidate to a weaker selector in a changed document.
function resolveTarget(page: Page, t: Target, action: string) {
  const [method, value] = locator(t)
  switch (method) {
    case 'Test ID':
      return page.getByTestId(value)
    case 'Role and name':
      if (!/^[a-z]+$/.test(t.role!)) throw new Observation('Invalid role.')
      return page.getByRole(t.role as Parameters<Page['getByRole']>[0], { name: t.name, exact: true })
    case 'Element ID':
      if (!/^[a-zA-Z0-9:_.-]+$/.test(value)) throw new Observation('Use a simple ID or a test ID.')
      return page.locator('[id="' + value + '"]')
    case 'Exact text':
      return page.getByText(value, { exact: true })
    case 'CSS':
      if (
        !/^[\w.#\- >:[\]="']+$/.test(value) ||
        value.includes('>>') ||
        (!readOnly.includes(action) && !/^(?:#[-\w]+|(?:\w+)?\[data-testid=["']?[-\w]+["']?\])$/.test(value))
      )
        throw new Observation(
          'Insufficient locator confidence. Add a test ID, role and exact name, ID or exact text.',
        )
      return page.locator('css=' + value)
    default:
      throw new Observation('Missing locator.')
  }
}

export function requireUnique(count: number) {
  if (count > 1) throw new Observation('Ambiguous locator matched ' + count + ' elements. No action taken.')
  if (count < 1) throw new Observation('No matching element was observed.')
}

async function uniqueElement(l: Locator, timeout: number) {
  const found = await l.count()
  if (!found) await l.first().waitFor({ state: 'attached', timeout })
  const matches = await l.elementHandles()
  requireUnique(matches.length)
  return matches[0]
}

export async function assertSafeControl(element: ElementHandle, site: Sandbox, step: Step) {
  const facts = await element.evaluate(
    (e: HTMLElement, block: string) => {
      const tag = e.tagName.toLowerCase()
      const button = e.closest('button,input,a,[role="button"],[role="link"]') as HTMLElement | null
      const type = String((e as HTMLInputElement).type || '')
      const form = (button as HTMLInputElement | null)?.form
      const link = e.closest('a')
      return {
        tag,
        type,
        blocked:
          !!e.closest(block) ||
          !!e.querySelector(block) ||
          !!(form && (button as HTMLButtonElement).type === 'submit') ||
          !!link?.hasAttribute('download') ||
          (!!link?.target && link.target !== '_self'),
        visibleName: e.innerText?.trim().replace(/\s+/g, ' '),
        label: [
          e.id,
          e.title,
          e.getAttribute('name'),
          e.getAttribute('aria-label'),
          e.getAttribute('autocomplete'),
          e.getAttribute('data-testid'),
          e.getAttribute('placeholder'),
          button?.innerText,
          ...Array.from((e as HTMLInputElement).labels ?? []).map((x) => x.innerText),
        ]
          .join(' ')
          .slice(0, 2000),
        href: link?.href,
        clickable: button === e && tag !== 'input',
      }
    },
    [privateSelectors, ...site.config.block].join(','),
  )
  if (
    facts.blocked ||
    sensitive.test(facts.label) ||
    irreversible.test(facts.label) ||
    (facts.href && !accepts(site, facts.href))
  )
    throw new Observation(denied)
  if (
    (step.target?.tag && facts.tag !== step.target.tag.toLowerCase()) ||
    (step.target?.text && step.target.text !== facts.visibleName && step.action === 'click')
  )
    throw new Observation('The matching control changed since capture. Review its locator.')
  if (
    (step.action === 'click' && !facts.clickable) ||
    (step.action === 'fill' && !['text', 'search', 'textarea'].includes(facts.type)) ||
    (step.action === 'select' && facts.tag !== 'select') ||
    (['check', 'uncheck'].includes(step.action) && facts.type !== 'checkbox')
  )
    throw new Observation(denied)
}

async function visit(page: Page, site: Sandbox, path: string, timeout: number) {
  const url = new URL(site.url).origin + path
  if (!accepts(site, url)) throw new Observation('Path is outside the approved sandbox.')
  const response = await page.goto(url, { timeout, waitUntil: 'domcontentloaded' })
  if (!response) throw new Observation('Navigation did not return a document.')
  return response.status()
}

async function perform(page: Page, site: Sandbox, s: Step, values: Record<string, string>, result: Result) {
  const timeout = s.timeoutMs,
    arg = s.arg || ''
  switch (s.action) {
    case 'navigate': {
      const status = await visit(page, site, arg, timeout)
      if (status >= 400) throw new Observation('Navigation returned HTTP ' + status + '.')
      return 'HTTP ' + status
    }
    case 'scroll':
      return (
        'Scrolled to ' +
        (await page.evaluate((y) => {
          window.scrollTo(0, y)
          return window.scrollY
        }, Number(arg))) +
        ' px'
      )
    case 'waitUrl':
      await page.waitForURL((url) => accepts(site, url.href) && url.pathname === arg, {
        timeout,
        waitUntil: 'domcontentloaded',
      })
      return 'URL matched'
    case 'assertUrl':
      if (new URL(page.url()).pathname !== arg) throw new Observation('Current path did not match.')
      return 'URL matched'
    case 'assertText': {
      const l = page.getByText(arg, { exact: true })
      requireUnique(await l.count())
      if (!(await l.isVisible())) throw new Observation('Expected text was hidden.')
      return 'Text visible'
    }
    case 'screenshot':
      return 'Screenshot captured'
    case 'stop':
      return 'Stopped as requested'
  }
  result.locator = locator(s.target)[0]
  const target = resolveTarget(page, s.target || {}, s.action)
  if (s.action === 'assertState' && arg === 'hidden' && (await target.count()) === 0) return 'Element absent'
  const el = await uniqueElement(target, timeout)
  result.locator += ' · unique'
  if (s.action === 'waitElement') {
    await el.waitForElementState('visible', { timeout })
    return 'Element visible'
  }
  if (s.action === 'assertState') {
    const actual =
      arg === 'visible'
        ? await el.isVisible()
        : arg === 'hidden'
          ? await el.isHidden()
          : arg === 'enabled'
            ? await el.isEnabled()
            : arg === 'disabled'
              ? await el.isDisabled()
              : arg === 'checked'
                ? await el.isChecked()
                : !(await el.isChecked())
    if (!actual) throw new Observation('Element state did not match.')
    return 'State matched'
  }
  await assertSafeControl(el, site, s)
  if (s.action === 'click') await el.click({ timeout })
  if (s.action === 'check') await el.check({ timeout })
  if (s.action === 'uncheck') await el.uncheck({ timeout })
  if (s.action === 'fill') await el.fill(values[arg], { timeout })
  if (s.action === 'select') await el.selectOption({ value: values[arg] }, { timeout })
  return 'Action completed'
}

async function scanPage(page: Page, site: Sandbox, report: Report, path: string, status: number) {
  const { anchors, ...observations } = await page.evaluate(
    (block: string) => ({
      titled: Boolean(document.title.trim()),
      missingAlt: document.querySelectorAll('img:not([alt])').length,
      images: document.images.length,
      language: Boolean(document.documentElement.lang),
      headings: document.querySelectorAll('h1').length,
      anchors: Array.from(document.links)
        .slice(0, 100)
        .filter((a) => !a.closest(block) && !a.hasAttribute('download') && !a.target)
        .map((a) => a.href),
    }),
    [privateSelectors, ...site.config.block].join(','),
  )
  const links = [...new Set(anchors.filter((a) => accepts(site, a)).map((a) => new URL(a).pathname))]
  report.pages.push({ ...observations, path, status, links: links.length })
  return links
}

async function preview(page: Page, site: Sandbox, values: Record<string, string>) {
  if (!accepts(site, page.url())) throw new Observation('Screenshot blocked outside the approved paths.')
  const selector = [privateSelectors, 'input,textarea,select,option', ...site.config.block].join(',')
  if (selector.includes('>>')) throw new Observation('Screenshot blocked by a privacy selector.')
  const mask = [page.locator('css=' + selector), ...Object.values(values).map((v) => page.getByText(v))]
  const image = await page.screenshot({
    type: 'jpeg',
    quality: 60,
    timeout: 2500,
    mask,
    maskColor: '#313847',
    style: site.config.maskText
      ? '*{color:transparent!important;text-shadow:none!important;-webkit-text-fill-color:transparent!important}'
      : '',
  })
  if (image.length > 400000) throw new Observation('Image exceeded the preview limit.')
  return image
}

type Notify = (image?: { index: number; bytes: Buffer }) => void

// No browser instance is shared with a visitor, a different job or the dashboard.
export async function execute(
  site: Sandbox,
  workflow: Definition,
  report: Report,
  values: Record<string, string>,
  notify: Notify,
  signal: AbortSignal,
) {
  let browser: Browser | undefined, activePage: Page | undefined
  let expired = false,
    cancelled = false,
    launching = true
  const close = () => {
    void browser?.close().catch(() => {})
  }
  const stop = () => {
    cancelled = true
    close()
  }
  const timer = setTimeout(() => {
    expired = true
    close()
  }, 45000)
  signal.addEventListener('abort', stop, { once: true })
  function issue(message: string) {
    if (report.issues.length < 30) report.issues.push(message)
  }
  let current = 0
  let begun = Date.now()
  const scanning = report.kind === 'scan'
  const steps: Step[] = [{ action: 'navigate', arg: workflow.startPath, timeoutMs: 7000 }, ...workflow.steps]
  try {
    if (!permittedPlan(site, workflow)) throw new Observation('Target is not approved for browser tests.')
    report.results[0].status = 'running'
    notify()
    const { chromium, firefox, webkit } = await import('playwright')
    if (signal.aborted) cancelled = true
    if (cancelled) throw new Observation('Execution interrupted.')
    const browserType =
      process.env.AUTOMATION_BROWSER === 'firefox'
        ? firefox
        : process.env.AUTOMATION_BROWSER === 'webkit'
          ? webkit
          : chromium
    browser = await browserType.launch({ timeout: 12000 })
    launching = false
    if (expired || cancelled) throw new Observation('Execution interrupted.')
    const context = await browser.newContext({
      acceptDownloads: false,
      serviceWorkers: 'block',
      viewport: { width: 1100, height: 680 },
    })
    const page = await context.newPage()
    activePage = page
    context.on('page', (popup) => {
      void popup.close().catch(() => {})
    })
    page.on('pageerror', () => issue('JavaScript error'))
    page.on('console', (msg) => {
      if (msg.type() === 'error') issue('Browser console error')
    })
    page.on('response', (r) => {
      if (r.status() >= 400) issue('HTTP ' + r.status() + ' · ' + r.request().resourceType())
    })
    let requests = 0,
      nextRequest = 0
    await context.routeWebSocket('**/*', (ws) => {
      void ws.close()
    })
    await context.route('**/*', async (route) => {
      const request = route.request()
      try {
        if (
          ++requests > 120 ||
          !accepts(site, request.url(), request.method()) ||
          request.frame() !== page.mainFrame()
        ) {
          issue('Blocked request · ' + request.resourceType())
          return await route.abort()
        }
        // Limit request rate and refuse the first redirect instead of automatically following it.
        nextRequest = Math.max(Date.now(), nextRequest) + 65
        await sleep(nextRequest - Date.now(), undefined, { signal })
        if (expired || cancelled) return await route.abort()
        const response = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: 6000 })
        if (response.status() >= 300 && response.status() < 400) {
          issue('Redirect blocked')
          return await route.abort()
        }
        if (request.resourceType() === 'document') {
          const headers = response.headers()
          headers['content-security-policy'] = [headers['content-security-policy'], browserPolicy]
            .filter(Boolean)
            .join(', ')
          headers['x-dns-prefetch-control'] = 'off'
          await route.fulfill({ response, headers })
        } else await route.fulfill({ response })
      } catch {
        issue('Request failed · ' + request.resourceType())
        await route.abort().catch(() => {})
      }
    })

    for (; current < steps.length; current++) {
      if (expired || cancelled) break
      const result = report.results[current],
        s = steps[current]
      begun = Date.now()
      result.status = 'running'
      notify()
      if (scanning) {
        const path = s.arg!
        const status = await visit(page, site, path, s.timeoutMs)
        const links = await scanPage(page, site, report, path, status)
        if (current === 0)
          for (const link of links.filter((v) => v !== path).slice(0, 3)) {
            steps.push({ action: 'navigate', arg: link, timeoutMs: 6000 })
            report.results.push({ label: 'Check ' + link, expected: 'HTTP 2xx', status: 'pending' })
          }
        result.actual = 'HTTP ' + status
        if (status >= 400) result.status = 'failed'
      } else {
        result.actual = await perform(page, site, s, values, result)
      }
      if (!accepts(site, page.url())) throw new Observation('Page left the approved sandbox.')
      try {
        const bytes = await preview(page, site, values)
        result.image = true
        notify({ index: current, bytes })
      } catch {
        issue('Screenshot unavailable or restricted')
        if (s.action === 'screenshot') throw new Observation('Could not capture a safe preview.')
      }
      result.ms = Date.now() - begun
      if (result.status === 'running') result.status = 'passed'
      notify()
      if (s.action === 'stop') {
        cancelled = true
        break
      }
    }
  } catch (error) {
    const result = report.results[current]
    if (!cancelled && !expired) {
      const message =
        error instanceof Observation
          ? error.message
          : launching
            ? 'Cannot start Playwright. Check browser installation and local process permissions.'
            : error instanceof Error && error.name === 'TimeoutError'
              ? 'Step timed out. Check the reviewed locator, expected state or URL.'
              : 'The browser could not finish this step. Check the local page, locator and network restrictions.'
      report.error = message
      if (result) Object.assign(result, { status: 'failed', actual: message, ms: Date.now() - begun })
      if (result && activePage && !result.image && accepts(site, activePage.url())) {
        try {
          const bytes = await preview(activePage, site, values)
          result.image = true
          notify({ index: current, bytes })
        } catch {
          issue('Screenshot unavailable or restricted')
        }
      }
    }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    if (expired) report.error = 'Execution exceeded 45 seconds.'
    for (const r of report.results) {
      if (r.status === 'running') r.status = expired ? 'failed' : 'stopped'
      if (r.status === 'pending') r.status = 'skipped'
    }
    report.status = expired
      ? 'failed'
      : cancelled
        ? 'stopped'
        : report.error || report.results.some((r) => r.status === 'failed')
          ? 'failed'
          : 'passed'
    report.finish = Date.now()
    await browser?.close().catch(() => {})
    notify()
  }
}
