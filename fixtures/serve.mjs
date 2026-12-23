// A standalone customer server. Only the script tag and the consent control use the SDK.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
const api = 'http://127.0.0.1:' + (Number(process.env.PORT) || 4000)
for (const [file, port, key] of [
  ['store', Number(process.env.STORE_PORT) || 3100, 'STORE_ID'],
  ['notes', Number(process.env.NOTES_PORT) || 3001, 'NOTES_ID'],
]) {
  const html = readFileSync(new URL('./' + file + '.html', import.meta.url), 'utf8')
  const testHtml = readFileSync(new URL('../test.html', import.meta.url), 'utf8')
  createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const id = url.searchParams.get('site') || process.env[key] || ''
    if (url.pathname === '/unavailable') {
      res.writeHead(503)
      res.end('Intentional error for local testing')
      return
    }
    if (url.pathname === '/favicon.ico') {
      res.writeHead(204)
      res.end()
      return
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    const page = url.pathname === '/test.html' ? testHtml : html
    const tag = /^[\w-]{1,128}$/.test(id)
      ? '<script async crossorigin="anonymous" referrerpolicy="no-referrer" src="' +
        api +
        '/sdk.js" data-site-id="' +
        id +
        '"></script>'
      : ''
    res.end(
      page.replace('<!--tracker-->', tag).replace(
        '<!--consent-->',
        `
    <aside data-recording-block style="position:sticky;top:0;z-index:10;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;background:#17191e;color:#fff;padding:10px;gap:16px;font:14px system-ui">
    <span>Local test site · Use dummy values only. <span id="state">${tag ? 'Session recording is off.' : 'No site ID set.'}</span></span>
    <button id="consent" disabled style="padding:7px 12px;font:600 13px system-ui;background:white;color:#17191e;border-radius:6px;border:0">Allow recording</button>
    </aside>
    <script>
    const consent=document.querySelector('#consent'),state=document.querySelector('#state')
    const ready=()=>{consent.disabled=false}
    if(window.Sidhant)ready();else addEventListener('sidhant:ready',ready)
    let on=false
    consent.onclick=()=>{on=!on;window.Sidhant[on?'start':'stop']();consent.innerText=on?'Stop recording':'Allow recording';state.innerText=on?'Recording permitted.':'Session recording is off.'}
    </script>`,
      ),
    )
  }).listen(port, '127.0.0.1', () => console.log(file + ' · http://localhost:' + port))
}
