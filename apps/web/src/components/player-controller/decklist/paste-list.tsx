import { useCardCatalog } from '@paper-pairings/core/card-catalog'
import { constructedFormats } from '@paper-pairings/shared/decklist-coverage'
import { useDeferredValue, useId, useMemo, useState } from 'react'
import {
  checkDecklist,
  issueText,
} from '@paper-pairings/shared/decklist-legality'
import { boardCardCount, parseDecklist } from '@paper-pairings/shared/decklist'
import type { ConstructedFormat } from '@paper-pairings/shared/decklist-coverage'
import type { Boards } from '@paper-pairings/shared/decklist'
import { useDeckClock } from '@/hooks/use-client-clock'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'

export function PasteList({
  text,
  editorCatalog,
  change,
  replace,
  disabled,
  hasCards,
}: {
  text: string
  editorCatalog?: ReturnType<typeof useCardCatalog>
  change: (text: string | null) => void
  replace?: (boards: Boards) => void
  disabled: boolean
  hasCards: boolean
}) {
  const id = useId()
  const freeCatalog = useCardCatalog(!replace)
  const catalog = replace ? (editorCatalog ?? null) : freeCatalog
  const [format, setFormat] = useState<ConstructedFormat>('standard')
  // Let the typed letter show first. Reading and checking the list follows
  // when the keyboard is idle.
  const shown = useDeferredValue(text)
  const cards = catalog?.cards
  const preview = useMemo(() => parseDecklist(shown, cards), [shown, cards])
  const errors = preview.errors
  const now = useDeckClock({ enabled: !replace })
  const checks = !replace && !errors.length && !!shown.trim()
  const check = useMemo(
    () =>
      checks
        ? checkDecklist(
            preview,
            { format, enforceDecklistLegality: false },
            0,
            now,
            catalog,
          )
        : null,
    [checks, preview, format, now, catalog],
  )
  return (
    <section className="grid min-w-0 gap-3 rounded-lg border p-3 text-sm">
      {!replace && (
        <Field>
          <FieldLabel htmlFor={id + '-format'}>Format</FieldLabel>
          <select
            id={id + '-format'}
            className="rounded-md border p-2 capitalize"
            value={format}
            onChange={(event) =>
              setFormat(event.target.value as ConstructedFormat)
            }
          >
            {constructedFormats.map((name) => (
              <option key={name} value={name}>
                {name[0].toUpperCase() + name.slice(1)}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor={id}>Paste list</FieldLabel>
        <p className="text-muted-foreground">
          One card per line, like 4 Island (FDN) 123. Start the sideboard with
          “Sideboard”. Blank lines don’t switch boards. For a Companion, put
          “Companion” above one copy. Include it in any sideboard quantity for
          that card.
        </p>
        <Textarea
          id={id}
          aria-invalid={errors.length > 0}
          aria-describedby={errors.length ? id + '-first-error' : undefined}
          className="max-h-48 font-mono"
          value={text}
          autoComplete="off"
          spellCheck={false}
          onPaste={(event) => {
            const input = event.currentTarget
            if (
              input.selectionStart === 0 &&
              input.selectionEnd === input.value.length
            ) {
              const paste = event.clipboardData.getData('text/plain')
              if (paste) {
                event.preventDefault()
                change(paste)
              }
            }
          }}
          onChange={(event) => change(event.target.value)}
        />
      </Field>
      <div aria-live="polite" className="max-h-60 overflow-auto wrap-anywhere">
        {errors.length ? (
          <ul className="text-red-11">
            {errors.slice(0, 50).map((error, index) => (
              <li
                key={error.line}
                id={index === 0 ? id + '-first-error' : undefined}
              >
                Line {error.line} · {error.message}
              </li>
            ))}
            {errors.length > 50 ? (
              <li>{errors.length - 50} more errors. Fix these lines first.</li>
            ) : null}
          </ul>
        ) : null}
        {(['maindeck', 'sideboard'] as const).map((board) => (
          <div key={board}>
            <p className="mt-1 font-medium capitalize">
              {board} · {boardCardCount(preview[board])}
            </p>
            {preview[board].map((entry) => (
              <p key={entry.name}>
                {entry.quantity} {entry.name}
                {board === 'sideboard' && entry.name === preview.companion
                  ? ' · 1 declared Companion'
                  : null}
              </p>
            ))}
          </div>
        ))}
      </div>
      {check ? (
        <div role="status" className="wrap-anywhere">
          <span className="capitalize">{format}</span> · {check.status}
          {check.issues.map((issue, i) => (
            <p key={i}>{issueText(issue)}</p>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {replace ? (
          <Button
            type="button"
            disabled={
              disabled ||
              !!errors.length ||
              !(preview.maindeck.length + preview.sideboard.length)
            }
            onClick={() => {
              // The preview can trail the text by a moment. Use what was typed.
              const latest =
                shown === text ? preview : parseDecklist(text, cards)
              if (
                latest.errors.length ||
                !(latest.maindeck.length + latest.sideboard.length)
              )
                return
              if (
                !hasCards ||
                window.confirm(
                  'Replace both boards in your draft? This will discard the current cards.',
                )
              ) {
                replace({
                  maindeck: latest.maindeck,
                  sideboard: latest.sideboard,
                  companion: latest.companion,
                })
              }
            }}
          >
            Replace draft
          </Button>
        ) : null}
        <Button type="button" variant="outline" onClick={() => change(null)}>
          Cancel
        </Button>
      </div>
    </section>
  )
}

// Anyone can check a list locally, including before registering for a paid
// event. No tournament data, player subscription or save action here.
export function LocalDeckPreview() {
  const [text, setText] = useState<string | null>(null)
  return (
    <div className="mt-4 grid gap-2">
      {text === null ? (
        <Button variant="outline" onClick={() => setText('')}>
          Check a decklist for free
        </Button>
      ) : (
        <>
          <p className="text-sm">
            This preview stays on this device. It will not submit a list.
          </p>
          <PasteList
            text={text}
            change={setText}
            disabled={false}
            hasCards={false}
          />
        </>
      )}
    </div>
  )
}
