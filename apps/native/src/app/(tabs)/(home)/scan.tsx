import {
  initialScanState,
  rearmScan,
  restartScanWindow,
  scanIntake,
} from "@paper-pairings/shared/scan-intake";
import type { ScanInput } from "@paper-pairings/shared/scan-intake";
import { Camera, CameraView } from "expo-camera";
import type {
  BarcodeScanningResult,
  BarcodeSettings,
  PermissionResponse,
} from "expo-camera";
import * as Haptics from "expo-haptics";
import { useFocusEffect, useIsFocused, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ActivityIndicator,
  AppState,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RetryBoundary } from "@/components/player/controls";
import { Button } from "@/components/button";
import { Toast, useToast } from "@/components/toast";
import { palette } from "@/lib/palette";

// /scan: the player's QR scanner, presented full screen over home
// (_layout.tsx). A Join QR (CONTEXT.md "Join QR") opens the join screen for
// its code; any other QR code gets a toast and is never opened, so a poster
// pointing somewhere else can't send anyone there. The camera and "Type a
// code instead" go through one intake (@paper-pairings/shared/scan-intake),
// so typing a code on a simulator exercises the decision a scan makes on a
// phone.

const NOT_OURS = "Not a Paper Pairings code";

// Module-level so CameraView never sees a new settings object on render.
const QR_ONLY: BarcodeSettings = { barcodeTypes: ["qr"] };

// The camera runs only while the app is in front. "inactive" counts as away
// too: iOS reports it while a system sheet (the camera prompt, Control
// Center, the app switcher) covers the app.
function subscribeToAppState(onChange: () => void) {
  const subscription = AppState.addEventListener("change", onChange);
  return () => subscription.remove();
}
const appIsActive = () =>
  AppState.currentState !== "background" &&
  AppState.currentState !== "inactive";

