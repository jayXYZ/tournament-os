import type { FunctionReturnType } from "convex/server";
import { usePlayerConnection } from "@/lib/player-connection";
import { useLivePlayerWrite } from "@paper-pairings/core/player-writes";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { useQuery } from "convex/react";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import type {
  Doc,
  Id,
} from "@paper-pairings/backend/convex/_generated/dataModel";
import { Action, RetryBoundary, ui } from "./player/controls";

type Answers = Doc<"registrationAnswers">["answers"];

export function RegistrationInputs({
  fields,
  answers,
  change,
  busy,
}: {
  fields: NonNullable<Doc<"tournaments">["registrationFields"]>;
  answers?: Answers;
  change: (answers: Answers) => void;
  busy: boolean;
}) {
  return (
    <View style={ui.card}>
      <Text style={ui.text}>Event registration details</Text>
      <Text style={ui.muted}>
        For entry checks only. Leave out birthdates and documents. Private
        unless you choose to share with organization owners after registration.
        Delete anytime. Answers expire at event close or within a year, with
        earlier cleanup for overdue events.
      </Text>
      {fields.publisher !== "off" && (
        <>
          <Text style={ui.text}>Publisher ID ({fields.publisher})</Text>
          <TextInput
            accessibilityLabel="Publisher ID"
            style={ui.input}
            editable={!busy}
            autoCorrect={false}
            autoCapitalize="none"
            autoComplete="off"
            maxLength={32}
            value={answers?.publisherId ?? ""}
            onChangeText={(value) =>
              change({ ...answers, publisherId: value || undefined })
            }
          />
          <Text style={ui.muted}>3–32 letters, digits or hyphens</Text>
        </>
      )}
      {fields.eligibility !== "off" && (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: !!answers?.eligible, disabled: busy }}
          disabled={busy}
          style={ui.button}
          onPress={() =>
            change({
              ...answers,
              eligible: answers?.eligible ? undefined : true,
            })
          }
        >
          <Text style={ui.text}>
            {answers?.eligible ? "☑" : "☐"} I meet this event’s published
            eligibility rules ({fields.eligibility})
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const privacy = api.tournaments.registrationFields;

export function RegistrationPrivacy({
  registrationId,
}: {
  registrationId: Id<"tournamentRegistrations">;
}) {
  // A private read can fail independently of the seat or pairing. Retrying
  // remounts only the reader, with answers and confirmations closed.
  return (
    <RetryBoundary
      key={registrationId}
      fallback={(retry) => (
        <View style={ui.stack}>
          <Text accessibilityRole="alert" style={ui.error}>
            Couldn’t load your saved answers.
          </Text>
          <Action label="Check saved answers" onPress={retry} />
        </View>
      )}
    >
      <SavedAnswers registrationId={registrationId} />
    </RetryBoundary>
  );
}

function SavedAnswers({
  registrationId,
}: {
  registrationId: Id<"tournamentRegistrations">;
}) {
  const record = useQuery(privacy.mine, { registrationId });
  if (record === undefined)
    return (
      <Text accessibilityLiveRegion="polite" style={ui.muted}>
        Checking for saved answers…
      </Text>
    );
  return record ? (
    <PrivacyDecision
      key={record.answerId}
      registrationId={registrationId}
      record={record}
    />
  ) : null;
}

function PrivacyDecision({
  registrationId,
  record,
}: {
  registrationId: Id<"tournamentRegistrations">;
  record: NonNullable<FunctionReturnType<typeof privacy.mine>>;
}) {
  const { subject } = usePlayerConnection();
  const write = useLivePlayerWrite(subject);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const { answers, answerId, revision, shared } = record;
  const token = answerId + ":" + revision;
  async function apply(decision: "share" | "withdraw" | "delete") {
    setBusy(true);
    setError(false);
    setConfirm(undefined);
    try {
      await write(privacy.decide, {
        registrationId,
        answerId,
        revision,
        decision,
      });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={ui.stack}>
      <Action
        label={open ? "Hide registration details" : "My registration details"}
        onPress={() => {
          setOpen(!open);
          setConfirm(undefined);
        }}
      />
      {open && (
        <View style={ui.card}>
          <Text style={ui.text}>
            {shared ? "Shared with organization owners" : "Private"}
          </Text>
          {answers.publisherId && (
            <Text style={ui.text}>Publisher ID · {answers.publisherId}</Text>
          )}
          {answers.eligible && (
            <Text style={ui.text}>Eligibility confirmed</Text>
          )}
          <Text style={ui.muted}>
            Only active organization owners can review shared answers for this
            event. No publisher receives them.
          </Text>
          <Action
            label={shared ? "Stop sharing" : "Share with organization owners"}
            disabled={busy}
            onPress={() => void apply(shared ? "withdraw" : "share")}
          />
          {confirm === token ? (
            <>
              <Text style={ui.muted}>
                This permanently deletes your answers and ends sharing. Your
                entry and payment stay unchanged.
              </Text>
              <Action
                label="Confirm deletion"
                danger
                disabled={busy}
                onPress={() => void apply("delete")}
              />
              <Action label="Cancel" onPress={() => setConfirm(undefined)} />
            </>
          ) : (
            <Action
              label="Delete answers"
              danger
              disabled={busy}
              onPress={() => setConfirm(token)}
            />
          )}
          {error && (
            <Text accessibilityRole="alert" style={ui.error}>
              Could not update details. Check your registration and try again.
            </Text>
          )}
        </View>
      )}
    </View>
  );
}
