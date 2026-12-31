// @vitest-environment node
import { getConfig } from "expo/config";
import { expect, test } from "vitest";

test("Expo declares only the native targets in both static and resolved config", () => {
  const { rootConfig, exp, pkg } = getConfig(process.cwd());
  expect(rootConfig.expo.platforms).toEqual(["ios", "android"]);
  expect(exp.platforms).toEqual(rootConfig.expo.platforms);
  expect(exp.web).toBeUndefined();
  expect(pkg.scripts).not.toHaveProperty("web");
});