export default function ScanScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { toast, show, dismiss } = useToast();
  const [permission, setPermission] = useState<
    PermissionResponse | "failed" | null
  >(null);

  // The scan lock and repeat window (scan-intake.ts). The state lives in a
  // ref because the camera reports a code on every frame it is in view;
  // `locked` mirrors the lock so the camera stops reporting at all
  // (onBarcodeScanned is left unset) while it holds.
  const scan = useRef(initialScanState);
  const [locked, setLocked] = useState(false);

  // Backing out of the screen a code opened lands here again: re-arm. The
  // camera mounts on this same render and starts a moment later, so
  // onCameraReady restarts the repeat window again (restartScanWindow).
  useFocusEffect(
    useCallback(() => {
      scan.current = rearmScan(scan.current, Date.now());
      setLocked(false);
    }, []),
  );

  // Pushing the join screen leaves this screen mounted underneath, and a
  // mounted CameraView keeps the camera session (and the torch) running, so
  // the camera is rendered only while this screen is focused and the app is
  // in front, as Expo's camera docs require.
  const focused = useIsFocused();
  const appActive = useSyncExternalStore(subscribeToAppState, appIsActive);
  const active = focused && appActive;
  const cameraLive =
    active && permission !== "failed" && permission?.granted === true;

  // Own the initial check too. The permission hook's automatic read has
  // no rejection handler. Ignore a late reply after leaving the scanner.
  if (!active && permission !== null) setPermission(null);
  const attempt = useRef(0);
  const checkCamera = useCallback((request: boolean) => {
    const id = ++attempt.current;
    const check = request
      ? Camera.requestCameraPermissionsAsync()
      : Camera.getCameraPermissionsAsync();
    void check.then(
      (result) => {
        if (id === attempt.current) setPermission(result);
      },
      () => {
        if (id === attempt.current) setPermission("failed");
      },
    );
  }, []);
  useEffect(() => {
    if (active) checkCamera(false);
    else attempt.current++;
  }, [active, checkCamera]);

  function retryCamera(request: boolean) {
    setPermission(null);
    checkCamera(request);
  }

  // The torch goes off whenever the camera does, on blur or in the
  // background, rather than coming back on with it.
  const [torchOn, setTorchOn] = useState(false);
  if (torchOn && !cameraLive) {
    setTorchOn(false);
  }
  const intake = useCallback(
    (input: ScanInput) => {
      const { state, outcome } = scanIntake(scan.current, input, Date.now());
      scan.current = state;
      if (outcome.kind === "ignored") {
        return false;
      }
      if (outcome.kind === "notOurs") {
        show(NOT_OURS, "destructive");
        return false;
      }
      setLocked(true);
      if (input.source === "camera") {
        Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => {});
      }
      router.push({
        pathname: "/join/[code]",
        params: { code: outcome.link.code },
      });
      return true;
    },
    [router, show],
  );

  const onBarcodeScanned = useCallback(
    ({ data }: BarcodeScanningResult) => {
      intake({ source: "camera", text: data });
    },
    [intake],
  );

  const close = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/");
    }
  };

  return (
    <View
      style={[
        styles.screen,
        { paddingLeft: insets.left, paddingRight: insets.right },
      ]}
    >
      {cameraLive ? (
        <RetryBoundary hideFallback onFailure={() => setPermission("failed")}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={QR_ONLY}
            onBarcodeScanned={locked ? undefined : onBarcodeScanned}
            enableTorch={torchOn}
            onCameraReady={() => {
              scan.current = restartScanWindow(scan.current, Date.now());
            }}
            onMountError={() => setPermission("failed")}
          />
        </RetryBoundary>
      ) : null}

      <ScrollView
        style={{ flex: 1, marginTop: insets.top + 64 }}
        contentContainerStyle={styles.body}
      >
        {permission === "failed" ? (
          <View style={styles.prompt}>
            <Text accessibilityRole="alert" style={styles.promptTitle}>
              The camera couldn’t start. Type the code instead.
            </Text>
            <Button label="Retry camera" onPress={() => retryCamera(false)} />
          </View>
        ) : permission === null ? (
          <ActivityIndicator
            accessibilityLabel="Checking camera access"
            color={palette.mutedForeground}
          />
        ) : permission.granted ? (
          <Viewfinder />
        ) : (
          <PermissionPrompt
            permission={permission}
            onRequest={() => retryCamera(true)}
            onSettings={() =>
              void Linking.openSettings().catch(() =>
                show(
                  "Couldn’t open Settings. Type the code instead.",
                  "destructive",
                ),
              )
            }
          />
        )}
      </ScrollView>

      <View
        style={[
          styles.topBar,
          {
            paddingTop: insets.top + 8,
            left: insets.left,
            right: insets.right,
          },
        ]}
      >
        <IconButton
          label="Close"
          ios="xmark"
          android="close"
          fallback="Close"
          onPress={close}
        />
        {cameraLive ? (
          <IconButton
            label={torchOn ? "Turn off flashlight" : "Turn on flashlight"}
            ios={torchOn ? "flashlight.on.fill" : "flashlight.off.fill"}
            android={torchOn ? "flashlight_on" : "flashlight_off"}
            fallback={torchOn ? "Light off" : "Light"}
            selected={torchOn}
            onPress={() => setTorchOn((on) => !on)}
          />
        ) : null}
      </View>

      {/* "padding" on Android too: the app draws edge to edge, so the
          window is not resized for the keyboard (adjustResize) and the
          typed-code field would sit under it. The field keeps TypedCode's
          bottom-inset padding above the keyboard as well (inset + 16
          rather than 16). Taking the inset back out with
          keyboardVerticalOffset={-insets.bottom} was tried while Maestro's
          typed-code flow was failing for an unrelated reason (its tap on
          the field landed on the rising keyboard) and has not been
          retested since that flow was fixed, so the wider gap stays for
          now. */}
      <KeyboardAvoidingView behavior="padding">
        <TypedCode
          bottomInset={insets.bottom}
          onSubmit={(text) => intake({ source: "typed", text })}
        />
      </KeyboardAvoidingView>

      <View
        pointerEvents="box-none"
        style={[styles.toastArea, { top: insets.top + 56 }]}
      >
        <Toast toast={toast} onDismiss={dismiss} />
      </View>
    </View>
  );
}

function Viewfinder() {
  return (
    <View style={styles.viewfinderArea}>
      <View style={styles.viewfinder}>
        <View style={[styles.corner, styles.topLeft]} />
        <View style={[styles.corner, styles.topRight]} />
        <View style={[styles.corner, styles.bottomLeft]} />
        <View style={[styles.corner, styles.bottomRight]} />
      </View>
      <Text style={styles.caption}>
        Point the camera at the event’s QR code
      </Text>
    </View>
  );
}

// Before the system prompt, say what the camera is for; once the player has
// said no (and the system won't ask again), only Settings can turn it on.
function PermissionPrompt({
  permission,
  onRequest,
  onSettings,
}: {
  permission: PermissionResponse;
  onRequest: () => void;
  onSettings: () => void;
}) {
  const blocked = !permission.canAskAgain;
  return (
    <View style={styles.prompt}>
      <Text style={styles.promptTitle}>
        {blocked ? "Camera access is off" : "Scan an event’s QR code"}
      </Text>
      <Text style={styles.promptBody}>
        {blocked
          ? "To scan QR codes, turn on camera access for Paper Pairings in Settings."
          : "Paper Pairings uses the camera to read tournament QR codes."}
      </Text>
      <Button
        label={blocked ? "Open Settings" : "Allow camera"}
        onPress={blocked ? onSettings : onRequest}
        style={styles.promptButton}
      />
    </View>
  );
}

