import { useState } from 'react'
import { useMutation } from 'convex/react'
import { X } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  MatchOverlay,
  StandingsOverlay,
  palettes,
  themePalette,
  usePictures,
} from '@paper-pairings/broadcast-renderer'
import {
  MAX_SPONSORS,
  TEMPLATE_SIZES,
} from '@paper-pairings/shared/broadcast-look'
import { ColorField } from './color-field'
import { FileSelect } from './files'
import { SAMPLES, sampleFor } from './samples'
import { Scaled } from './scaled'
import type { FileId, Library, Looks } from './files'
import type { SampleName } from './samples'
import type { MatchData, ThemeLook } from '@paper-pairings/broadcast-renderer'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useBusyAction } from '@/hooks/use-busy-action'

export type Theme = Looks['themes'][number]

const COLORS = [
  { color: 'background', label: 'Background' },
  { color: 'text', label: 'Text' },
  { color: 'muted', label: 'Small text' },
  { color: 'accent', label: 'Accent' },
] as const
const { accent, muted, surface, text } = palettes.dark
const blank = {
  name: '',
  colors: { background: surface, text, muted, accent },
  fontId: null,
  logoId: null,
  sponsorIds: [],
  backgroundId: null,
}

// Mounted for one visit, so it keeps the version it was opened with and the
// server refuses to write over someone else's.
export function ThemeDialog({
  library,
  onClose,
  theme,
}: {
  library: Library
  onClose: () => void
  theme: Theme | null
}) {
  const create = useMutation(api.broadcasts.looks.createTheme)
  const save = useMutation(api.broadcasts.looks.saveTheme)
  const [opened] = useState(theme)
  const [draft, setDraft] = useState<Omit<Theme, 'revision' | 'themeId'>>(
    () => {
      if (!opened) return blank
      const { revision: _, themeId: __, ...fields } = opened
      return fields
    },
  )
  const [uploads, setUploads] = useState(0)
  const onBusy = (uploading: boolean) =>
    setUploads((count) => count + (uploading ? 1 : -1))
  const { busy, run } = useBusyAction()
  const change = (changes: Partial<typeof draft>) =>
    setDraft((current) => ({ ...current, ...changes }))

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      if (opened)
        await save({
          themeId: opened.themeId,
          revision: opened.revision,
          ...draft,
        })
      else await create({ organizationId: library.organizationId, ...draft })
      onClose()
    }, 'Could not save the theme.')
  }

  const file = (key: 'backgroundId' | 'fontId' | 'logoId', label: string) => (
    <Field>
      <FieldLabel htmlFor={`theme-${key}`}>{label}</FieldLabel>
      <FileSelect
        id={`theme-${key}`}
        kind={key === 'fontId' ? 'font' : 'image'}
        library={library}
        none={key === 'fontId' ? 'Built-in font' : 'None'}
        value={draft[key]}
        onBusy={onBusy}
        onChoose={() => (fileId) => change({ [key]: fileId })}
      />
    </Field>
  )
  return (
    // Saving closes the dialog, so it must still be this one by then.
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-5xl">
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{opened ? 'Edit theme' : 'New theme'}</DialogTitle>
            <DialogDescription>
              Your colors, font and images on the built-in layouts. Saving
              changes every overlay that uses this theme at once.
            </DialogDescription>
          </DialogHeader>
          <div className="grid min-w-0 gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
            <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
              <Field>
                <FieldLabel htmlFor="theme-name">Name</FieldLabel>
                <Input
                  id="theme-name"
                  required
                  maxLength={60}
                  value={draft.name}
                  onChange={(event) => change({ name: event.target.value })}
                />
              </Field>
              <div className="grid grid-cols-2 gap-4">
                {COLORS.map(({ color, label }) => (
                  <ColorField
                    key={color}
                    label={label}
                    value={draft.colors[color]}
                    onChange={(value) =>
                      change({ colors: { ...draft.colors, [color]: value } })
                    }
                  />
                ))}
              </div>
              {file('fontId', 'Font')}
              {file('logoId', 'Logo')}
              <Sponsors
                library={library}
                sponsorIds={draft.sponsorIds}
                onBusy={onBusy}
                onChange={(next) =>
                  setDraft((current) => ({
                    ...current,
                    sponsorIds: next(current.sponsorIds),
                  }))
                }
              />
              {file('backgroundId', 'Background for full-screen overlays')}
            </fieldset>
            <Preview draft={draft} library={library} />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy || uploads > 0}>
              {uploads > 0 ? 'Uploading…' : 'Save theme'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Sponsors({
  library,
  onBusy,
  onChange,
  sponsorIds,
}: {
  library: Library
  onBusy: (busy: boolean) => void
  onChange: (change: (sponsorIds: Array<FileId>) => Array<FileId>) => void
  sponsorIds: Array<FileId>
}) {
  return (
    <Field>
      <FieldLabel htmlFor="theme-sponsors">
        Sponsors, ten seconds each
      </FieldLabel>
      {sponsorIds.length > 0 && (
        <ul className="flex flex-col gap-1">
          {sponsorIds.map((id) => {
            const name = library.files.find(({ fileId }) => fileId === id)?.name
            return (
              <li key={id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={`Remove ${name}`}
                  onClick={() =>
                    onChange((now) => now.filter((other) => other !== id))
                  }
                >
                  <X />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      {sponsorIds.length < MAX_SPONSORS && (
        <FileSelect
          id="theme-sponsors"
          kind="image"
          library={{
            ...library,
            files: library.files.filter(
              ({ fileId }) => !sponsorIds.includes(fileId),
            ),
          }}
          none="Add a sponsor"
          onBusy={onBusy}
          value={null}
          onChoose={() => (id) =>
            id && onChange((now) => [...now, id].slice(0, MAX_SPONSORS))
          }
        />
      )}
    </Field>
  )
}

const rows = (name: string, deck: string) =>
  Array.from({ length: 16 }, (_, index) => ({
    rank: index + 1,
    name,
    deck,
    record: index < 4 ? '7-1' : '6-2',
  }))

// The real overlays, so nothing here can disagree with OBS.
function Preview({
  draft,
  library: { files },
}: {
  draft: Omit<Theme, 'name' | 'revision' | 'themeId'>
  library: Library
}) {
  const [sample, setSample] = useState<SampleName>('typical')
  const url = (id: FileId | null) =>
    files.find(({ fileId }) => fileId === id)?.url ?? null
  const look: ThemeLook = {
    kind: 'theme',
    colors: draft.colors,
    font: url(draft.fontId),
    logo: url(draft.logoId),
    sponsors: draft.sponsorIds.map(url).filter((image) => image !== null),
    background: url(draft.backgroundId),
  }
  // Only the files, so a color changes while it is being picked.
  const ready = usePictures(
    {
      fonts: [look.font],
      images: [look.logo, look.background, ...look.sponsors],
    },
    ({ images }) => images,
    ({ fonts }) => fonts,
  )
  const palette = themePalette(look, ready?.loaded ?? new Map())
  const data = sampleFor('match', sample).data as MatchData
  const player = data.match?.players[0]
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <SampleButtons sample={sample} onChange={setSample} />
      <Scaled {...TEMPLATE_SIZES.match}>
        {() => <MatchOverlay data={data} palette={palette} />}
      </Scaled>
      <Scaled {...TEMPLATE_SIZES.match}>
        {() => (
          <StandingsOverlay
            data={{
              ...data,
              showDecks: true,
              standings: player
                ? {
                    round: 'Round 8',
                    timer: null,
                    pages: [rows(player.name ?? '', player.deck ?? '')],
                  }
                : null,
            }}
            palette={palette}
          />
        )}
      </Scaled>
    </div>
  )
}

export function SampleButtons({
  onChange,
  sample,
}: {
  onChange: (sample: SampleName) => void
  sample: SampleName
}) {
  return (
    <div
      role="group"
      aria-label="Sample to preview"
      className="flex flex-wrap gap-2"
    >
      {Object.entries(SAMPLES).map(([name, label]) => (
        <Button
          key={name}
          type="button"
          variant={sample === name ? 'secondary' : 'ghost'}
          aria-pressed={sample === name}
          onClick={() => onChange(name as SampleName)}
        >
          {label}
        </Button>
      ))}
    </div>
  )
}
