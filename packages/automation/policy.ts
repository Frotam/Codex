import { z } from 'zod'
import { actions, locator, maxSteps, paths, states, targets, type Definition } from './model'

export interface Sandbox {
  url: string
  config: { block: string[]; exclude: string[]; maskText: boolean }
}

export const privateSelectors =
  '[data-private],[data-recording-block],.rr-block,[contenteditable],iframe,video,canvas'
export const sensitive =
  /password|passwd|one.?time|\botp\b|credit.?card|\bcard\b|cc[-_ ]|cvv|cvc|token|secret|passcode|api.?key|security.?code|bank|billing|iban|social.?security|authenticat|\bpin\b/i
export const irreversible =
  /pay|purchase|order|billing|transaction|transfer|subscribe|checkout|delete|destroy|remove|erase|revoke|close.?account|submit|confirm|send|sign.?out|log.?out|publish|register|commit|charge|refund|unsubscribe|reset|cancel/i
const plain = z
  .string()
  .trim()
  .max(200)
  .refine(
    (v) => !/[\x00-\x1f\x7f]/.test(v) && !/\b[0-9]{12,}\b|\bBearer\s|\b[A-Za-z0-9_-]{40,}|\S+@\S+\./i.test(v),
  )
const target = z
  .object({
    tag: plain.optional(),
    testId: plain.optional(),
    role: plain.optional(),
    name: plain.optional(),
    id: plain.optional(),
    selector: plain.optional(),
    text: plain.optional(),
  })
  .strict()

export const safePath = (value: string) =>
  /^\/(?!\/)[A-Za-z0-9_~.\/-]*$/.test(value) &&
  value.length <= 256 &&
  !value
    .split('/')
    .some((s) => s === '..' || s === '.' || s.length > 50 || /\d{10,}|[a-zA-Z0-9_-]{32,}/.test(s)) &&
  !sensitive.test(value) &&
  !irreversible.test(value)

export function allowOrigin(
  site: Sandbox,
  list = process.env.TEST_ORIGINS ?? 'http://localhost:3100,http://localhost:3001',
) {
  try {
    const url = new URL(site.url)
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1') &&
      !!url.port &&
      Number(url.port) >= 1024 &&
      Number(url.port) !== Number(process.env.PORT || 4000) &&
      !url.username &&
      !url.password &&
      list
        .split(',')
        .map((v) => v.trim())
        .includes(url.origin)
    )
  } catch {
    return false
  }
}

export function accepts(site: Sandbox, raw: string, method = 'GET') {
  try {
    const u = new URL(raw)
    return (
      method === 'GET' &&
      u.origin === new URL(site.url).origin &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      safePath(u.pathname) &&
      !site.config.exclude.some((prefix) => u.pathname.startsWith(prefix))
    )
  } catch {
    return false
  }
}

export const definition = z
  .object({
    name: plain.refine(Boolean),
    startPath: z.string().refine(safePath),
    sessionId: z.string().min(1).max(128).optional(),
    steps: z
      .array(
        z
          .object({
            action: z.enum(Object.keys(actions) as [keyof typeof actions, ...(keyof typeof actions)[]]),
            target: target.optional(),
            arg: plain.optional(),
            timeoutMs: z.number().int().min(500).max(10000).default(4000),
          })
          .strict(),
      )
      .min(1)
      .max(maxSteps),
    version: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    value.steps.forEach(({ action, target, arg = '' }, i) => {
      let message = ''
      if (targets.includes(action) && !locator(target)[1]) message = 'Add an element locator.'
      else if (paths.includes(action) && !safePath(arg)) message = 'Use a safe local path beginning with /.'
      else if (action === 'assertText' && !arg) message = 'Add the expected text.'
      else if (action === 'assertState' && !states.includes(arg)) message = 'Choose an element state.'
      else if (action === 'scroll' && !/^\d{1,6}$/.test(arg)) message = 'Use a scroll position in pixels.'
      else if (['fill', 'select'].includes(action) && !/^[a-zA-Z]\w{0,30}$/.test(arg))
        message = 'Name this test input, for example testCity.'
      if (message) ctx.addIssue({ code: 'custom', message: 'Step ' + (i + 1) + ' · ' + message })
    })
  })

export const startRequest = z.union([
  z.object({ approved: z.literal(true), scan: z.literal(true) }).strict(),
  z
    .object({
      approved: z.literal(true),
      workflowId: z.uuid(),
      version: z.number().int().positive(),
      values: z
        .record(
          z.string().regex(/^[a-zA-Z]\w{0,30}$/),
          plain.refine((v) => Boolean(v) && !sensitive.test(v)),
        )
        .default({}),
    })
    .strict(),
])

export function permittedPlan(site: Sandbox, workflow: Definition) {
  const origin = new URL(site.url).origin
  return (
    allowOrigin(site) &&
    accepts(site, origin + workflow.startPath) &&
    workflow.steps.every((step) => !paths.includes(step.action) || accepts(site, origin + step.arg))
  )
}
