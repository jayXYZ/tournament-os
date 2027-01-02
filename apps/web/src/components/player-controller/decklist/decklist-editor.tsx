import {
  checkDecklist,
  decklistPolicyKey,
  issueText,
} from '@paper-pairings/shared/decklist-legality'
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { CatchBoundary, useBlocker } from '@tanstack/react-router'
import { useMutation } from 'convex/react'
import {
  ArrowRightLeft,
  EllipsisVertical,
  Lock,
  Minus,
  Plus,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  mutationErrorMessage,
  savePlayerDecklist,
  usePreviousDecklists,
} from '@paper-pairings/core'
import { useCardCatalog } from '@paper-pairings/core/card-catalog'
import { MAX_DECK_NAME_LENGTH } from '@paper-pairings/shared/decklist-limits'
import { PlayerPageEmpty } from '../player-access-shell'
import { PasteList } from './paste-list'
import { CardSearchInput } from './card-search-input'
import {
  MAX_QUANTITY,
  addToBoard,
  boardCount,
  draftsEqual,
  moveBetweenBoards,
  otherBoard,
  removeFromBoard,
  setBoardQuantity,
} from './decklist-draft'
import type { Boards } from '@paper-pairings/shared/decklist'
import type { ReactNode, Ref } from 'react'
import type { FunctionReturnType } from 'convex/server'

import type { BoardId, DecklistDraft, DraftEntry } from './decklist-draft'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { useDeckClock } from '@/hooks/use-client-clock'
import {
  decklistExceptionText,
  decklistTag,
  decklistWindow,
} from '@/components/shared/decklist-window'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import './decklist-editor.css'

type MyDecklist = NonNullable<
  FunctionReturnType<typeof api.tournaments.decklists.getMyDecklist>
>

// Which row the add bar last touched, so the list can flash (and scroll to)
// the confirmation. The nonce retriggers the flash when the same card is
// added twice in a row.
type FlashTarget = { board: BoardId; key: string; nonce: number }

function draftFromDecklist(
  decklist: (Boards & { deckName?: string; rawText?: string }) | null,
  keepSource: boolean,
): DecklistDraft {
  return {
    // Staff corrections have no paste provenance. The server preserves the original separately.
    rawText: keepSource ? decklist?.rawText : undefined,
    deckName: decklist?.deckName ?? '',
    maindeck: decklist?.maindeck ?? [],
    sideboard: decklist?.sideboard ?? [],
    companion: decklist?.companion,
  }
}

