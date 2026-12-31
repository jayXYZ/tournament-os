import { expect, test } from "vitest";
import { installMutationGuard } from "../plugins/with-convex-mutations";

const template =
  "override fun onCreate() {\n    super.onCreate()\n    loadReactNative(this)\n  }";
const deployment = "https://event.convex.cloud";
test("Android prebuild scopes the one-shot body to the exact Convex mutation URL", () => {
  const source = installMutationGuard(template, deployment);
  expect(source).toContain('request.method == "POST"');
  expect(source).toContain('request.header("Convex-Client") != null');
  expect(source).toContain(
    'request.url.toString() == "https://event.convex.cloud/api/mutation"',
  );
  expect(source).toContain("override fun isOneShot() = true");
  expect(source).toContain("chain.proceed(request)");
  expect(source).not.toContain("retryOnConnectionFailure");
  expect(source).not.toContain("OkHttpClientProvider");
  expect(source.indexOf("setCustomClientBuilder")).toBeLessThan(
    source.indexOf("loadReactNative"),
  );
  expect(installMutationGuard(source, deployment)).toBe(source);
  expect(() =>
    installMutationGuard(source, "https://other.convex.cloud"),
  ).toThrow(/clean prebuild/);
});
test("prebuild refuses a missing deployment, unsafe interpolation or unexpected template", () => {
  for (const invalid of [
    undefined,
    "https://a.invalid/path",
    deployment + "/",
    "https://u@a.invalid",
    "https://$host.invalid",
    "file:///data",
  ]) {
    expect(() => installMutationGuard(template, invalid)).toThrow();
  }
  expect(() => installMutationGuard("", deployment)).toThrow(/onCreate/);
  expect(() =>
    installMutationGuard(template + "setCustomClientBuilder {}", deployment),
  ).toThrow(/builder/);
});
