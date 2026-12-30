import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation } from 'convex/react'
import { FileType } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  TEMPLATE_KINDS,
  TEMPLATE_SIZES,
} from '@paper-pairings/shared/broadcast-look'
import { UploadButton } from './files'
import { ThemeDialog } from './theme-dialog'
import type { Library, Looks } from './files'
import type { Theme } from './theme-dialog'
import type { TemplateKind } from '@paper-pairings/shared/broadcast-look'
import type { FormEvent, ReactNode } from 'react'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useBusyAction } from '@/hooks/use-busy-action'

export const KIND_NAMES: Record<TemplateKind, string> = {
  match: 'Match',
  commentary: 'Commentary',
  timer: 'Clock',
  card: 'Card',
}

// An organization's own designs, shared by all of its broadcasts.
export function LooksSection({
  library,
  looks: { files, templates, themes },
}: {
  library: Library
  looks: Looks
}) {
  const removeFile = useMutation(api.broadcasts.looks.removeFile)
  const removeTheme = useMutation(api.broadcasts.looks.removeTheme)
  // Null is closed, "new" is a theme that is not saved yet.
  const [editing, setEditing] = useState<Theme | 'new' | null>(null)
  return (
    <>
      <section className="flex flex-col gap-4">
        <SectionHeader
          title="Themes"
          description="Your colors, font, logo and sponsors on the built-in layouts."
          actions={
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditing('new')}
            >
              New theme
            </Button>
          }
        />
        <Rows>
          {themes.map((theme) => (
            <Row
              key={theme.themeId}
              name={theme.name}
              picture={
                <span className="flex overflow-hidden rounded-(--radius-2) ring-1 ring-border">
                  {Object.entries(theme.colors).map(([name, color]) => (
                    <span
                      key={name}
                      className="h-6 w-4"
                      style={{ background: color }}
                    />
                  ))}
                </span>
              }
            >
              <Button
                type="button"
                variant="outline"
                aria-label={`Edit ${theme.name}`}
                onClick={() => setEditing(theme)}
              >
                Edit
              </Button>
              <Delete
                name={theme.name}
                onConfirm={() => removeTheme({ themeId: theme.themeId })}
              />
            </Row>
          ))}
        </Rows>
        {editing && (
          <ThemeDialog
            library={library}
            theme={editing === 'new' ? null : editing}
            onClose={() => setEditing(null)}
          />
        )}
      </section>
      <Templates library={library} templates={templates} />
      <section className="flex flex-col gap-4">
        <SectionHeader
          title="Images and fonts"
          description="PNG, JPEG or WebP up to 10 MB, and WOFF2, WOFF, TTF or OTF fonts up to 5 MB. Use only fonts you may use on a stream."
          actions={
            <div className="flex flex-wrap gap-2">
              <UploadButton
                label="Upload image"
                kind="image"
                organizationId={library.organizationId}
              />
              <UploadButton
                label="Upload font"
                kind="font"
                organizationId={library.organizationId}
              />
            </div>
          }
        />
        <Rows>
          {files.map((file) => (
            <Row
              key={file.fileId}
              name={file.name}
              picture={
                file.kind === 'image' ? (
                  <img
                    alt=""
                    loading="lazy"
                    src={file.url}
                    className="h-8 w-14 rounded-(--radius-2) bg-gray-a3 object-contain"
                  />
                ) : (
                  <FileType className="mx-5 size-4 text-muted-foreground" />
                )
              }
            >
              <Delete
                name={file.name}
                onConfirm={() => removeFile({ fileId: file.fileId })}
              />
            </Row>
          ))}
        </Rows>
      </section>
    </>
  )
}

function Templates({
  library: { organizationId },
  templates,
}: {
  library: Library
  templates: Looks['templates']
}) {
  const create = useMutation(api.broadcasts.looks.createTemplate)
  const copy = useMutation(api.broadcasts.looks.copyTemplate)
  const remove = useMutation(api.broadcasts.looks.removeTemplate)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<TemplateKind>('match')
  const { busy, run } = useBusyAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await create({ organizationId, kind, name })
      setName('')
    }, 'Could not create the template.')
  }

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="Templates"
        description="Replace a built-in layout with your own images, and place the live text on top. To change one during a show, edit a copy."
      />
      <Rows>
        {templates.map((template) => (
          <Row
            key={template.templateId}
            name={template.name}
            note={KIND_NAMES[template.kind]}
          >
            <Button asChild variant="outline">
              <Link
                to="/admin/broadcasts/templates/$templateId"
                params={{ templateId: template.templateId }}
                aria-label={`Edit ${template.name}`}
              >
                Edit
              </Link>
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              aria-label={`Copy ${template.name}`}
              onClick={() =>
                void run(
                  () => copy({ templateId: template.templateId }),
                  'Could not copy the template.',
                )
              }
            >
              Copy
            </Button>
            <Delete
              name={template.name}
              onConfirm={() => remove({ templateId: template.templateId })}
            />
          </Row>
        ))}
      </Rows>
      <form onSubmit={submit} className="flex max-w-lg flex-wrap gap-2">
        <Input
          aria-label="Template name"
          placeholder="Harvest match"
          className="min-w-40 flex-1"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={60}
          required
        />
        <Select
          value={kind}
          onValueChange={(value) => setKind(value as TemplateKind)}
        >
          <SelectTrigger aria-label="Overlay to replace">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {TEMPLATE_KINDS.map((option) => (
                <SelectItem key={option} value={option}>
                  {KIND_NAMES[option]}, {TEMPLATE_SIZES[option].width} ×{' '}
                  {TEMPLATE_SIZES[option].height}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button type="submit" disabled={busy}>
          Create template
        </Button>
      </form>
    </section>
  )
}

function Rows({ children }: { children: Array<ReactNode> }) {
  return children.length === 0 ? null : (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {children}
    </ul>
  )
}

function Row({
  children,
  name,
  note,
  picture,
}: {
  children: ReactNode
  name: string
  note?: string
  picture?: ReactNode
}) {
  return (
    <li className="flex flex-wrap items-center gap-3 p-3">
      {picture}
      <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{name}</h3>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
      <div className="flex gap-2">{children}</div>
    </li>
  )
}

function Delete({
  name,
  onConfirm,
}: {
  name: string
  onConfirm: () => Promise<unknown>
}) {
  return (
    <ConfirmActionDialog
      trigger={
        <Button type="button" variant="ghost" aria-label={`Delete ${name}`}>
          Delete
        </Button>
      }
      title={`Delete ${name}?`}
      description="This cannot be undone."
      actionLabel="Delete"
      destructive
      onConfirm={async () => {
        await onConfirm()
      }}
      failureMessage={`Could not delete ${name}.`}
    />
  )
}
