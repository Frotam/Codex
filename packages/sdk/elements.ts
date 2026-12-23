import { safeText } from './privacy'

const FORM_CONTROLS = 'input,select,textarea,option,[contenteditable]'
const INTERACTIVE =
  'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=checkbox],[data-testid],[data-sidhant-id]'
const PRIVATE = [
  '[data-private]',
  '[data-recording-block]',
  '[contenteditable]',
  '.rr-block',
  'input[type=password]',
  'input[type=hidden]',
  'input[type=file]',
  '[autocomplete*="password" i]',
  '[autocomplete*="cc-" i]',
  '[autocomplete*="one-time-code" i]',
  'iframe',
  'object',
  'embed',
  'script',
  'noscript',
]

export function blockSelector(selectors: string[]) {
  const selector = [...PRIVATE, ...selectors].join(',')
  // Fail closed if a customer enters an invalid selector.
  document.documentElement.matches(selector)
  return selector
}

export function privateNode(n: Node | null, selector: string): boolean {
  if (!n) return true
  let el = n instanceof Element ? n : n.parentElement
  while (el) {
    if (el.closest(selector)) return true
    const root = el.getRootNode()
    el = root instanceof ShadowRoot ? root.host : null
  }
  return false
}

const token = (s: string | null) =>
  s && /^[A-Za-z_][\w-]{0,63}$/.test(s) && safeText(s) === s ? s : undefined
const position = (el: Element) => {
  let i = 1
  for (let node = el.previousElementSibling; node; node = node.previousElementSibling)
    if (node.localName === el.localName) i++
  return i
}
function selectorOf(el: Element) {
  const path: string[] = []
  for (let n: Element | null = el; n && path.length < 5; n = n.parentElement) {
    if (token(n.id)) {
      path.unshift('#' + n.id)
      break
    }
    if (!token(n.localName)) return undefined
    path.unshift(n.localName + ':nth-of-type(' + position(n) + ')')
  }
  return path.join(' > ')
}

// Never serialize form values, arbitrary attributes or surrounding HTML. Text
// is only eligible on short, unblocked, interactive controls.
export function fingerprint(target: Element, block: string, mask: boolean, getId: (node: Element) => number) {
  const el = target.closest(INTERACTIVE) ?? target
  if (privateNode(el, block)) return
  const tag = el.localName
  const interactive = el.matches(INTERACTIVE)
  const label =
    !mask &&
    interactive &&
    !el.matches(FORM_CONTROLS) &&
    !el.querySelector(block + ',' + FORM_CONTROLS) &&
    !el.shadowRoot
  const text = label
    ? safeText(el.textContent?.trim().replace(/\s+/g, ' ') ?? '', 80) || undefined
    : undefined
  const implicit: Record<string, string> = {
    a: 'link',
    button: 'button',
    summary: 'button',
    select: 'combobox',
    textarea: 'textbox',
    input: 'textbox',
  }
  const inputRole: Record<string, string> = {
    checkbox: 'checkbox',
    radio: 'radio',
    submit: 'button',
    button: 'button',
    range: 'slider',
    number: 'spinbutton',
    search: 'searchbox',
  }
  const role =
    token(el.getAttribute('role')) ??
    (el instanceof HTMLInputElement ? inputRole[el.type] : undefined) ??
    implicit[tag]
  const nodeId = getId(el)
  return {
    tag,
    interactive,
    id: token(el.id),
    testId: token(el.getAttribute('data-testid')),
    role,
    name: (label && safeText(el.getAttribute('aria-label') ?? '', 80)) || text,
    text,
    selector: selectorOf(el),
    nodeId: nodeId > 0 ? nodeId : undefined,
    classes: Array.from(el.classList).filter(token).slice(0, 4),
    parent: token(el.parentElement?.localName ?? ''),
    position: position(el),
  }
}
