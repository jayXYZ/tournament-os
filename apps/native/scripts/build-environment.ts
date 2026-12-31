// Reject settings that would compile but leave the app unable to start or
// sign in. `app.config.ts` runs this on the EAS worker, before compiling.
// `metro.config.js` runs it for an over-the-air update, because `eas update`
// also evaluates the app config before it has fetched the EAS variables.
export function validateBuildEnvironment() {
  if (/^(1|true)$/i.test(process.env.EXPO_NO_CLIENT_ENV_VARS ?? ""))
    throw Error("Unset EXPO_NO_CLIENT_ENV_VARS so the app gets its settings");
  const url = process.env.EXPO_PUBLIC_CONVEX_URL;
  if (!url || !url.startsWith("https://") || URL.parse(url)?.origin !== url)
    throw Error(
      "Set EXPO_PUBLIC_CONVEX_URL to the deployed HTTPS origin without a trailing slash",
    );
  // A publishable key is its Clerk hostname and a "$", base64 encoded.
  const key = /^pk_(?:test|live)_([A-Za-z0-9+/=]+)$/.exec(
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "",
  );
  let host = "";
  try {
    // Clerk decodes with `atob` too. `Buffer` would accept trailing junk.
    host = atob(key?.[1] ?? "");
  } catch {}
  if (!/^[^$\s]+\.[^$\s]+\$$/.test(host))
    throw Error(
      "Set EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY to a valid key in the EAS environment",
    );
  // eas.json sets this. In a build it wins over a value set in EAS, but in an
  // update it loses, which would change the runtime version.
  if (process.env.EXPO_PUBLIC_PUSH_ENVIRONMENT !== "production")
    throw Error("Leave EXPO_PUBLIC_PUSH_ENVIRONMENT to eas.json, not EAS");
  // Only the worker sets EAS_BUILD_PROJECT_ID. An update uses the linked
  // project, so any override is a conflict.
  const override = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  if (override && override !== process.env.EAS_BUILD_PROJECT_ID)
    throw Error(
      "EXPO_PUBLIC_EAS_PROJECT_ID conflicts with the selected EAS project",
    );
}
