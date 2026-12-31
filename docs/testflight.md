# Install Paper Pairings with TestFlight

Run `pnpm install --frozen-lockfile` from the repository root. Run all commands
below in `apps/native`. The `eas` script uses a pinned CLI through pnpm.

## Verify the Expo project

The [release project](https://expo.dev/accounts/raegash/projects/paper-pairings-native)
is linked in [app.json](../apps/native/app.json). Sign in with an account
that has access. Run these commands before managing credentials or starting
a build.

```sh
pnpm run eas login
unset EXPO_PUBLIC_EAS_PROJECT_ID
pnpm run eas project:info
```

Check that the project is `@raegash/paper-pairings-native`. The CLI reads
the public project ID before fetching remote variables. Leave
`EXPO_PUBLIC_EAS_PROJECT_ID` unset in the dashboard. For development push
testing, select a separate project by setting that variable locally.
The build worker supplies its own project ID.

## Use the isolated beta

The **preview** environment uses the [TestFlight Convex deployment](https://dashboard.convex.dev/t/jayxyz/paper-pairings/outgoing-corgi-286)
(`jayxyz:paper-pairings:dev/testflight`). Players use their development
Clerk accounts. Their profiles, organizations, events and registrations
are separate in this database. Changing a Clerk account affects both
environments.

To create a free test event, start the organizer web app from the repository
root in a checkout with development Clerk keys in `apps/web/.env.local`.
Override only the database for this process.

```sh
VITE_CONVEX_URL=https://outgoing-corgi-286.convex.cloud pnpm dev:frontend
```

Give the player the event's public code. A local web address won't work as a
web handoff on another device. Keep the beta deployment out of the default
development selector so routine resets and fixture runs cannot target it.

## Check the EAS environment

In the release project's **Environment variables**, select **preview**.
Use the same values for TestFlight and the organizer web app.

| Variable                            | Value                                                        |
| ----------------------------------- | ------------------------------------------------------------ |
| `EXPO_PUBLIC_CONVEX_URL`            | `https://outgoing-corgi-286.convex.cloud`                    |
| `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` | Development web app's `VITE_CLERK_PUBLISHABLE_KEY`           |
| `EXPO_PUBLIC_WEB_ORIGIN`            | Leave unset until a hosted web app serves this beta database |
| `EXPO_PUBLIC_PUSH_ENVIRONMENT`      | Leave unset, because `eas.json` sets it                      |

Deploy the matching backend first. Check the [Clerk token configuration](../apps/native/README.md#setup).
For a [production Clerk instance](https://clerk.com/docs/guides/development/deployment/expo),
enable the Native API and register the iOS bundle ID and Apple Team ID.
Keep Clerk secret keys out of the app.

For the free pilot, leave native checkout unset on the app and backend and
use free events. Keep external push delivery in capture mode until the
[device checks](environment.md#native-push-f16) pass. The build requests
production APNs signing even in TestFlight. [Sentry](error-monitoring.md)
is optional. Store its upload token as an EAS secret.

## Build on EAS and upload locally

[Paper Pairings in App Store Connect](https://appstoreconnect.apple.com/apps/6853895634/testflight/ios)
uses Apple ID `6853895634`, bundle ID and SKU `com.paperpairings.app`, and
English (US). Keep **Sign in with Apple** and **Push Notifications** enabled
on its provisioning profile.

1. Run `pnpm run testflight` for a new signed build. EAS increments the build
   number and stops after building. Download the IPA from the completed
   build page. Reuse that IPA when retrying an upload Apple hasn't accepted.
2. On a Mac with Xcode, use [Apple's local uploader](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/).
   Substitute the downloaded IPA path and your Apple Account email. Enter an
   [app-specific password](https://support.apple.com/en-us/102654) at the
   prompt. Keep upload credentials out of Expo, shell history and the repo.

   ```sh
   xcrun altool --upload-package "/path/to/PaperPairings.ipa" --username "your-apple-account@example.com" --wait
   ```

3. Check the build in **TestFlight** after the upload. Apple can still be
   processing it when the uploader exits. `app.config.ts`
   declares that the app only uses exempt encryption, so Apple shouldn't ask.
   Review that answer if the app adds its own encryption. If the build shows
   **Missing Compliance** anyway, choose **Manage** and complete Apple's
   [export compliance questions](https://developer.apple.com/help/app-store-connect/test-a-beta-version/provide-export-compliance-information-for-beta-builds/).
   The **Internal Testing** group uses manual distribution. Add the eligible
   build to that group and invite yourself. Install
   [TestFlight](https://apps.apple.com/app/testflight/id899247664) on an
   iPhone with iOS 17 or later and accept the invitation.
4. Launch away from Metro. Verify sign-in, sign-out, account recovery, scanning
   a beta QR code, joining a free event and receiving a pairing. Record the
   build number, deployment and device with the [pilot checks](pilot-device-checks.md).
5. For players, create an [external group](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/).
   Provide a beta description, feedback email, review contact, working demo
   login and event code, and what to test. Submit the first build for beta
   review. After approval, invite testers by email or share a group link.

## Update an installed beta

EAS Update sends JavaScript, styling and image changes to installed betas
without a new build. Build 0.1.0 (1) predates it and cannot receive updates.

1. Check out the commit to release, with a clean tree. The update contains
   whatever is in the working directory. Run `pnpm install --frozen-lockfile`.
2. In `apps/native`, run `pnpm run testflight:fingerprint`. Compare the
   result with the **Runtime version** on the installed build's EAS page. If
   they differ, that build cannot receive the update. Make a new one with
   `pnpm run testflight` instead.
3. Deploy any backend changes the update needs to `dev/testflight`. Keep the
   functions that installed builds still call.
4. Publish.

   ```sh
   pnpm run testflight:update --message "Fix the round timer"
   ```

5. Open the app to download the update, then force close and reopen it.

The runtime version is a fingerprint of the native code and settings. New
native packages, Expo upgrades, icons, permissions, files in `plugins/` and
the `scripts` in `apps/native/package.json` change it. Keep custom native
changes in `plugins/`. The fingerprint does not see code written directly in
`app.config.ts`, so an update could reach a build without that change.

The TestFlight scripts use the **preview** environment and the profile's
`env` in `eas.json`. They ignore local `.env` files and any app settings
exported in your shell. Give `EXPO_PUBLIC_*` variables **Plain text** or
**Sensitive** visibility in EAS, because updates cannot read secrets.
Bad settings stop an update before publishing.

To undo the latest update, copy its update group ID from the publish output
and run `pnpm run testflight:rollback <update-group-id>`. Testers return to
the previous update, or to the version in their build if there isn't one.

Each build expires after 90 days. Public App Store release is separate.

## Build profiles

| Profile       | EAS environment | Update channel | Distribution                             |
| ------------- | --------------- | -------------- | ---------------------------------------- |
| `development` | development     | None           | Development client for Metro             |
| `preview`     | preview         | `preview`      | Direct install on registered iOS devices |
| `testflight`  | preview         | `testflight`   | Store-signed beta for local upload       |
| `production`  | production      | `production`   | Store build with production services     |
