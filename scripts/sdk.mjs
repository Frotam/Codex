import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
const outfile = 'dist/sdk.js'
await build({
  entryPoints: ['packages/sdk/index.ts'],
  bundle: true,
  minify: true,
  target: 'es2021',
  format: 'iife',
  outfile,
})
const bytes = await readFile(outfile)
const gzip = gzipSync(bytes)
await writeFile(outfile + '.gz', gzip)
console.log('SDK built · ' + bytes.length + ' bytes · ' + gzip.length + ' bytes gzip')
