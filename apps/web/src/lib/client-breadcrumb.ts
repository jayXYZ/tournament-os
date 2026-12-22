import { omitInvitationLinks } from './personal-invitation'
import type { Breadcrumb } from '@sentry/tanstackstart-react'

// Sentry's DOM breadcrumbs can include aria-label and title. Replay masking
// alone doesn't keep private controls out of a later error report.
export function clientBreadcrumb(
  breadcrumb: Breadcrumb,
  hint?: { event?: unknown },
) {
  if (breadcrumb.category?.startsWith('ui.')) {
    const event = hint?.event
    const target = event instanceof Event ? event.target : event
    if (!(target instanceof Element) || target.closest('[data-sentry-block]'))
      return null
  }
  if (breadcrumb.category === 'navigation' && breadcrumb.data) {
    const { from, to } = breadcrumb.data
    if (
      [from, to].some(
        (value) =>
          typeof value === 'string' &&
          /(?:^|\/)(?:staff\/|broadcast\/controller\/|build\/obs\/index\.html#)/.test(
            value,
          ),
      )
    )
      return null
  }
  return omitInvitationLinks(breadcrumb)
}
