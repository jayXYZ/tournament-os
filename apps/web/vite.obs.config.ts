import { resolve } from 'node:path'
import { defineConfig } from 'vite'

// A static client build served verbatim in dev and production. No Start
// middleware, session handshake, instrumentation, or access to user state.
export default defineConfig({
  root: resolve(import.meta.dirname, 'obs'),
  envDir: process.env.PP_BUNDLE_CHECK === '1' ? false : import.meta.dirname,
  publicDir: false,
  base: './',
  plugins: [
    {
      name: 'check-obs-imports',
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue
          for (const id of chunk.moduleIds) {
            if (/\/(?:@(clerk|sentry|tiptap|tanstack)|sonner)\//.test(id)) {
              this.error('Unexpected application dependency in OBS: ' + id)
            }
          }
        }
      },
    },
  ],
  build: {
    outDir: resolve(import.meta.dirname, 'public/build/obs'),
    emptyOutDir: true,
  },
})
