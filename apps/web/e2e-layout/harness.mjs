// Build the actual route tree with local service adapters. Playwright fulfills
// all requests in memory. No web server, env file, deployment or auth state.
import { resolve } from 'node:path'
import { build } from 'vite'
import tailwind from '@tailwindcss/vite'

const stubs = [
  'convex/react',
  '@clerk/tanstack-react-start/server',
  '@clerk/tanstack-react-start',
  '@tanstack/react-start/server',
  '@tanstack/react-start',
  '@tanstack/react-router-devtools',
]
// Reproduce the pre-cover audit on the same checkout. The only application
// difference is the root meta value in the in-memory browser bundle.
export const originalViewport = process.argv.includes('--original-viewport')
const bundle = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    originalViewport && {
      name: 'original-viewport',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/routes/__root.tsx'))
          return code.replace(', viewport-fit=cover', '')
      },
    },
  ],
  resolve: {
    alias: {
      '@': resolve('src'),
      ...Object.fromEntries(
        stubs.map((name) => [name, resolve('e2e-layout/fixtures.tsx')]),
      ),
    },
  },
  define: { 'import.meta.env.DEV': 'true' },
  build: {
    write: false,
    rollupOptions: {
      input: 'e2e-layout/main.tsx',
      output: { entryFileNames: 'main.js' },
    },
  },
})
// The router links app.css itself. Include side-effect imports such as
// round-sheet.css that Vite would normally link from its generated HTML.
const styles = [
  ...bundle.output.find((item) => item.isEntry).viteMetadata.importedCss,
]
  .map((file) => `<link rel="stylesheet" href="/${file}">`)
  .join('')
const assets = new Map(
  bundle.output.map((item) => ['/' + item.fileName, item.code ?? item.source]),
)

// Linux Chromium rounds every glyph to whole pixels unless hinting is off,
// which widens text and moves boxes compared with macOS and Windows.
export function launch(engine) {
  const args =
    engine.name() === 'chromium' ? ['--font-render-hinting=none'] : []
  return engine.launch({ args })
}

export async function serve(route) {
  const url = new URL(route.request().url())
  if (url.hostname !== 'layout.test') return route.abort()
  if (route.request().isNavigationRequest())
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html>${styles}<script type="module" src="/main.js"></script>`,
    })
  const body = assets.get(url.pathname)
  if (!body) return route.fulfill({ status: 204 })
  return route.fulfill({
    contentType: url.pathname.endsWith('.css')
      ? 'text/css'
      : url.pathname.endsWith('.js')
        ? 'text/javascript'
        : 'application/octet-stream',
    body: typeof body === 'string' ? body : Buffer.from(body),
  })
}

export async function resize(page, [width, height, ...insets]) {
  await page.setViewportSize({ width, height })
  await page.evaluate(async (values) => {
    const root = document.documentElement
    for (const [i, side] of ['top', 'right', 'bottom', 'left'].entries())
      root.style.setProperty('--safe-' + side, values[i] + 'px')
    window.dispatchEvent(new Event('resize'))
    window.scrollTo(0, 0)
    await document.fonts.ready
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    )
  }, insets)
}
