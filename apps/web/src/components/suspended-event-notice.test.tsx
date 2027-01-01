import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { SuspendedEventNotice } from './suspended-event-notice'

test('offers withdrawal only before play', () => {
  const text = (lifecycle: 'upcoming' | 'in_progress') =>
    renderToStaticMarkup(
      <SuspendedEventNotice suspended lifecycle={lifecycle} />,
    )
  expect(text('upcoming')).toContain('You can still withdraw')
  expect(text('in_progress')).toContain('Results cannot be reported')
})
