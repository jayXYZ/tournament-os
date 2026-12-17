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

## Before opening a pull request

Orchestrators must complete a review with the `council` skill before opening
any PR, even when the user doesn't explicitly request a review. Unless the
user specifies otherwise, use **Astra, Fable, and Opus**, each with **high**
reasoning effort. This lineup overrides the skill's three-provider rule.

If a reviewer is unavailable, report the blocker and keep the PR unopened.
After applying fixes, request a fresh review as the skill directs. Include
each round's scores in the PR description.

## Project status: pre-production

This app is **pre-production** — there is no real/production data to protect. The
Convex database can be wiped and reseeded at any time, so you do **not** need to
preserve backward compatibility with existing documents when making changes:

- Skip data migrations and backfills for schema changes; just change the schema.
- New required fields don't need to handle pre-existing rows that lack them.
- Prefer the simplest correct design over one that keeps old data valid.

If a change would otherwise require migrating existing data, note that the DB
should be reset instead.
