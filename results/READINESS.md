# Readiness and on-demand image access

The previous main-view image bar looked like a download stuck at 4.3%.
It measured unique image ranges accessed, not startup completion.

## Reproduced behavior

A fresh Chrome context on the actual Pages deployment
`8a5ec92336d7d56fbad970d1fd663e331bd570ad`, at device scale factor 2,
reproduced the user's screenshot:

- Linux ready, zero programs run.
- 9,175,040 bytes accessed: 8.75 MiB of the 203.35 MiB image.
- 27 image reads, zero active requests, zero errors.
- The Run button remained enabled throughout five idle samples.

Clicking Run then completed the actual default Playwright program. Image
coverage advanced to 142,344,192 bytes across 287 requests. The program exited
zero and returned the expected 7,427-byte PNG, SHA-256
`0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5`.
Six program timings were captured. No page error occurred, and the browser
closed with its exact outer PID independently absent.

The idle state had no pending image download. Unused image ranges can remain
unaccessed indefinitely. The misleading progress presentation needed repair.
Complete baseline receipts remain in ignored local storage.

## Change

- The main view says **Ready to run** and explains that startup is complete.
- An inline **Run code** button executes the current editor contents through
  the existing execution controller. Loading the page does not run the program.
- Frozen startup timing is labeled **Booted in …**.
- The image bar is removed. Image coverage, read counts and response bytes stay
  under debug details, with an explicit explanation that coverage is not
  startup progress or download completion.
- Actual SDK-reported runtime download progress remains visible while preparing.
  On-demand image reading is preserved.

The application shell still imports only the generic execution facade. The
status view receives a generic run callback, using the same controller and
workspace lifecycle as the toolbar.

## Verification

The two new actual-entry UI regressions passed in Chromium and Firefox.
They use a fabricated SDK transport and cover readiness, no automatic execution,
the inline Run path with current editor contents, hidden coverage statistics,
and an SDK-shaped download-progress callback ending at readiness.

All 116 Chromium/Firefox frontend checks and the production build pass.
Exact hosted-source verification is recorded below once complete.
The original [hosting report](REPORT.md) and
[theme/layout qualification](OBSERVABILITY.md) remain as-run.
