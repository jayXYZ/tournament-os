import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import ScanScreen from "@/app/(tabs)/(home)/scan";
import { BootingProvider } from "@/lib/booting";

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  request: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  settings: vi.fn(),
  show: vi.fn(),
  focused: vi.fn(),
  camera: vi.fn(),
}));
vi.mock("expo-camera", () => ({
  Camera: {
    getCameraPermissionsAsync: mocks.check,
    requestCameraPermissionsAsync: mocks.request,
  },
  CameraView: ({ onMountError }: { onMountError: () => void }) => {
    mocks.camera();
    return <button onClick={onMountError}>Fail camera</button>;
  },
}));
vi.mock("expo-haptics", () => ({}));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("expo-router", () => ({
  useIsFocused: mocks.focused,
  useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
  useRouter: () => ({
    push: mocks.push,
    canGoBack: () => false,
    replace: mocks.replace,
  }),
}));
vi.mock("react-native", async (original) => ({
  ...(await original<typeof import("react-native")>()),
  Linking: { openSettings: mocks.settings },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 28, left: 0, right: 0 }),
}));
vi.mock("@/components/toast", () => ({
  Toast: () => null,
  useToast: () => ({ show: mocks.show }),
}));
let root: Root;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.focused.mockReturnValue(true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const render = () => act(async () => root.render(<ScanScreen />));
async function tap(label: string) {
  const target = [
    ...document.querySelectorAll<HTMLElement>("button,[role=button]"),
  ].find((el) => (el.getAttribute("aria-label") ?? el.textContent) === label);
  if (!target)
    throw new Error("Missing " + label + " in " + document.body.textContent);
  await act(async () => target.click());
}

test("camera checks, prompts and mount errors leave manual entry usable", async () => {
  mocks.check
    .mockRejectedValueOnce(new Error("private diagnostic"))
    .mockResolvedValueOnce({ granted: false, canAskAgain: true })
    .mockResolvedValue({ granted: true });
  mocks.request.mockRejectedValue(new Error("private diagnostic"));
  await render();
  expect(document.body.textContent).toContain("The camera couldn’t start");
  await tap("Retry camera");
  await tap("Allow camera");
  expect(document.body.textContent).not.toContain("private diagnostic");
  await tap("Retry camera");
  expect(mocks.request).toHaveBeenCalledOnce();
  await tap("Fail camera");
  expect(document.body.textContent).not.toContain("Fail camera");
  await tap("Type a code instead");
  await tap("Continue");
  expect(mocks.push).not.toHaveBeenCalled();
  const input = document.querySelector<HTMLInputElement>(
    'input[aria-label="Event code"]',
  )!;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "abc123");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await tap("Continue");
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith({
    pathname: "/join/[code]",
    params: { code: "ABC123" },
  });
});

test("a late permission grant cannot replace a newer denial and a failed Settings link can be closed", async () => {
  const pending = Promise.withResolvers<{ granted: boolean }>();
  mocks.check
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue({ granted: false, canAskAgain: false });
  mocks.settings.mockRejectedValue(new Error("private diagnostic"));
  await render();
  mocks.focused.mockReturnValue(false);
  await render();
  mocks.focused.mockReturnValue(true);
  await render();
  await act(async () => pending.resolve({ granted: true }));
  expect(document.body.textContent).not.toContain("Fail camera");
  await tap("Open Settings");
  expect(mocks.show).toHaveBeenCalledWith(
    "Couldn’t open Settings. Type the code instead.",
    "destructive",
  );
  await tap("Close");
  expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/");
});

test("a camera render failure releases the torch and a retry remounts only the camera", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.check.mockResolvedValue({ granted: true });
    mocks.camera.mockImplementation(() => {
      throw new Error("private diagnostic");
    });
    await render();
    expect(document.body.textContent).not.toContain("private diagnostic");
    expect(
      document.querySelector('[aria-label="Turn on flashlight"]'),
    ).toBeNull();
    await tap("Type a code instead");
    mocks.camera.mockReturnValue(null);
    await tap("Retry camera");
    expect(document.body.textContent).toContain("Fail camera");
    expect(document.querySelector('[aria-label="Event code"]')).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
  } finally {
    quiet.mockRestore();
  }
});

test("manual entry can return to scanning after a camera failure without submitting", async () => {
  mocks.check
    .mockRejectedValueOnce(new Error("camera"))
    .mockResolvedValue({ granted: true });
  await render();
  await tap("Type a code instead");
  await tap("Scan instead");
  expect(document.querySelector('[aria-label="Event code"]')).toBeNull();
  await tap("Retry camera");
  expect(document.body.textContent).toContain("Fail camera");
  expect(mocks.push).not.toHaveBeenCalled();
});

test("the camera waits for the boot screen to go", async () => {
  mocks.check.mockResolvedValue({ granted: true });
  const show = (booting: boolean) =>
    act(async () =>
      root.render(
        <BootingProvider value={booting}>
          <ScanScreen />
        </BootingProvider>,
      ),
    );
  await show(true);
  expect(mocks.camera).not.toHaveBeenCalled();
  await show(false);
  expect(mocks.camera).toHaveBeenCalled();
});
