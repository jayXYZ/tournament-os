# Dependency advisories

The **repository maintainer responsible for dependency updates** owns the
weekly result, follows up on failed or missing runs and reviews exceptions.
Check the `dependency-advisories` job in Actions each Monday after 10:23 UTC.
The [schedule](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
uses the default branch. Both scheduling and manual dispatch require the
workflow on that branch. Until then, run locally on the revision under review.
The workflow only reads the checkout and reports in job logs. Registry state
does not gate pull requests.

From the root with Node 24 and the pinned pnpm on PATH, run

```sh
node --test scripts/advisories/check.test.mjs
node scripts/advisories/check.mjs
```

The tests use offline fixtures. The second command runs
[`pnpm audit`](https://pnpm.io/cli/audit) in an isolated directory on the
reviewed lockfile without installing the project. pnpm 11.9.0 sends the
resolved registry package names and versions to the public npm bulk advisory
endpoint. Workspace links stay local. No credentials, workspace audit ignores
or environment lockfile are needed.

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

Use a scoped dependency PR for fixes. Re-run the audit and `pnpm check`
and exercise affected builds. For coordinated upgrades, account for the
React Native renderer pins and the Clerk native patch in
[`pnpm-workspace.yaml`](../pnpm-workspace.yaml).

## Updating the inputs

When the lockfile changes, review its diff for public package names and
versions, including transitive dependencies. Check new scopes, package
aliases and resolution sources. Internal workspaces must remain local links.
If anything could be private, **stop** and separate it from the audit before
sending any request. After review, use `shasum -a 256 pnpm-lock.yaml` to
update `publicLock` in [the checker](../scripts/advisories/check.mjs) in
the same PR. An unmatched digest blocks the audit before pnpm starts.
Review the bulk request, JSON shape and exit behavior again when updating
the pinned pnpm version.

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

Remove exceptions with the fix. Any extension requires a fresh review of the
reason and date. Excepted findings stay visible in the log. Do not add global
ignores or skip registry errors.

See the [19 December 2026 review](dependency-advisories-2026-12-19.md) for
findings and coordinated upgrades on the pilot lockfile at `43f92ad6`.
