import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect, test } from '@playwright/test'
import { openDevPage } from '../e2e/dev-deployment'
import type { Page } from '@playwright/test'

// Convex sends query subscriptions over the sync socket, including one-shot
// client.query calls. Count attempts, even if the query fails or is retried.
function observeCatalog(page: Page) {
  const previews: Array<string> = []
  let metadata = 0
  page.on('websocket', (socket) => {
    if (!socket.url().endsWith('/sync')) return
    socket.on('framesent', ({ payload }) => {
      const frame = JSON.parse(payload.toString())
      if (frame.type !== 'ModifyQuerySet') return
      for (const query of frame.modifications) {
        if (query.type !== 'Add') continue
        if (query.udfPath === 'cardCatalog:latest') metadata++
        if (query.udfPath === 'cardCatalog:preview')
          previews.push(query.args[0].contentHash)
      }
    })
  })
  return { previews, metadata: () => metadata }
}

// Inspect the app's idb-keyval record without creating a database on a miss.
async function storedPreview(page: Page) {
  return page.evaluate(async () => {
    const databases = await indexedDB.databases()
    if (!databases.some((db) => db.name === 'keyval-store')) return null
    function read<T>(request: IDBRequest<T>) {
      return new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    }
    const db = await read(indexedDB.open('keyval-store'))
    try {
      const bytes = await read(
        db
          .transaction('keyval')
          .objectStore('keyval')
          .get('paper-pairings.card-preview.v1'),
      )
      if (!(bytes instanceof Uint8Array)) return null
      const stream = new Blob([new Uint8Array(bytes)])
        .stream()
        .pipeThrough(new DecompressionStream('gzip'))
      const json = await new Response(stream).arrayBuffer()
      const digest = await crypto.subtle.digest('SHA-256', json)
      const hash = Array.from(new Uint8Array(digest), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join('')
      return { hash, size: bytes.length }
    } finally {
      db.close()
    }
  })
}

test('the signed-out checker reuses IndexedDB across Chromium processes', async ({
  baseURL,
}) => {
  const profile = await mkdtemp(join(tmpdir(), 'card-preview-'))
  try {
    async function check(warmHash?: string) {
      const context = await chromium.launchPersistentContext(profile, {
        baseURL,
      })
      try {
        const page = await context.newPage()
        const calls = observeCatalog(page)
        // The free checker is available even without a matching event.
        await openDevPage(page, '/tournaments/000000/decklist')
        const start = page.getByRole('button', {
          name: 'Check a decklist for free',
        })
        await expect(start).toBeVisible()
        expect((await storedPreview(page))?.hash).toBe(warmHash)
        await start.click()
        const list = page.getByLabel('Paste list')
        await list.fill('60 Island')
        await expect(
          page.getByRole('status').filter({ hasText: /standard · legal/i }),
        ).toBeVisible()
        await list.fill('59 Island\n1 Black Lotus')
        await expect(
          page.getByText(/Black Lotus.*outside this format/),
        ).toBeVisible()
        expect(calls.metadata()).toBeGreaterThan(0)
        const hash = warmHash ?? calls.previews[0]
        expect(hash).toMatch(/^[a-f0-9]{64}$/)
        await expect
          .poll(async () => (await storedPreview(page))?.hash)
          .toBe(hash)
        console.log(context.browser()?.version(), await storedPreview(page), {
          metadata: calls.metadata(),
          previews: calls.previews.length,
        })
        return { hash, previews: calls.previews }
      } finally {
        // Closing a persistent context terminates its browser process.
        await context.close()
      }
    }
    const cold = await check()
    expect(cold.previews).toEqual([cold.hash])
    const warm = await check(cold.hash)
    expect(warm.previews).toEqual([])
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
})
