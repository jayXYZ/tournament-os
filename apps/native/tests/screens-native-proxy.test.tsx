import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { describe, expect, it } from "vitest";

// react-native-screens 4.26.2 installed its Fabric screen removal listener
// from two threads at once on Android: ScreensModule.initialize() on the JS
// thread and onHostResume() on the UI thread. The unsynchronized shared_ptr
// could register a dangling delegate, and the debug client then crashed with
// SIGSEGV in MountingCoordinator::pullTransaction. The fix ships upstream in
// 4.29.0 (#4413) and is patched into 4.26.2 by
// patches/react-native-screens.patch, with an extra guard for late installs.
const require = createRequire(import.meta.url);
const screensRoot = path.dirname(
  require.resolve("react-native-screens/package.json"),
);
const nativeProxy = readFileSync(
  path.join(screensRoot, "android/src/main/cpp/NativeProxy.cpp"),
  "utf8",
);

function functionBody(source: string, signature: string) {
  const start = source.indexOf(signature);
  expect(start, `${signature} not found`).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let index = source.indexOf("{", start); index < source.length; ) {
    const char = source[index];
    if (char === "{") depth += 1;
    if (char === "}") depth -= 1;
    index += 1;
    if (depth === 0) return source.slice(start, index);
  }
  throw new Error(`${signature} has no closing brace`);
}

describe("react-native-screens Android NativeProxy", () => {
  const install = functionBody(
    nativeProxy,
    "void NativeProxy::nativeAddMutationsListener(",
  );
  const lock = "lock_guard<std::mutex> lock(installMutex_)";

  it("installs the screen removal listener under a lock", () => {
    expect(install).toContain(lock);
    expect(install).not.toMatch(/screenRemovalListener_\s*=/);
  });

  it("rejects late installs under the same lock as invalidation", () => {
    const invalidate = functionBody(
      nativeProxy,
      "void NativeProxy::invalidateNative(",
    );
    expect(invalidate).toContain(lock);
    expect(invalidate.indexOf("javaPart_ = nullptr")).toBeGreaterThan(
      invalidate.indexOf(lock),
    );
    const guard = install.search(/if\s*\(!javaPart_\)\s*\{\s*return;\s*\}/);
    expect(guard).toBeGreaterThan(install.indexOf(lock));
    expect(install.indexOf("removalListener()->setListener")).toBeGreaterThan(
      guard,
    );
  });

  it("registers one process-lifetime listener with each coordinator", () => {
    expect(nativeProxy).toMatch(
      /static const std::shared_ptr<RNSScreenRemovalListener> instance\s*=/,
    );
    const register = functionBody(
      nativeProxy,
      "void NativeProxy::addMountingCoordinatorIfNeeded(",
    );
    expect(register).toContain(
      "setMountingOverrideDelegate(removalListener())",
    );
  });
});