export function DecklistEditor({
  tournamentId,
  staff,
  data,
  onDirtyChange,
  children,
}: {
  tournamentId: Id<'tournaments'>
  staff?: { registrationId: Id<'tournamentRegistrations'>; editable: boolean }
  data: MyDecklist
  // Live unsaved-changes signal for the page, which refuses to unmount a
  // dirty editor (destroying the draft) when the organizer turns decklist
  // collection off mid-edit.
  onDirtyChange: (dirty: boolean) => void
  // The editor owns the form state that both its body and the fixed submit
  // bar render from, but the submit bar must be pinned by the page's shell
  // (SiteShell's `bottomBar` slot), which wraps the editor. This render prop
  // squares that circle: the editor produces both pieces and the page
  // composes them into its frame. `submitBar` is null when submission is
  // closed and there is nothing to submit.
  children: (editor: ReactNode, submitBar: ReactNode | null) => ReactNode
}) {
  const deckNameId = useId()
  const reasonId = useId()
  const [reason, setReason] = useState('')
  const [revision, setRevision] = useState(data.revision)
  const correctDecklist = useMutation(api.tournaments.decklists.correctDecklist)
  const submitDecklist = useMutation(api.tournaments.decklists.submitMyDecklist)

  const [draft, setDraft] = useState<DecklistDraft>(() =>
    draftFromDecklist(data.decklist, !staff),
  )
  const [baseline, setBaseline] = useState<DecklistDraft | null>(draft)
  const hasSubmitted = data.decklist !== null
  const [board, setBoard] = useState<BoardId>('maindeck')
  const [flash, setFlash] = useState<FlashTarget | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const flashNonce = useRef(0)

  const now = useDeckClock()
  const catalog = useCardCatalog()
  const [paste, setPaste] = useState<string | null>(null)
  const [refused, setRefused] = useState<{
    draft: DecklistDraft
    policy: string
    message: string
  } | null>(null)
  const policyKey = decklistPolicyKey(data, now, catalog)
  const draftChanged = baseline === null || !draftsEqual(draft, baseline)
  const dirty = draftChanged || !!paste || !!reason
  const stale = revision !== data.revision
  const checkingDraft = draftChanged || stale
  const savedCheck = checkingDraft ? null : data.check
  // Only the cards decide this. Typing a deck name, a reason or a search must
  // not check the whole list again.
  const { maindeck, sideboard, companion: declared } = draft
  const check = useMemo(
    () =>
      savedCheck ??
      checkDecklist(
        { maindeck, sideboard, companion: declared },
        data,
        revision + 1,
        now,
        catalog,
      ),
    [savedCheck, maindeck, sideboard, declared, data, revision, now, catalog],
  )
  const mismatch =
    catalog &&
    data.dataVersion !== catalog.version &&
    (checkingDraft || !data.check)
  const submissionOpen = staff ? staff.editable : data.submissionOpen
  function loadLatest() {
    const latest = draftFromDecklist(data.decklist, !staff)
    setPaste(null)
    setRefused(null)
    setDraft(latest)
    setBaseline(latest)
    setRevision(data.revision)
    setReason('')
  }
  // Follow remote corrections while clean. A dirty draft keeps the revision
  // it was based on, so it cannot overwrite someone else's change.
  if (stale && !dirty && !submitting) loadLatest()

  useEffect(() => {
    onDirtyChange(dirty)
  }, [dirty, onDirtyChange])

  // The flash is one-shot: clear it once the 0.9s highlight animation (see
  // .deck-row-added in decklist-editor.css) has finished, so the row returns to
  // its resting key/class and a later remount (e.g. switching board tabs)
  // doesn't replay the animation or re-scroll.
  useEffect(() => {
    if (flash === null) return
    const timer = window.setTimeout(() => setFlash(null), 1000)
    return () => window.clearTimeout(timer)
  }, [flash])

  // A 75-card draft is minutes of typing — don't let one stray tap on the
  // back button discard it silently.
  useBlocker({
    shouldBlockFn: () =>
      !window.confirm(
        'You have unsaved decklist changes. Leave without submitting them?',
      ),
    enableBeforeUnload: () => dirty,
    disabled: !dirty,
  })

  function handleAdd(name: string, quantity: number) {
    setDraft((current) => ({
      ...current,
      rawText: undefined,
      [board]: addToBoard(current[board], name, quantity),
    }))
    flashNonce.current += 1
    setFlash({
      board,
      key: name.trim().toLowerCase(),
      nonce: flashNonce.current,
    })
  }

  // Stable, so that an edit re-renders only its own row.
  const handleQuantity = useCallback<RowActions['onQuantity']>(
    (boardId, name, quantity) =>
      setDraft((current) => ({
        ...current,
        rawText: undefined,
        [boardId]: setBoardQuantity(current[boardId], name, quantity),
      })),
    [],
  )
  const handleRemove = useCallback<RowActions['onRemove']>(
    (boardId, name) =>
      setDraft((current) => ({
        ...current,
        rawText: undefined,
        companion:
          boardId === 'sideboard' && current.companion === name
            ? undefined
            : current.companion,
        [boardId]: removeFromBoard(current[boardId], name),
      })),
    [],
  )
  const handleMove = useCallback<RowActions['onMove']>(
    (boardId, name) =>
      setDraft((current) => ({
        ...moveBetweenBoards(current, boardId, name),
        rawText: undefined,
      })),
    [],
  )

  async function handleSubmit() {
    setSubmitting(true)
    try {
      const payload = {
        expectedRevision: revision,
        deckName: draft.deckName.trim() || undefined,
        maindeck: draft.maindeck,
        sideboard: draft.sideboard,
        companion: draft.companion,
      }
      if (staff) {
        await correctDecklist({
          ...payload,
          registrationId: staff.registrationId,
          reason,
        })
        setReason('')
      } else {
        const result = await savePlayerDecklist(submitDecklist, {
          ...payload,
          tournamentId,
          expectedRegistrationId: data.registrationId,
          rawText: draft.rawText,
        })
        if (!result.ok) {
          setRefused({ draft, policy: policyKey, message: result.message })
          toast.error(result.message)
          return
        }
      }
      setRefused(null)
      setRevision(revision + 1)
      setBaseline(draft)
      toast.success(staff ? 'Correction saved.' : 'Decklist submitted.')
    } catch (error) {
      toast.error(mutationErrorMessage(error, 'Could not submit the decklist.'))
    } finally {
      setSubmitting(false)
    }
  }

  // A live settings update can close submission while this mounted editor
  // still owns an unsaved draft. Keep that draft visible instead of replacing
  // it with the no-decklist empty state; it becomes editable/submittable again
  // if submission reopens.
  if (!submissionOpen && !hasSubmitted && !dirty) {
    return children(
      <PlayerPageEmpty
        icon={Lock}
        title={data.exception ? 'Decklist exception' : 'Submission is closed'}
        description={
          data.exception
            ? decklistExceptionText(data.exception)
            : 'No decklist is on file. Contact the organizer about paper lists.'
        }
      />,
      null,
    )
  }

  const mainCount = boardCount(draft.maindeck)
  const sideCount = boardCount(draft.sideboard)

  return children(
    <div className="grid gap-4 pt-4">
      {!staff ? (
        <p className="text-sm text-muted-foreground">
          Registration {decklistTag(data.registrationId)}.{' '}
          {data.decklist?.corrected
            ? 'Staff corrected the list on file.'
            : null}
          {data.exception ? decklistExceptionText(data.exception) : null}
        </p>
      ) : null}
      <section className="grid gap-1 text-sm" aria-live="polite">
        <p className="font-medium">
          <span className="capitalize">{data.format}</span> ·{' '}
          {data.enforceDecklistLegality
            ? 'Format legality enforced'
            : 'Manual review'}
        </p>
        <p className="text-muted-foreground">
          {staff
            ? 'Staff corrections are checked and recorded with a reason.'
            : data.enforceDecklistLegality
              ? 'Correct confirmed violations before submitting. Staff will review lists we can’t verify.'
              : 'You can submit illegal or unverified lists for staff review.'}
        </p>
        {mismatch ? (
          <p>
            Card data changed. The server will check your draft when you submit.
          </p>
        ) : mainCount + sideCount > 0 || check.status === 'unverified' ? (
          <>
            <p>
              {checkingDraft ? 'Draft' : hasSubmitted ? 'On file' : 'Check'} ·{' '}
              {check.status === 'unverified'
                ? 'Unable to verify'
                : check.status === 'illegal'
                  ? 'Illegal'
                  : 'Legal'}
            </p>
            <ul className="max-h-36 overflow-y-auto wrap-anywhere">
              {check.issues.map((issue, i) => (
                <li key={i}>{issueText(issue)}</li>
              ))}
            </ul>
          </>
        ) : null}
        {refused?.draft === draft && refused.policy === policyKey ? (
          <p role="alert" className="text-red-11">
            {refused.message} Your draft is still here.
          </p>
        ) : null}
      </section>
      {stale && dirty && !submitting ? (
        <div role="alert">
          The record changed while you were editing. Your draft has not been
          saved.
          {submissionOpen && !hasSubmitted ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setRevision(data.revision)}
            >
              Keep my draft
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={loadLatest}>
            Discard draft and reload
          </Button>
        </div>
      ) : null}
      {staff && submissionOpen ? (
        <Field>
          <FieldLabel htmlFor={reasonId}>Reason for correction</FieldLabel>
          <Input
            id={reasonId}
            value={reason}
            maxLength={250}
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
      ) : !staff && submissionOpen ? (
        <p className="text-sm text-muted-foreground">
          {decklistWindow(data.deadline, data.timeZone)}
        </p>
      ) : null}
      {!submissionOpen ? (
        <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/50 px-3 py-2.5">
          <Lock
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="text-sm text-muted-foreground">
            {dirty
              ? 'Submission is closed. Your unsaved draft is preserved on this page.'
              : 'Submission is closed. This is the list the organizer has on file.'}
          </p>
        </div>
      ) : null}

      {submissionOpen ? (
        <Field>
          <FieldLabel htmlFor={deckNameId}>Deck name</FieldLabel>
          <Input
            id={deckNameId}
            value={draft.deckName}
            maxLength={MAX_DECK_NAME_LENGTH}
            placeholder="Optional — e.g. Boros Energy"
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                deckName: event.target.value,
              }))
            }
          />
        </Field>
      ) : draft.deckName.trim() ? (
        <h2 className="text-lg font-semibold">{draft.deckName.trim()}</h2>
      ) : null}

      {!staff && submissionOpen && !stale && !submitting && paste === null ? (
        <PreviousDecklists
          destinationId={data.registrationId}
          dirty={dirty}
          hasSubmitted={hasSubmitted}
          copy={(source) => {
            // Even identical cards start a new draft with a fresh check.
            setBaseline(null)
            setDraft(draftFromDecklist(source, false))
            setRefused(null)
            setBoard('maindeck')
            setFlash(null)
            toast.success('Decklist copied to your draft.')
          }}
        />
      ) : null}
      {baseline === null && !stale && !submitting && paste === null ? (
        <Button type="button" variant="outline" onClick={loadLatest}>
          Discard copied draft
        </Button>
      ) : null}
      {!staff && (submissionOpen || paste !== null) ? (
        paste === null ? (
          <Button
            type="button"
            variant="outline"
            disabled={submitting}
            onClick={() => setPaste('')}
          >
            Paste list
          </Button>
        ) : (
          <PasteList
            editorCatalog={catalog}
            text={paste}
            change={setPaste}
            disabled={!submissionOpen || stale || submitting}
            hasCards={mainCount + sideCount > 0}
            replace={(boards) => {
              setDraft({ ...draft, ...boards, rawText: paste })
              setPaste(null)
              setBoard('maindeck')
            }}
          />
        )
      ) : null}
      {submissionOpen && draft.sideboard.length ? (
        <Field>
          <FieldLabel htmlFor={deckNameId + '-companion'}>
            Declared Companion
          </FieldLabel>
          <select
            id={deckNameId + '-companion'}
            className="w-full min-w-0 rounded-md border bg-background p-2 text-sm"
            value={draft.companion ?? ''}
            disabled={submitting}
            onChange={(event) => {
              const companion = event.target.value || undefined
              setDraft((current) => ({
                ...current,
                companion,
                rawText: undefined,
              }))
            }}
          >
            <option value="">None</option>
            {draft.sideboard.map((entry) => (
              <option key={entry.name} value={entry.name}>
                {entry.name}
              </option>
            ))}
          </select>
          <p className="text-sm text-muted-foreground">
            Choose one copy already in your sideboard. Staff review the starting
            deck restriction.
          </p>
        </Field>
      ) : draft.companion ? (
        <p className="text-sm wrap-anywhere">
          Declared Companion · {draft.companion} (included in sideboard)
        </p>
      ) : null}
      <Tabs
        value={board}
        onValueChange={(value) => setBoard(value as BoardId)}
        className="gap-3"
      >
        <TabsList className="w-full">
          <TabsTrigger value="maindeck">
            Maindeck ·&nbsp;<span className="tabular-nums">{mainCount}</span>
          </TabsTrigger>
          <TabsTrigger value="sideboard">
            Sideboard ·&nbsp;<span className="tabular-nums">{sideCount}</span>
          </TabsTrigger>
        </TabsList>
        {submissionOpen ? (
          <CardSearchInput
            board={board}
            cards={catalog?.cards}
            onAdd={handleAdd}
          />
        ) : null}
        {(['maindeck', 'sideboard'] as const).map((boardId) => (
          <TabsContent key={boardId} value={boardId}>
            <BoardList
              board={boardId}
              entries={draft[boardId]}
              otherCount={boardId === 'maindeck' ? sideCount : mainCount}
              flash={flash}
              readOnly={!submissionOpen}
              onQuantity={handleQuantity}
              onRemove={handleRemove}
              onMove={handleMove}
            />
          </TabsContent>
        ))}
      </Tabs>
    </div>,

    submissionOpen ? (
      <footer className="flex items-center justify-between gap-3 py-3">
        <div className="text-xs text-muted-foreground">
          <p>
            <span className="font-medium text-foreground tabular-nums">
              {mainCount}
            </span>{' '}
            main ·{' '}
            <span className="font-medium text-foreground tabular-nums">
              {sideCount}
            </span>{' '}
            side
          </p>
          <p className="mt-0.5 text-[11px]">
            {dirty
              ? 'Unsaved changes'
              : hasSubmitted
                ? 'Submitted'
                : 'Not submitted yet'}
          </p>
        </div>
        <Button
          type="button"
          size="lg"
          disabled={
            !draftChanged ||
            paste !== null ||
            submitting ||
            stale ||
            draft.maindeck.length === 0 ||
            (staff !== undefined && !reason.trim())
          }
          onClick={() => void handleSubmit()}
        >
          {submitting ? <Spinner data-icon="inline-start" /> : null}
          {staff
            ? 'Save correction'
            : hasSubmitted
              ? 'Update decklist'
              : 'Submit decklist'}
        </Button>
      </footer>
    ) : null,
  )
}

