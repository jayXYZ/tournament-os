import { useRef, useState } from 'react'
import { Link, useBlocker } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  TemplateOverlay,
  usePictures,
} from '@paper-pairings/broadcast-renderer'
import {
  TEMPLATE_SIZES,
  layerFiles,
  templateProblem,
  withAddresses,
} from '@paper-pairings/shared/broadcast-look'
import { useUploads } from './files'
import { LayerList } from './layer-list'
import { LayerPanel } from './layer-panel'
import { LayerBoxes } from './layer-boxes'
import { KIND_NAMES } from './looks-section'
import { sampleFor } from './samples'
import { Scaled } from './scaled'
import { SampleButtons } from './theme-dialog'
import { withId, withoutId } from './layers'
import type { FileId } from './files'
import type { ChangeLayer, ChangeLayers, DraftLayer, LayerFile } from './layers'
import type { SampleName } from './samples'
import type { FunctionReturnType } from 'convex/server'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useBusyAction } from '@/hooks/use-busy-action'

type Template = NonNullable<
  FunctionReturnType<typeof api.broadcasts.looks.template>
>

export function TemplateEditor({ templateId }: { templateId: string }) {
  const template = useQuery(api.broadcasts.looks.template, { templateId })
  if (template === undefined) return <Skeleton className="h-96" />
  if (template === null)
    return (
      <p>
        This template was deleted.{' '}
        <Link to="/admin/broadcasts" className="underline underline-offset-4">
          Back to broadcasts
        </Link>
      </p>
    )
  return <Editor key={template.templateId} template={template} />
}

type Content = Pick<Template, 'layers' | 'name'>
type Draft = { name: string; layers: Array<DraftLayer> }

const draftOf = ({ layers, name }: Content): Draft => ({
  name,
  layers: layers.map(withId),
})
const contentOf = ({ layers, name }: Content) =>
  JSON.stringify({ layers, name })

function Editor({ template }: { template: Template }) {
  const { files, kind, organizationId, templateId } = template
  const save = useMutation(api.broadcasts.looks.saveTemplate)
  // The version being edited. Someone else's newer one replaces it only while
  // nothing here would be lost.
  const [base, setBase] = useState(template)
  const [draft, setDraft] = useState(() => draftOf(template))
  const [selected, setSelected] = useState<number | null>(null)
  const [sample, setSample] = useState<SampleName>('typical')
  const { busy, run } = useBusyAction()
  const { onBusy, uploading } = useUploads()
  const { layers, name } = draft
  const entered = layers.map(withoutId)
  const dirty = contentOf({ name, layers: entered }) !== contentOf(base)
  if (!dirty && template.revision > base.revision) {
    setBase(template)
    setDraft(draftOf(template))
    setSelected(null)
  }
  useBlocker({
    shouldBlockFn: () =>
      !window.confirm(
        !uploading
          ? 'This template has unsaved changes. Leave without them?'
          : dirty
            ? 'An upload is still running and this template has unsaved changes. Leave without them?'
            : 'An upload is still running. Leave without it?',
      ),
    enableBeforeUnload: () => dirty || uploading,
    disabled: !dirty && !uploading,
  })

  const changeLayers: ChangeLayers = (change) =>
    setDraft((now) => ({ ...now, layers: change(now.layers) }))
  const changeLayer: ChangeLayer = (id, changes) =>
    changeLayers((now) =>
      now.map((layer) =>
        layer.id === id ? ({ ...layer, ...changes } as DraftLayer) : layer,
      ),
    )
  // For each file of a layer, the last one chosen wins. An upload that was
  // started earlier can finish after it, even with another layer selected. One
  // that fails counts for nothing.
  const lastChoice = useRef(0)
  const applied = useRef(new Map<string, number>())
  const chooseFile = (id: number, key: LayerFile) => () => {
    const choice = ++lastChoice.current
    const field = `${id} ${key}`
    return (fileId: FileId | null) => {
      if (choice < (applied.current.get(field) ?? 0)) return
      applied.current.set(field, choice)
      changeLayer(id, { [key]: fileId })
    }
  }

  const drawn = withAddresses(
    layers,
    (id) => files.find(({ fileId }) => fileId === id)?.url,
  )
  // Only the files, so moving a layer never waits for one.
  const ready = usePictures(
    layerFiles(drawn),
    ({ images }) => images,
    ({ fonts }) => fonts,
  )
  const library = { files, organizationId }
  const problem = templateProblem(kind, layers)
  const current = layers.find(({ id }) => id === selected)

  return (
    <div className="flex flex-col gap-6">
      <WorkspacePageHeader title={`${KIND_NAMES[kind]} template`} />
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            const { revision } = base
            const saved = { name, layers: entered }
            await save({ templateId, ...saved, revision })
            setBase({ ...base, ...saved, revision: revision + 1 })
            toast.success('Template saved.')
          }, 'Could not save the template.')
        }}
      >
        <Input
          aria-label="Template name"
          className="max-w-xs min-w-40 flex-1"
          maxLength={60}
          required
          value={name}
          onChange={(event) => {
            const typed = event.target.value
            setDraft((now) => ({ ...now, name: typed }))
          }}
        />
        <Button
          type="submit"
          disabled={busy || uploading || !dirty || problem !== null}
        >
          {uploading ? 'Uploading…' : 'Save'}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy || uploading || !dirty}
          onClick={() => {
            setDraft(draftOf(base))
            setSelected(null)
          }}
        >
          Undo all changes
        </Button>
        <span role="status" className="text-sm text-muted-foreground">
          {problem ??
            (dirty
              ? 'Not saved. Saving changes every overlay that uses this template at once.'
              : 'Saved')}
        </span>
      </form>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <SampleButtons sample={sample} onChange={setSample} />
          <Scaled {...TEMPLATE_SIZES[kind]}>
            {(scale) => (
              <>
                <TemplateOverlay
                  layers={drawn}
                  loaded={ready?.loaded ?? new Map()}
                  shows={sampleFor(kind, sample)}
                />
                <LayerBoxes
                  kind={kind}
                  layers={layers}
                  scale={scale}
                  selected={selected}
                  onChange={changeLayer}
                  onSelect={setSelected}
                />
              </>
            )}
          </Scaled>
          <p className="text-sm text-muted-foreground">
            The checkerboard is see-through on stream. Drag a layer to move it,
            or select it and use the arrow keys. Hold Shift for ten pixels at a
            time.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <LayerList
            kind={kind}
            layers={layers}
            library={library}
            selected={selected}
            onChange={changeLayers}
            onBusy={onBusy}
            onChangeLayer={changeLayer}
            onSelect={setSelected}
          />
          {current && (
            <LayerPanel
              key={current.id}
              kind={kind}
              layer={current}
              library={library}
              onChange={(changes) => changeLayer(current.id, changes)}
              onBusy={onBusy}
              onFile={(key) => chooseFile(current.id, key)}
            />
          )}
        </div>
      </div>
    </div>
  )
}
