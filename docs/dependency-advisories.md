# Dependency advisories

The **repository maintainer responsible for dependency updates** owns the
weekly result, follows up on failed or missing runs and reviews exceptions.
When the weekly run fails, it opens an issue labelled `dependency-advisories`,
or comments on the one already open. The next passing run closes it. A run
that times out or never starts opens nothing, so check for one each Monday. It is
[scheduled](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
for 10:23 UTC on the default branch, but the first two runs started at
19:52 and 20:57 UTC. To audit another branch, run the check locally. If
the branch contains the workflow, you can also dispatch it with
`gh workflow run dependency-advisories.yml --ref <branch>`.
A run on another branch leaves the issue alone. Registry state
does not gate pull requests. An unchanged lockfile can pass one day and fail
the next, so date every result.

From the root with Node 24 and the pinned pnpm on PATH, run

```sh
node --test scripts/advisories/check.test.mjs
node scripts/advisories/check.mjs
```

The tests use offline fixtures and also run in `pnpm test`. The second command runs
[`pnpm audit`](https://pnpm.io/cli/audit) in an isolated directory on the
reviewed lockfile without installing the project. pnpm 11.9.0 sends the
resolved registry package names and versions to the public npm bulk advisory
endpoint. Workspace links stay local. No credentials, workspace audit ignores
or environment lockfile are needed. The checker disables Corepack downloads.
If a shim cannot find pnpm with an isolated home, use the pinned pnpm
executable directly on PATH.

## Reading the result

- Exit 0 means no open high or critical findings in the pnpm report.
  Lower severities still count in the totals.
- Exit 1 lists open findings. Look up each ID in the
  [GitHub Advisory Database](https://github.com/advisories) and inspect the
  dependency paths with `pnpm why -r <package>` after a frozen install.
  Review critical and production findings first. Check the affected feature
  and actual deployment or build path before deciding applicability.
  `production` includes shared and optional production paths and may include
  tooling such as Expo CLI. `dev` means development-only per pnpm.
  Neither label establishes runtime reachability.
- Exit 2 means the check is incomplete. Fix invalid inputs or expired
  exceptions, or retry a registry failure. Treat a missing run, timeout or
  setup failure the same way. Keep the last successful audit dated.

Use a scoped dependency PR for fixes. For a transitive package, check the
lockfile diff after `pnpm update`, which can also move unrelated packages.
Re-run the audit and `pnpm check`
and exercise affected builds. For coordinated upgrades, account for the
React Native renderer pins in [`pnpm-workspace.yaml`](../pnpm-workspace.yaml)
and rebuild with the [Clerk native components](../apps/native/README.md#stack).

## Updating the inputs

The existing `pnpm check:deps` command also runs
`node scripts/advisories/check.mjs --offline`. This deterministic step uses
a temporary loopback listener to inspect pnpm's bulk request for the same
isolated lockfile. It checks the public inputs and exception format without
contacting the public registry or applying expiry dates. The scheduled
check repeats this step before allowing the public audit.

Changes to stable numeric versions of reviewed package names and unrelated
lockfile metadata need no fingerprint update. Even a stable update needs
review if it adds or removes a transitive package name. A changed name set,
prerelease or build identifier stops the check. Review the lockfile diff, including
transitive dependencies, aliases and resolution sources. Internal packages
must remain workspace links. If anything could be private, stop and separate
it before auditing. Never use a private fork under a public name and numeric
version. The request alone cannot distinguish it from the public package.

After review, replace the old fingerprint in
[inputs.mjs](../scripts/advisories/inputs.mjs) with the digest printed by the
offline command and rerun it in the same PR. Keep only the current fingerprint.
Review the bulk request, JSON shape and exit
behavior again when updating pnpm.

## Temporary exceptions

Prefer a fix. If a fix must wait, request review in a PR changing
[exceptions.json](../scripts/advisories/exceptions.json). Keep one object
per exact finding in the array. Include all fields below.

- `ghsa`, `name` and `version` identify the advisory, package and exact
  installed version.
- `scope` is `production` or `dev`. `severity` is `high` or `critical`.
- `owner` identifies the accountable maintainer or team that has agreed
  to follow up. `reason` records applicability, mitigation and the fix plan.
- `expires` is a calendar date in `YYYY-MM-DD` format. The exception fails
  from midnight UTC at the start of that date, even if the finding disappears.

The job lists unused exceptions for removal. Remove them with the fix.
Any extension requires a fresh review of the
reason and date. Excepted findings stay visible in the log. Do not add global
ignores or skip registry errors.

See the [19 December 2026 review](dependency-advisories-2026-12-19.md) for
findings and coordinated upgrades on the pilot lockfile at `43f92ad6`.
The latest recorded audit is from [29 December](delivery-status.md#dependency-re-audit-after-174-and-175-2026-12-29).