type PickerProps = {
  destinationId: MyDecklist['registrationId']
  dirty: boolean
  hasSubmitted: boolean
  copy: (source: Boards & { deckName?: string }) => void
}

function PreviousDecklists(props: PickerProps) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  function close() {
    setOpen(false)
    trigger.current?.focus()
  }
  return (
    <>
      <Button
        ref={trigger}
        type="button"
        variant="outline"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Use a previous decklist
      </Button>
      {open && (
        <CatchBoundary
          getResetKey={() => props.destinationId}
          errorComponent={() => (
            <div role="alert" className="grid gap-2 text-sm">
              Could not load previous decklists. Your draft is still here.
              <Button type="button" variant="outline" onClick={close}>
                Close
              </Button>
            </div>
          )}
        >
          <DecklistPicker {...props} close={close} />
        </CatchBoundary>
      )}
    </>
  )
}

function DecklistPicker({
  destinationId,
  dirty,
  hasSubmitted,
  copy,
  close,
}: PickerProps & { close: () => void }) {
  const { choices, selected, source, status, loadMore, select } =
    usePreviousDecklists(destinationId)
  return (
    <section className="grid min-w-0 gap-2 rounded-lg border p-3 text-sm">
      <h2 className="font-medium">Your previous decklists</h2>
      {selected ? (
        <>
          <p className="wrap-anywhere">{selected.label}</p>
          {source ? (
            <>
              {source.corrected && <p>Includes staff corrections.</p>}
              <p className="text-muted-foreground">
                {dirty &&
                  'This replaces your current draft, including unsaved edits. '}
                The copy stays private until you submit it.
                {hasSubmitted &&
                  ' Submitting it will replace your list on file.'}
              </p>
              <Button
                type="button"
                onClick={() => {
                  copy(source)
                  close()
                }}
              >
                {dirty ? 'Replace draft' : 'Copy to draft'}
              </Button>
            </>
          ) : (
            <p role="status">
              {source === null
                ? 'This decklist is unavailable.'
                : 'Loading decklist…'}
            </p>
          )}
          <Button type="button" variant="outline" onClick={() => select(null)}>
            Choose another
          </Button>
        </>
      ) : (
        <>
          {choices.map((choice) => (
            <Button
              key={choice.id}
              type="button"
              variant="outline"
              className="h-auto justify-start text-left wrap-anywhere whitespace-normal"
              onClick={() => select(choice.id)}
            >
              {choice.label}
            </Button>
          ))}
          {status === 'Exhausted' && !choices.length && (
            <p>No previous submissions.</p>
          )}
          {status === 'CanLoadMore' ? (
            <Button type="button" variant="outline" onClick={loadMore}>
              Load more
            </Button>
          ) : (
            status !== 'Exhausted' && <p role="status">Loading decklists…</p>
          )}
        </>
      )}
      <Button type="button" variant="ghost" onClick={close}>
        Cancel
      </Button>
    </section>
  )
}

