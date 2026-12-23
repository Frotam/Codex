// Runs on the other loopback origin. Captured DOM is confined to rrweb's
// second, script-disabled sandbox. This document has no API connection.
import { Replayer } from 'rrweb'
import 'rrweb/dist/style.css'
const owner =
  location.protocol +
  '//' +
  (location.hostname === 'localhost' ? '127.0.0.1' : 'localhost') +
  ':' +
  location.port
const post = (message: object) => parent.postMessage(message, owner)
let player: Replayer | undefined
let width = 0,
  height = 0,
  still = false,
  live = false
function scale() {
  if (!player) return
  const w = width || Number(player.iframe.width),
    h = height || Number(player.iframe.height)
  if (!w || !h) return
  const zoom = Math.min(innerWidth / w, innerHeight / h)
  Object.assign(player.wrapper.style, {
    position: 'absolute',
    left: (innerWidth - w * zoom) / 2 + 'px',
    top: (innerHeight - h * zoom) / 2 + 'px',
    width: w + 'px',
    height: h + 'px',
    transformOrigin: '0 0',
    transform: 'scale(' + zoom + ')',
    pointerEvents: 'none',
    background: 'white',
  })
  Object.assign(player.iframe.style, {
    border: 'none',
    width: w + 'px',
    height: h + 'px',
    pointerEvents: 'none',
  })
  if (still) {
    player.iframe.contentWindow?.scrollTo(0, 0)
    player.wrapper
      .querySelectorAll<HTMLElement>('.replayer-mouse,.replayer-mouse-tail')
      .forEach((el) => (el.style.display = 'none'))
  }
}
function report() {
  if (!player || still || live) return
  post({ action: 'clock', ms: player.getCurrentTime(), playing: player.isPlaying() })
}
setInterval(report, 180)
addEventListener('resize', scale)
addEventListener('message', (e) => {
  if (e.source !== parent || e.origin !== owner || !e.data) return
  const { action, records, ms, value } = e.data
  try {
    if (action === 'init') {
      player?.destroy()
      still = !!e.data.width
      live = e.data.live
      width = e.data.width || 0
      height = e.data.height || 0
      player = new Replayer(records, {
        root: document.body,
        skipInactive: true,
        showWarning: false,
        triggerFocus: false,
        mouseTail: !still,
        UNSAFE_replayCanvas: false,
        useVirtualDom: false,
        liveMode: live,
      })
      player.on('resize', () => requestAnimationFrame(scale))
      player.on('finish', () => post({ action: 'finish' }))
      player.on('fullsnapshot-rebuilded', () => {
        scale()
        post({ action: 'built' })
      })
      player.disableInteract()
      player.pause(Math.max(1, ms))
      if (live) player.startLive(Date.now() - 1000)
      requestAnimationFrame(scale)
      report()
    } else if (player) {
      switch (action) {
        case 'play':
          player.play(ms)
          break
        case 'seek':
          player.pause(ms)
          break
        case 'pause':
          player.pause()
          break
        case 'speed':
          player.setConfig({ speed: value })
          break
        case 'skip':
          player.setConfig({ skipInactive: value })
          break
        case 'append':
          for (const record of records) player.addEvent(record)
          break
      }
      report()
    }
  } catch {
    post({ action: 'failure' })
  }
})
addEventListener('error', () => post({ action: 'failure' }))
post({ action: 'ready' })
