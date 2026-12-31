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

// A stalled upload holds back saving, so it ends in time. This is enough for the
// largest file at 0.5 Mbit/s.
const UPLOAD_LIMIT_MS = 3 * 60_000

// Called when a file is chosen. What it returns is given the file, for an upload
// long after that, so it must change what is there by then.
export type OnChoose = () => (fileId: FileId | null) => void

// For what must not be saved or left before its uploads have joined it.
export function useUploads() {
  const [count, setCount] = useState(0)
  const onBusy = (busy: boolean) => setCount((now) => now + (busy ? 1 : -1))
  return { onBusy, uploading: count > 0 }
}

export function UploadButton({
  disabled,
  label,
  kind,
  onBusy,
  onChoose,
  organizationId,
}: {
  disabled?: boolean
  label: string
  kind: BroadcastFileKind
  onBusy?: (busy: boolean) => void
  onChoose?: () => (fileId: FileId) => void
  organizationId: Id<'organizations'>
}) {
  const generateUrl = useMutation(api.broadcasts.looks.generateUploadUrl)
  const addFile = useMutation(api.broadcasts.looks.addFile)
  const input = useRef<HTMLInputElement>(null)
  const { busy, run } = useBusyAction()

  function upload(file: File) {
    onBusy?.(true)
    const put = onChoose?.()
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
        signal: AbortSignal.timeout(UPLOAD_LIMIT_MS),
      }).catch(() => {
        throw new Error(
          'Could not upload the file. Check the connection and try again.',
        )
      })
      if (!response.ok) throw new Error('Could not upload the file.')
      const { storageId } = (await response.json()) as {
        storageId: Id<'_storage'>
      }
      const name = file.name.slice(0, 100)
      const fileId = await addFile({ organizationId, kind, name, storageId })
      put?.(fileId)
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
  onChoose,
  value,
}: {
  id: string
  kind: BroadcastFileKind
  library: Library
  // What it is called when no file is chosen. Without it, one is required.
  none?: string
  onBusy?: (busy: boolean) => void
  onChoose: OnChoose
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
          if (next) onChoose()(next === NONE ? null : (next as FileId))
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
        onChoose={onChoose}
        organizationId={organizationId}
      />
    </div>
  )
}
