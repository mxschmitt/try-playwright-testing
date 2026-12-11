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

## Hosted verification

Pending the new exact deployment. The previous hosting report remains as-run;
new source/timings will be recorded separately after the real browser check.
