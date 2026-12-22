// Runs the interface alone in a browser, against src/renderer/src/lib/mockApi.ts.
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const port = process.argv[process.argv.indexOf('--port') + 1] ?? 'ui'

export default defineConfig({
  // One cache per port, so several copies can run side by side.
  cacheDir: resolve(import.meta.dirname, `node_modules/.vite-ui-${port}`),
  root: resolve(import.meta.dirname, 'src/renderer'),
  define: { __MOCK_API__: 'true' },
  resolve: {
    alias: {
      '@shared': resolve(import.meta.dirname, 'src/shared'),
      '@': resolve(import.meta.dirname, 'src/renderer/src'),
    },
  },
  plugins: [react()],
  server: { host: '127.0.0.1', strictPort: true },
})
