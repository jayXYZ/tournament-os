// Only players who already entered can still open a suspended event.
export function SuspendedEventNotice() {
  return (
    <p className="mt-2 rounded-md border bg-muted/50 px-4 py-3 text-sm">
      This event is suspended and takes no new entries. You can still withdraw
      while registration is open.
    </p>
  )
}
