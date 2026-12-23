// Optional local lab. The fixtures still serve their own HTTP origins and can
// be replaced or run separately. No site is registered and no visit is sent.
import { spawn } from 'node:child_process'
const children = []
let stopping = false
function stop(code = 0) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  for (const child of children)
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
}
for (const command of [['--import', 'tsx', 'apps/api/server.ts'], ['fixtures/serve.mjs']]) {
  const child = spawn(process.execPath, command, { stdio: 'inherit' })
  children.push(child)
  child.on('error', (e) => {
    console.error(e.message)
    stop(1)
  })
  child.on('exit', (code, signal) => stop(code ?? (signal === 'SIGINT' ? 0 : 1)))
}
process.once('SIGINT', () => stop())
process.once('SIGTERM', () => stop())