type RowActions = {
  onQuantity: (board: BoardId, name: string, quantity: number) => void
  onRemove: (board: BoardId, name: string) => void
  onMove: (board: BoardId, name: string) => void
}

function BoardList({
  board,
  entries,
  otherCount,
  flash,
  readOnly,
  ...actions
}: RowActions & {
  board: BoardId
  entries: Array<DraftEntry>
  otherCount: number
  flash: FlashTarget | null
  readOnly: boolean
}) {
  // Scroll to the row the add bar just touched — exactly once per add, from
  // an effect keyed on the flash target. An inline ref callback would get a
  // new identity every render, so React would detach/re-attach it and re-run
  // scrollIntoView on every unrelated state update (typing the deck name,
  // +/- on another row), yanking the viewport back to this row.
  const flashedRowRef = useRef<HTMLLIElement | null>(null)
  useEffect(() => {
    if (flash === null || flash.board !== board) return
    flashedRowRef.current?.scrollIntoView({ block: 'nearest' })
  }, [flash, board])

  if (entries.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
        {readOnly
          ? `No ${board} cards were submitted.`
          : board === 'maindeck'
            ? 'No cards yet. Type a card name above to start your list.'
            : 'No sideboard cards yet. Cards you add on this tab land here.'}
      </div>
    )
  }

  return (
    <ul className="grid gap-1.5">
      {entries.map((entry) => {
        const key = entry.name.toLowerCase()
        const flashed =
          flash !== null && flash.board === board && flash.key === key
        return (
          <DeckRow
            // The nonce in the key remounts the flashed row so the animation
            // replays when the same card is added again back to back.
            key={flashed ? `${key}:${flash.nonce}` : key}
            ref={flashed ? flashedRowRef : undefined}
            board={board}
            entry={entry}
            flashed={flashed}
            readOnly={readOnly}
            tooManyToMove={otherCount + entry.quantity > MAX_QUANTITY}
            {...actions}
          />
        )
      })}
    </ul>
  )
}

