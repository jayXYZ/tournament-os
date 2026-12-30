import { once } from 'node:events'
import { createServer } from 'node:http'
import { gunzipSync } from 'node:zlib'
import { afterEach, expect, test, vi } from 'vitest'
import type { AddressInfo } from 'node:net'

// Kept away from the request code. Reports quote source around each frame.
const privateRequest = {
  invitePath: '/conventions/7K3M9Q?invite=invite-value',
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
// Requests the test makes are otherwise left out of the trace sample.
const sampled = { 'sentry-trace': `${'a'.repeat(32)}-${'b'.repeat(16)}-1` }
const privateValues =
  /invite-value|query-value|body-value|cookie-value|referer-value|203\.0\.113/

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
      Sentry.captureException(new Error(`refused ${privateRequest.invitePath}`))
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
        headers: { ...sampled, accept: 'text/x-untraced' },
      })
    await fetch(url + privateRequest.query, {
      ...privateRequest.init,
      headers: { ...sampled, ...privateRequest.init.headers },
    })
    await Sentry.flush(2000)
  } finally {
    await Sentry.close(2000)
    server.closeAllConnections()
    server.close()
  }
  const reports = sent.join('\n')
  const lines = reports.split('\n')
  // The error and the trace each carried the request's ordinary header.
  const error = lines.find((line) => line.includes('"value":"refused '))
  const trace = lines.find(
    (line) =>
      line.includes('"type":"transaction"') &&
      line.includes('"transaction":"POST /tournaments/demo"'),
  )
  expect(error).toContain('text/x-ordinary')
  expect(error).toContain('/conventions/7K3M9Q?invite=[redacted]')
  expect(trace).toContain('text/x-ordinary')
  expect(reports.match(privateValues)).toBeNull()
  // Redirected, refused and missing requests send no trace.
  expect(reports).not.toContain('text/x-untraced')
  const message = lines.find((line) =>
    line.includes('"message":"plain message"'),
  )
  expect(message).toBeDefined()
  expect(message).not.toContain('"stacktrace"')
})

test('the browser uses the same collection settings', async () => {
  const init = vi.fn()
  vi.doMock('@sentry/tanstackstart-react', () => ({
    init,
    withStaticSpan: (callback: unknown) => ({ staticCallback: callback }),
  }))
  vi.stubEnv('VITE_SENTRY_DSN', 'http://public@127.0.0.1/1')
  vi.stubGlobal('window', { location: { pathname: '/', hash: '' } })
  await import('../instrument.client')
  const { dataCollection } = await import('./sentry-data-collection')
  const { inviteCodeRedaction } = await import('./redact-invite-codes')
  expect(init).toHaveBeenCalledOnce()
  expect(init.mock.calls[0][0]).toMatchObject({
    dataCollection,
    attachStacktrace: false,
    traceLifecycle: 'static',
    beforeSendSpan: { staticCallback: expect.any(Function) },
  })
  for (const [name, callback] of Object.entries(inviteCodeRedaction))
    expect(init.mock.calls[0][0][name]).toBe(callback)
})
