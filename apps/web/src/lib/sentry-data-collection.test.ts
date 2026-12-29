import { once } from 'node:events'
import { createServer } from 'node:http'
import { gunzipSync } from 'node:zlib'
import { afterEach, expect, test, vi } from 'vitest'
import type { AddressInfo } from 'node:net'

// Kept away from the request code. Reports quote source around each frame.
const privateRequest = {
  query: '?email=query-value',
  init: {
    method: 'POST',
    body: JSON.stringify({ penalty: 'body-value' }),
    headers: {
      accept: 'text/x-ordinary',
      'content-type': 'application/json',
      cookie: 'favorite=cookie-value',
      referer: 'http://localhost/staff/referer-value',
      'x-forwarded-for': '203.0.113.7',
      'x-real-ip': '203.0.113.8',
      'x-vercel-proxied-for': '203.0.113.9',
    },
  },
}
const privateValues =
  /query-value|body-value|cookie-value|referer-value|203\.0\.113/

afterEach(() => {
  vi.doUnmock('@sentry/tanstackstart-react')
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

test('server reports omit addresses, bodies, cookies and queries', async () => {
  const Sentry = await import('@sentry/tanstackstart-react')
  const sent: Array<string> = []
  // One loopback server plays both the app and Sentry.
  const server = createServer(async (request, response) => {
    const chunks: Array<Buffer> = []
    // Sentry reads bodies through data listeners, not async iteration.
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    await once(request, 'end')
    const status = request.url?.match(/^\/untraced\/(\d+)/)?.[1]
    if (request.url?.startsWith('/api/1/envelope/')) {
      const body = Buffer.concat(chunks)
      // Sentry compresses large reports.
      const zipped = request.headers['content-encoding'] === 'gzip'
      sent.push((zipped ? gunzipSync(body) : body).toString())
    } else if (status) response.statusCode = Number(status)
    else {
      Sentry.captureException(new Error('refused'))
      Sentry.captureMessage('plain message')
    }
    response.end('{}')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  vi.stubEnv('VITE_SENTRY_DSN', `http://public@127.0.0.1:${port}/1`)
  try {
    await import('../instrument.server')
    const url = `http://127.0.0.1:${port}/tournaments/demo`
    for (const status of [302, 307, 401, 403, 404])
      await fetch(`http://127.0.0.1:${port}/untraced/${status}`, {
        redirect: 'manual',
        headers: { accept: 'text/x-untraced' },
      })
    await fetch(url + privateRequest.query, privateRequest.init)
    await Sentry.flush(2000)
  } finally {
    await Sentry.close(2000)
    server.closeAllConnections()
    server.close()
  }
  const reports = sent.join('\n')
  // The error and the span each carried the request's ordinary header.
  for (const text of ['"refused"', '"http.server"', '/tournaments/demo'])
    expect(reports).toContain(text)
  expect(reports.match(/text\/x-ordinary/g)?.length).toBeGreaterThan(1)
  expect(reports.match(privateValues)).toBeNull()
  // Redirected, refused and missing requests send no trace.
  expect(reports).not.toContain('text/x-untraced')
  const message = reports
    .split('\n')
    .find((line) => line.includes('"message":"plain message"'))
  expect(message).toBeDefined()
  expect(message).not.toContain('"stacktrace"')
})

test('the browser uses the same collection settings', async () => {
  const init = vi.fn()
  vi.doMock('@sentry/tanstackstart-react', () => ({ init }))
  vi.stubEnv('VITE_SENTRY_DSN', 'http://public@127.0.0.1/1')
  vi.stubGlobal('window', { location: { pathname: '/', hash: '' } })
  await import('../instrument.client')
  const { dataCollection } = await import('./sentry-data-collection')
  expect(init).toHaveBeenCalledOnce()
  expect(init.mock.calls[0][0]).toMatchObject({
    dataCollection,
    attachStacktrace: false,
    traceLifecycle: 'static',
  })
})
