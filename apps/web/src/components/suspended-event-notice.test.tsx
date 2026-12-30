import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { SuspendedEventNotice } from './suspended-event-notice'

test('offers withdrawal only while registration is open', () => {
  const text = (draftStarted: boolean) =>
    renderToStaticMarkup(
      <SuspendedEventNotice
        suspended
        lifecycle="registration"
        draftStarted={draftStarted}
      />,
    )
  expect(text(false)).toContain('You can still withdraw')
  expect(text(true)).toContain('Results cannot be reported')
})
