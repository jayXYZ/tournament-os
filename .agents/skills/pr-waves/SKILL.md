---
name: pr-waves
description: Break a batch of tasks into scoped PRs, map file and contract conflicts, group work into parallel and sequential waves, and delegate execution. Use when splitting an audit, roadmap, or multi-task request into separate PRs.
---

# PR waves

Turn a multi-task request or audit into small, conflict-aware PRs grouped into
waves, then delegate one wave at a time so parallel agents stop colliding on
the same files and throwing away work.

## 1. Scope each task into a single-concern PR

Start from the repo's sizing rules in `AGENTS.md` if present. Otherwise follow
these defaults:

- **One concern per PR.** Split unrelated fixes or subsystems into separate
  PRs. If a PR summary would need a table of independent fixes, split it again.
- **Target size.** Aim for under 500 changed production lines and under 15
  production files, excluding tests, docs, snapshots, lockfiles, and generated
  files. Flag any PR expected to exceed 800 production lines or 20 files and
  explain why it cannot be split.
- **Limit workspace spread.** Keep backend, web, native, or separate packages
  in separate PRs unless a schema or API contract forces them to land together.

## 2. Map real files and conflict zones before scheduling

Do not guess overlap from task titles. Inspect the codebase for each candidate
PR and list:

- **Owned files and symbols.** The specific files, modules, routes, schemas, or
  components this PR will edit.
- **Contract changes.** Schema changes, exported types, shared utilities, API
  shapes, or test and benchmark harnesses that downstream PRs rely on.
- **Shared hot files.** Files multiple PRs tend to touch at once, such as
  database schemas, generated files, route trees, barrel exports, lockfiles,
  CI workflows, and append-only docs like `TODO.md`, changelogs, or benchmark
  logs.

Classify every pair of overlapping PRs as one of three cases:

1. **Hard dependency.** PR B consumes a schema, API, helper, or harness created
   or changed by PR A. Put PR B in a later wave.
2. **High-conflict overlap.** Both PRs rewrite the same file, component, or
   query path. Put one in a later wave, or merge them into one PR if they are
   really the same concern.
3. **Append-only doc collision.** Multiple PRs want to append notes to the same
   doc or log. Assign the doc update to one PR or a final rollup wave instead
   of having every branch edit the bottom of the same file.

## 3. Group into waves

Assign every PR to a numbered wave:

- **Wave 1.** Foundation PRs covering schemas, shared contracts, core packages,
  or test harnesses, plus independent vertical slices whose owned files have
  zero overlap with anything else in Wave 1.
- **Wave 2 and later.** Consumer PRs, UI work, and follow-ups that depend on
  earlier contracts or overlap earlier files.
- **Cap wave width.** Keep each active wave to 3 to 5 concurrent PRs unless the
  user asks for more. Wider waves thrash CI, review queues, and local git or
  disk state.
- **Wait by default, stack only on request.** Wait for Wave N to merge before
  branching Wave N+1 off fresh `origin/main`. Stack a Wave N+1 branch onto an
  unmerged Wave N branch only when the user asks to stack or a Wave N PR is
  deliberately long-lived.

## 4. Present the plan before launching

Unless the user explicitly asked for autonomous execution, such as `full send`
or "launch Wave 1 now", show the wave plan and wait for confirmation before
starting workers. Include:

- A table of PRs listing ID, goal, wave, estimated size, owned files, and
  dependencies.
- The conflict map showing which PRs would have collided and how the wave order
  or ownership boundary avoids it.
- Any open scope calls, such as two tasks that could merge or split, or a
  shared doc rollup.

## 5. Delegate one wave at a time

Launch only the current ready wave. Do not branch later waves off stale
`origin/main` while their dependencies or conflicting siblings are still open.

Choose the delegation mechanism carefully:

- **Delegated workers by default.** In T3 Code, call `orchestrator_capabilities`
  once, then launch each PR in the current wave with `delegate_task` using
  `isolation: "worktree"` and `mode: "async"`. In other harnesses, use isolated
  worktree subagents.
- **Separate top-level threads only when asked.** Use `t3_thread_launch` with
  `workspaceStrategy: { type: "worktree", baseRef: "origin/main", startFromOrigin: true }`
  only when the user asks for separate top-level threads. When explicitly
  stacking on an unmerged branch, set `baseRef` to that local branch and
  `startFromOrigin: false`. Never create worktrees in the shell.

Every worker brief must include:

1. **Goal and checks.** Exact behavior to deliver and verification commands to
   run.
2. **Owned scope and off-limits boundaries.** Name the files and areas this PR
   owns, and list adjacent files or features owned by sibling PRs so the worker
   does not duplicate or overwrite sibling work.
3. **Shared-file etiquette.** Do not touch shared append-only docs, unrelated
   lockfile bumps, or sibling-owned files unless assigned.
4. **Isolated scratch paths.** Write any temporary logs, screenshots, or build
   artifacts to a PR-specific path so parallel runs cannot overwrite each other.
5. **Repo workflow rules.** Follow `AGENTS.md` for checks, review gates, and PR
   conventions, and state clearly whether the worker should stop at an open PR
   or run `full send` through merge.
6. **Structured handback.** Return the PR URL, branch name, head SHA, changed
   files, and any contract deviations from the plan.

## 6. Gate between waves

Before launching the next wave:

1. Confirm every blocking PR from the current wave is merged into `origin/main`,
   or pushed to its parent branch if stacking.
2. Inspect the merged diffs or worker handbacks for changed contracts, renamed
   files, or shifted behavior.
3. Update the next wave's briefs with what actually landed, drop any work made
   obsolete by the earlier wave, and launch the next wave from the updated
   `origin/main`.
4. After each wave finishes, report the merged PR links, any dropped or
   adjusted tasks, and what starts next.
