<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`packages/backend/convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

That file, the agent skills under `.agents/skills/` and `.claude/skills/`, and
`skills-lock.json` are tracked in git so worktrees and fresh clones get them.
Refresh them with
`pnpm --filter @paper-pairings/backend exec convex ai-files install` and commit
the result.
npm/npx/yarn/bun are denied in this repo; always use pnpm.

<!-- convex-ai-end -->

## Which documentation to use

- Check the relevant implementation and tests for current behavior. Use
  [CONTEXT.md](CONTEXT.md) for competitive rules and vocabulary. If they
  disagree, flag the discrepancy before changing behavior.
- Use [TODO.md](TODO.md) for priorities and merge status. Check
  [delivery records](docs/delivery-status.md) for verification on a specific
  build and environment. A merge alone says nothing about deployment.
- The [README](README.md#reference) links to operating guides and runbooks. ADRs explain
  decisions. The [refactor records](docs/refactors/README.md) describe
  implemented conventions.
- Plans are proposals. Archived checks and dated audits describe earlier
  revisions. Verify any assumptions against the checkout before using them.
- Update affected rules and operating instructions with the change. Keep
  historical results tied to the revision that was tested.

## Development

- Run `pnpm check` for dependency, format, type, lint and test checks.
  Run `pnpm --filter @paper-pairings/backend test` for backend tests alone.
- Put backend domain logic in `packages/backend/convex/model/` with thin
  public function adapters beside it. Seed backend `*.convex.spec.ts` tests
  through `specHelpers.ts`.

## Pull request sizing

Scope PRs before writing code, not after a branch is finished:

- **One concern per PR.** Split unrelated fixes or subsystems into separate PRs.
  If the PR summary needs a table of independent fixes, the scope is too wide.
- **Limit workspace spread.** Keep `packages/backend`, `apps/web`, and
  `apps/native` in separate PRs unless a schema or API change forces them to
  land together.
- **Split check.** If a branch crosses roughly 800 changed production lines or
  20 production files, split it before calling council. If a single schema or
  contract change forces a larger diff, state why and give reviewers a short map
  separating high-risk files from mechanical caller and test updates.

## Before opening a pull request

Orchestrators must complete a review with the `council` skill before opening
a PR, even when the user doesn't explicitly request one. Unless the user
specifies otherwise, use **Opus, Astra, and Neon**, each with **high**
reasoning effort. If a required reviewer is unavailable, report the blocker and keep the PR unopened.

These rules override `council`'s default loop:

- **Small-PR fast path.** Skip council for docs-only PRs and single-file config
  or CI edits with no runtime logic. For isolated single-file production fixes
  under 50 lines outside schema, auth, payments, and competitive rules, use one
  high-effort reviewer from that lineup instead of three.
- **Zero-blocker stop rule.** Stop once a round reports zero blocking findings,
  meaning no bugs, regressions, security issues, or broken invariants. You may
  apply minor nits afterward without running another round, and note those edits
  in the PR description.
- **Post-review conflict merges.** If merging `main` after council requires
  nontrivial conflict resolution in production code, run a targeted review with
  the council on the merge diff before merging.

Include each round's scores in the PR description.

## Project status: pre-production

This app is **pre-production** — there is no real/production data to protect. The
Convex database can be wiped and reseeded at any time, so you do **not** need to
preserve backward compatibility with existing documents when making changes:

- Skip data migrations and backfills for schema changes; just change the schema.
- New required fields don't need to handle pre-existing rows that lack them.
- Prefer the simplest correct design over one that keeps old data valid.

If a change would otherwise require migrating existing data, note that the DB
should be reset instead.
