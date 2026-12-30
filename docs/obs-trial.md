# OBS browser source trial

Phase 0 of the [broadcast plan](plans/features/F31-broadcast-overlays.md) asks
how OBS treats a page before we build overlays on it. The
[script](../scripts/obs-trial/run.mjs) drives a real copy of OBS against a small
[test page](../scripts/obs-trial/page.html). No overlay or Convex code is
involved.

## December 30, 2026

OBS 33.0.3 with browser plugin 2.27.6 (Chromium 150.0.7871.287) on macOS 27.2.1,
Apple M4 Pro. Every check passed on the working tree that added this page, based
on `f3fa2b8c`. A run on December 29 used weaker checks. This table notes where it
differed.

| Question                                | Result                                                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Is the background transparent?          | Yes. The canvas was fully transparent before data arrived, and so was the camera area after                                     |
| Does a bundled font load?               | Yes                                                                                                                             |
| Does a page load before its scene airs? | Yes                                                                                                                             |
| Does changing scenes reload it?         | No. `obsSourceActiveChanged` fired in both directions                                                                           |
| Do timers run while hidden?             | At half speed or slower. A 500 ms timer fired about once a second                                                               |
| What happens when the network drops?    | The picture stayed, the clock kept running, and new data appeared on reconnection                                               |
| What if it is refreshed while offline?  | It went blank                                                                                                                   |
| Does it then recover by itself?         | Not within 20 s of the network returning, after 8 s or 16 s offline. On December 29 it recovered once, after about 8 s          |
| Does a saved copy fix that?             | Mostly. It was blank for one to one and a half seconds, then showed its last data until the network returned, and then new data |
| Does it survive an OBS restart?         | Yes                                                                                                                             |

This Mac's clock was within about 25 ms of Apple's time server. A computer with
the wrong time will show the wrong round clock.

## What this changes

- Save the page and its last data on the overlay computer. Do not refresh a live
  source, because even a saved copy goes blank for a moment. The likely cause is
  that OBS's refresh button bypasses saved files at first.
- Leave **Shutdown source when not visible** and **Refresh browser when scene
  becomes active** off. Both reloaded the page each time its scene went live.
  On December 29 the first one also showed an empty frame.
- Vite's default browser target is fine for Chromium 150.
- After a fresh OBS install, open OBS and close it once. In these runs, a new
  browser profile loaded no pages until the second launch.

## Still to check

- Windows. This trial covers one Mac. Every computer that runs overlays at
  events needs OBS 33.0.3 or later.
- A real Convex connection. The test page uses a local server that reconnects in
  a similar way.
- Hours of running. The planned two-hour soak belongs to phase 1.

## Repeat it

On a Mac with OBS in Applications, run this from the repository root after
`pnpm install`:

```sh
node scripts/obs-trial/run.mjs
```

It takes about two and a half minutes. OBS windows open and close. The script
gives OBS a temporary settings folder and stops if OBS opened any other scenes,
so yours stay out of it. It uses free ports and closes only the copy it started,
including after Ctrl-C. Set `OBS_APP` if OBS is somewhere else.
