import { BackToTournaments } from "@/components/event-recovery";
import { MountedRead } from "@/lib/mounted-read";
import { usePlayerConnection } from "@/lib/player-connection";
import { formatEventDate } from "@/lib/format";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import { useQuery } from "convex/react";
import { reviewAfter } from "@paper-pairings/shared/decklist-coverage";
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import {
  CLIENT_CLOCK_RESOLUTION_MS,
  addCard,
  beginDeckEntry,
  deckRows,
  editCard,
  reviewBoard,
  useMyDecklist,
  usePreviousDecklists,
  useCardCatalog,
  useSubmitMyDecklist,
  type Board,
  type DeckEntry,
  type PlayerDeck,
} from "@paper-pairings/core";
import {
  MAX_CARD_NAME_LENGTH,
  MAX_DECK_NAME_LENGTH,
} from "@paper-pairings/shared/decklist-limits";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  Keyboard,
  Platform,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";

import { parseDecklist, boardCardCount } from "@paper-pairings/shared/decklist";
import { issueText } from "@paper-pairings/shared/decklist-legality";
import { nativePreview } from "@/lib/card-preview";
import { nativeDecklistActions } from "@/lib/decklist";
import { useClientClock } from "@/lib/client-clock";
import { tabClearance } from "@/lib/tab-spacing";
import { palette } from "@/lib/palette";
import { Action, RetryBoundary, ui } from "./controls";

type Seat = {
  sharing: string | undefined;
  tournamentId: Id<"tournaments">;
  registrationId: Id<"tournamentRegistrations">;
};
type Editor = {
  draft: DeckEntry;
  reviewing?: number;
  paste?: string;
  saving?: "pending" | "submitted";
  error?: { message: string; policyKey?: string };
};
type Update = (editor: Editor | null) => void;
const boards = ["maindeck", "sideboard"] as const;
const labels = { maindeck: "Maindeck", sideboard: "Sideboard" };

export function Deck(props: Seat & { collects: boolean }) {
  // A failing query can remount the content on retry. The draft belongs
  // to the registration above that boundary and survives the retry.
  const [editor, setEditor] = useState<Editor | null>(null);
  const submit = useSubmitMyDecklist(props.registrationId);
  async function save(
    draft: DeckEntry,
    actions: ReturnType<typeof nativeDecklistActions>,
  ) {
    if (editor?.saving) return;
    Keyboard.dismiss();
    const attempt: Editor = { draft, saving: "pending" };
    setEditor((active) => (active?.saving ? active : attempt));
    const result = await actions.submit();
    setEditor((current) => {
      if (current !== attempt) return current;
      return result.ok
        ? { draft, saving: "submitted" }
        : {
            draft,
            error: {
              message: result.message,
              policyKey: result.refusal ? actions.policyKey : undefined,
            },
          };
    });
  }
  return (
    <RetryBoundary
      scrollable
      message="Couldn’t load your decklist. Check the saved version before submitting."
    >
      <DeckContent
        {...props}
        editor={editor}
        update={setEditor}
        save={save}
        submit={submit}
      />
    </RetryBoundary>
  );
}

