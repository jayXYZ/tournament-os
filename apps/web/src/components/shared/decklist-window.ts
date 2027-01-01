// A short reference for matching a paper receipt to the right registration.
// Actions always use the full id.
export function decklistTag(registrationId: string) {
  return `#${registrationId.slice(0, 8)}`
}

export function decklistWindow(deadline: number | undefined, timeZone: string) {
  if (deadline === undefined)
    return 'Submissions close when round one is paired.'
  const cutoff = new Date(deadline).toLocaleString(undefined, {
    timeZone,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
  return `Submissions close at ${cutoff} (${timeZone}) or when round one is paired, whichever comes first.`
}

export function decklistExceptionText(exception: 'guest' | 'paper') {
  return exception === 'paper'
    ? 'Staff recorded a paper decklist.'
    : 'Staff recorded a guest exception.'
}
