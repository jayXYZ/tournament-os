// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  MAX_LAYERS,
  TEMPLATE_KINDS,
  templateProblem,
} from '@paper-pairings/shared/broadcast-look'
import { UploadButton } from './files'
import { LayerBoxes, handlePlace } from './layer-boxes'
import { moved, newLayer, resized, withId } from './layers'
import { TemplateEditor } from './template-editor'
import { ThemeDialog } from './theme-dialog'
import type { FileId } from './files'
import type { ChangeLayer, Corner } from './layers'
import type { Layer } from '@paper-pairings/shared/broadcast-look'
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
      const name = getFunctionName(ref).split(':')[1]
      db.calls.push([name, args])
      if (name !== 'addFile') return Promise.resolve(null)
      const known = args.name === 'Frame.png' || args.name === 'Title.woff2'
      return Promise.resolve(known ? 'new-file' : args.name)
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
  Object.assign(document, { fonts: new EventTarget() })
  db.calls = []
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
})
afterEach(() => {
  act(() => root.unmount())
  box.remove()
  vi.unstubAllGlobals()
})

const layer = (x: number): Layer<FileId> => ({
  type: 'box',
  box: { x, y: 10, w: 100, h: 50 },
  fill: '#000000',
  border: null,
})
const show = (revision: number, x: number, more: Array<Layer<FileId>> = []) => {
  db.template = {
    organizationId: 'org',
    templateId: 'template',
    name: 'Harvest',
    kind: 'match',
    layers: [layer(x), ...more],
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
  // Back where it was, there is nothing to save.
  await press('ArrowLeft', true)
  await press('ArrowLeft')
  expect(db.blocking).toBe(false)
  await press('ArrowRight')
  await press('ArrowRight', true)
  await click('Save')
  expect(db.blocking).toBe(false)
  await press('ArrowLeft')
  await click('Save')
  expect(
    db.calls.map(([name, { layers, revision }]) => [
      name,
      (layers as Array<Layer<FileId>>)[0].box.x,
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

// Chooses a file and returns what lets its upload finish.
async function chooseFile(
  input: HTMLInputElement,
  name = 'Frame.png',
  width = 10,
) {
  let finish = () => {}
  vi.stubGlobal('fetch', () => {
    const response = { ok: true, json: () => ({ storageId: 'upload' }) }
    return new Promise((done) => (finish = () => done(response)))
  })
  vi.stubGlobal('createImageBitmap', () =>
    Promise.resolve({ width, height: 10, close() {} }),
  )
  const file = new File(['x'], name, { type: 'image/png' })
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  // One turn for each step before the upload itself.
  const settle = () => act(() => new Promise((done) => setTimeout(done)))
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await settle()
  return () => {
    finish()
    return settle()
  }
}
const saved = () => db.calls.at(-1)![1]

test('an upload keeps what was changed while it ran', async () => {
  await show(1, 20)
  let finish = await chooseFile(box.querySelector('input[type=file]')!)
  await click('Box')
  await press('ArrowRight')
  // Saving or leaving now would publish the template without it.
  expect(button('Save')).toBeUndefined()
  expect(button('Uploading…').disabled).toBe(true)
  // Going back could take the place it was given.
  expect(button('Undo all changes').disabled).toBe(true)
  await finish()
  // The layer being worked on stays selected.
  expect(left()?.value).toBe('21')
  await click('Save')
  expect(saved()).toMatchObject({
    layers: [layer(21), { type: 'image', file: 'new-file' }],
    revision: 1,
  })
  expect(JSON.stringify(saved())).not.toContain('"id"')

  // Nor does it bring back a version that someone else has replaced.
  finish = await chooseFile(box.querySelector('input[type=file]')!)
  await show(3, 90)
  await finish()
  await click('Save')
  expect(saved()).toMatchObject({
    layers: [layer(90), { type: 'image', file: 'new-file' }],
    revision: 3,
  })
})

test('an image being uploaded keeps the last free place', async () => {
  const more = Array.from({ length: MAX_LAYERS - 2 }, () => layer(20))
  await show(1, 20, more)
  expect(button('Add layer').disabled).toBe(false)
  const finish = await chooseFile(box.querySelector('input[type=file]')!)
  expect(button('Add layer').disabled).toBe(true)
  await finish()
  await click('Save')
  expect(saved().layers).toHaveLength(MAX_LAYERS)
})

test('a file for one layer never lands on another', async () => {
  const text = newLayer('text', 'match', null)!
  await show(1, 20, [text])
  await click('Text')
  // The first is for a new image layer, the second for this layer's font.
  const [, font] = box.querySelectorAll<HTMLInputElement>('input[type=file]')
  vi.stubGlobal(
    'FontFace',
    class {
      load = () => Promise.resolve()
    },
  )
  const finish = await chooseFile(font, 'Title.woff2')
  await click('Send Text back')
  await press('ArrowRight')
  await finish()
  await click('Save')
  expect(saved().layers).toEqual([{ ...text, font: 'new-file' }, layer(20)])
})

test.each(['first', 'second'])(
  'the last file chosen for a layer wins when the %s upload is done first',
  async (order) => {
    const image = (file: string): Layer<FileId> => ({
      type: 'image',
      file: file as FileId,
      box: { x: 0, y: 0, w: 100, h: 50 },
    })
    await show(1, 20, [image('old')])
    await click('Image')
    const choose = (name: string) =>
      chooseFile(
        box.querySelectorAll<HTMLInputElement>('input[type=file]')[1],
        name,
      )
    const uploads = [await choose('First.png')]
    // Coming back to the layer, its panel no longer knows of the upload.
    await click('Box')
    await click('Image')
    uploads.push(await choose('Second.png'))
    if (order === 'second') uploads.reverse()
    for (const finish of uploads) await finish()
    await click('Save')
    expect(saved().layers).toEqual([layer(20), image('Second.png')])
  },
)

test('an upload that fails leaves the one before it alone', async () => {
  await show(1, 20, [
    { type: 'image', file: 'old' as FileId, box: { x: 0, y: 0, w: 9, h: 9 } },
  ])
  await click('Image')
  const input = () =>
    box.querySelectorAll<HTMLInputElement>('input[type=file]')[1]
  const finish = await chooseFile(input(), 'First.png')
  expect(db.blocking).toBe(true)
  await click('Box')
  await click('Image')
  // Refused before it is sent.
  await chooseFile(input(), 'Huge.png', 5000)
  await finish()
  await click('Save')
  expect(saved().layers).toMatchObject([layer(20), { file: 'First.png' }])
  expect(db.blocking).toBe(false)
})

test('a file uploaded to the library is kept', async () => {
  act(() =>
    root.render(
      <UploadButton
        label="Upload image"
        kind="image"
        organizationId={'org' as never}
      />,
    ),
  )
  const finish = await chooseFile(box.querySelector('input')!)
  await finish()
  expect(db.calls.at(-1)).toEqual([
    'addFile',
    {
      organizationId: 'org',
      kind: 'image',
      name: expect.any(String),
      storageId: 'upload',
    },
  ])
})

test('a theme is not saved before its upload has joined it', async () => {
  const library = { organizationId: 'org' as never, files: [] }
  act(() =>
    root.render(
      <ThemeDialog library={library} onClose={vi.fn()} theme={null} />,
    ),
  )
  // The dialog is outside the page's own tree.
  const find = (label: string) =>
    [...document.querySelectorAll('button')].find(
      (node) => node.textContent === label,
    )
  const [, logo] =
    document.querySelectorAll<HTMLInputElement>('input[type=file]')
  const finish = await chooseFile(logo)
  expect(find('Save theme')).toBeUndefined()
  // Nor can another logo be chosen, which the upload would then replace.
  const choice = document.querySelector<HTMLButtonElement>('#theme-logoId')!
  expect(choice.disabled).toBe(true)
  expect(
    document.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled,
  ).toBe(true)
  await finish()
  expect(choice.disabled).toBe(false)
  await act(async () => {
    document
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await Promise.resolve()
  })
  expect(find('Save theme')).toBeDefined()
  expect(db.calls.at(-1)).toMatchObject(['createTheme', { logoId: 'new-file' }])
})

test('the keyboard stays with a layer that is moved, copied or deleted', async () => {
  await show(1, 20, [newLayer('text', 'match', null)!])
  const focused = () =>
    document.activeElement?.getAttribute('aria-label') ??
    document.activeElement?.textContent
  await click('Box')
  button('Bring Box forward').focus()
  await click('Bring Box forward')
  // It is in front now, so that button is disabled.
  expect(focused()).toBe('Box')
  button('Copy Box').focus()
  await click('Copy Box')
  expect(focused()).toBe('Box')
  button('Delete Box').focus()
  await click('Delete Box')
  expect(focused()).toBe('Box')
  await click('Box')
  button('Send Box back').focus()
  await click('Send Box back')
  expect(focused()).toBe('Box')
  for (const name of ['Box', 'Text']) {
    await click(name)
    button(`Delete ${name}`).focus()
    await click(`Delete ${name}`)
  }
  expect(focused()).toBe('Add layer')
})

test('a second finger never moves or ends a drag', () => {
  const captured = new Map<number, Element>()
  Object.assign(HTMLElement.prototype, {
    setPointerCapture(this: Element, id: number) {
      captured.set(id, this)
    },
    hasPointerCapture(this: Element, id: number) {
      return captured.get(id) === this
    },
  })
  const [first, second] = [layer(100), layer(600)].map(withId)
  const onChange = vi.fn<ChangeLayer>()
  const onSelect = vi.fn()
  act(() =>
    root.render(
      <LayerBoxes
        kind="match"
        layers={[first, second]}
        scale={0.5}
        selected={null}
        onChange={onChange}
        onSelect={onSelect}
      />,
    ),
  )
  const touch = (id: number, type: string, pointerId: number, x: number) =>
    act(() => {
      box.querySelector(`[data-layer="${id}"]`)!.dispatchEvent(
        new PointerEvent(type, {
          pointerId,
          clientX: x,
          clientY: 0,
          bubbles: true,
        }),
      )
    })
  touch(first.id, 'pointerdown', 1, 0)
  touch(second.id, 'pointerdown', 2, 300)
  touch(second.id, 'pointermove', 2, 350)
  touch(second.id, 'pointerup', 2, 350)
  expect(onChange).not.toHaveBeenCalled()
  touch(first.id, 'pointermove', 1, 50)
  expect(onChange.mock.calls).toEqual([
    [first.id, { box: { ...first.box, x: 200 } }],
  ])
  expect(onSelect.mock.calls).toEqual([[first.id]])
})

test('no handle covers a small layer', () => {
  const corners: Array<Corner> = [
    { left: true, top: true },
    { left: false, top: true },
    { left: true, top: false },
    { left: false, top: false },
  ]
  const scale = 0.45
  for (const at of [
    { x: 900, y: 500 },
    { x: 0, y: 0 },
    { x: 1896, y: 500 },
    { x: 1896, y: 1016 },
  ]) {
    const small = { ...at, w: 24, h: 64 }
    const shown = corners
      .map((corner) => handlePlace(small, 'match', corner, scale))
      .filter(({ hidden }) => !hidden)
    expect(shown.length).toBeGreaterThan(1)
    for (const { style } of shown)
      expect(
        style.left < small.x + small.w &&
          style.left + style.width > small.x &&
          style.top < small.y + small.h &&
          style.top + style.height > small.y,
      ).toBe(false)
  }
  // Artwork that fills the overlay has all four, inside it.
  const full = { x: 0, y: 0, w: 1920, h: 1080 }
  for (const corner of corners) {
    const { hidden, style } = handlePlace(full, 'match', corner, scale)
    expect(hidden).toBe(false)
    expect(style.left).toBeGreaterThanOrEqual(0)
    expect(style.left + style.width).toBeLessThanOrEqual(1920)
  }
})
