// Pure functions shared by collection and ingestion. Treat all input as data.
const SECRET =
  /(?:password|passcode|otp|cvv|cvc|authorization|api.?key|\btoken\b|access.?token|refresh.?token|client.?secret|auth.?token|sessionid|bearer|set-cookie|cookie|card.?number|credit.?card|csrf)/i
const LONG_ID = /[a-z0-9_+./=-]{24,}/gi
const NUMBERS = /(?:\d[ .-]?){4,}/g
const MAIL = /[^\s<>@]{1,128}@[^\s<>@]{1,256}/g

export function safePath(path: string): string {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return '/'
  let hideRest = false
  return path
    .split(/[?#]/, 1)[0]
    .split('/')
    .map((segment) => {
      if (!segment) return ''
      let decoded: string
      try {
        decoded = decodeURIComponent(segment)
      } catch {
        return '[masked]'
      }
      if (hideRest) return '[masked]'
      if (
        SECRET.test(decoded) ||
        /^(?:auth|reset|invite|verify|magic|login|recover|token|key|confirm|code)$/i.test(decoded)
      )
        hideRest = true
      if (hideRest || /[@;=+#?%/\\\s]|\d{4,}|.{24}/.test(decoded)) return '[masked]'
      return segment
    })
    .join('/')
    .slice(0, 512)
}

export function safeText(value: string, limit = 120): string {
  if (typeof value !== 'string') return ''
  value = value.slice(0, limit + 512)
  if (SECRET.test(value)) return '[masked]'
  return value
    .replace(/(?:https?:\/\/[^\s/?#]+)?(\/[^\s"'<>]*)/gi, (_, path: string) => safePath(path))
    .replace(/[?#][^\s]*=[^\s]*/g, '')
    .replace(/https?:\/\/[^\s]+/gi, '[masked]')
    .replace(MAIL, '[masked]')
    .replace(LONG_ID, '[masked]')
    .replace(NUMBERS, '[masked]')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .slice(0, limit)
}

// Keep inert layout and visual styles. No resource URLs, event attributes,
// arbitrary data-* attributes, form state, custom events, plugins or logs.
const TAGS = new Set(
  'html head body style title main article section aside footer header h1 h2 h3 h4 h5 h6 hgroup nav address p hr pre blockquote ol ul menu li dl dt dd figure figcaption div a em strong small s cite q dfn abbr ruby rt rp data time code var samp kbd sub sup i b u mark bdi bdo span br wbr ins del picture img table caption colgroup col tbody thead tfoot tr td th form label input button select datalist optgroup option textarea output progress meter fieldset legend details summary dialog template slot svg path rect circle g line polygon polyline ellipse'.split(
    ' ',
  ),
)
const KEYS = new Set(
  'id class role width height hidden open disabled readonly required multiple colspan rowspan dir lang type rr_width rr_height rr_scrollLeft rr_scrollTop rr_open_mode fill stroke stroke-width viewBox d x y x1 x2 y1 y2 cx cy r rx ry points transform'.split(
    ' ',
  ),
)
const TOKEN = /^[\w.:\- ]{0,256}$/

function css(value: string) {
  return value
    .slice(0, 600_000)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import[^;{}]*(?:;|$)/gi, '')
    .replace(/(?:url|(?:-webkit-)?image-set|expression)\s*\([^;{}]*/gi, 'none')
    .replace(/(?:content|--[\w-]*(?:secret|token|password|key)[\w-]*)\s*:[^;{}]*/gi, '')
    .replace(/(?:https?:|data:|javascript:|file:|blob:)[^;{}\s]*/gi, '')
    .replace(/[^\s{}"'<>@]{1,128}@[^\s{}"'<>@]{1,256}/g, '')
}
function attrs(input: any) {
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(input ?? {})) {
    if (key === 'style' || key === '_cssText') {
      if (typeof val === 'string') out[key] = css(val)
      else if (val === null) out[key] = null
      else if (val && typeof val === 'object') {
        const styles: Record<string, unknown> = {}
        for (const [prop, style] of Object.entries(val)) {
          if (!/^[a-z][a-z-]*$/.test(prop) || prop === 'content') continue
          if (typeof style === 'string') styles[prop] = css(style)
          if (style === false) styles[prop] = false
        }
        out[key] = styles
      }
    } else if (KEYS.has(key)) {
      if (val === null || typeof val === 'number' || typeof val === 'boolean') out[key] = val
      else if (typeof val === 'string') {
        if (/^(?:d|points|viewBox|transform)$/.test(key) && /^[a-zA-Z0-9,. +()\-]{1,16000}$/.test(val))
          out[key] = val
        else if (TOKEN.test(val) && !SECRET.test(val)) out[key] = safeText(val, 256)
      }
    }
  }
  return out
}
const numeric = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : 0)
const list = (a: any): any[] => (Array.isArray(a) ? a : [])
const point = (p: any) => ({
  id: numeric(p.id),
  x: numeric(p.x),
  y: numeric(p.y),
})

export function scrubRecord(event: any, maskText: boolean, isBlocked?: (id: number) => boolean): any | null {
  if (!event || !Number.isFinite(event.timestamp) || !event.data || typeof event.data !== 'object')
    return null
  const { type, timestamp, data: d } = event
  const wrap = (data: unknown) => ({ type, timestamp, data })
  const text = (s: string) =>
    maskText ? (typeof s === 'string' && s.trim() ? '••••' : ' ') : safeText(s, 8000)
  const node = (n: any, depth = 0, inStyle = false): any => {
    if (!n || !Number.isSafeInteger(n.id) || depth > 180) return null
    const base = {
      id: n.id,
      type: n.type,
      ...(n.isShadow ? { isShadow: true } : {}),
      ...(n.isShadowHost ? { isShadowHost: true } : {}),
    }
    const children = (style = false) =>
      list(n.childNodes)
        .map((v) => node(v, depth + 1, style))
        .filter(Boolean)
    if (n.type === 0) return { ...base, childNodes: children() }
    if (n.type === 1) return { ...base, name: 'html', publicId: '', systemId: '' }
    if (n.type === 3)
      return {
        ...base,
        textContent: inStyle ? css(String(n.textContent)) : text(n.textContent),
        ...(inStyle ? { isStyle: true } : {}),
      }
    if (n.type === 5) return { ...base, textContent: '' }
    if (n.type !== 2 || typeof n.tagName !== 'string') return null
    const a = n.attributes ?? {}
    const tag = n.tagName === 'link' && typeof a._cssText === 'string' ? 'style' : n.tagName.toLowerCase()
    if (
      !TAGS.has(tag) ||
      'data-private' in a ||
      'data-recording-block' in a ||
      'contenteditable' in a ||
      a.rr_width != null ||
      /^(password|hidden|file)$/i.test(a.type) ||
      SECRET.test(String(a.autocomplete))
    ) {
      return {
        ...base,
        tagName: 'div',
        attributes: attrs({ rr_width: a.rr_width, rr_height: a.rr_height }),
        childNodes: [],
      }
    }
    return {
      ...base,
      tagName: tag,
      attributes: attrs(a),
      childNodes: /^(textarea|option|input)$/.test(tag) ? [] : children(tag === 'style'),
      ...(n.isSVG ? { isSVG: true } : {}),
    }
  }
  try {
    if (type === 0 || type === 1) return wrap({})
    if (type === 4)
      return wrap({
        href: 'about:blank',
        width: numeric(d.width),
        height: numeric(d.height),
      })
    if (type === 2) {
      const root = node(d.node)
      if (root?.type !== 0) return null
      return wrap({
        node: root,
        initialOffset: {
          top: numeric(d.initialOffset?.top),
          left: numeric(d.initialOffset?.left),
        },
      })
    }
    if (type !== 3) return null
    const source = d.source
    switch (source) {
      case 0: {
        const texts = list(d.texts)
          .filter((p) => !isBlocked?.(p.id))
          .map((p) => ({ id: numeric(p.id), value: text(p.value) }))
        const attributes = list(d.attributes)
          .filter((p) => !isBlocked?.(p.id))
          .map((p) => ({ id: numeric(p.id), attributes: attrs(p.attributes) }))
        const adds = list(d.adds)
          .filter((p) => !isBlocked?.(p.parentId) && !isBlocked?.(p.node.id))
          .map((p) => ({
            parentId: numeric(p.parentId),
            nextId: p.nextId == null ? null : numeric(p.nextId),
            node: node(p.node),
          }))
          .filter((p) => p.node)
        const removes = list(d.removes).map((p) => ({
          parentId: numeric(p.parentId),
          id: numeric(p.id),
          ...(p.isShadow ? { isShadow: true } : {}),
        }))
        return wrap({ source, texts, attributes, adds, removes })
      }
      case 1:
      case 6:
      case 12: {
        const positions = list(d.positions)
          .filter((p) => !isBlocked?.(p.id))
          .map((p) => ({ ...point(p), timeOffset: numeric(p.timeOffset) }))
        return positions.length ? wrap({ source, positions }) : null
      }
      case 2:
        return isBlocked?.(d.id) ? null : wrap({ source, ...point(d), type: numeric(d.type) })
      case 3:
        return isBlocked?.(d.id) ? null : wrap({ source, ...point(d) })
      case 4:
        return wrap({
          source,
          width: numeric(d.width),
          height: numeric(d.height),
        })
      case 5:
        return isBlocked?.(d.id)
          ? null
          : wrap({
              source,
              id: numeric(d.id),
              text: d.text ? '••••' : '',
              isChecked: false,
            })
      default:
        return null
    }
  } catch {
    return null
  }
}