// Android draws edge to edge. The stack already reserves the floating
// bar height and the safe area covers the system navigation buttons.
// The IME height excludes those buttons and replaces the floating bar.
function useDeckKeyboardInset() {
  const [height, setHeight] = useState(() =>
    Platform.OS === "android" ? (Keyboard.metrics()?.height ?? 0) : 0,
  );
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const show = Keyboard.addListener("keyboardDidShow", (e) =>
      setHeight(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height ? Math.max(0, height - tabClearance + 8) : 0;
}

type DeckContentProps = Seat & {
  collects: boolean;
  editor: Editor | null;
  update: Update;
  save: (
    draft: DeckEntry,
    actions: ReturnType<typeof nativeDecklistActions>,
  ) => void;
  submit: ReturnType<typeof useSubmitMyDecklist>;
};

// Deadlines fall on minute boundaries. Catalog publication and expiry can
// land between ticks. Use the same boundary for the saved read and preview
// without advancing the deadline or resubscribing on every edit.
function useDeckClock() {
  const minute = useClientClock();
  const release = useQuery(api.cardCatalog.latest, {})?.updatedAt;
  const boundary =
    release === undefined
      ? undefined
      : [release, release + reviewAfter].find(
          (at) => at > minute && at < minute + CLIENT_CLOCK_RESOLUTION_MS,
        );
  const subscribe = useCallback(
    (refresh: () => void) => {
      if (boundary === undefined) return () => {};
      const remaining = boundary - Date.now();
      if (remaining <= 0) return () => {};
      const timer = setTimeout(refresh, remaining + 1);
      return () => clearTimeout(timer);
    },
    [boundary],
  );
  return useSyncExternalStore(subscribe, () =>
    boundary !== undefined && Date.now() >= boundary ? boundary : minute,
  );
}

function DeckContent(props: DeckContentProps) {
  const { live } = usePlayerConnection();
  const now = useDeckClock();
  const saved = useMyDecklist(props.tournamentId, now);
  return (
    <MountedRead
      value={saved}
      pending={!live && !!props.editor && saved === undefined}
    >
      {(read) => <DeckBody {...props} now={now} saved={read} />}
    </MountedRead>
  );
}

function DeckBody({
  now,
  saved,
  tournamentId,
  registrationId,
  collects,
  sharing,
  save,
  submit,
  editor,
  update,
}: DeckContentProps & { now: number; saved: PlayerDeck | null | undefined }) {
  const { live } = usePlayerConnection();
  const keyboardInset = useDeckKeyboardInset();
  const { fontScale } = useWindowDimensions();
  if (!live && !saved) return null;
  if (saved === undefined)
    return (
      <Text accessibilityLiveRegion="polite" style={[ui.content, ui.muted]}>
        Loading decklist…
      </Text>
    );
  if (!saved || saved.registrationId !== registrationId) {
    return (
      <ScrollView contentContainerStyle={ui.content}>
        <Text accessibilityRole="alert" style={ui.text}>
          Decklist access is unavailable. Check your registration with the
          organizer.
        </Text>
        <BackToTournaments />
      </ScrollView>
    );
  }
  const open =
    collects &&
    saved.submissionOpen &&
    (saved.deadline === undefined || now < saved.deadline);
  const editing =
    editor &&
    !(
      editor.saving === "submitted" &&
      saved.revision !== editor.draft.expectedRevision
    );
  if (!live && !editing) return null;
  return (
    <ScrollView
      // iOS can reuse stale line heights after a Dynamic Type change.
      // Refresh the layout while the draft stays in Deck.
      key={Platform.OS === "ios" ? fontScale : undefined}
      style={{ marginBottom: keyboardInset }}
      automaticallyAdjustKeyboardInsets
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={ui.content}
    >
      {!live && editor ? (
        <>
          <Text accessibilityRole="header" style={ui.title}>
            Local draft
          </Text>
          <Text style={ui.text}>
            {editor.saving
              ? "Check the saved version after reconnecting."
              : "Changes stay on this screen. Reconnect to check the deadline and submit."}
          </Text>
        </>
      ) : (
        <>
          <Text accessibilityRole="header" style={ui.title}>
            {editing
              ? "Your draft"
              : saved.decklist
                ? "Saved decklist"
                : "Decklist"}
          </Text>
          {sharing && (
            <Text style={ui.muted} accessibilityLiveRegion="polite">
              {sharing}
            </Text>
          )}
          <Text style={ui.text}>
            {!collects
              ? "This event no longer collects decklists."
              : open
                ? "Submissions open"
                : "Submissions closed"}
          </Text>
          {collects && (
            <Text style={ui.muted}>
              {saved.deadline === undefined
                ? "Deadline is the start of play."
                : "Deadline · " +
                  formatEventDate(saved.deadline, saved.timeZone)}
            </Text>
          )}
          {saved.exception && (
            <Text style={ui.text}>
              {saved.exception === "paper"
                ? "Paper decklist on file"
                : "Guest exception"}{" "}
              · No submission needed
            </Text>
          )}
        </>
      )}
      {editing ? (
        <EditDeck
          {...{ tournamentId, now, saved, editor, update, open, save, submit }}
        />
      ) : (
        <>
          <SavedDeck saved={saved} />
          {open && <PreviousDecklists saved={saved} update={update} />}
          {open && (
            <Action
              primary
              label={saved.decklist ? "Edit decklist" : "Build decklist"}
              onPress={() => update({ draft: beginDeckEntry(saved) })}
            />
          )}
        </>
      )}
    </ScrollView>
  );
}

// Only offer reuse before entering the editor. Starting over from an
// unsaved draft requires the editor's existing explicit discard flow.
function PreviousDecklists({
  saved,
  update,
}: {
  saved: PlayerDeck;
  update: Update;
}) {
  const [open, setOpen] = useState(false);
  return open ? (
    <View style={ui.card}>
      <RetryBoundary message="Couldn’t load previous decklists.">
        <DecklistPicker saved={saved} update={update} />
      </RetryBoundary>
      <Action label="Cancel" onPress={() => setOpen(false)} />
    </View>
  ) : (
    <Action label="Use a previous decklist" onPress={() => setOpen(true)} />
  );
}

function DecklistPicker({
  saved,
  update,
}: {
  saved: PlayerDeck;
  update: Update;
}) {
  const { choices, selected, source, status, loadMore, select } =
    usePreviousDecklists(saved.registrationId);
  return (
    <>
      <Text accessibilityRole="header" style={ui.title}>
        Your previous decklists
      </Text>
      {selected ? (
        <>
          <Text style={ui.text}>{selected.label}</Text>
          {source ? (
            <>
              {source.corrected && (
                <Text style={ui.text}>Includes staff corrections.</Text>
              )}
              <Text style={ui.muted}>
                The copy stays private until you submit it.
                {saved.decklist &&
                  " Submitting it will replace your list on file."}
              </Text>
              <Action
                label="Copy to draft"
                onPress={() => update({ draft: beginDeckEntry(saved, source) })}
              />
            </>
          ) : (
            <Text style={ui.muted}>
              {source === null
                ? "This decklist is unavailable."
                : "Loading decklist…"}
            </Text>
          )}
          <Action label="Choose another" onPress={() => select(null)} />
        </>
      ) : (
        <>
          {choices.map((choice) => (
            <Action
              key={choice.id}
              label={choice.label}
              onPress={() => select(choice.id)}
            />
          ))}
          {status === "Exhausted" && !choices.length && (
            <Text style={ui.muted}>No previous submissions.</Text>
          )}
          {status === "CanLoadMore" ? (
            <Action label="Load more" onPress={loadMore} />
          ) : (
            status !== "Exhausted" && (
              <Text style={ui.muted}>Loading decklists…</Text>
            )
          )}
        </>
      )}
    </>
  );
}

function SavedDeck({ saved }: { saved: PlayerDeck }) {
  const list = saved.decklist;
  if (!list) return <Text style={ui.muted}>No decklist submitted yet.</Text>;
  return (
    <>
      {saved.check && saved.check.status !== "legal" && (
        <View style={ui.stack}>
          <Text style={ui.text}>
            {saved.check.status === "illegal"
              ? "Currently illegal. Your submission is still on file for staff review."
              : "Saved for staff review."}
          </Text>
          {saved.check.issues.map((item, index) => (
            <Text key={index} style={ui.muted}>
              {issueText(item)}
            </Text>
          ))}
        </View>
      )}
      {list.corrected && (
        <Text style={ui.text}>Staff corrected this list.</Text>
      )}
      {list.deckName && <Text style={ui.title}>{list.deckName}</Text>}
      {boards.map((board) => (
        <View key={board} style={ui.card}>
          <Text accessibilityRole="header" style={ui.text}>
            {labels[board]} ·{" "}
            {list[board].reduce((count, card) => count + card.quantity, 0)}
          </Text>
          {list[board].map((card) => (
            <Text key={card.name} style={ui.muted}>
              {card.quantity} × {card.name}
              {board === "sideboard" && card.name === list.companion
                ? " · 1 declared Companion"
                : null}
            </Text>
          ))}
        </View>
      ))}
    </>
  );
}

function EditDeck({
  tournamentId,
  now,
  submit,
  saved,
  editor,
  update,
  open,
  save,
}: {
  tournamentId: Seat["tournamentId"];
  now: number;
  save: (
    draft: DeckEntry,
    actions: ReturnType<typeof nativeDecklistActions>,
  ) => void;
  submit: ReturnType<typeof useSubmitMyDecklist>;
  saved: PlayerDeck;
  editor: Editor;
  update: Update;
  open: boolean;
}) {
  const { live } = usePlayerConnection();
  const catalog = useCardCatalog(true, nativePreview);
  const { draft, error } = editor;
  const [discarding, setDiscarding] = useState(false);
  const busy = !!editor.saving;
  const changed = live && draft.expectedRevision !== saved.revision;
  const main = reviewBoard(draft.maindeck);
  const side = reviewBoard(draft.sideboard);
  const issue =
    !main || !side
      ? "Enter a card name and a positive whole quantity for every row."
      : !main.total
        ? "Add at least one maindeck card."
        : null;

  if (live && editor.reviewing === saved.revision)
    return (
      <>
        <Text accessibilityRole="header" style={ui.title}>
          Current saved version
        </Text>
        <SavedDeck saved={saved} />
        <Action
          primary
          label="Return to draft"
          onPress={() => update({ draft, error })}
        />
        {changed && open && (
          <Action
            label="Keep my draft to replace this version"
            onPress={() => {
              update({ draft: { ...draft, expectedRevision: saved.revision } });
            }}
          />
        )}
        {discarding ? (
          <>
            <Text style={ui.text}>Discard all unsaved changes?</Text>
            <Action
              label="Keep editing"
              onPress={() => {
                setDiscarding(false);
                update({ draft, error });
              }}
            />
            <Action
              danger
              label="Confirm discard"
              onPress={() => update(null)}
            />
          </>
        ) : (
          <Action
            danger
            label="Discard draft"
            onPress={() => setDiscarding(true)}
          />
        )}
      </>
    );

  if (editor.paste !== undefined) {
    const text = editor.paste;
    const parsed = parseDecklist(text, catalog?.cards);
    return (
      <View style={ui.card}>
        <Text style={ui.text}>
          Paste one quantity and name per line. Use Deck and Sideboard headings.
          Under Companion, list one copy included in the sideboard total.
        </Text>
        <TextInput
          accessibilityLabel="Paste list"
          multiline
          style={[ui.input, { minHeight: 120, maxHeight: 240 }]}
          autoCorrect={false}
          editable={open}
          value={text}
          onChangeText={(paste) => update({ ...editor, paste })}
        />
        {parsed.errors.slice(0, 50).map((item) => (
          <Text key={item.line} style={ui.error}>
            Line {item.line} · {item.message}
          </Text>
        ))}
        <Text style={ui.text}>
          Maindeck {boardCardCount(parsed.maindeck)} · Sideboard{" "}
          {boardCardCount(parsed.sideboard)}
        </Text>
        {parsed.companion && (
          <Text style={ui.text}>Declared Companion · {parsed.companion}</Text>
        )}
        <Text style={ui.muted}>
          Replacing the draft discards both current boards. Review the new cards
          before submitting.
        </Text>
        <Action
          label="Replace draft"
          disabled={!open || !!parsed.errors.length || !parsed.maindeck.length}
          onPress={() =>
            update({ draft: { ...draft, ...deckRows(parsed, text) } })
          }
        />
        <Action label="Cancel paste" onPress={() => update({ draft, error })} />
      </View>
    );
  }

  const actions =
    main?.total && side
      ? nativeDecklistActions(
          submit,
          {
            tournamentId,
            expectedRegistrationId: saved.registrationId,
            expectedRevision: draft.expectedRevision,
            deckName: draft.deckName.trim() || undefined,
            maindeck: main.cards,
            sideboard: side.cards,
            companion: draft.sideboard
              .find((row) => row.id === draft.companionId)
              ?.name.trim(),
            rawText: draft.rawText,
          },
          saved,
          now,
          catalog,
        )
      : null;

  function change(next: DeckEntry) {
    update({ draft: next });
  }
  return (
    <>
      <Text style={ui.muted}>
        This draft stays here while you switch tabs. Leaving the event clears
        it.
      </Text>
      {changed && (
        <Text accessibilityRole="alert" style={ui.text}>
          The saved version changed. Review it before replacing it.
        </Text>
      )}
      {live && (
        <Action
          disabled={busy}
          label="Review saved version"
          onPress={() => {
            Keyboard.dismiss();
            setDiscarding(false);
            update({ draft, error, reviewing: saved.revision });
          }}
        />
      )}
      <Text style={ui.text}>Deck name (optional)</Text>
      <TextInput
        accessibilityLabel="Deck name"
        maxLength={MAX_DECK_NAME_LENGTH}
        style={ui.input}
        editable={open && !busy}
        value={draft.deckName}
        onChangeText={(deckName) => change({ ...draft, deckName })}
      />
      {open && (
        <Action
          label="Paste list"
          disabled={busy}
          onPress={() => update({ ...editor, paste: "" })}
        />
      )}
      {boards.map((board) => (
        <BoardEditor
          key={board}
          board={board}
          draft={draft}
          change={change}
          editable={open && !busy}
        />
      ))}
      <View style={ui.card}>
        <Text style={ui.text}>
          Maindeck {main?.total ?? "—"} · Sideboard {side?.total ?? "—"}
        </Text>
        {issue && <Text style={ui.muted}>{issue}</Text>}
        {actions && actions.preview.status !== "legal" && (
          <View style={ui.stack}>
            <Text style={ui.text}>
              {!live
                ? "Local preview using the last known rules."
                : saved.enforceDecklistLegality &&
                    actions.preview.status === "illegal"
                  ? "Correct these violations before submitting."
                  : "You can submit this list for staff review."}
            </Text>
            {actions.preview.issues.map((item, index) => (
              <Text key={index} style={ui.muted}>
                {issueText(item)}
              </Text>
            ))}
          </View>
        )}
        {live &&
          error &&
          (!error.policyKey || error.policyKey === actions?.policyKey) && (
            <Text accessibilityRole="alert" style={ui.error}>
              {error.message}
            </Text>
          )}
        {changed && (
          <Action
            disabled={busy}
            label="Review latest version"
            onPress={() => {
              setDiscarding(false);
              update({ draft, error, reviewing: saved.revision });
            }}
          />
        )}
        {live && (
          <Action
            primary
            disabled={!open || busy || changed || !!issue}
            label={
              busy
                ? "Saving…"
                : saved.decklist
                  ? "Resubmit decklist"
                  : "Submit decklist"
            }
            onPress={() => {
              if (actions) void save(draft, actions);
            }}
          />
        )}
      </View>
    </>
  );
}

function BoardEditor({
  board,
  draft,
  change,
  editable,
}: {
  board: Board;
  draft: DeckEntry;
  change: (draft: DeckEntry) => void;
  editable: boolean;
}) {
  const label = labels[board];
  return (
    <View style={ui.card}>
      <Text accessibilityRole="header" style={ui.title}>
        {label}
      </Text>
      {draft[board].map((row, index) => {
        const prefix = label + " card " + (index + 1);
        return (
          <View key={row.id} style={ui.stack}>
            <TextInput
              accessibilityLabel={prefix + " name"}
              editable={editable}
              style={ui.input}
              maxLength={MAX_CARD_NAME_LENGTH}
              autoCorrect={false}
              placeholder="Card name"
              placeholderTextColor={palette.mutedForeground}
              value={row.name}
              onChangeText={(name) =>
                change(editCard(draft, board, row, { name }))
              }
            />
            {board === "sideboard" && !!row.name.trim() && (
              <Action
                label={
                  draft.companionId === row.id
                    ? "Clear Companion"
                    : "Declare as Companion"
                }
                accessibilityLabel={
                  draft.companionId === row.id
                    ? "Clear Companion"
                    : "Declare " + row.name + " as Companion"
                }
                disabled={!editable}
                onPress={() =>
                  change({
                    ...draft,
                    rawText: undefined,
                    companionId:
                      draft.companionId === row.id ? undefined : row.id,
                  })
                }
              />
            )}
            <View style={ui.row}>
              <Text style={ui.muted}>Copies</Text>
              <TextInput
                accessibilityLabel={prefix + " quantity"}
                editable={editable}
                keyboardType="number-pad"
                selectTextOnFocus
                style={[ui.input, { minWidth: 64 }]}
                value={row.quantity}
                onChangeText={(quantity) =>
                  change(editCard(draft, board, row, { quantity }))
                }
              />
              <Action
                label="Remove"
                disabled={!editable}
                accessibilityLabel={"Remove " + prefix}
                onPress={() => change(editCard(draft, board, row, null))}
              />
            </View>
          </View>
        );
      })}
      {editable && (
        <Action
          label={"Add " + label.toLowerCase() + " card"}
          onPress={() => change(addCard(draft, board))}
        />
      )}
    </View>
  );
}
