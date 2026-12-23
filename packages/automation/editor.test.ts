import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

// Isolated component test. The mock HTTP adapter does not simulate a browser run.
test('editor converts events, saves and requires approval, displays an unavailable browser, and duplicates a workflow', async (t) => {
  const {
    outputFiles: [{ text }],
  } = await build({
    stdin: {
      contents: `
      import {createRoot} from 'react-dom/client'
      import Automation from './packages/automation/Automation'
      const draft={session:{id:'demo',entry:'/'},events:[{type:'click',route:'/',data:{element:{tag:'button',name:'View details',role:'button'}}}]}
      createRoot(document.body).render(<Automation site={{name:'Fixture',id:'a',url:'http://localhost:3000'}} mode="workflows" draft={draft} onNavigate={()=>{}}/>)
    `,
      loader: 'tsx',
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: 'iife',
    write: false,
    minify: true,
    jsx: 'automatic',
    loader: { '.css': 'empty' },
  })
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    runScripts: 'outside-only',
    url: 'http://127.0.0.1:4000/',
    pretendToBeVisual: true,
  })
  t.after(() => dom.window.close())
  const w = dom.window
  const writes: { path: string; body: any }[] = []
  w.fetch = async (path: string, { method, body }: { method: string; body: string }) => {
    if (method === 'GET') return Response.json({ allowed: true, workflows: [], runs: [] })
    writes.push({ path, body: JSON.parse(body) })
    if (path.endsWith('/workflows')) return Response.json({ ...JSON.parse(body), id: 'new', version: 1 })
    return Response.json({ error: 'Browser unavailable' }, { status: 503 })
  }
  w.eval(text)
  const find = (name: string) =>
    Array.from(w.document.querySelectorAll('button')).find((el) => el.textContent === name)
  const button = async (name: string) => {
    for (let i = 0; i < 100; i++) {
      const found = find(name)
      if (found && !found.disabled) return found
      await sleep(15)
    }
    throw new Error(name + ' missing · ' + w.document.body.textContent)
  }
  const save = await button('Save workflow')
  assert.match(w.document.body.textContent || '', /View details/)
  assert.equal(find('Review run')?.disabled, true)
  save.click()
  ;(await button('Review run')).click()
  await sleep(50)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].body.steps[0].target.name, 'View details')
  assert.equal(find('Approve and run')?.disabled, true)
  w.document.querySelector<HTMLInputElement>('[type=checkbox]')!.click()
  ;(await button('Approve and run')).click()
  await sleep(50)
  assert.equal(writes[1].body.approved, true)
  assert.equal(writes[1].body.version, 1)
  assert.match(w.document.body.textContent || '', /Browser unavailable/)
  w.document.querySelector<HTMLButtonElement>('[aria-label=Close]')!.click()
  ;(await button('Duplicate')).click()
  ;(await button('Save workflow')).click()
  await sleep(50)
  assert.equal(writes[2].body.id, undefined)
  assert.equal(writes[2].body.name, 'Session demo copy')
})
