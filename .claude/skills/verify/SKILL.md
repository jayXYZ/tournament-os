---
name: verify
description: How to drive the tournament-os web app end-to-end for verification — headless sign-in past Google-only Clerk auth, seeding a test tournament, and advancing rounds.
---

# Verifying tournament-os in the running app

## Handles

- Dev server: `vite dev` from `apps/web/` (usually already running on http://localhost:3000; check `lsof -iTCP:3000`). Convex backend is a cloud dev deployment — no local process needed for frontend-only changes.
- Browser: Playwright chromium installed in a scratchpad dir (`npm i playwright && npx playwright install chromium`), persist auth via `context.storageState({ path })`.

## Auth (the tricky part)

The app's Clerk sign-in is **Google OAuth only** — you cannot sign in through the UI headlessly. Instead mint a sign-in ticket with the Backend API using `CLERK_SECRET_KEY` from `apps/web/.env.local`:

1. `POST https://api.clerk.com/v1/users` `{ email_address: ["x@example.com"], skip_password_requirement: true }` (or look up an existing one via `GET /v1/users?email_address=...`).
2. `POST /v1/sign_in_tokens` `{ user_id }`.
3. In the app page: `await window.Clerk.client.signIn.create({ strategy: 'ticket', ticket })` then `await window.Clerk.setActive({ session: res.createdSessionId })` (wait for `window.Clerk?.loaded` first).
4. A new account then gets the "Choose your player name" dialog, which blocks every page. Fill in the username, first name and last name, pick how to be listed, and press Continue (`finishAccountSetup` in `apps/web/e2e/clerk-ticket.ts` does this).

A fresh user can self-serve everything: create an organization from the breadcrumb "Select organization" menu → "Create organization". It starts unreviewed and can publish only private events. To publish openly, invite staff or connect Stripe, run `pnpm --filter @paper-pairings/backend exec convex run devSeed:approveOrganization '{"organizationId":"…"}'`.

## Building a tournament with rounds

1. In Admin, choose "Create new tournament". Pick a structure, then switch to "Advanced" (it keeps the structure's settings). Enter the name, start date and capacity. Check "Mark as test event". Use "Rounds and playoffs" to change rounds or add phases.
2. Manager → Registrations → gear ("Registration settings") → "Generate Test Users" fills to capacity with dummy players (test events only).
3. Click the progression button to review and confirm each step, or hold it for about 1.3 seconds. Choose "Generate & publish pairings" or, for manual publication, "Generate pairings" followed by "Publish pairings". In "Pairings settings", choose "Simulate Match Results". Use "End round & post standings" or "End round" if standings require review. Repeat until "Complete tournament".

## Gotchas

- Only the first Swiss phase is ever advanced by the backend; later phases stay `upcoming`.
- Pre-production: dev DB is wipe-anytime, so leftover test orgs/tournaments are acceptable; note them in the report.
