# Convex backend

Read `_generated/ai/guidelines.md` and `node_modules/convex/docs/what-to-use-when.md`
at the workspace root before touching this directory, then open the other
version-matched guides under `node_modules/convex/docs/` as needed.
`aiFiles.enabled` is `false` in `packages/backend/convex.json`, so `convex dev`
does not generate `packages/backend/AGENTS.md` or `CLAUDE.md`, and the tracked
guidelines, skills, and `skills-lock.json` stay under git control.

Layout:

- `model/` — the internal layer. All domain logic and multi-table writes live
  here as plain functions over `ctx`; public functions call into it. Deep
  modules (`progression.ts`, `pairing.ts`, `standings.ts`, `nextStep.ts`,
  `matchResults.ts`, `cutoffs.ts`, …) should be reused, not broken up.
- `tournaments/`, `payments/`, `stripe/`, plus top-level files
  (`organizations.ts`, `users.ts`, …) — the public function surface: thin
  auth + validation adapters over `model/`.
- `validators.ts` — shared value unions (statuses, result kinds, the audit
  event validator). Domain vocabulary is defined once here; `CONTEXT.md` at
  the repo root is the prose glossary it mirrors.
- `schema.ts` — the whole database schema.
- `*.convex.spec.ts` — the test suite (vitest + convex-test), seeded through
  `specHelpers.ts`. Run with `pnpm --filter @paper-pairings/backend test`.

The CLI runs through the workspace: `pnpm dev:backend` from the repo root, or
`pnpm --filter @paper-pairings/backend exec convex <cmd>` (npm/npx are denied
in this repo).
