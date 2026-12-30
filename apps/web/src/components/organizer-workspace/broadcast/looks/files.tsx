import { useRef, useState } from 'react'
import { useMutation } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  FILE_ACCEPT,
  MAX_IMAGE_SIDE,
  fileProblem,
  uploadType,
} from '@paper-pairings/shared/broadcast-look'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { BroadcastFileKind } from '@paper-pairings/shared/broadcast-look'
import type { FunctionReturnType } from 'convex/server'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useBusyAction } from '@/hooks/use-busy-action'

export type Looks = FunctionReturnType<typeof api.broadcasts.looks.list>
export type LibraryFile = Looks['files'][number]
export type FileId = LibraryFile['fileId']
// What a design may be made from, and where a new upload goes.
export type Library = {
  organizationId: Id<'organizations'>
  files: Array<LibraryFile>
}

// A file the browser cannot open would leave a hole in the overlay on stream.
async function openProblem(kind: BroadcastFileKind, file: File) {
  try {
    if (kind === 'font') {
      await new FontFace('upload-check', await file.arrayBuffer()).load()
      return null
    }
    const image = await createImageBitmap(file)
    const { height, width } = image
    image.close()
    return Math.max(height, width) > MAX_IMAGE_SIDE
      ? `Images must be ${MAX_IMAGE_SIDE} pixels or smaller on each side.`
      : null
  } catch {
    return `${file.name} could not be opened. Try exporting it again.`
  }
}

// onUploaded runs long after the button was pressed, so it must change what is
// there by then and not what it was made with.
export function UploadButton({
  disabled,
  label,
  kind,
  onBusy,
  onUploaded,
  organizationId,
}: {
  disabled?: boolean
  label: string
  kind: BroadcastFileKind
  // For a form that must not be sent without the file.
  onBusy?: (busy: boolean) => void
  onUploaded?: (fileId: FileId) => void
  organizationId: Id<'organizations'>
}) {
  const generateUrl = useMutation(api.broadcasts.looks.generateUploadUrl)
  const addFile = useMutation(api.broadcasts.looks.addFile)
  const input = useRef<HTMLInputElement>(null)
  const { busy, run } = useBusyAction()

  function upload(file: File) {
    onBusy?.(true)
    void run(async () => {
      const type = uploadType(kind, file)
      const problem =
        fileProblem(kind, { size: file.size, type }) ??
        (await openProblem(kind, file))
      if (problem) throw new Error(problem)
      const response = await fetch(await generateUrl({ organizationId }), {
        method: 'POST',
        headers: { 'Content-Type': type },
        body: file,
      })
      if (!response.ok) throw new Error('Could not upload the file.')
      const { storageId } = (await response.json()) as {
        storageId: Id<'_storage'>
      }
      const name = file.name.slice(0, 100)
      const fileId = await addFile({ organizationId, kind, name, storageId })
      onUploaded?.(fileId)
    }, 'Could not upload the file.').finally(() => onBusy?.(false))
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept={FILE_ACCEPT[kind]}
        onChange={(event) => {
          const file = event.target.files?.[0]
          // The same file can be chosen again after a failure.
          event.target.value = ''
          if (file) upload(file)
        }}
      />
      <Button
        type="button"
        variant="outline"
        disabled={busy || disabled}
        onClick={() => input.current?.click()}
      >
        {busy ? 'Uploading…' : label}
      </Button>
    </>
  )
}

const NONE = 'none'

// One file from the library, or a new one.
export function FileSelect({
  id,
  kind,
  library: { files, organizationId },
  none,
  onBusy,
  onChange,
  value,
}: {
  id: string
  kind: BroadcastFileKind
  library: Library
  // What it is called when no file is chosen. Without it, one is required.
  none?: string
  onBusy?: (busy: boolean) => void
  // An upload also says what it was chosen to replace.
  onChange: (fileId: FileId | null, replaces?: FileId | null) => void
  value: FileId | null
}) {
  const [uploading, setUploading] = useState(false)
  return (
    <div className="flex gap-2">
      <Select
        // Or the upload would replace what was chosen after it started.
        disabled={uploading}
        value={value ?? NONE}
        onValueChange={(next) => {
          // Radix reports "" while a file that was just uploaded joins the
          // list.
          if (next) onChange(next === NONE ? null : (next as FileId))
        }}
      >
        <SelectTrigger id={id} className="min-w-0 flex-1">
          <SelectValue placeholder="Choose a file" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {none && <SelectItem value={NONE}>{none}</SelectItem>}
            {files
              .filter((file) => file.kind === kind)
              .map((file) => (
                <SelectItem key={file.fileId} value={file.fileId}>
                  {file.name}
                </SelectItem>
              ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <UploadButton
        label="Upload"
        kind={kind}
        onBusy={(busy) => {
          setUploading(busy)
          onBusy?.(busy)
        }}
        onUploaded={(fileId) => onChange(fileId, value)}
        organizationId={organizationId}
      />
    </div>
  )
}
