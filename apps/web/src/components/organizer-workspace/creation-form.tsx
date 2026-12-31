import type { FormEvent, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'

export function CreationForm({
  title,
  description,
  busy,
  disabled,
  onSubmit,
  children,
}: {
  title: string
  description: string
  busy: boolean
  disabled: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  children: ReactNode
}) {
  return (
    <DialogContent
      className="flex flex-col gap-0 p-0 sm:max-w-[640px]"
      showCloseButton={!busy}
    >
      <form onSubmit={onSubmit} className="flex min-h-0 flex-col">
        <DialogHeader className="shrink-0 border-b py-4 pr-12 pl-5 sm:pl-6">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="[@media(max-height:480px)]:sr-only">
            {description}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-6">
          {children}
        </div>
        <DialogFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t bg-muted/40 px-5 py-3 sm:px-6">
          <DialogClose asChild>
            <Button type="button" variant="ghost" disabled={busy}>
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" variant="brand" disabled={disabled}>
            {busy && <Spinner data-icon="inline-start" />}
            Create
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
