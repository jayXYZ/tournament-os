import { broadcastGraphic } from '@paper-pairings/backend/convex/broadcastValues'
import type { GenericValidator } from 'convex/values'
import type { Graphic } from '../src/components/broadcast/graphic/broadcast-graphic'

// OBS can stay open across deployments. A valid response from a newer
// server can still be unsafe for this version of the renderer. Check its
// exact, bundled contract and fail closed on unfamiliar field types.
function matches(rule: GenericValidator, value: unknown): boolean {
  switch (rule.kind) {
    case 'literal':
      return value === rule.value
    case 'string':
      return typeof value === 'string'
    case 'float64':
      return Number.isSafeInteger(value)
    case 'union':
      return rule.members.some((member) => matches(member, value))
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return false
      const record = value as Record<string, unknown>
      return (
        Object.keys(record).every((key) => Object.hasOwn(rule.fields, key)) &&
        Object.entries(rule.fields).every(([key, field]) =>
          Object.hasOwn(record, key)
            ? matches(field, record[key])
            : field.isOptional === 'optional',
        )
      )
    }
    default:
      return false
  }
}

export function validFrame(value: unknown): value is Graphic {
  if (!matches(broadcastGraphic, value)) return false
  const frame = value as Graphic
  if (frame.kind === 'blank' || frame.kind === 'test') return true
  if (frame.table < 1) return false
  if (frame.kind === 'match')
    return frame.left.wins >= 0 && frame.right.wins >= 0 && frame.draws >= 0
  const score = frame.outcome
  return (
    score.kind === 'complete' ||
    (score.leftWins >= 0 && score.rightWins >= 0 && score.draws >= 0)
  )
}
