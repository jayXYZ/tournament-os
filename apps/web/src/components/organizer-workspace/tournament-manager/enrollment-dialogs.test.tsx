// @vitest-environment jsdom

import { act } from 'react'
import { htmlTreeAsString } from '@sentry/browser-utils'
import { getFunctionName } from 'convex/server'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { InviteByEmail } from './invite-by-email'
import { LateEntryDialog } from './late-entry-dialog'
import {
  AddGuestDialog,
  ContinueAsGuestDialog,
  EnrollPlayerDialog,
} from './enrollment-dialogs'
import type { FunctionReference } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

// The two enrollments and the naming follow-up each ask for exactly one
// thing and send exactly that: "Enroll player" an email, "Add guest" a name,
// "Continue as guest" a name. The mutation is a recorded stub, so the test
// pins the arguments each dialog sends — the backend's contract — and that
// neither enrollment form carries the other's field.

const mutations = vi.hoisted(() => ({
  calls: [] as Array<unknown>,
  canSend: true,
  preview: vi.fn(),
  seats: vi.fn(() => 3),
  mutate: vi.fn((args: unknown): Promise<unknown> => {
    mutations.calls.push(args)
    return Promise.resolve('registration-1')
  }),
}))

vi.mock('convex/react', () => ({
  usePaginatedQuery: () => ({
    status: 'Exhausted',
    results: [
      {
        _id: 'invite-1',
        email: 'other@example.test',
        version: 3,
        status: 'pending',
        delivery: 'failed',
        expiresAt: Date.now(),
      },
    ],
  }),
  useConvex: () => ({ query: mutations.preview }),
  useQuery: (query: FunctionReference<'query'>) =>
    getFunctionName(query) === 'personalInvitations:canSend'
      ? mutations.canSend
      : mutations.seats(),
  useMutation: () => mutations.mutate,
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const openTournament = {
  _id: 'tournament-1',
  lifecycle: 'upcoming',
  registration: 'open',
  confirmedRegistrationCount: 3,
  playerCapacity: 8,
} as unknown as ManagedTournament

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

function mount(element: React.ReactElement) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  return act(() => root.render(element))
}

afterEach(async () => {
  await unmountDialogRoot(root)
  container.remove()
  document.body.innerHTML = ''
  mutations.calls.length = 0
  vi.unstubAllGlobals()
})

function triggerButton(label: string) {
  const button = Array.from(container.querySelectorAll('button')).find(
    (candidate) => candidate.textContent.trim() === label,
  )
  if (!button) throw new Error(`${label} button not found`)
  return button
}

// Dialogs portal into the body, so form controls are looked up there.
function dialogInputs() {
  return Array.from(
    document.body.querySelectorAll<HTMLInputElement>('[role="dialog"] input'),
  )
}

function dialogForm() {
  const form = document.body.querySelector<HTMLFormElement>(
    '[role="dialog"] form',
  )
  if (!form) throw new Error('dialog form not found')
  return form
}

// React tracks the input's value through its own setter, so the native one
// is used to change it from outside before the event fires.
async function typeInto(input: HTMLInputElement, value: string) {
  const { set } = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  ) as PropertyDescriptor
  await act(() => {
    set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('Enroll player asks for an email only and sends it', async () => {
  await mount(<EnrollPlayerDialog tournament={openTournament} />)
  expect(triggerButton('Enroll player').disabled).toBe(false)
  await act(() => triggerButton('Enroll player').click())

  const inputs = dialogInputs()
  expect(inputs).toHaveLength(1)
  expect(inputs[0].type).toBe('email')
  expect(inputs[0].required).toBe(true)
  // Nothing about accounts, no name field.
  expect(document.body.textContent).not.toMatch(/\bName\b|account/)

  await typeInto(inputs[0], ' Jordan@Example.com ')
  await act(() => dialogForm().requestSubmit())
  expect(mutations.calls).toEqual([
    { tournamentId: 'tournament-1', email: 'Jordan@Example.com' },
  ])
})

test('Add guest asks for a name only and sends it', async () => {
  await mount(<AddGuestDialog tournament={openTournament} />)
  await act(() => triggerButton('Add guest').click())

  const inputs = dialogInputs()
  expect(inputs).toHaveLength(1)
  expect(inputs[0].type).toBe('text')
  expect(inputs[0].required).toBe(true)
  expect(inputs[0].maxLength).toBe(80)
  // No email field.
  expect(document.body.textContent).not.toMatch(/\bEmail\b/)

  await typeInto(inputs[0], 'Jordan Lee')
  await act(() => dialogForm().requestSubmit())
  expect(mutations.calls).toEqual([
    { tournamentId: 'tournament-1', displayName: 'Jordan Lee' },
  ])
})

test('both enrollments are offered only while a seat can be taken', async () => {
  const full = { ...openTournament, confirmedRegistrationCount: 8 }
  await mount(
    <>
      <EnrollPlayerDialog tournament={full} />
      <AddGuestDialog tournament={full} />
    </>,
  )
  expect(triggerButton('Enroll player').disabled).toBe(true)
  expect(triggerButton('Add guest').disabled).toBe(true)
})

test('Continue as guest names one registration and says how long the name lasts', async () => {
  const onOpenChange = vi.fn()
  await mount(
    <ContinueAsGuestDialog
      open
      onOpenChange={onOpenChange}
      registrationId={'registration-1' as Id<'tournamentRegistrations'>}
      currentLabel="jordan@example.com"
    />,
  )
  // The organizer sees who they are naming, identified by the email.
  expect(document.body.textContent).toContain(
    'Continue jordan@example.com as a guest',
  )
  expect(document.body.textContent).toContain(
    'Once the player claims the entry, it follows the name on their account.',
  )
  const inputs = dialogInputs()
  expect(inputs).toHaveLength(1)
  expect(inputs[0].required).toBe(true)

  await typeInto(inputs[0], 'Jordan Lee')
  await act(() => dialogForm().requestSubmit())
  expect(mutations.calls).toEqual([
    { registrationId: 'registration-1', displayName: 'Jordan Lee' },
  ])
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

test.each([0, -1])(
  'late entry stays closed with %i seats remaining',
  async (seats) => {
    mutations.seats.mockReturnValueOnce(seats)
    await mount(
      <LateEntryDialog
        tournamentId={openTournament._id}
        onAdmitted={vi.fn()}
      />,
    )
    expect(triggerButton('Admit late player · Full').disabled).toBe(true)
  },
)

const firstPreview = {
  seatsRemaining: 3,
  gameLossesPerRound: 2,
  reviewDecklist: true,
  rounds: [{ roundId: 'first', revision: 0, state: 'held' }],
}

async function reviewLate(onAdmitted: (name: string) => void) {
  mutations.preview.mockResolvedValueOnce(firstPreview)
  await mount(
    <LateEntryDialog
      tournamentId={openTournament._id}
      onAdmitted={onAdmitted}
    />,
  )
  await act(() => triggerButton('Admit late player').click())
  const [name, email] = dialogInputs()
  expect(name.required).toBe(true)
  expect(email.required).toBe(false)
  await typeInto(name, ' Late Guest ')
  await typeInto(email, 'guest@example.test')
  await act(() => dialogForm().requestSubmit())
  expect(mutations.preview).toHaveBeenCalledWith(expect.anything(), {
    tournamentId: openTournament._id,
    player: { displayName: 'Late Guest', email: 'guest@example.test' },
  })
}

test('late preview shows the held loss, first pairing and list review without taking a seat', async () => {
  const onAdmitted = vi.fn()
  await reviewLate(onAdmitted)
  expect(document.body.textContent).toContain('3 seats left')
  expect(document.body.textContent).toContain('Round 1 · held')
  expect(document.body.textContent).toContain(
    'First eligible pairing in round 2',
  )
  expect(document.body.textContent).toContain('Missing decklist')
  const cancel = Array.from(dialogForm().querySelectorAll('button')).find(
    (button) => button.textContent === 'Cancel',
  )!
  await act(() => cancel.click())
  expect(mutations.calls).toEqual([])
  expect(onAdmitted).not.toHaveBeenCalled()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

test('late review names a returning account holder by their account, not the typed name', async () => {
  mutations.preview.mockResolvedValueOnce({
    ...firstPreview,
    reusedRegistrationId: 'registered-1',
    accountName: 'Jane Doe (Nightfall)',
  })
  await mount(
    <LateEntryDialog tournamentId={openTournament._id} onAdmitted={vi.fn()} />,
  )
  await act(() => triggerButton('Admit late player').click())
  await typeInto(dialogInputs()[0], 'Janie')
  await act(() => dialogForm().requestSubmit())
  expect(document.body.textContent).toContain('Jane Doe (Nightfall)')
  expect(document.body.textContent).toContain(
    'Listed by the name on their account.',
  )
  expect(document.body.textContent).not.toContain('Janie')
})

test('a changed pairing requires review, a new reason and explicit confirmation', async () => {
  const onAdmitted = vi.fn()
  await reviewLate(onAdmitted)
  const refreshed = {
    ...firstPreview,
    rounds: [
      { ...firstPreview.rounds[0], state: 'completed' },
      { roundId: 'second', revision: 1, state: 'published' },
    ],
  }
  mutations.mutate
    .mockResolvedValueOnce({ kind: 'changed', preview: refreshed })
    .mockResolvedValueOnce({
      kind: 'admitted',
      firstEligibleRound: 3,
      registrationId: 'registered-1',
    })
  await typeInto(dialogInputs()[0], ' Delayed ')
  await act(() => dialogForm().requestSubmit())
  expect(mutations.mutate).toHaveBeenLastCalledWith({
    tournamentId: openTournament._id,
    player: { displayName: 'Late Guest', email: 'guest@example.test' },
    expected: firstPreview,
    reason: 'Delayed',
  })
  expect(onAdmitted).not.toHaveBeenCalled()
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'event changed',
  )
  expect(document.body.textContent).toContain(
    '0–2–0 · 0 match points · 4 game losses',
  )
  expect(document.body.textContent).toContain(
    'First eligible pairing in round 3',
  )
  expect(dialogInputs()[0].value).toBe('')
  expect(
    dialogForm().querySelector<HTMLButtonElement>('button[type=submit]')
      ?.disabled,
  ).toBe(true)
  await typeInto(dialogInputs()[0], 'Reviewed new pairing')
  await act(() => dialogForm().requestSubmit())
  expect(mutations.mutate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      expected: refreshed,
      reason: 'Reviewed new pairing',
    }),
  )
  expect(onAdmitted).toHaveBeenCalledWith('registered-1')
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

test('a cancelled pending review cannot overwrite a new preview', async () => {
  let finish!: (preview: typeof firstPreview) => void
  mutations.preview.mockReturnValueOnce(
    new Promise<typeof firstPreview>((resolve) => {
      finish = resolve
    }),
  )
  await mount(
    <LateEntryDialog tournamentId={openTournament._id} onAdmitted={vi.fn()} />,
  )
  await act(() => triggerButton('Admit late player').click())
  await typeInto(dialogInputs()[0], 'First guest')
  await act(() => dialogForm().requestSubmit())
  const cancel = Array.from(dialogForm().querySelectorAll('button')).find(
    (button) => button.textContent === 'Cancel',
  )!
  await act(() => cancel.click())
  expect(document.querySelector('[role="dialog"]')).toBeNull()

  mutations.preview.mockResolvedValueOnce({
    ...firstPreview,
    reviewDecklist: false,
  })
  await act(() => triggerButton('Admit late player').click())
  await typeInto(dialogInputs()[0], 'Second guest')
  await act(() => dialogForm().requestSubmit())
  await act(() => finish(firstPreview))
  expect(document.body.textContent).toContain('Second guest')
  expect(document.body.textContent).toContain('Round 1 · held')
  expect(document.body.textContent).not.toContain('Missing decklist')
  expect(mutations.calls).toEqual([])
})

test('Invite by email explains enrollment separately and targets the displayed version', async () => {
  await mount(
    <InviteByEmail tournamentId={openTournament._id} registrationOpen />,
  )
  await act(() => triggerButton('Invite by email').click())
  expect(document.body.textContent).toContain('reserves no seat')
  expect(document.body.textContent).toContain('Email failed')
  await typeInto(dialogInputs()[0], 'invitee@example.test')
  await act(() => dialogForm().requestSubmit())
  for (const action of ['Resend', 'Revoke']) {
    const button = document.querySelector<HTMLButtonElement>(
      '[aria-label^="' + action + ' invitation"]',
    )!
    expect(htmlTreeAsString(button, { maxStringLength: 1000 })).not.toContain(
      '@',
    )
    expect(
      document.getElementById(button.getAttribute('aria-describedby')!)
        ?.textContent,
    ).toContain('other@example.test')
    await act(() => button.click())
  }
  expect(mutations.calls).toEqual([
    { tournamentId: 'tournament-1', email: 'invitee@example.test' },
    { id: 'invite-1', version: 3 },
    { id: 'invite-1', version: 3 },
  ])
})

test('a named invitation draft saves the recipient privately without sending', async () => {
  await mount(
    <InviteByEmail tournamentId={openTournament._id} registrationOpen />,
  )
  await act(() => triggerButton('Invite by email').click())
  const [address, list, name] = dialogInputs()
  await typeInto(address, 'new@example.test')
  await typeInto(list, 'Finalists')
  await typeInto(name, 'River')
  await act(() =>
    dialogForm()
      .querySelector<HTMLButtonElement>('button[value="draft"]')!
      .click(),
  )
  expect(mutations.calls).toEqual([
    {
      tournamentId: 'tournament-1',
      email: 'new@example.test',
      listName: 'Finalists',
      inviteeName: 'River',
      draft: true,
    },
  ])
})

test('mail off explains unavailability before entry and keeps revoke available', async () => {
  mutations.canSend = false
  try {
    await mount(
      <InviteByEmail tournamentId={openTournament._id} registrationOpen />,
    )
    await act(() => triggerButton('Invite by email').click())
    expect(document.body.textContent).toContain(
      'Invitation email is unavailable',
    )
    expect(document.querySelector('#personal-invite-email')).toBeNull()
    expect(
      document.querySelector<HTMLButtonElement>(
        '[aria-label="Resend invitation"]',
      )?.disabled,
    ).toBe(true)
    await act(() =>
      document
        .querySelector<HTMLButtonElement>('[aria-label="Revoke invitation"]')!
        .click(),
    )
    expect(mutations.calls).toEqual([{ id: 'invite-1', version: 3 }])
  } finally {
    mutations.canSend = true
  }
})

test('closed registration keeps lists and revoking, and says why nothing sends', async () => {
  mutations.canSend = false
  try {
    await mount(
      <InviteByEmail
        tournamentId={openTournament._id}
        registrationOpen={false}
      />,
    )
    await act(() => triggerButton('Invite by email').click())
    expect(document.body.textContent).toContain(
      'Open registration to send invitations.',
    )
    expect(
      document.querySelector<HTMLButtonElement>(
        '[aria-label="Revoke invitation"]',
      )?.disabled,
    ).toBe(false)
  } finally {
    mutations.canSend = true
  }
})

test.each(['Enroll player', 'Add guest'])(
  'registration only explains the roster download for %s',
  async (label) => {
    const tournament = {
      ...openTournament,
      format: 'registration only' as const,
    }
    await mount(
      <>
        <EnrollPlayerDialog tournament={tournament} />
        <AddGuestDialog tournament={tournament} />
      </>,
    )
    await act(() => triggerButton(label).click())
    expect(document.body.textContent).toContain('roster download')
    expect(document.body.textContent).not.toMatch(
      /play can't start|pairings|standings|fee/i,
    )
  },
)

test.each(['Enroll player', 'Add guest', 'Admit late player'])(
  '%s discards private answers on every identity edit',
  async (label) => {
    const fields = { publisher: 'optional', eligibility: 'optional' } as const
    const tournament = { ...openTournament, registrationFields: fields }
    const late = label === 'Admit late player'
    await mount(
      late ? (
        <LateEntryDialog
          fields={fields}
          tournamentId={tournament._id}
          onAdmitted={vi.fn()}
        />
      ) : label === 'Enroll player' ? (
        <EnrollPlayerDialog tournament={tournament} />
      ) : (
        <AddGuestDialog tournament={tournament} />
      ),
    )
    await act(() => triggerButton(label).click())
    const inputs = dialogInputs()
    const publisher = inputs.at(-2)!
    const eligible = inputs.at(-1)!
    for (const identity of inputs.slice(0, -2)) {
      await typeInto(identity, 'first@example.test')
      await typeInto(publisher, 'SYN-FIRST')
      await act(() => eligible.click())
      await typeInto(identity, 'second@example.test')
      expect(publisher.value).toBe('')
      expect(eligible.checked).toBe(false)
    }
    if (late) mutations.preview.mockResolvedValueOnce(firstPreview)
    await act(() => dialogForm().requestSubmit())
    const submission = late
      ? mutations.preview.mock.lastCall![1].player
      : mutations.calls[0]
    expect(submission).toBeDefined()
    expect(submission.answers).toBeUndefined()
  },
)
