# Continuous integration

The [test workflow](../.github/workflows/test.yml) runs on every pull request
and every push to `main`. It needs no secrets, deployment or account, so it
also works for forks.

| Job            | What it catches                                                                                                        | Run it locally                                                                                                                                                                              |
| -------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test`         | Script tests and every workspace's tests except the file below                                                         | `pnpm test`                                                                                                                                                                                 |
| `field-size`   | Backend tests at up to 2,048 players. One file takes longer than all the others                                        | `pnpm --filter @paper-pairings/backend test convex/fieldSize.convex.spec.ts`                                                                                                                |
| `checks`       | Duplicate React or Convex copies, lint, types and formatting                                                           | `pnpm check:deps`, `pnpm lint`, `pnpm typecheck`, `pnpm format:check`                                                                                                                       |
| `workflows`    | Mistakes and unsafe patterns in the workflows, using actionlint and zizmor                                             | See [below](#changing-the-workflows)                                                                                                                                                        |
| `web-build`    | Build errors, [bundle budgets](performance.md) and signed-out pages                                                    | `pnpm perf:web`                                                                                                                                                                             |
| `native-smoke` | iOS and Android export errors and bundle budgets                                                                       | `pnpm perf:native`                                                                                                                                                                          |
| `browser (…)`  | Overflow, [safe areas](design/web-safe-areas.md), keyboard focus, reduced motion, axe rules and contrast on real pages | `test:layout`, `test:layout --focus`, `test:motion`, `test:accessibility` in `apps/web`, and `node scripts/standings-keyboard/run.mjs` and `node scripts/large-lists/run.mjs` from the root |
| `rehearsals`   | Whole events played through the web app on a disposable local Convex backend                                           | [Combined rehearsal](rehearsals.md#combined-local-rehearsal), [weekly event](weekly-venues.md), [player decklists](pilot-player-decks.md)                                                   |
| `ci`           | Fails unless every job above passed                                                                                    |                                                                                                                                                                                             |

Checks that depend on something other than the commit don't block a pull
request:

- [Dependency advisories](dependency-advisories.md) and
  [Expo drift](../.github/workflows/expo-drift.yml) run weekly and keep an
  issue open while they fail.
- [native-e2e](native-e2e-ci.md) runs the iOS suite against its own Convex
  deployment.
- CodeQL and Dependabot alerts report in the repository's **Security** tab.
  Both are set up in the repository settings and have no workflow file.

## How `main` is protected

The `main` ruleset, under **Settings → Rules**, applies to everyone, including
the owner:

- Changes arrive by pull request. No approval is required.
- The `ci` check must pass. It fails if any other job in the workflow does.
- A branch doesn't have to be up to date with `main`. Two branches can each pass
  alone and still break when combined, so check the run on `main` after a merge.
- `main` can't be force-pushed or deleted.

To merge past a broken check in an emergency, edit the ruleset, then restore it.

## Adding a job

Add the job to `needs` in the `ci` job as well. Otherwise a failure in it won't
block a merge. Keep jobs that need credentials out of this workflow.

## Changing the workflows

Actions are pinned to commits, with the version in a comment. Dependabot opens
pull requests monthly to update them. Tools that a job downloads carry a
version and a SHA-256, so change both together. To reproduce a rehearsal
failure, use the Convex backend version set in the workflow, which can be newer
than the one in a runbook. The zizmor version is set
beside its action.

The `browser` jobs run in
[Playwright's image](https://playwright.dev/docs/docker), which already has the
browsers. The image must have the Playwright version in `pnpm-lock.yaml`, and
the jobs fail if it doesn't. Dependabot doesn't update it, so change the tag and
digest when you upgrade Playwright. To find the digest for a tag:

```sh
curl -fsSI -H 'Accept: application/vnd.oci.image.index.v1+json' \
  https://mcr.microsoft.com/v2/playwright/manifests/v1.66.1-resolute | grep -i '^docker-content-digest'
```

`resolute` is Ubuntu 26.04, the release `ubuntu-latest` uses.

The `rehearsals` job runs on the plain runner instead, because the image lacks
`pdftotext`. If setting up its local Convex backend times out, the job prints
the command's output and retries once on a fresh backend, unless the first one
crashed. The run page then shows a `Setup timed out` warning, even if the job
passes. The cause of that hang is still unknown.

With [uv](https://docs.astral.sh/uv/) installed, run both linters from the root:

```sh
uvx --with shellcheck-py --from actionlint-py==1.7.12.25 actionlint
uvx zizmor==1.33.1 --offline .
```
