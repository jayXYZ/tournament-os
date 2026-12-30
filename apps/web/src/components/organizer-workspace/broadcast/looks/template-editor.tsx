import { useState } from 'react'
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
import { LayerList } from './layer-list'
import { LayerPanel } from './layer-panel'
import { LayerBoxes } from './layer-boxes'
import { KIND_NAMES } from './looks-section'
import { sampleFor } from './samples'
import { Scaled } from './scaled'
import { SampleButtons } from './theme-dialog'
import type { DraftLayer } from './layers'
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

const contentOf = ({ layers, name }: Pick<Template, 'layers' | 'name'>) =>
  JSON.stringify({ layers, name })

function Editor({ template }: { template: Template }) {
  const { files, kind, organizationId, templateId } = template
  const save = useMutation(api.broadcasts.looks.saveTemplate)
  // The version being edited. Someone else's newer one replaces it only while
  // nothing here would be lost.
  const [base, setBase] = useState(template)
  const [draft, setDraft] = useState({
    name: template.name,
    layers: template.layers,
  })
  const [selected, setSelected] = useState<number | null>(null)
  const [sample, setSample] = useState<SampleName>('typical')
  const { busy, run } = useBusyAction()
  const { layers, name } = draft
  const dirty = contentOf(draft) !== contentOf(base)
  if (!dirty && template.revision > base.revision) {
    setBase(template)
    setDraft({ name: template.name, layers: template.layers })
    setSelected(null)
  }
  useBlocker({
    shouldBlockFn: () =>
      !window.confirm('This template has unsaved changes. Leave without them?'),
    enableBeforeUnload: () => dirty,
    disabled: !dirty,
  })

  const setLayers = (next: Array<DraftLayer>) =>
    setDraft((current) => ({ ...current, layers: next }))
  const changeLayer = (index: number, layer: DraftLayer) =>
    setDraft((current) => ({
      ...current,
      layers: current.layers.map((old, at) => (at === index ? layer : old)),
    }))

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
  const current = selected === null ? undefined : layers.at(selected)

  return (
    <div className="flex flex-col gap-6">
      <WorkspacePageHeader title={`${KIND_NAMES[kind]} template`} />
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            const { revision } = base
            await save({ templateId, name, layers, revision })
            setBase({ ...base, name, layers, revision: revision + 1 })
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
        <Button type="submit" disabled={busy || !dirty || problem !== null}>
          Save
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy || !dirty}
          onClick={() => {
            setDraft({ name: base.name, layers: base.layers })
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
            onChange={setLayers}
            onSelect={setSelected}
          />
          {current && selected !== null && (
            <LayerPanel
              key={selected}
              kind={kind}
              layer={current}
              library={library}
              onChange={(layer) => changeLayer(selected, layer)}
            />
          )}
        </div>
      </div>
    </div>
  )
}
