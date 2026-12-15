const labels = {
  disabled: 'Email not enabled',
  queued: 'Email queued',
  accepted: 'Accepted by mail provider',
  failed: 'Email failed',
  uncertain: 'Email delivery uncertain',
  unsent: 'Email not sent',
  captured: 'Test capture only',
}

export function MailStatus({ delivery }: { delivery: keyof typeof labels }) {
  return (
    <span className="text-xs text-muted-foreground">{labels[delivery]}</span>
  )
}