const DeckRow = memo(function DeckRow({
  ref,
  board,
  entry,
  flashed,
  readOnly,
  tooManyToMove,
  onQuantity,
  onRemove,
  onMove,
}: RowActions & {
  ref?: Ref<HTMLLIElement>
  board: BoardId
  entry: DraftEntry
  flashed: boolean
  readOnly: boolean
  tooManyToMove: boolean
}) {
  return (
    <li
      ref={ref}
      className={cn(
        'flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5',
        flashed && 'deck-row-added',
      )}
    >
      {readOnly ? (
        <span className="w-7 shrink-0 text-right text-sm text-muted-foreground tabular-nums">
          {entry.quantity}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate text-sm">{entry.name}</span>
      {readOnly ? null : (
        <>
          <div className="flex shrink-0 items-center">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove one ${entry.name}`}
              disabled={entry.quantity <= 1}
              onClick={() => onQuantity(board, entry.name, entry.quantity - 1)}
            >
              <Minus aria-hidden="true" />
            </Button>
            <span className="w-7 text-center text-sm font-medium tabular-nums">
              {entry.quantity}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Add one ${entry.name}`}
              disabled={entry.quantity >= MAX_QUANTITY}
              onClick={() => onQuantity(board, entry.name, entry.quantity + 1)}
            >
              <Plus aria-hidden="true" />
            </Button>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`More actions for ${entry.name}`}
              >
                <EllipsisVertical aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onSelect={() => {
                  if (tooManyToMove)
                    toast.error('Too many cards on the destination board.')
                  else onMove(board, entry.name)
                }}
              >
                <ArrowRightLeft aria-hidden="true" />
                Move to {otherBoard(board)}
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => onRemove(board, entry.name)}
              >
                <Trash2 aria-hidden="true" />
                Remove
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </li>
  )
})
