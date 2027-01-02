// The payment routes' validateSearch runs in the entry bundle, so this stays
// apart from the page in payment-return.tsx.

// Lenient by design: a mangled or missing session id degrades to the
// order-status view rather than an error boundary (the order is looked up
// by the signed-in player, not by the URL).
export function paymentReturnSearch(search: Record<string, unknown>): {
  session_id?: string
} {
  return {
    session_id:
      typeof search.session_id === 'string' ? search.session_id : undefined,
  }
}
