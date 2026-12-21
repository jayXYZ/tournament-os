import { expect, test } from 'vitest'
import { describeAuditEvent } from './audit-event-text'
import type { AuditEventRow } from './audit-event-text'

test('broadcast activity distinguishes a desk correction, a result graphic and emergency Clear', () => {
  const row = (
    event: Extract<AuditEventRow['event'], { type: 'broadcast_changed' }>,
  ) => describeAuditEvent({ event } as AuditEventRow)
  expect(
    row({
      type: 'broadcast_changed',
      action: 'corrected',
      roundName: 'Round 1',
      tableNumber: 2,
    }),
  ).toBe('Corrected the observed score · Round 1 · Table 2')
  expect(
    row({
      type: 'broadcast_changed',
      action: 'take_result',
      roundName: 'Final',
      tableNumber: 1,
    }),
  ).toBe('Put the official result on air · Final · Table 1')
  expect(row({ type: 'broadcast_changed', action: 'cleared' })).toBe(
    'Cleared the on-air graphic',
  )
})
