export const actions = {
  navigate: 'Navigate',
  click: 'Click',
  fill: 'Fill',
  select: 'Select option',
  check: 'Check',
  uncheck: 'Uncheck',
  scroll: 'Scroll',
  waitElement: 'Wait for element',
  waitUrl: 'Wait for URL',
  assertText: 'Assert visible text',
  assertState: 'Assert state',
  assertUrl: 'Assert URL',
  screenshot: 'Capture screenshot',
  stop: 'Stop',
} as const

export type Action = keyof typeof actions
export const targets = ['click', 'fill', 'select', 'check', 'uncheck', 'waitElement', 'assertState']
export const paths = ['navigate', 'waitUrl', 'assertUrl']
export const states = ['visible', 'hidden', 'enabled', 'disabled', 'checked', 'unchecked']
export const maxSteps = 24
export type Target = Partial<Record<'tag' | 'testId' | 'id' | 'role' | 'name' | 'selector' | 'text', string>>
export interface Step {
  action: Action
  target?: Target
  arg?: string
  timeoutMs: number
}
export interface Definition {
  name: string
  startPath: string
  steps: Step[]
  sessionId?: string
}
export interface Workflow extends Definition {
  id: string
  version: number
  updated: number
}
export type Status = 'running' | 'passed' | 'failed' | 'stopped' | 'pending' | 'skipped'
export interface Result {
  label: string
  expected: string
  status: Status
  actual?: string
  locator?: string
  ms?: number
  image?: boolean
}
export interface Run {
  id: string
  workflowId: string | null
  sessionId: string | null
  name: string
  kind: 'scan' | 'test'
  start: number
  finish: number | null
  status: Status
  version: number | null
}
export interface Scan {
  path: string
  status: number
  titled: boolean
  missingAlt: number
  images: number
  language: boolean
  links: number
  headings: number
}
export interface Report extends Run {
  results: Result[]
  issues: string[]
  pages: Scan[]
  error?: string
}
export type Draft = {
  session: { id: string; entry: string }
  events: {
    type: string
    route: string
    data: { element?: Target & { interactive?: boolean }; action?: string; y?: number }
  }[]
}

export function step(action: Action): Step {
  const arg = paths.includes(action)
    ? '/'
    : action === 'scroll'
      ? '500'
      : action === 'assertState'
        ? 'visible'
        : ''
  return { action, timeoutMs: 4000, ...(targets.includes(action) ? { target: {} } : {}), arg }
}
export function locator(t: Target = {}) {
  if (t.testId) return ['Test ID', t.testId]
  if (t.role && t.name) return ['Role and name', t.role + ' / ' + t.name]
  if (t.id) return ['Element ID', t.id]
  if (t.text) return ['Exact text', t.text]
  if (t.selector) return ['CSS', t.selector]
  return ['No locator', '']
}
export function description(s: Step) {
  return [
    actions[s.action],
    s.target && locator(s.target)[1],
    ['fill', 'select'].includes(s.action) ? '$' + s.arg : s.arg,
  ]
    .filter(Boolean)
    .join(' · ')
}
export function testKeys(steps: Step[]) {
  return [...new Set(steps.flatMap((s) => (['fill', 'select'].includes(s.action) && s.arg ? [s.arg] : [])))]
}

function copyLocator(element: Target) {
  const output: Target = {}
  for (const key of ['tag', 'testId', 'name', 'id', 'role', 'selector', 'text'] as const) {
    const value = element[key]
    if (typeof value === 'string' && value.trim()) output[key] = value.trim().slice(0, 200)
  }
  return output
}

// A click followed by navigation should verify its outcome, not navigate twice.
// No recorded form value, cookie, headers or browser state enter a definition.
export function convert(draft: Draft): Definition {
  let path = draft.session.entry || '/'
  let index = 0
  const steps: Step[] = []
  for (const { type, route, data } of draft.events) {
    const prev = steps.at(-1)
    const target = data.element && copyLocator(data.element)
    if (['page', 'route'].includes(type) && path !== route) {
      steps.push({ ...step(prev?.action === 'click' ? 'waitUrl' : 'navigate'), arg: route })
      path = route
    } else if (
      type === 'click' &&
      data.element?.interactive !== false &&
      target &&
      locator(target)[1] &&
      !['input', 'select', 'textarea'].includes(target.tag || '')
    ) {
      steps.push({ ...step('click'), target })
    } else if (type === 'scroll' && Number.isFinite(data.y)) {
      const y = String(Math.max(0, Math.round(data.y!)))
      if (prev?.action === 'scroll') prev.arg = y
      else steps.push({ ...step('scroll'), arg: y })
    } else if (
      type === 'form' &&
      data.action !== 'submit' &&
      target &&
      target.role !== 'checkbox' &&
      target.role !== 'radio' &&
      locator(target)[1] &&
      ['input', 'textarea', 'select'].includes(target.tag || '')
    ) {
      if (
        prev?.target &&
        ['fill', 'select'].includes(prev.action) &&
        locator(prev.target).join() === locator(target).join()
      )
        continue
      steps.push({ ...step(target.tag === 'select' ? 'select' : 'fill'), target, arg: 'testValue' + ++index })
    }
    if (steps.length === maxSteps) break
  }
  if (!steps.length) steps.push(step('screenshot'))
  return {
    name: 'Session ' + draft.session.id.slice(0, 8),
    startPath: draft.session.entry || '/',
    sessionId: draft.session.id,
    steps,
  }
}
