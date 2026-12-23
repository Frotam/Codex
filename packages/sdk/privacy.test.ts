import { test } from 'node:test'
import assert from 'node:assert/strict'
import { safePath, safeText, scrubRecord } from './privacy'

test('Routes and messages omit query strings, fragments, identifiers and sensitive path parameters', () => {
  assert.equal(safePath('/news/things?a=b#foo'), '/news/things')
  assert.equal(safePath('/reset/SECRET'), '/[masked]/[masked]')
  assert.equal(safePath('/user/me%40example.com'), '/user/[masked]')
  assert.equal(safePath('/orders/45325674893'), '/orders/[masked]')
  assert.ok(!safeText('Oops https://store.test/products?key=SECRET#SECRET').includes('SECRET'))
  assert.equal(safeText('Bearer shorttoken'), '[masked]')
  assert.ok(!safeText('1234 1234 1234 1234').includes('1234'))
})

test('rrweb field allowlist strips executable, private, URL and form fields, including mutations', () => {
  const frame = {
    type: 2,
    timestamp: 100,
    data: {
      node: {
        id: 1,
        type: 0,
        childNodes: [
          {
            id: 2,
            type: 2,
            tagName: 'div',
            attributes: {
              id: 'visible',
              class: 'layout',
              onclick: 'SECRET',
              style: 'color:blue;background:url(SECRET)',
              title: 'SECRET',
            },
            childNodes: [{ id: 3, type: 3, textContent: 'Page title' }],
          },
          {
            id: 4,
            type: 2,
            tagName: 'script',
            attributes: { src: 'SECRET' },
            childNodes: [{ id: 5, type: 3, textContent: 'SECRET' }],
          },
          {
            id: 6,
            type: 2,
            tagName: 'input',
            attributes: { value: 'SECRET', name: 'SECRET' },
          },
          {
            id: 7,
            type: 2,
            tagName: 'div',
            attributes: { 'data-private': '' },
            childNodes: [{ id: 8, type: 3, textContent: 'SECRET' }],
          },
          {
            id: 9,
            type: 2,
            tagName: 'textarea',
            attributes: {},
            childNodes: [{ id: 10, type: 3, textContent: 'SECRET' }],
          },
          {
            id: 11,
            type: 2,
            tagName: 'iframe',
            attributes: { srcdoc: 'SECRET' },
          },
          {
            id: 12,
            type: 2,
            tagName: 'link',
            attributes: { _cssText: 'body{color:red;background:url(SECRET)}' },
          },
        ],
      },
    },
  }
  const clean = scrubRecord(frame, false)
  assert.ok(!JSON.stringify(clean).includes('SECRET'))
  assert.ok(JSON.stringify(clean).includes('Page title'))
  assert.ok(!JSON.stringify(scrubRecord(frame, true)).includes('Page title'))
  assert.deepEqual(scrubRecord(clean, false), clean)
  const mut = {
    type: 3,
    timestamp: 110,
    data: {
      source: 0,
      attributes: [{ id: 6, attributes: { value: 'SECRET', src: 'SECRET' } }],
      texts: [{ id: 5, value: 'SECRET' }],
      adds: [{ parentId: 7, node: { id: 13, type: 3, textContent: 'SECRET' } }],
    },
  }
  assert.ok(!JSON.stringify(scrubRecord(mut, false, (id) => id === 5 || id === 7)).includes('SECRET'))
  assert.equal(
    scrubRecord({ type: 3, timestamp: 120, data: { source: 5, id: 6, text: 'SECRET' } }, false).data.text,
    '••••',
  )
  assert.equal(
    scrubRecord({ type: 6, timestamp: 120, data: { plugin: 'plugin', input: 'SECRET' } }, false),
    null,
  )
  assert.equal(
    scrubRecord({ type: 4, timestamp: 130, data: { href: 'https://example.com?SECRET' } }, false).data.href,
    'about:blank',
  )
})
