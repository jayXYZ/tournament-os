import {
  TEMPLATE_FIELDS,
  TEMPLATE_SIZES,
} from '@paper-pairings/shared/broadcast-look'
import type { FileId, LibraryFile } from './files'
import type {
  Box,
  Layer,
  TemplateKind,
} from '@paper-pairings/shared/broadcast-look'

// The id lasts for one visit, so a change still finds its layer after others
// were moved, added or deleted.
export type DraftLayer = Layer<FileId> & { id: number }
export type ChangeLayers = (
  change: (layers: Array<DraftLayer>) => Array<DraftLayer>,
) => void
export type LayerChanges =
  | Partial<DraftLayer>
  | ((layer: DraftLayer) => Partial<DraftLayer>)
export type ChangeLayer = (id: number, changes: LayerChanges) => void

let lastId = 0
export const withId = (layer: Layer<FileId>): DraftLayer => ({
  ...layer,
  id: ++lastId,
})
export const withoutId = ({ id: _, ...layer }: DraftLayer): Layer<FileId> =>
  layer

export function layerName(layer: Layer<FileId>, files: Array<LibraryFile>) {
  switch (layer.type) {
    case 'text':
      return layer.field === 'text'
        ? layer.text || TEMPLATE_FIELDS.text
        : TEMPLATE_FIELDS[layer.field]
    case 'image':
      return files.find(({ fileId }) => fileId === layer.file)?.name ?? 'Image'
    case 'box':
      return 'Box'
    case 'games':
      return layer.side === 'left' ? 'Left games won' : 'Right games won'
    case 'card':
      return 'Card picture'
  }
}

const limit = (value: number, least: number, most: number) =>
  Math.round(Math.max(least, Math.min(most, value)))

// Whole pixels inside the overlay, at least one pixel large.
export function moved(box: Box, kind: TemplateKind, dx: number, dy: number) {
  const { height, width } = TEMPLATE_SIZES[kind]
  const { h, w, x, y } = box
  return {
    // First, so a layer put back where it was compares as unchanged.
    ...box,
    x: limit(x + dx, 0, width - w),
    y: limit(y + dy, 0, height - h),
  }
}

export type Corner = { left: boolean; top: boolean }

// The opposite corner stays where it is.
export function resized(
  box: Box,
  kind: TemplateKind,
  { left, top }: Corner,
  dx: number,
  dy: number,
): Box {
  const { height, width } = TEMPLATE_SIZES[kind]
  const { h, w, x, y } = box
  const x1 = left ? limit(x + dx, 0, x + w - 1) : x
  const y1 = top ? limit(y + dy, 0, y + h - 1) : y
  const x2 = left ? x + w : limit(x + w + dx, x + 1, width)
  const y2 = top ? y + h : limit(y + h + dy, y + 1, height)
  return { ...box, x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

export function newLayer(
  type: DraftLayer['type'],
  kind: TemplateKind,
  file: FileId | null,
): Layer<FileId> | null {
  const { height, width } = TEMPLATE_SIZES[kind]
  const middle = (w: number, h: number) => ({
    x: Math.round((width - w) / 2),
    y: Math.round((height - h) / 2),
    w,
    h,
  })
  switch (type) {
    case 'image':
      // Artwork is usually drawn at the overlay's own size.
      return file && { type, file, box: { x: 0, y: 0, w: width, h: height } }
    case 'text':
      return {
        type,
        field: 'text',
        text: 'Text',
        box: middle(Math.min(500, width), 70),
        font: null,
        size: 48,
        weight: 600,
        lines: 1,
        color: '#ffffff',
        align: 'left',
        uppercase: false,
        spacing: 0,
        shadow: null,
      }
    case 'box':
      return { type, box: middle(300, 200), fill: '#000000', border: null }
    case 'games':
      return {
        type,
        side: 'left',
        box: middle(24, 64),
        color: '#ffffff',
        won: null,
        lost: null,
      }
    case 'card':
      return { type, box: { x: 0, y: 0, w: width, h: height } }
  }
}
