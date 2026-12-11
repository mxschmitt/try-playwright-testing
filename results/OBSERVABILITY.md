# Theme and live progress follow-up

The later [readiness follow-up](READINESS.md) replaces the main-view image
coverage bar with an explicit ready prompt. Measurements below retain their
original tested source.

The implementation adds a persistent System/Light/Dark selector, matching Monaco
and terminal colors, responsive panels and an editor minimum height while debug
information is open. The theme preference is applied before the app bundle runs.

The execution view now retains Linux preparation alongside Run timelines. It
shows actual kernel download/compile/memory/start phases, lazy image response
bytes, unique completed file ranges, image size, active reads, elapsed time,
Run count, session identity and optional guest-reported Playwright phases.
The Download timings button exports a structured debug report without source
code or program stdout. Runtime diagnostics retain at most the first60 messages;
UI histories and image accounting are bounded.

## Image observation design

The SDK's public boot callback does not expose successful lazy image reads from
its worker. The Pages service worker therefore handles a fixed virtual image
route containing the owner's WindowClient identity and Linux session identity.
It fetches only the original same-origin Chromium asset, keeping that CDN URL,
Request cache mode and Range headers unchanged. A single streamed reader counts
response bytes, with progress messages throttled to250ms. No clone, tee or second
image request is used. Reports go only to the owning window.

The UI distinguishes unique completed image ranges from cumulative response
bytes. Repeated reads can increase the latter. Browser/CDN caches can supply the
bytes; these counters do not claim to measure network traffic or cache-hit rates.
Linux can boot before the complete image has been accessed. Cancelled prefixes
count as received bytes but do not increase completed-range coverage.

A bounded handshake falls back to the ordinary image URL when observation is
unavailable. Existing profiles register the versioned service worker and reload
once after the updated worker claims the page.

## Implementation checks

- 18 stream, ownership, cancellation, fallback and worker-upgrade controls pass.
- 11 image packaging controls pass.
- 55 Chromium and55 Firefox frontend checks pass; the final clock/accounting
  repairs also have a focused check in both browsers.
- The all-project attempt passed124 checks and failed41 WebKit launches because
  this host lacks WebKit's required OS libraries. Those failures are retained
  as environment failures, not Playwright guest failures.
- Ten final mocked-runtime visual checks pass: dark/light/system/manual preference,
  desktop/mobile layout, expanded debug, usable editor, readable output and no
  horizontal overflow or page errors. These are UI checks, not guest evidence.

## Editor visibility repair

A user recording exposed repeated scrollbar changes and line wrapping. There
is no downloaded editor font: its font stack uses installed monospace fonts.
On Linux Chrome, three idle-ready viewport checks did not reproduce continuous
oscillation. A separate regression using the actual application entry point did
reproduce the editor disappearing below the panel when debug details expanded:
at 1280×720 the editor began 20.125px below the panel's bottom edge.

The status area now scrolls independently and reserves scrollbar space. The
editor keeps at least 220px, no longer requests 100% of its parent's height
alongside the status, and cannot make the panel scroll horizontally. Monaco
receives explicit host dimensions only when those dimensions change.

The regression loads the production entry point and styles, with a fabricated
Linux transport. It checks four desktop/mobile sizes with the timeline closed
and open, at device scale factor 2. It samples five seconds at 1280×720 and
45 frames at the other sizes, checking stable geometry, visible code and no
horizontal overflow. The complete Chromium/Firefox frontend suite passes
112 checks after the repair; the production build passes.

An independent visual probe also found stable, fully visible editors on short
desktop and mobile layouts while scrolling the debug area. These are layout
checks, not a reproduction of macOS font rendering or browser guest efficacy.

## Hosted verification

Passed on the actual Pages origin at source
`8a5ec92336d7d56fbad970d1fd663e331bd570ad`, deployed by
[workflow 48855661977](https://github.com/mxschmitt/try-playwright-testing/actions/runs/48855661977).
The service-worker URL and frontend footer both matched the full source hash.
The outer browser was Linux Chrome 159.0.8154.58, with device scale factor 2.

| Check | Result |
| --- | --- |
| Actual Linux boot with image byte progress | Passed |
| Two default Playwright Runs, same Linux, different program identities | Passed |
| Both screenshots | Identical 7,427-byte PNGs |
| Six guest timing phases and separate boot/Run clocks | Captured |
| Image observer after the repeat Run | 142,344,192 bytes covered; 287 requests; zero errors |
| Second controlled tab | Own 64-byte HTTP 206 range and telemetry; no cross-session messages in the main window |
| Reset, syntax failure without a stale PNG, Cancel after stdout, recovery | Passed |
| Dark/light controls and mobile width | Passed |
| Page errors or execution-service requests | None |
| Both qualification and upgrade browsers | Closed; exact outer PIDs independently absent |

The six live layout checks had no measured size, position or font-size
oscillation. The editor remained visible throughout:

| Viewport | Timeline | Frames | Minimum visible editor |
| --- | --- | ---: | ---: |
| 1280×720 | Closed | 301 | 223px |
| 1280×720 | Open | 74 | 220px |
| 1870×1090 | Closed | 73 | 611px |
| 1870×1090 | Open | 74 | 366px |
| 390×844 | Open | 74 | 220px |
| 390×844 after recovery | Open | 74 | 220px |

A separately retained browser profile upgraded from the original unversioned
isolation worker to this versioned worker. It made two navigations, including
one intentional reload, then booted with image observation. Its short-desktop
editor remained fully visible at 620×220px over 120 frames with debug open.
The Light preference was stored successfully.

These checks validate the application layout and real guest integration on
Linux Chrome. They do not directly test macOS rendering. Boot preparation was
2.594s and the two Runs were 24.909s and 19.742s. The repeat Run reported
11.917s loading Playwright and 1.109s launching Chromium. Those are observations,
not a performance improvement claim: the profile-upgrade check overlapped and
caches were uncontrolled. Memory and CPU leak testing was not part of this check.

See the [derived result](observability/summary.json),
[downloaded debug report](observability/timings.json),
[short desktop screenshot](observability/layout-desktop-open.png),
[mobile screenshot](observability/layout-mobile-open.png) and
[completed guest UI](observability/qualified-default-ui.png).
Complete raw receipts remain in ignored local storage; their hash and the
qualification harness hash are retained in the summary. The original hosting
report and its measurements remain as-run.

Reproduce the hosted qualification with a new output directory:

```sh
node scripts/qualify-observability.mjs \
  --url https://mxschmitt.github.io/try-playwright-testing/ \
  --expected-commit 8a5ec92336d7d56fbad970d1fd663e331bd570ad \
  --out .local/new-observability-attempt
```

Set `CHROME_EXECUTABLE` to use an installed Chrome. The transport-fabricated
layout regression runs with the normal frontend suite:

```sh
cd frontend
npx playwright test src/components/App/editorLayout.spec.ts \
  --project=chromium --project=firefox
```
