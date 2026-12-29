// Deployment and credential guards shared by the Maestro runner (run.mjs)
// and its CI entry point (ci.mjs). No dependencies: CI checks its
// configuration with this before installing anything.
import { existsSync, readFileSync } from "node:fs";

export function readEnvFile(file) {
  if (!existsSync(file)) {
    return {};
  }
  const values = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) {
      values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
  return values;
}

// A variable name that reads as a credential: SECRET, TOKEN, PASSWORD or
// CREDENTIAL anywhere in it; KEY as its last segment or a segment of its own
// (DEPLOY_KEY, APIKEY, AWS_ACCESS_KEY_ID — not KEYBOARD); PAT or AUTH as
// its last segment (GH_PAT, NPM_CONFIG__AUTH). Maestro and xcrun get the
// parent's environment without these, and the Convex CLI without all but its
// own CONVEX_* ones (convexCliEnv below), so a CLERK_SECRET_KEY or deploy key
// exported in the shell stays in this process (scrubbedEnv). A credential
// whose variable name says nothing of it — a connection URL with the
// password inside — is not caught: keep such variables out of the shell
// that runs this.
export const CREDENTIAL_NAME =
  /SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|KEY$|(^|_)KEY_|(^|_)(PAT|AUTH)$/i;

// This process's environment minus every variable `drop` names.
export function scrubbedEnv(drop) {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !drop(name)),
  );
}

// For children that need no credential and no Convex setting.
export function publicEnv() {
  return scrubbedEnv(
    (name) => CREDENTIAL_NAME.test(name) || name.startsWith("CONVEX_"),
  );
}

// The Convex CLI's environment, pinned to `deployment` (`dev:<name>`). Each
// variable the CLI reads as a deployment selector ahead of CONVEX_DEPLOYMENT
// (a deploy key under either name, Vercel OIDC exchange inputs or a
// self-hosted URL and admin key) is set to empty. Convex 1.52 loads
// .env.local and .env before it can exchange a Vercel token for a deploy
// key. Empty values block dotenv from restoring those inputs and count as
// absent selectors (cli/lib/deploymentSelection.js).
//
// By default the CLI signs in with the developer's own login. `deployKey`
// replaces that login where there is none, in CI. It must be this dev
// deployment's own key: a production, preview or project key, or another
// deployment's, is refused. An access-token override would take precedence
// over the key, so it is cleared.
export function convexCliEnv(deployment, deployKey) {
  if (deployKey && !deployKey.startsWith(`${deployment}|`)) {
    throw new Error(
      `E2E_CONVEX_DEPLOY_KEY must be a deploy key for ${deployment}.`,
    );
  }
  return {
    // The CLI keeps its own CONVEX_* variables (an access-token override,
    // say), minus the selectors; nothing else that reads as a credential.
    ...scrubbedEnv(
      (name) => CREDENTIAL_NAME.test(name) && !name.startsWith("CONVEX_"),
    ),
    CONVEX_DEPLOYMENT: deployment,
    CONVEX_DEPLOY_KEY: deployKey ?? "",
    CONVEX_DEPLOYMENT_TOKEN: "",
    CONVEX_DEPLOY_CONFIG: "",
    VERCEL_OIDC_TOKEN: "",
    CONVEX_SELF_HOSTED_URL: "",
    CONVEX_SELF_HOSTED_ADMIN_KEY: "",
    ...(deployKey ? { CONVEX_OVERRIDE_ACCESS_TOKEN: "" } : {}),
  };
}

// A Clerk development instance issues from *.clerk.accounts.dev; a
// production one from the app's own domain.
export function isClerkDevelopmentIssuer(issuer) {
  try {
    const url = new URL(issuer.includes("://") ? issuer : `https://${issuer}`);
    return url.hostname.endsWith(".clerk.accounts.dev");
  } catch {
    return false;
  }
}
