import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig(({ command }) => {
  const dev = command === 'serve'
  const contentSecurityPolicy = [
    "default-src 'none'",
    "script-src 'self'" + (dev ? " 'unsafe-inline'" : ''),
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "connect-src 'self' blob:" + (dev ? ' ws://127.0.0.1:5173' : ''),
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')

  return {
    main: {
      plugins: [externalizeDepsPlugin()],
      build: { rollupOptions: { input: { index: resolve('src/main/index.ts'), web: resolve('src/server/cli.ts') } } }
    },
    preload: {},
    renderer: {
      root: resolve('src/renderer'),
      base: './',
      build: { assetsInlineLimit: 0 },
      server: { host: '127.0.0.1', port: 5173, strictPort: true },
      plugins: [
        react(),
        {
          name: 'renderer-csp',
          transformIndexHtml: {
            order: 'pre',
            handler: () => [{
              tag: 'meta',
              attrs: { id: 'resumingo-electron-csp', 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy },
              injectTo: 'head-prepend'
            }]
          }
        }
      ]
    }
  }
})
