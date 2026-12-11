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
The original [hosting report](REPORT.md) and
[theme/layout qualification](OBSERVABILITY.md) remain as-run.

The fix is deployed at
`f73114b71f6c782b4e2aad10dcc7bb766c1a0c00`, from successful
[workflow 48858119932](https://github.com/mxschmitt/try-playwright-testing/actions/runs/48858119932).
A fresh Linux Chrome 159 context verified the exact frontend/footer and
service-worker source, dark mode and device scale factor 2.

| Live check | Result |
| --- | --- |
| Ready view | Explicit prompt, enabled Run code, no image bar or visible coverage percentage |
| Idle for 2.5s | Zero program spawns or Run starts |
| Inline Run code | Exactly one actual guest program, exit zero |
| Screenshot | Expected 1280×720 PNG and SHA-256 |
| Image access | 9,175,040 → 141,819,904 bytes, 27 → 286 reads, zero active requests/errors at capture |
| Guest diagnostics | Six program stages and six timings |
| Desktop editor, timeline closed/open | At least 236px / 220px visible, stable dimensions |
| Mobile viewport, timeline closed/open | At least 220px visible, stable dimensions |
| Frontend errors or execution-service requests | None |
| Browser cleanup | Closed; exact owned outer PID independently absent |

The main view remains unambiguous even though the underlying lazy image
coverage is still below 100%. These checks validate UI and execution integration
on Linux Chrome; they are not physical-mobile/macOS tests, a performance
comparison or a memory-leak benchmark.

See the [derived result](readiness/summary.json),
[ready desktop](readiness/layout-desktop-closed.png),
[ready mobile](readiness/layout-mobile-closed.png),
[completed Run](readiness/run-complete.png),
[boot debug export](readiness/boot-report.json) and
[Run debug export](readiness/run-report.json).
Complete raw receipts remain in ignored local storage; their hashes and the
qualification harness hash are retained in the summary.

Reproduce with a fresh output directory:

```sh
node scripts/qualify-readiness.mjs \
  --url https://mxschmitt.github.io/try-playwright-testing/ \
  --expected-commit f73114b71f6c782b4e2aad10dcc7bb766c1a0c00 \
  --out .local/new-readiness-attempt
```

Set `CHROME_EXECUTABLE` to use an installed Chrome. The browser closes after
the bounded qualification.
