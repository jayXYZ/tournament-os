// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { EventDetailsCard } from './event-details-card'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { MarkdownContent } from '@/components/shared/markdown-content'

const save =
  vi.fn<
    (args: { tournamentId: string; detailsMarkdown: string }) => Promise<void>
  >()
let stored = ''
vi.mock('convex/react', () => ({
  useMutation: () => save,
  useQuery: () => stored,
}))

test('organizer edits and pasted links survive saving, reopening and public rendering', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const url = 'https://example.test/venue'
  // jsdom lacks the Range geometry that ProseMirror reads when scrolling.
  const createRange = document.createRange.bind(document)
  const ranges = vi.spyOn(document, 'createRange').mockImplementation(() =>
    Object.assign(createRange(), {
      getClientRects: () => [],
      getBoundingClientRect: () => new DOMRect(),
    }),
  )

  async function openDetails(detailsMarkdown: string) {
    stored = detailsMarkdown
    const tournament = {
      _id: 'event',
      lifecycle: 'upcoming',
      registration: 'open',
    } as ManagedTournament
    await act(() => {
      root.render(<EventDetailsCard tournament={tournament} />)
    })
    await act(() => vi.dynamicImportSettled())
    const textbox = container.querySelector('[role="textbox"]')
    const label = document.getElementById(
      textbox?.getAttribute('aria-labelledby') ?? '',
    )
    expect(label?.closest('h2')?.textContent).toBe('Event details')
  }

  function expectDetails() {
    expect(container.querySelector('h2:has(a)')?.textContent).toBe(
      'Venue map: North Hall',
    )
    expect(container.querySelector('a')?.getAttribute('href')).toBe(url)
    expect(container.querySelector('strong')?.textContent).toBe('10 am')
  }

  try {
    await openDetails('Hall\n\nDoors open at **10 am**.')
    const editor = container.querySelector<HTMLElement>(
      '[contenteditable="true"]',
    )!
    function paste(text: string, html = '') {
      const event = new Event('paste', { bubbles: true, cancelable: true })
      const data = new Map([
        ['text/plain', text],
        ['text/html', html],
      ])
      Object.defineProperty(event, 'clipboardData', {
        value: { getData: (type: string) => data.get(type) ?? '' },
      })
      editor.dispatchEvent(event)
    }
    await act(() => paste('Venue map:', `<a href="${url}">Venue map</a>:`))
    await act(() => paste(' North '))
    await act(() =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Heading"]')!
        .click(),
    )
    // Tiptap focuses and scrolls the selection on the next animation frame.
    await act(async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      )
    })
    expect(document.activeElement).toBe(editor)
    await act(() => container.querySelector('form')!.requestSubmit())

    expect(save).toHaveBeenCalledOnce()
    const [saved] = save.mock.calls[0]
    expect(saved.tournamentId).toBe('event')
    expect(saved.detailsMarkdown).toContain(
      `## [Venue map](${url}): North Hall`,
    )

    await act(() => root.render(null))
    await openDetails(saved.detailsMarkdown)
    expectDetails()

    await act(() =>
      root.render(<MarkdownContent markdown={saved.detailsMarkdown} />),
    )
    expectDetails()
  } finally {
    await act(() => root.unmount())
    ranges.mockRestore()
    container.remove()
    vi.unstubAllGlobals()
  }
})
