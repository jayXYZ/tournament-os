# Native Maestro suite in CI

The [native-e2e workflow](../.github/workflows/native-e2e.yml) builds the iOS
development client on a GitHub-hosted Mac, pushes the revision's Convex
functions to a dev deployment kept for CI and runs the
[Maestro suite](../apps/native/README.md#device-e2e-maestro) with the
existing `e2e/run.mjs`. It covers iOS only.

**The full suite has not passed on GitHub yet.** Both complete runs passed all but
two or three flows, and different flows failed each time. GitHub often has no
free Mac and gives up after about 15 minutes. If the job ends with "not acquired
by Runner", start it again. See [what has been tested](#what-has-been-tested).

## Who can run it

The workflow is opt-in. It has no schedule and never runs for a pull request.
A maintainer starts it from the default branch, where the code has already
been reviewed. A run from another branch is skipped.

That check lives in the workflow file, which anyone with write access can
edit on a branch. The `native-e2e` environment is what protects the
credentials, so set its branch policy before adding them. The job sets
`deployment: false`, so runs leave no entry in the repository's deployment
history. GitHub [documents this option](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments#using-environments-without-deployments)
for use with branch policies, and required reviewers still apply. A custom
protection rule from a GitHub App would fail the job.

The repository is public, and so are its Actions logs and artifacts. Maestro's
output includes sign-in links and invite codes. The workflow uploads no
artifacts, and [`ci.mjs`](../apps/native/e2e/ci.mjs) keeps the output of Maestro,
the Convex CLI and the runner out of the log. Maestro also saves screenshots
under `~/.maestro` on the hosted machine, which GitHub discards after the job.
The log and the run summary show flow file names, results and durations. For a
failed flow the log adds the text it was looking for, if the flow files contain
exactly that text. If the flow was checking that something is absent, the text
was on screen.

## Set up once

A repository admin does this. All four steps were done on 2026-12-30, using
the `dev/native-e2e` deployment. Repeat them only to replace something.

1. Create a Convex dev deployment only for CI. **Every run deletes all data on
   it**, then pushes code and adds events, so do not use a personal deployment.
   The runner refuses production deployments.

   ```sh
   pnpm --filter @paper-pairings/backend exec convex deployment create dev/native-e2e --type dev
   ```

2. Set `CLERK_JWT_ISSUER_DOMAIN` on it to the Clerk **development** instance's
   issuer. That instance also needs the `convex` audience or JWT template from
   the [native setup](../apps/native/README.md#setup), or signed-in flows fail.
   Leave `STRIPE_SECRET_KEY`, `NATIVE_ENTRY_CHECKOUT` and the provider keys for
   email and push unset. No flow needs them.

   ```sh
   pnpm --filter @paper-pairings/backend exec convex env set CLERK_JWT_ISSUER_DOMAIN https://<slug>.clerk.accounts.dev --deployment dev/native-e2e
   ```

   Then push the functions once, because a run calls one of them to clear the
   data. Do not use `convex dev` for this. It would also select the CI
   deployment in `packages/backend/.env.local`, and the next run would delete
   your local work.

   ```sh
   pnpm --filter @paper-pairings/backend exec convex run cardCatalog:latest --push --codegen disable --deployment dev/native-e2e
   ```

3. In the repository settings, create an environment named `native-e2e`. Under
   **Deployment branches and tags**, choose **Selected branches and tags** and
   add only `main`. Add a required reviewer if every run should need approval.
   Do this before step 4. If the workflow runs first, GitHub creates the
   environment without protection.
4. Add these to the environment, not to the repository. Repository secrets
   can be read from any branch.

   | Kind     | Name                                | Value                                                                     |
   | -------- | ----------------------------------- | ------------------------------------------------------------------------- |
   | Secret   | `CLERK_SECRET_KEY`                  | The Clerk development instance's secret key, `sk_test_…`                  |
   | Secret   | `E2E_CONVEX_DEPLOY_KEY`             | A deploy key for the CI deployment, `dev:<name>\|…`                       |
   | Variable | `EXPO_PUBLIC_CONVEX_URL`            | The CI deployment's URL, `https://<name>.convex.cloud`, no trailing slash |
   | Variable | `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` | The same Clerk instance's publishable key, `pk_test_…`                    |

   Create the deploy key in the Convex dashboard, or with the command below,
   which prints it to the terminal. Use a deploy key rather than a Convex access
   token: the key reaches one deployment and the token reaches the whole account.
   If you limit the key's permissions, it needs the
   [actions](https://docs.convex.dev/team-management/role-actions) to deploy,
   view environment variables and data, run internal queries, mutations and
   actions, run test queries and act as a user. A deploy-only key is not enough.

   ```sh
   pnpm --filter @paper-pairings/backend exec convex deployment token create native-e2e-ci --deployment dev/native-e2e
   ```

The Clerk key can manage every user in the development instance. Keep real
accounts out of it, and rotate both secrets if a run ever prints one.

## Run it

Open **Actions**, choose **native-e2e**, then **Run workflow** on `main`. Or:

```sh
gh workflow run native-e2e.yml --ref main
gh workflow run native-e2e.yml --ref main -f flows="10-private-invite.yaml 21-scan-typed.yaml"
```

Leave `flows` empty for the whole suite. Runs share one deployment and the
same two test players, so a second run waits for the first. GitHub keeps only
the newest waiting run and cancels the others. Do not run the suite locally
against the CI deployment while a run is active.

Standard macOS runners are free for public repositories. Check
[GitHub's pricing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
before making the repository private.

The job checks the settings before installing anything. It then builds the
client, boots an iPhone 17 Pro on iOS 26.5 and starts the suite. The suite
checks that the deployment and the app use the same Clerk development instance
before it builds the bundle, clears the deployment, pushes functions or adds data. When `22-deck` is
selected it also downloads the card catalog, which was cleared too, so that run
needs Scryfall to be up.

## When it fails

The run fails if a flow fails, if Maestro leaves out a selected flow or if a
backend check afterward fails. The last lines of the log name the stage.

| Message                                                           | What to do                                                                                                                                                                                       |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A setting must be…                                                | Correct that secret or variable. A pasted newline also fails.                                                                                                                                    |
| Metro could not serve the iOS bundle                              | Read Metro's output, the request error and the process state above the message. They are shown because no credential or link exists yet.                                                         |
| Check the deployment's Clerk instance: failed                     | The deploy key may be revoked or lack permission to read environment variables. Convex may also be unreachable.                                                                                  |
| `CLERK_JWT_ISSUER_DOMAIN` is not the https:// URL…                | It may be unset. Set it on the CI deployment to the publishable key's instance, with `https://` and no trailing slash.                                                                           |
| Clear the CI deployment: failed                                   | The deployment may have no functions yet, so push them once, as in [step 2](#set-up-once). Otherwise the deploy key may lack permission to run internal mutations, or Convex may be unreachable. |
| Push this revision's Convex functions: failed                     | Push the same revision from your machine to see the error, with the command in [step 2](#set-up-once).                                                                                           |
| The card catalog could not be refreshed, or is missing or delayed | Scryfall may be down or have no recent export. Check the CI deployment's logs. To test the rest meanwhile, list the other flows in `flows`.                                                      |
| The runner refused its configuration, Metro or the simulator      | Metro or the simulator stopped after setup. Run it again.                                                                                                                                        |
| Seeding the test users and events failed                          | Check the deployment's logs, the deploy key's permissions and that the Clerk key belongs to the same instance.                                                                                   |
| Maestro did not report every selected flow                        | Maestro may have stopped early. Run it again. If it repeats, run the same flows locally on the pinned Maestro version.                                                                           |
| One or more flows did not pass                                    | Read the text after `at`, if any, then run the listed flows [locally](../apps/native/README.md#device-e2e-maestro), where Maestro's output and screenshots stay private.                         |
| Every flow passed, but a backend check after them failed          | Run the flows locally. The runner prints which registration, payment or deck check failed.                                                                                                       |
| The suite ran out of time                                         | Seeding and the flows took over an hour. If no flow is reported, check the deployment's logs for a stalled seed. Otherwise run fewer with `flows`.                                               |

Failures are not retried. Sign-in fails intermittently for a
[known, unresolved reason](../TODO.md#8-event-day-outputs-and-client-parity), so rerun a single failed flow
with the `flows` input before treating it as a regression, and record both runs.

Do not add an artifact upload or print the withheld output to debug a run.

A run's data stays on the deployment until the next run clears it.

## Updating the pins

The job pins its actions to commits and Maestro to a version and checksum.
Take the Maestro checksum from the release's `checksums_sha256.txt` and rerun
the suite locally on the new version first. The simulator name and runtime must
exist on the [macos-26 image](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md).

## What has been tested

Checked locally on 2026-12-29 with Node 24.24.0, without credentials and
without contacting Clerk or a Convex deployment:

- The workflow's build command produced a simulator client on Xcode 27.3. Its
  simulator commands created, booted and installed it on an iPhone 17 Pro with
  iOS 26.5.
- `ci.mjs` and `run.mjs` ran on that simulator with real Metro and Maestro
  2.12.1. Clerk and Convex were stand-ins. One temporary flow opened the app
  and passed. Another was written to fail while quoting a ticket and an invite
  code, and neither value appeared in the output.
- [Fixture tests](../apps/native/e2e/ci.test.mjs) in `pnpm test` cover refused
  settings, credential scoping, cancellation, failure stages and the workflow's
  trigger, pins and lack of uploads.

On GitHub on 2026-12-30 and 31 (UTC), the environment's settings, the client build
and the simulator setup worked in every run that got a Mac:

| Run                                                                                                          | Commit     | Result                                                                                    |
| ------------------------------------------------------------------------------------------------------------ | ---------- | ----------------------------------------------------------------------------------------- |
| [52800835398](https://github.com/jayXYZ/tournament-os/actions/runs/52800835398)                              | `1d2ebd1b` | Stopped at the Metro stage. No flow ran                                                   |
| [52811646740](https://github.com/jayXYZ/tournament-os/actions/runs/52811646740)                              | `1d2ebd1b` | 23 of 26 flows passed in 46 minutes. `21-scan-typed`, `22-deck` and `23-held-drop` failed |
| [52807142536](https://github.com/jayXYZ/tournament-os/actions/runs/52807142536), second attempt              | `1d2ebd1b` | Stopped at the Metro stage. No flow ran                                                   |
| [52826150386](https://github.com/jayXYZ/tournament-os/actions/runs/52826150386), only the three failed flows | `1067af9c` | Stopped at the Metro stage. No flow ran                                                   |
| [52851533503](https://github.com/jayXYZ/tournament-os/actions/runs/52851533503)                              | `8fab119a` | Convex refused the push because earlier test data did not fit the new schema. No flow ran |
| [52862837099](https://github.com/jayXYZ/tournament-os/actions/runs/52862837099)                              | `45f3108c` | 23 of 25 flows passed in 40 minutes. `01-free` and `18-scan-from-header` failed           |
| [52873506806](https://github.com/jayXYZ/tournament-os/actions/runs/52873506806), only the two failed flows   | `21ff05bd` | Both passed                                                                               |

- The Metro failures match a bug in `ci.mjs`. When Metro began a status reply but
  took over five seconds to finish it, the script gave up instead of asking
  again. Those three runs did not log the error, but a
  [trial without credentials](https://github.com/jayXYZ/tournament-os/actions/runs/52841423788)
  failed the same way on an overloaded Mac and did. A fixture test now covers it, and
  Metro started in all three later runs.
- `22-deck` tapped "Submit decklist" while it was behind the floating tab bar,
  which opened the life tracker. It failed the same way locally. The flow now
  centers the controls it scrolls to before tapping them.
- `21-scan-typed` and `23-held-drop` passed locally and in the next complete run.
  `01-free` and `18-scan-from-header` passed when rerun. The cause of these four
  failures is unknown, because the log did not say what they were
  looking for. It now does when it can.
- The deployment was wiped by hand after the refused push. Each run now clears it
  first, which has not run on GitHub.
- `deployment: false` was added after these runs and has not run on GitHub. After
  the next run, check that the repository's deployment history has no new entry.

Record a passing run in [delivery status](delivery-status.md) before relying on
this workflow or closing its [roadmap item](../TODO.md#8-event-day-outputs-and-client-parity).
