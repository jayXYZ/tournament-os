import type { PlayerNamesForm } from "@paper-pairings/core";
import {
  REAL_NAME_MAX_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_RULE,
  realName,
} from "@paper-pairings/shared/player-name";
import { Pressable, Text, TextInput, View } from "react-native";
import type { TextInputProps } from "react-native";
import { usePlayerConnection } from "@/lib/player-connection";
import { palette } from "@/lib/palette";
import { Action, ui } from "./player/controls";

// The fields shared by account setup and the Player name setting.
export function PlayerNamesFields({
  form: { draft, errors, failure, busy, change, submit },
  submitLabel,
}: {
  form: PlayerNamesForm;
  submitLabel: string;
}) {
  const { live } = usePlayerConnection();
  const text = (
    field: "username" | "firstName" | "lastName",
    label: string,
    props: TextInputProps,
    hint?: string,
  ) => (
    <View style={{ gap: 6 }}>
      <Text style={ui.text}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={hint}
        style={[
          ui.input,
          errors[field] ? { borderColor: palette.destructive } : null,
        ]}
        editable={!busy}
        autoCorrect={false}
        value={draft[field]}
        onChangeText={(value) => change({ [field]: value })}
        {...props}
      />
      {errors[field] ? (
        <Text accessibilityRole="alert" style={ui.error}>
          {errors[field]}
        </Text>
      ) : hint ? (
        <Text style={ui.muted}>{hint}</Text>
      ) : null}
    </View>
  );
  const choices = [
    ["username", "Username", draft.username.trim()],
    ["realName", "Real name", realName(draft)],
  ] as const;

  return (
    <>
      {text(
        "username",
        "Username",
        {
          autoCapitalize: "none",
          autoComplete: "username-new",
          textContentType: "username",
          maxLength: USERNAME_MAX_LENGTH,
        },
        USERNAME_RULE,
      )}
      {text("firstName", "First name", {
        autoCapitalize: "words",
        autoComplete: "given-name",
        textContentType: "givenName",
        maxLength: REAL_NAME_MAX_LENGTH,
      })}
      {text("lastName", "Last name", {
        autoCapitalize: "words",
        autoComplete: "family-name",
        textContentType: "familyName",
        maxLength: REAL_NAME_MAX_LENGTH,
      })}
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="List me on pairings by"
        style={ui.stack}
      >
        <Text style={ui.text}>List me on pairings by</Text>
        {choices.map(([value, label, preview]) => {
          const checked = draft.listedAs === value;
          return (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityLabel={preview ? `${label}, ${preview}` : label}
              accessibilityState={{ checked, disabled: busy }}
              disabled={busy}
              onPress={() => change({ listedAs: value })}
              style={[
                ui.button,
                {
                  borderWidth: 2,
                  borderColor: checked ? palette.primary : palette.secondary,
                },
              ]}
            >
              <Text style={ui.text}>
                {checked ? "◉" : "○"} {label}
              </Text>
              {!!preview && <Text style={ui.muted}>{preview}</Text>}
            </Pressable>
          );
        })}
        {errors.listedAs && (
          <Text accessibilityRole="alert" style={ui.error}>
            {errors.listedAs}
          </Text>
        )}
        <Text style={ui.muted}>
          Used on pairings, standings and your profile. Organizers of your
          events can always see your real name.
        </Text>
      </View>
      {failure && (
        <Text accessibilityRole="alert" style={ui.error}>
          {failure}
        </Text>
      )}
      {!live && <Text style={ui.muted}>Reconnect to save.</Text>}
      <Action
        primary
        label={busy ? "Saving…" : submitLabel}
        disabled={busy || !live}
        onPress={() => void submit()}
      />
    </>
  );
}
