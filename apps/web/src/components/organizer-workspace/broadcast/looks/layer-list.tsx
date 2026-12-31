import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Copy, Trash2 } from 'lucide-react'

import { MAX_LAYERS } from '@paper-pairings/shared/broadcast-look'
import { UploadButton } from './files'
import { arrowMove } from './layer-boxes'
import { layerName, newLayer, withId } from './layers'
import type { FileId, Library } from './files'
import type { ChangeLayer, ChangeLayers, DraftLayer } from './layers'
import type { TemplateKind } from '@paper-pairings/shared/broadcast-look'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

const focusName = (within: Element | null) =>
  within?.closest('li')?.querySelector('button')?.focus()

// Front to back, as image editors list them. The array is back to front.
export function LayerList({
  kind,
  layers,
  library,
  onBusy,
  onChange,
  onChangeLayer,
  onSelect,
  selected,
}: {
  kind: TemplateKind
  layers: Array<DraftLayer>
  library: Library
  onBusy: (busy: boolean) => void
  onChange: ChangeLayers
  onChangeLayer: ChangeLayer
  onSelect: (id: number | null | ((now: number | null) => number)) => void
  selected: number | null
}) {
  const list = useRef<HTMLOListElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  // Set by a control that is about to go, so a keyboard stays in the list.
  const focusSelected = useRef(false)
  // An image being uploaded has its place already, or there could be none left.
  const [adding, setAdding] = useState(false)
  const full = layers.length + (adding ? 1 : 0) >= MAX_LAYERS
  const place = layers.findIndex(({ id }) => id === selected)
  // Only the list. Scrolling the page would move the overlay under a finger.
  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('[data-selected]')
    if (!row) return
    if (focusSelected.current) row.querySelector('button')?.focus()
    focusSelected.current = false
    const box = list.current!
    const above = row.offsetTop - box.offsetTop
    if (above < box.scrollTop) box.scrollTop = above
    else if (above + row.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = above + row.offsetHeight - box.clientHeight
  }, [selected, place])
  const images = library.files.filter((file) => file.kind === 'image')

  function add(type: DraftLayer['type'], file: FileId | null = null) {
    const made = newLayer(type, kind, file)
    if (!made) return null
    const layer = withId(made)
    onChange((now) => (now.length < MAX_LAYERS ? [...now, layer] : now))
    return layer.id
  }
  const addAndSelect = (type: DraftLayer['type'], file?: FileId) =>
    onSelect(add(type, file))
  function swap(row: HTMLElement, index: number, by: 1 | -1) {
    const next = index + by
    onChange((now) => {
      const swapped = [...now]
      ;[swapped[index], swapped[next]] = [swapped[next], swapped[index]]
      return swapped
    })
    // The pressed button is disabled at either end.
    if (next === 0 || next === layers.length - 1) focusName(row)
  }

  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title="Layers" />
      <div className="flex flex-wrap gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={addButton}
              type="button"
              variant="outline"
              disabled={full}
            >
              Add layer
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => addAndSelect('text')}>
              Text
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => addAndSelect('box')}>
              Box
            </DropdownMenuItem>
            {kind === 'match' && (
              <DropdownMenuItem onSelect={() => addAndSelect('games')}>
                Games won
              </DropdownMenuItem>
            )}
            {kind === 'card' && !layers.some(({ type }) => type === 'card') && (
              <DropdownMenuItem onSelect={() => addAndSelect('card')}>
                Card picture
              </DropdownMenuItem>
            )}
            {images.length > 0 && (
              <DropdownMenuItem
                onSelect={() => addAndSelect('image', images[0].fileId)}
              >
                Uploaded image
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <UploadButton
          label="Upload image"
          kind="image"
          disabled={full}
          onBusy={(busy) => {
            setAdding(busy)
            onBusy(busy)
          }}
          organizationId={library.organizationId}
          onChoose={() => (file) => {
            const id = add('image', file)
            // It never takes over from a layer being worked on.
            if (id) onSelect((now) => now ?? id)
          }}
        />
      </div>
      {layers.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Start with your artwork, then add text over it.
        </p>
      ) : (
        <ol
          ref={list}
          className="max-h-82 divide-y divide-border overflow-y-auto rounded-lg border border-border"
        >
          {layers
            .map((layer, index) => {
              const { id } = layer
              const name = layerName(layer, library.files)
              return (
                <li
                  key={id}
                  data-selected={id === selected || undefined}
                  className={cn(
                    'flex items-center',
                    id === selected && 'bg-iris-a3',
                  )}
                >
                  <button
                    type="button"
                    aria-pressed={id === selected}
                    className="min-h-10 min-w-0 flex-1 truncate px-3 text-left text-sm outline-none focus-visible:focus-ring"
                    onClick={() => onSelect(id)}
                    onKeyDown={(event) => {
                      if (id !== selected) return
                      const box = arrowMove(event, layer.box, kind)
                      if (box) onChangeLayer(id, { box })
                    }}
                  >
                    {name}
                  </button>
                  {id === selected && (
                    <span className="flex">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Bring ${name} forward`}
                        disabled={index === layers.length - 1}
                        onClick={(event) => swap(event.currentTarget, index, 1)}
                      >
                        <ArrowUp />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Send ${name} back`}
                        disabled={index === 0}
                        onClick={(event) =>
                          swap(event.currentTarget, index, -1)
                        }
                      >
                        <ArrowDown />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Copy ${name}`}
                        disabled={full || layer.type === 'card'}
                        onClick={() => {
                          const copy = withId(layer)
                          onChange((now) => [
                            ...now.slice(0, index + 1),
                            copy,
                            ...now.slice(index + 1),
                          ])
                          focusSelected.current = true
                          onSelect(copy.id)
                        }}
                      >
                        <Copy />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Delete ${name}`}
                        onClick={(event) => {
                          const row = event.currentTarget.closest('li')!
                          if (layers.length === 1) addButton.current?.focus()
                          else
                            focusName(
                              row.nextElementSibling ??
                                row.previousElementSibling,
                            )
                          onChange((now) => now.filter((old) => old.id !== id))
                          onSelect(null)
                        }}
                      >
                        <Trash2 />
                      </Button>
                    </span>
                  )}
                </li>
              )
            })
            .reverse()}
        </ol>
      )}
    </section>
  )
}
