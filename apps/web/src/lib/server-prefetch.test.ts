import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { readEvent, readSchedule } from './server-prefetch'

const fetched = vi.fn<typeof fetch>()
beforeEach(() => {
  vi.stubEnv('VITE_CONVEX_URL', 'https://demo.convex.cloud')
  vi.stubGlobal('fetch', fetched)
  fetched.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
const answer = (value: unknown) => () =>
  Promise.resolve(Response.json({ status: 'success', value }))
const sent = () =>
  fetched.mock.calls.map(([, init]) => ({
    ...(JSON.parse(String(init?.body)) as {
      path: string
      args: Array<object>
    }),
    headers: init?.headers,
  }))

test('an event is read anonymously with the invite, and a refusal is left to the viewer', async () => {
  fetched.mockImplementation(answer({ tournament: { name: 'Cup' } }))
  expect(await readEvent('ABC123', 'INVITE')).toEqual({
    now: expect.any(Number),
    event: { tournament: { name: 'Cup' } },
  })
  const [{ path, args, headers }] = sent()
  expect(path).toContain('getPublicTournament')
  expect(args).toEqual([{ publicCode: 'ABC123', inviteCode: 'INVITE' }])
  expect(headers).not.toHaveProperty('Authorization')
  fetched.mockImplementation(answer(null))
  expect(await readEvent('ABC123')).toBeUndefined()
})

test('the schedule starts from now, and an empty one is not shown as the answer', async () => {
  vi.useFakeTimers({
    now: Date.parse('2027-03-06T12:34:56Z'),
    toFake: ['Date'],
  })
  const page = { page: [{ name: 'Cup' }], isDone: true, continueCursor: 'end' }
  fetched.mockImplementation(answer(page))
  const now = Date.parse('2027-03-06T12:34:00Z')
  expect(await readSchedule()).toEqual({
    now,
    tournaments: page,
    onDemand: page,
    conventions: page,
  })
  const requests = sent()
  expect(requests).toHaveLength(3)
  for (const { args } of requests)
    expect(args).toMatchObject([
      { today: now, paginationOpts: { cursor: null } },
    ])
  fetched.mockImplementation(answer({ ...page, page: [] }))
  expect(await readSchedule()).toBeUndefined()
})

test('a failed or slow read loads the page without it', async () => {
  fetched.mockRejectedValue(new Error('down'))
  expect(await readEvent('ABC123')).toBeUndefined()
  fetched.mockImplementation(
    (_input, init) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new Error('timed out')),
        )
      }),
  )
  const started = Date.now()
  expect(await readSchedule()).toBeUndefined()
  expect(Date.now() - started).toBeLessThan(5000)
})
