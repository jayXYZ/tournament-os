// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  TEMPLATE_KINDS,
  templateProblem,
} from '@paper-pairings/shared/broadcast-look'
import { moved, newLayer, resized } from './layers'
import { TemplateEditor } from './template-editor'
import type { FileId } from './files'
import type { DraftLayer } from './layers'
import type { Root } from 'react-dom/client'

const db = vi.hoisted(
  (): {
    template: unknown
    calls: Array<[string, Record<string, unknown>]>
    blocking: boolean
  } => ({ template: null, calls: [], blocking: false }),
)
vi.mock('convex/react', () => ({
  useQuery: () => db.template,
  useMutation:
    (ref: Parameters<typeof getFunctionName>[0]) =>
    (args: Record<string, unknown>) => {
      db.calls.push([getFunctionName(ref).split(':')[1], args])
      return Promise.resolve(null)
    },
}))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  Link: 'a',
  useBlocker: ({ disabled }: { disabled: boolean }) => {
    db.blocking = !disabled
  },
}))

let root: Root
let box: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  db.calls = []
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})
afterEach(() => {
  act(() => root.unmount())
  box.remove()
  vi.unstubAllGlobals()
})

const layer = (x: number): DraftLayer => ({
  type: 'box',
  box: { x, y: 10, w: 100, h: 50 },
  fill: '#000000',
  border: null,
})
const show = (revision: number, x: number) => {
  db.template = {
    organizationId: 'org',
    templateId: 'template',
    name: 'Harvest',
    kind: 'match',
    layers: [layer(x)],
    revision,
    files: [],
  }
  return act(() => root.render(<TemplateEditor templateId="template" />))
}
const button = (label: string) =>
  [...box.querySelectorAll('button')].find(
    (node) => (node.getAttribute('aria-label') ?? node.textContent) === label,
  )!
const click = (label: string) =>
  act(() => {
    button(label).click()
    return Promise.resolve()
  })
const press = (key: string, shiftKey = false) =>
  act(() => {
    button('Box').dispatchEvent(
      new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }),
    )
  })
const left = () =>
  [...box.querySelectorAll('label')].find((node) => node.textContent === 'Left')
    ?.control as HTMLInputElement | undefined

test('a layer moves by keyboard and each save builds on the one before', async () => {
  await show(4, 20)
  expect(button('Save').disabled).toBe(true)
  await click('Box')
  await press('ArrowRight')
  await press('ArrowRight', true)
  expect(left()?.value).toBe('31')
  expect(db.blocking).toBe(true)
  await click('Save')
  expect(db.blocking).toBe(false)
  await press('ArrowLeft')
  await click('Save')
  expect(
    db.calls.map(([name, { layers, revision }]) => [
      name,
      (layers as Array<DraftLayer>)[0].box.x,
      revision,
    ]),
  ).toEqual([
    ['saveTemplate', 31, 4],
    ['saveTemplate', 30, 5],
  ])
})

test('someone else’s save never replaces unsaved work', async () => {
  await show(1, 20)
  await show(2, 40)
  await click('Box')
  expect(left()?.value).toBe('40')
  await press('ArrowRight')
  await show(3, 90)
  expect(left()?.value).toBe('41')
  await click('Save')
  // The server refuses this, since version 3 is newer.
  expect(db.calls[0][1].revision).toBe(2)
})

test('a layer stays whole pixels inside its overlay', () => {
  const at = { x: 10, y: 10, w: 100, h: 50 }
  expect(moved(at, 'timer', -40, 12.4)).toEqual({ ...at, x: 0, y: 22 })
  expect(moved(at, 'timer', 9999, 9999)).toEqual({ ...at, x: 540, y: 190 })
  const corner = { left: true, top: false }
  expect(resized(at, 'timer', corner, 30, 9999)).toEqual({
    x: 40,
    y: 10,
    w: 70,
    h: 230,
  })
  // Dragged past the other side, it keeps one pixel.
  expect(resized(at, 'timer', corner, 500, -500)).toEqual({
    x: 109,
    y: 10,
    w: 1,
    h: 1,
  })
})

test('every new layer can be saved', () => {
  for (const kind of TEMPLATE_KINDS)
    for (const type of ['text', 'box', 'image'] as const)
      expect(
        templateProblem(kind, [newLayer(type, kind, 'file' as FileId)!]),
      ).toBeNull()
  expect(
    templateProblem('match', [newLayer('games', 'match', null)!]),
  ).toBeNull()
  expect(templateProblem('card', [newLayer('card', 'card', null)!])).toBeNull()
})
