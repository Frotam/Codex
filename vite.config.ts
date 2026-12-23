import { defineConfig } from 'vite'
import { resolve } from 'node:path'
export default defineConfig({
  root: resolve('apps/dashboard'),
  build: {
    outDir: resolve('dist'),
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: { main: resolve('apps/dashboard/index.html'), player: resolve('apps/dashboard/player.html') },
    },
  },
})
