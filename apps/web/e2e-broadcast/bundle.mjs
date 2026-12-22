import { resolve } from 'node:path'
import { build } from 'vite'
import tailwind from '@tailwindcss/vite'

// Both browser bundles are production-mode Vite output. Only the app
// gets service adapters. All assets, including fonts, stay in memory.
export async function bundles(url) {
  const shims = [
    '@clerk/tanstack-react-start/server',
    '@clerk/tanstack-react-start',
    '@tanstack/react-start/server',
    '@tanstack/react-start',
    '@tanstack/react-router-devtools',
  ]
  const shared = {
    envFile: false,
    logLevel: 'error',
    define: { 'import.meta.env.VITE_CONVEX_URL': JSON.stringify(url) },
  }
  const app = await build({
    ...shared,
    configFile: false,
    plugins: [tailwind()],
    resolve: {
      alias: {
        '@': resolve('src'),
        ...Object.fromEntries(
          shims.map((name) => [name, resolve('e2e-broadcast/viewer.tsx')]),
        ),
      },
    },
    build: {
      write: false,
      rollupOptions: {
        input: 'e2e-broadcast/main.tsx',
        output: { entryFileNames: 'main.js' },
      },
    },
  })
  const obs = await build({
    ...shared,
    configFile: resolve('vite.obs.config.ts'),
    build: { write: false },
  })
  const css = [
    ...app.output.find((item) => item.isEntry).viteMetadata.importedCss,
  ]
    .map((file) => '<link rel="stylesheet" href="/' + file + '">')
    .join('')
  const assets = new Map()
  for (const [bundle, prefix] of [
    [app, '/'],
    [obs, '/build/obs/'],
  ]) {
    for (const item of bundle.output)
      assets.set(prefix + item.fileName, item.code ?? item.source)
  }
  return {
    assets,
    html:
      '<!doctype html>' +
      css +
      '<script type="module" src="/main.js"></script>',
  }
}
