import type { Breadcrumb } from '@sentry/tanstackstart-react'

// Keep the reference out of HTTP requests, monitoring and Clerk redirects.
// Session storage survives the same-tab sign-in and account switch.
const storageKey = 'paper-pairings:personal-invitation'

let storageFailed = false

export function rememberInvitation() {
  if (window.location.pathname !== '/invitation' || !window.location.hash)
    return
  const value = window.location.hash.slice(1)
  window.history.replaceState(window.history.state, '', '/invitation')
  try {
    window.sessionStorage.removeItem(storageKey)
    window.sessionStorage.setItem(
      storageKey,
      /^[a-f0-9-]{36}$/.test(value) ? value : '',
    )
    storageFailed = false
  } catch {
    storageFailed = true
  }
}

export function invitationReference() {
  if (storageFailed) return null
  try {
    return window.sessionStorage.getItem(storageKey) ?? ''
  } catch {
    return null
  }
}

// A second link can navigate this tab before hashchange clears the
// reference. The next navigation can also carry it in the prior URL.
export function omitInvitationLinks(breadcrumb: Breadcrumb) {
  if (breadcrumb.category === 'navigation' && breadcrumb.data) {
    const { from, to } = breadcrumb.data
    if (
      [from, to].some(
        (url) =>
          typeof url === 'string' &&
          (/^#[a-f0-9-]{36}$/.test(url) ||
            /(?:^|\/)invitation\/?(?:\?[^#]*)?#/.test(url)),
      )
    )
      return null
  }
  return breadcrumb
}