// "Type a code instead": the code off a poster, a dashed invite code, or a
// pasted join link. The text goes through the same intake as a scan, and
// the server's normalizer has the last word on the code.
function TypedCode({
  bottomInset,
  onSubmit,
}: {
  bottomInset: number;
  onSubmit: (text: string) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");

  const submit = () => {
    if (text.trim() === "") {
      return;
    }
    // A code that opened is cleared, so backing out shows an empty field;
    // one that didn't stays for the player to fix.
    if (onSubmit(text)) {
      setText("");
    }
  };

  if (!open) {
    return (
      <View style={[styles.panel, { paddingBottom: bottomInset + 16 }]}>
        <Button
          label="Type a code instead"
          variant="outline"
          onPress={() => setOpen(true)}
        />
      </View>
    );
  }
  return (
    <View style={[styles.panel, { paddingBottom: bottomInset + 16 }]}>
      <TextInput
        testID="scan-code-input"
        accessibilityLabel="Event code"
        style={styles.input}
        value={text}
        onChangeText={setText}
        onSubmitEditing={submit}
        placeholder="Event code"
        placeholderTextColor={palette.mutedForeground}
        autoFocus
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        spellCheck={false}
        returnKeyType="go"
      />
      <Button label="Continue" disabled={!text.trim()} onPress={submit} />
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setOpen(false);
          setText("");
        }}
        style={({ pressed }) => [styles.textButton, pressed && styles.pressed]}
      >
        <Text style={styles.textButtonLabel}>Scan instead</Text>
      </Pressable>
    </View>
  );
}

function IconButton({
  label,
  ios,
  android,
  fallback,
  selected = false,
  onPress,
}: {
  label: string;
  ios: "xmark" | "flashlight.on.fill" | "flashlight.off.fill";
  android: "close" | "flashlight_on" | "flashlight_off";
  fallback: string;
  selected?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        selected && styles.iconButtonSelected,
        pressed && styles.pressed,
      ]}
    >
      <SymbolView
        name={{ ios, android }}
        size={20}
        tintColor={selected ? palette.primaryForeground : palette.foreground}
        fallback={<Text style={styles.iconFallback}>{fallback}</Text>}
      />
    </Pressable>
  );
}

const CORNER = 28;
const CORNER_WIDTH = 4;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: palette.background },
  body: {
    flexGrow: 1,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  topBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 16,
  },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  iconButtonSelected: { backgroundColor: palette.primary },
  iconFallback: { color: palette.foreground, fontSize: 12, fontWeight: "600" },
  pressed: { opacity: 0.8 },
  viewfinderArea: { alignItems: "center", gap: 24 },
  viewfinder: { width: 248, height: 248 },
  corner: {
    position: "absolute",
    width: CORNER,
    height: CORNER,
    borderColor: palette.foreground,
  },
  topLeft: {
    top: 0,
    left: 0,
    borderTopWidth: CORNER_WIDTH,
    borderLeftWidth: CORNER_WIDTH,
    borderTopLeftRadius: 12,
  },
  topRight: {
    top: 0,
    right: 0,
    borderTopWidth: CORNER_WIDTH,
    borderRightWidth: CORNER_WIDTH,
    borderTopRightRadius: 12,
  },
  bottomLeft: {
    bottom: 0,
    left: 0,
    borderBottomWidth: CORNER_WIDTH,
    borderLeftWidth: CORNER_WIDTH,
    borderBottomLeftRadius: 12,
  },
  bottomRight: {
    bottom: 0,
    right: 0,
    borderBottomWidth: CORNER_WIDTH,
    borderRightWidth: CORNER_WIDTH,
    borderBottomRightRadius: 12,
  },
  caption: {
    color: palette.foreground,
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
    textShadowColor: "rgba(0, 0, 0, 0.6)",
    textShadowRadius: 6,
  },
  prompt: { alignSelf: "stretch", gap: 12 },
  promptTitle: { color: palette.foreground, fontSize: 22, fontWeight: "700" },
  promptBody: { color: palette.mutedForeground, fontSize: 15 },
  promptButton: { marginTop: 8 },
  panel: {
    gap: 12,
    paddingTop: 16,
    paddingHorizontal: 20,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  input: {
    color: palette.foreground,
    fontSize: 18,
    letterSpacing: 2,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.card,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  textButton: { alignSelf: "center", paddingVertical: 6 },
  textButtonLabel: { color: palette.mutedForeground, fontSize: 15 },
  toastArea: { position: "absolute", left: 0, right: 0, bottom: 0 },
});
