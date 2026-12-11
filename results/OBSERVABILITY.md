# Theme and live progress follow-up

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
at 1280×720 its visible height was −20.125px.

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

Pending the new exact deployment. The previous hosting report remains as-run;
new source/timings will be recorded separately after the real browser check.
