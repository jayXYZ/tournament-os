# Dependency review on 19 December 2026 (US Eastern)

The [weekly check](dependency-advisories.md) **failed as expected** on the
unchanged lockfile from `43f92ad6d33215a3f0c0e608c93e35c9b855eda9`.
The local run used checker `e3ca1e4b`, Node 24.24.0 and pnpm 11.9.0.
The lockfile Git blob was `b976c0fcb2b8ef78f532204742cd572dfda24082`.

- The public npm bulk report covered 1,744 package versions across all six
  importers. pnpm reported 1 critical, 74 high, 78 moderate and 14 low records.
- The high and critical records represent 62 distinct GitHub advisories.
  One ID can cover multiple affected ranges. Expanding each record by matched
  version yielded 68 production or shared findings and 9 dev-only findings.
  No exceptions were applied. The checker returned 1.
- The seven offline tests passed, including expiry, invalid data, an
  unavailable registry and an unreviewed lockfile. The live run was local.
  No hosted workflow run, deployment, service testing or package upgrade
  was part of this review.

## What to address first

1. **Development machines.** Keep Vite dev servers off untrusted networks
   pending the [critical fix](https://github.com/advisories/GHSA-p4f5-76q4-ffq7).
   Coordinate the catalog, TanStack Start, Vite plugins and Vitest. Check
   Windows editor integration too. Avoid anonymous Convex development until
   the shared Convex version is updated. 1.48.0 fits the catalog range.
   Both packages appear in the production graph. These notices concern
   developer processes and do not establish exposure in deployed builds.
2. **Web editor.** The [editor](../apps/web/src/components/ui/markdown-editor.tsx)
   uses Markdown input and ProseMirror. Update all six direct Tiptap packages
   together to address parsing cost and refresh prosemirror-view for paste
   handling. All six have published 3.30.5 releases within the declared
   ranges. The current PM dependency allows 1.42.3. Retest import, paste,
   editing and saved Markdown.
3. **Native and shared dependencies.** Check deep links and query parsing in
   Expo Router. Its query-string dependency requires decode-uri-component
   ^0.2.2, outside the fixed line. Upgrade the parent chain. Nanoid 3.3.18
   fits Router and PostCSS. Check WebSocket and validation paths through
   Clerk, Convex and their dependencies. Metro allows ws 7.5.14, but viem
   pins 8.20.1 and even Convex 1.48.0 pins 8.21.0. Coordinate parent
   upgrades. Zod 4.6.6 addresses the 4.x copy. Expo CLI requires 3.x and
   the notice lists no 3.x fix. Avoid forcing a major across those consumers.
   Preserve Expo, React Native and React alignment. Recheck the Swift patch
   and native compile if Clerk changes. Actual device bundle use is unverified.
4. **Build and CLI tools in the production graph.** Update Expo signing
   dependencies before handling external certificates (node-forge 1.4.1
   fits both Expo ranges). Refresh compression for development servers,
   xmldom for plist processing, js-yaml and brace-expansion for config and
   globs, and Browserslist, PostCSS and source-map-js for build inputs.
   Check exports on both platforms. The web app imports shadcn CSS.
   The MCP SDK, body-parser, fast-uri, Hono and ip-address paths come
   through shadcn tooling. Update that chain together before relying on
   MCP sessions, HTTP handling or OAuth. The lockfile does not establish
   a running MCP server.
5. **Dev-only versions.** Refresh ESLint's brace-expansion 1.x and the
   jsdom/Vitest undici copy. Retest lint and the DOM suites. Keep test
   network inputs isolated.

## Published fixes by locked package

Each line gives the locked versions and the patch targets for these notices.
Only dev-only versions are marked. The links cover every high or critical ID.
I compared the affected ranges from pnpm with the linked GitHub notices and
used dependency paths and installed manifests to check parent constraints.
These are upgrade candidates. Compatibility and later advisories still need
verification on the resulting lockfile.

- **vite** 8.0.16 → 8.1.7 on 8.1, 8.2.5 on 8.2, 8.3.7 on 8.3.
  [GHSA-587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm),
  [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7)
- **convex** 1.42.0 → 1.48.0.
  [GHSA-qw8j-4xj7-6f28](https://github.com/advisories/GHSA-qw8j-4xj7-6f28)
- **@tiptap/core** 3.27.2 → 3.30.5.
  [GHSA-j95f-988m-3j2f](https://github.com/advisories/GHSA-j95f-988m-3j2f)
- **prosemirror-view** 1.42.0 → 1.42.3.
  [GHSA-c8x8-7fp4-3x9w](https://github.com/advisories/GHSA-c8x8-7fp4-3x9w)
- **decode-uri-component** 0.2.2 → 0.5.1.
  [GHSA-qr28-fpjm-wq7f](https://github.com/advisories/GHSA-qr28-fpjm-wq7f)
- **nanoid** 3.3.15 → 3.3.18.
  [GHSA-28wg-ghj8-5hjv](https://github.com/advisories/GHSA-28wg-ghj8-5hjv),
  [GHSA-2v37-7h3g-55p8](https://github.com/advisories/GHSA-2v37-7h3g-55p8)
- **ws** 7.5.11, 8.20.1, 8.21.0 → 7.5.14, 8.23.0.
  [GHSA-96hv-2xvq-fx4p](https://github.com/advisories/GHSA-96hv-2xvq-fx4p),
  [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)
- **zod** 3.25.76, 4.4.3 → 4.6.6.
  [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)
- **node-forge** 1.4.0 → 1.4.1.
  [GHSA-7wch-p9px-956x](https://github.com/advisories/GHSA-7wch-p9px-956x),
  [GHSA-jc66-7q78-782g](https://github.com/advisories/GHSA-jc66-7q78-782g),
  [GHSA-8hrf-8g6f-7xwp](https://github.com/advisories/GHSA-8hrf-8g6f-7xwp),
  [GHSA-hqq3-7jhf-c5jx](https://github.com/advisories/GHSA-hqq3-7jhf-c5jx),
  [GHSA-5x38-2vff-x55p](https://github.com/advisories/GHSA-5x38-2vff-x55p),
  [GHSA-6qrw-m8cv-hcxf](https://github.com/advisories/GHSA-6qrw-m8cv-hcxf),
  [GHSA-2g46-22mc-6gwp](https://github.com/advisories/GHSA-2g46-22mc-6gwp),
  [GHSA-rhr8-3pm8-cq29](https://github.com/advisories/GHSA-rhr8-3pm8-cq29)
- **compression** 1.8.1 → 1.8.2.
  [GHSA-vc2v-76pw-4v95](https://github.com/advisories/GHSA-vc2v-76pw-4v95)
- **@xmldom/xmldom** 0.8.13, 0.9.10 → 0.8.15, 0.9.12.
  [GHSA-6mj3-qw4j-hgrw](https://github.com/advisories/GHSA-6mj3-qw4j-hgrw),
  [GHSA-g53g-w8rj-fmg7](https://github.com/advisories/GHSA-g53g-w8rj-fmg7),
  [GHSA-w2rr-34g9-rvrj](https://github.com/advisories/GHSA-w2rr-34g9-rvrj),
  [GHSA-4w3w-2rp5-g8jm](https://github.com/advisories/GHSA-4w3w-2rp5-g8jm),
  [GHSA-c7q8-3ch8-vqpv](https://github.com/advisories/GHSA-c7q8-3ch8-vqpv),
  [GHSA-27p8-2357-5qqv](https://github.com/advisories/GHSA-27p8-2357-5qqv),
  [GHSA-3px3-54cx-rmw9](https://github.com/advisories/GHSA-3px3-54cx-rmw9),
  [GHSA-vr34-hp96-76pp](https://github.com/advisories/GHSA-vr34-hp96-76pp),
  [GHSA-8344-3jmq-59r6](https://github.com/advisories/GHSA-8344-3jmq-59r6),
  [GHSA-x4fp-j954-r2f4](https://github.com/advisories/GHSA-x4fp-j954-r2f4),
  [GHSA-965w-775f-mr7g](https://github.com/advisories/GHSA-965w-775f-mr7g),
  [GHSA-93r5-fhx6-vmg9](https://github.com/advisories/GHSA-93r5-fhx6-vmg9)
- **js-yaml** 4.2.0 → 4.3.2.
  [GHSA-52cp-r559-cp3m](https://github.com/advisories/GHSA-52cp-r559-cp3m),
  [GHSA-5p4m-2wfm-xmqj](https://github.com/advisories/GHSA-5p4m-2wfm-xmqj),
  [GHSA-2883-xcg3-v3hh](https://github.com/advisories/GHSA-2883-xcg3-v3hh)
- **brace-expansion** 1.1.15 (dev), 5.0.6 → 1.1.20, 5.0.11.
  [GHSA-3jxr-9vmj-r5cp](https://github.com/advisories/GHSA-3jxr-9vmj-r5cp),
  [GHSA-mh99-v99m-4gvg](https://github.com/advisories/GHSA-mh99-v99m-4gvg),
  [GHSA-rgw5-rvv9-x895](https://github.com/advisories/GHSA-rgw5-rvv9-x895),
  [GHSA-qhr7-859c-m2p7](https://github.com/advisories/GHSA-qhr7-859c-m2p7),
  [GHSA-6j4f-fj2g-mc7p](https://github.com/advisories/GHSA-6j4f-fj2g-mc7p)
- **browserslist** 4.28.4 → 4.28.7.
  [GHSA-c83g-rgw3-j3cx](https://github.com/advisories/GHSA-c83g-rgw3-j3cx),
  [GHSA-73wf-gq98-2v4g](https://github.com/advisories/GHSA-73wf-gq98-2v4g)
- **postcss** 8.5.15 → 8.5.18.
  [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849)
- **source-map-js** 1.2.1 → 1.2.2.
  [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q)
- **@modelcontextprotocol/sdk** 1.29.0 → 1.32.0.
  [GHSA-22jm-h49p-29qw](https://github.com/advisories/GHSA-22jm-h49p-29qw),
  [GHSA-46jr-4wx8-v453](https://github.com/advisories/GHSA-46jr-4wx8-v453),
  [GHSA-f897-62hf-6gxq](https://github.com/advisories/GHSA-f897-62hf-6gxq),
  [GHSA-6qxp-vccf-f47h](https://github.com/advisories/GHSA-6qxp-vccf-f47h)
- **body-parser** 2.2.2 → 2.4.0.
  [GHSA-27r3-jxmh-p828](https://github.com/advisories/GHSA-27r3-jxmh-p828)
- **fast-uri** 3.1.2 → 3.1.7.
  [GHSA-v2hh-gcrm-f6hx](https://github.com/advisories/GHSA-v2hh-gcrm-f6hx),
  [GHSA-7p8r-x3mc-p8w7](https://github.com/advisories/GHSA-7p8r-x3mc-p8w7),
  [GHSA-f65p-4m7j-42xc](https://github.com/advisories/GHSA-f65p-4m7j-42xc),
  [GHSA-fph4-wmhf-6fwf](https://github.com/advisories/GHSA-fph4-wmhf-6fwf),
  [GHSA-jqff-g426-hqxp](https://github.com/advisories/GHSA-jqff-g426-hqxp),
  [GHSA-4c8g-83qw-93j6](https://github.com/advisories/GHSA-4c8g-83qw-93j6),
  [GHSA-qw65-cvwx-89v3](https://github.com/advisories/GHSA-qw65-cvwx-89v3)
- **hono** 4.12.23 → 4.12.25.
  [GHSA-88fw-hqm2-52qc](https://github.com/advisories/GHSA-88fw-hqm2-52qc)
- **ip-address** 10.2.0 → 10.3.1.
  [GHSA-mwp4-54f8-5fhr](https://github.com/advisories/GHSA-mwp4-54f8-5fhr)
- **undici** 8.11.2 (dev) → 8.12.2.
  [GHSA-xjj6-f33q-929c](https://github.com/advisories/GHSA-xjj6-f33q-929c),
  [GHSA-4w7w-5xrc-9h26](https://github.com/advisories/GHSA-4w7w-5xrc-9h26),
  [GHSA-2m5v-pch6-74hx](https://github.com/advisories/GHSA-2m5v-pch6-74hx),
  [GHSA-qrxm-fqhp-jwvm](https://github.com/advisories/GHSA-qrxm-fqhp-jwvm)

## Offline input check and separate Vite fixture

Later on 19 December, checker `5b9cab39` passed all eight fixtures and
`pnpm check:deps`. It reproduced the original counts and exit 1 above.
The offline check now compares the package names and nonstandard versions
in pnpm's local bulk request. Stable numeric version changes alone do not
change that fingerprint.

For compatibility only, the lockfile from
`2c83c9b981a5e3c8e73146cc2e36e67b486b6f76` was read with `git show` and
passed as bytes to the same checker. It adds two public names,
`@rolldown/binding-android-arm-eabi` and `napi-windows-process-start-time`.
The input check passed. Its 1,749 package versions returned zero critical,
73 high, 75 moderate and 13 low records. The audit still failed. This
separate lockfile was neither installed nor merged for this comparison.

## Merged Vite lockfile on 19 December 2026 (US Eastern)

Checker `9d46bcc2` ran locally with Node 24.24.0 and pnpm 11.9.0 on the
final Vite 8.4.4 lockfile from `dd51b6d199bc7e359abfc846367539bac4e8a3f6`
(Git blob `d7842d1e8e9371512b351bc1448b80696f94f89d`). The public name
set matched the two additions reviewed above. The checker now accepts only
this fingerprint and rejected the pre-Vite name set offline.

The live audit returned **zero critical and 73 high** records across 1,749
package versions, plus 75 moderate and 13 low. Both Vite notices from
`43f92ad6` dropped out. All other high findings above remained unchanged,
with 60 distinct advisory IDs across 66 production or shared findings and
nine dev-only findings. The check exited 1 with no exceptions. Prioritize
the web editor and Convex developer tooling next.

The frozen offline install, `pnpm check:deps`, nine advisory fixtures and six
budget tests passed. Separate lockfiles from the editor update `ec511b77`
and combined candidate `d21778ed` passed the offline input check only.
Neither was installed or sent to the registry for this comparison.

## Pilot tooling update on 19 December 2026 (US Eastern)

The local baseline `647e0cfd` combines `bb0d19ad`, `b7a7e4f7` and
`9db6f7c8` in that order. On this baseline the editor and Convex CLI
notices above had already dropped out. The lockfile-only change
`e8a8d944` reduced the high count from **70 to 2**. Both audits exited 1
with zero critical findings and no exceptions.

| Revision   | Git blob for pnpm-lock.yaml              | Versions | High | Moderate | Low |
| ---------- | ---------------------------------------- | -------- | ---- | -------- | --- |
| `647e0cfd` | 4c08a0098593a618336452f2135f168b22390e9e | 1,750    | 70   | 73       | 13  |
| `e8a8d944` | afd66e1e589f79e2b6b0bb41d4fc1e73243283a2 | 1,744    | 2    | 21       | 1   |

To reproduce, use Node 24.24.0 and pnpm 11.9.0 at each revision.
Check `git rev-parse HEAD:pnpm-lock.yaml`, review the diff and run
`pnpm check:deps` before the [public audit](dependency-advisories.md)
with `node scripts/advisories/check.mjs`. Both snapshots passed the same
offline fingerprint. Registry results can change. The table counts pnpm
records. Expanding by affected version gave 63 production or shared and
nine dev-only findings before, then two production and zero dev-only.

The update covers both brace-expansion and XML parser lines, jsdom's
undici, Expo signing and compression, YAML, browser targets, CSS and
shadcn's MCP and HTTP dependencies. It reuses the existing fixed PostCSS,
nanoid, source-map-js, Zod 4 and ws 8 versions. The ranges from
`@base-org/account` and `@coinbase/wallet-sdk` accept viem 2.58.11. It pins
ws 8.23.1 and keeps ox on 0.14. Metro and React Native use ws 7.5.16.
No manifest, override or native pin changed.

### Remaining high findings

- [decode-uri-component 0.2.2](https://github.com/advisories/GHSA-qr28-fpjm-wq7f).
  Expo Router 56.2.21 requires query-string `^7.1.3`. Its latest matching
  release requires decode-uri-component `^0.2.2`, excluding 0.5.1.
  Both Hermes exports at `e8a8d944` contain the decoder's `encodedURI`
  type error and byte order mark patterns. React Navigation calls
  `queryString.parse`, while Expo's fork reads URL search parameters.
  Whether incoming app links reach the affected code remains unverified.
  Upgrade Expo Router and the query parser together, then check malformed
  links, joins and payment returns on iOS and Android.
- [Zod 3.25.76](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).
  Expo CLI 56.1.26 requires `^3.25.76` and shadcn 4.10.0 requires `^3.24.1`.
  Neither accepts 4.6.6. The installed CLI uses Zod for development
  plugin schemas and shadcn resolves it for MCP tooling. The web app
  imports shadcn CSS. The production label alone does not establish an
  exposed service. Use trusted tooling inputs pending a 3.x fix or parent
  upgrades, then retest plugin and MCP validation and rerun the audit.

### Local verification at `e8a8d944`

A clean `pnpm install --offline --frozen-lockfile` passed after fetching
public releases. The regular frozen install passed too. The full check with
`VITEST_MAX_WORKERS=2 pnpm check` passed 2,878 workspace tests and 15
offline advisory and budget tests with the original timeouts. Targeted
runs passed 26 web, 95 native and 20 core tests. Local fixtures exercised
both plist readers, YAML, ASN.1, in-memory MCP, compressed form handling
and both WebSocket lines over loopback. No real signing or provider calls
were tested.

`pnpm peers check` still reports the existing Expo and ESLint conflicts
and ws 7's optional utf-8-validate `^5.0.2` peer against 6.0.6. The five
`import/first` warnings in the native join-event test also reproduced
on the baseline. No lint or install policy changed.

`pnpm check:performance` passed the web build, seven offline SSR routes
and both native export budgets. Hermes bundles measured 9,770,729 bytes
on iOS and 9,958,852 on Android. These checks covered local exports only.
Native compilation, device behavior and deployed builds remain unverified.
