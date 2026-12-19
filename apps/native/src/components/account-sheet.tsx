import type { ReactNode } from "react";
import { Modal, ScrollView, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { palette } from "@/lib/palette";
import { Action, RetryBoundary, ui } from "./player/controls";

export function AccountSheet({
  children,
  close,
}: {
  children: ReactNode;
  close: () => void;
}) {
  return (
    <Modal
      visible
      presentationStyle="pageSheet"
      animationType="slide"
      onRequestClose={close}
    >
      <RetryBoundary
        fallback={(retry) => (
          <SafeAreaView
            style={[ui.fill, { backgroundColor: palette.background }]}
          >
            <ScrollView contentContainerStyle={ui.content}>
              <Text accessibilityRole="alert" style={ui.text}>
                Couldn’t open your account. Check your connection and try again.
              </Text>
              <Action label="Retry" onPress={retry} primary />
              <Action label="Close" onPress={close} />
            </ScrollView>
          </SafeAreaView>
        )}
      >
        {children}
      </RetryBoundary>
    </Modal>
  );
}
