// Reject settings that would compile but leave the app unable to start or
// sign in. `app.config.ts` runs this on the EAS worker, before compiling.
// `metro.config.js` runs it for an over-the-air update, because `eas update`
// also evaluates the app config before it has fetched the EAS variables.
export function validateBuildEnvironment() {
  const url = process.env.EXPO_PUBLIC_CONVEX_URL;
  if (!url || !url.startsWith("https://") || URL.parse(url)?.origin !== url)
    throw Error(
      "Set EXPO_PUBLIC_CONVEX_URL to the deployed HTTPS origin without a trailing slash",
    );
  // A publishable key is its Clerk hostname and a "$", base64 encoded.
  const key = /^pk_(?:test|live)_([A-Za-z0-9+/=]+)$/.exec(
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "",
  );
  if (
    !key ||
    !/^[^$\s]+\.[^$\s]+\$$/.test(Buffer.from(key[1], "base64").toString())
  )
    throw Error(
      "Set EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY to a valid key in the EAS environment",
    );
  if (
    process.env.EXPO_PUBLIC_EAS_PROJECT_ID &&
    process.env.EAS_BUILD_PROJECT_ID &&
    process.env.EXPO_PUBLIC_EAS_PROJECT_ID !== process.env.EAS_BUILD_PROJECT_ID
  )
    throw Error(
      "EXPO_PUBLIC_EAS_PROJECT_ID conflicts with the selected EAS project",
    );
}
