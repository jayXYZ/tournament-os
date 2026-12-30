// @vitest-environment jsdom

import * as Sentry from '@sentry/tanstackstart-react'
import { afterEach, expect, test } from 'vitest'
import { inviteCodeRedaction } from './redact-invite-codes'

const CODE = 'ABCDEFGHJK'
const NUMERIC = '1234567890'

afterEach(async () => {
  await Sentry.close()
  window.history.replaceState(null, '', '/')
})

// The real SDK over an in-memory transport: nothing leaves the test.
test('no error, breadcrumb or trace payload carries an invite code', async () => {
  window.history.replaceState(null, '', `/conventions/7K3M9Q?invite=${CODE}`)
  const sent: Array<string> = []
  Sentry.init({
    dsn: 'https://key@sentry.invalid/1',
    tracesSampleRate: 1,
    // As in both instrument files. Sentry runs these callbacks only this way.
    traceLifecycle: 'static',
    transport: () => ({
      send: (envelope: unknown) => {
        sent.push(JSON.stringify(envelope))
        return Promise.resolve({})
      },
      flush: () => Promise.resolve(true),
    }),
    ...inviteCodeRedaction,
  })
  const quoted = `/conventions/7K3M9Q?invite=%22${NUMERIC}%22`
  Sentry.addBreadcrumb({
    category: 'navigation',
    data: { from: quoted, to: `/x?tab=1&invite=${CODE}#top` },
  })
  // Hand-edited forms the router and the server still accept.
  for (const search of [
    `?invite=%20${CODE}`,
    `?invite=ABCDE%20FGHJK`,
    `?invite='${CODE}`,
    `?%69nvite=${CODE}`,
    `?tab=1&inv%69te%3D${CODE}`,
  ]) {
    const url = `https://events.test/conventions/7K3M9Q${search}`
    Sentry.captureEvent({
      request: { url, query_string: search.slice(1) },
      extra: { returnTo: `/sign-in?redirect_url=${encodeURIComponent(url)}` },
    })
  }
  // What the browser SDK attaches to every event.
  Sentry.captureEvent({
    request: {
      url: window.location.href,
      query_string: `invite=${CODE}`,
      headers: { Referer: window.location.href },
    },
  })
  Sentry.captureException(
    new Error(
      `Failed: ${encodeURIComponent(window.location.href)} and ${encodeURIComponent(quoted)}`,
    ),
  )
  Sentry.startSpan(
    {
      name: '/conventions/$conventionId',
      attributes: { 'url.query': `invite=${CODE}`, 'url.full': quoted },
    },
    () => Sentry.startSpan({ name: `child ${window.location.href}` }, () => {}),
  )
  // Late interaction reports skip beforeSendTransaction.
  Sentry.startInactiveSpan({
    name: 'body > button.interaction',
    attributes: { 'url.full': quoted },
    experimental: { standalone: true },
  }).end()
  await Sentry.flush()

  const payload = sent.join('\n')
  expect(payload).toContain('"type":"transaction"')
  expect(payload).toContain('Failed: ')
  expect(payload).toContain('body > button.interaction')
  expect(payload).toContain('/conventions/7K3M9Q?invite=[redacted]')
  expect(payload).toContain('tab=1&invite=[redacted]#top')
  expect(payload).not.toContain(CODE)
  expect(payload).not.toContain(NUMERIC)
  expect(payload).not.toMatch(/ABCDE|FGHJK/)
})

test('an event holding a frozen object still sends', () => {
  const extra = Object.freeze({ step: 'checkout' })
  const event = { extra, message: `/conventions/7K3M9Q?invite=${CODE}` }
  expect(inviteCodeRedaction.beforeSend(event)).toEqual({
    extra: { step: 'checkout' },
    message: '/conventions/7K3M9Q?invite=[redacted]',
  })
})
