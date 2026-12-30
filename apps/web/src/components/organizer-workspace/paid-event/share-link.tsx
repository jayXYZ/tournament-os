import { Copy } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

// The read-only link and its copy button, shared by the tournament join link
// card and the convention invite link card.
export function LinkField({ label, value }: { label: string; value: string }) {
  return (
    <Input
      readOnly
      value={value}
      onFocus={(event) => event.currentTarget.select()}
      aria-label={label}
      className="max-w-md font-mono text-sm"
    />
  )
}

export function CopyLinkButton({
  url,
  copiedMessage,
}: {
  url: string
  copiedMessage: string
}) {
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(url)
      toast.success(copiedMessage)
    } catch {
      toast.error('Could not copy the link — copy it from the field instead.')
    }
  }
  return (
    <Button type="button" variant="outline" onClick={handleCopy}>
      <Copy data-icon="inline-start" />
      Copy
    </Button>
  )
}
