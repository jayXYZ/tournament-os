import { useEffect, useRef } from 'react'
import { ArrowDown, ArrowUp, Copy, Trash2 } from 'lucide-react'

import { MAX_LAYERS } from '@paper-pairings/shared/broadcast-look'
import { UploadButton } from './files'
import { arrowMove } from './layer-boxes'
import { layerName, newLayer } from './layers'
import type { FileId, Library } from './files'
import type { DraftLayer } from './layers'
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

// Front to back, as image editors list them. The array is back to front.
export function LayerList({
  kind,
  layers,
  library,
  onChange,
  onSelect,
  selected,
}: {
  kind: TemplateKind
  layers: Array<DraftLayer>
  library: Library
  onChange: (layers: Array<DraftLayer>) => void
  onSelect: (index: number | null) => void
  selected: number | null
}) {
  const list = useRef<HTMLOListElement>(null)
  const full = layers.length >= MAX_LAYERS
  // Only the list. Scrolling the page would move the overlay under a finger.
  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('[data-selected]')
    if (!row) return
    const box = list.current!
    const above = row.offsetTop - box.offsetTop
    if (above < box.scrollTop) box.scrollTop = above
    else if (above + row.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = above + row.offsetHeight - box.clientHeight
  }, [selected])
  const images = library.files.filter((file) => file.kind === 'image')

  function insert(layer: DraftLayer | null, at = layers.length) {
    if (!layer || full) return
    onChange([...layers.slice(0, at), layer, ...layers.slice(at)])
    onSelect(at)
  }
  const add = (type: DraftLayer['type'], file: FileId | null = null) =>
    insert(newLayer(type, kind, file))
  function swap(index: number, by: 1 | -1) {
    const next = [...layers]
    ;[next[index], next[index + by]] = [next[index + by], next[index]]
    onChange(next)
    onSelect(index + by)
  }

  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title="Layers" />
      <div className="flex flex-wrap gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" disabled={full}>
              Add layer
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => add('text')}>
              Text
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => add('box')}>Box</DropdownMenuItem>
            {kind === 'match' && (
              <DropdownMenuItem onSelect={() => add('games')}>
                Games won
              </DropdownMenuItem>
            )}
            {kind === 'card' && !layers.some(({ type }) => type === 'card') && (
              <DropdownMenuItem onSelect={() => add('card')}>
                Card picture
              </DropdownMenuItem>
            )}
            {images.length > 0 && (
              <DropdownMenuItem onSelect={() => add('image', images[0].fileId)}>
                Uploaded image
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <UploadButton
          label="Upload image"
          kind="image"
          organizationId={library.organizationId}
          onUploaded={(file) => add('image', file)}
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
              const name = layerName(layer, library.files)
              return (
                <li
                  key={index}
                  data-selected={index === selected || undefined}
                  className={cn(
                    'flex items-center',
                    index === selected && 'bg-iris-a3',
                  )}
                >
                  <button
                    type="button"
                    aria-pressed={index === selected}
                    className="min-h-10 min-w-0 flex-1 truncate px-3 text-left text-sm outline-none focus-visible:focus-ring"
                    onClick={() => onSelect(index)}
                    onKeyDown={(event) => {
                      if (index !== selected) return
                      const box = arrowMove(event, layer.box, kind)
                      if (box)
                        onChange(
                          layers.map((old, at) =>
                            at === index ? { ...layer, box } : old,
                          ),
                        )
                    }}
                  >
                    {name}
                  </button>
                  {index === selected && (
                    <span className="flex">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Bring ${name} forward`}
                        disabled={index === layers.length - 1}
                        onClick={() => swap(index, 1)}
                      >
                        <ArrowUp />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Send ${name} back`}
                        disabled={index === 0}
                        onClick={() => swap(index, -1)}
                      >
                        <ArrowDown />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Copy ${name}`}
                        disabled={full || layer.type === 'card'}
                        onClick={() => insert(layer, index + 1)}
                      >
                        <Copy />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`Delete ${name}`}
                        onClick={() => {
                          onChange(layers.filter((_, at) => at !== index))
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
