# Optional performance build: functional qualification

December 11, 2026. Both optional profiles passed the real browser/guest
qualification through the site's isolation and image-observer service worker:
**task-preload** and **task-preload-cache**. This is a loopback preview result,
not a claim that a new public Pages deployment has been qualified.

Use the [profile setup instructions](../tools/unkernel/README-PERFORMANCE.md)
to select a build. `standard` remains the default. The
[performance investigation](PERFORMANCE-DEEPER.md) and its
[nine-row confirmation](../docs/performance-deeper-confirmation.md) contain
the controlled latency results. The functional runs below do not establish
another timing improvement and must not be pooled with those measurements.

## Real first/repeat and lifecycle checks

Each attempt launches fresh outer Chrome 159.0.8154.58, then performs the
authored default program twice, Reset Linux, a syntax failure, cancellation
after actual guest stdout, and a successful recovery program. Successful
Runs retain Linux; each Run has its own workspace and Node process. The
default program launches and closes Chromium on each Run.

| Attempt | Profile | Overall qualification | Service-worker image responses | Accepted caches per default Run |
| --- | --- | --- | ---: | ---: |
| Combined v1 | task-preload-cache | Failed observer; retained as-run | 888 × HTTP 206 | 2 / 2 observed |
| Combined v2 | task-preload-cache | Passed | 888 × HTTP 206 | 2 / 2 |
| Preload v1 | task-preload | Passed | 888 × HTTP 206 | Not enabled |

Both successful qualifications verified:

- Cross-origin isolation, actual service-worker control and an available
  owner-scoped image observer.
- First/repeat screenshots with the same retained Linux session, distinct
  Run identities and distinct actual guest Node PIDs.
- Reset retirement of the previous worker and readiness in a new session.
- A displayed syntax error, retirement of that failed session and zero stale
  screenshot elements.
- Cancellation after a real guest process printed its marker, unsuccessful
  Run status, completed worker retirement and recovery in fresh Linux.
- Four separate session preload completions per attempt, each completing
  all 223 reads with zero errors.
- No frontend page errors, diagnostic/request overflow or execution-API use.
- Browser closure. A later read-only check also found each recorded outer
  browser PID absent; this is not a universal subprocess inventory.

Across the two successful qualifications there are **10 authored guest
program executions**, comprising eight structured Run records and two
separately recorded cancellations, over **eight Linux sessions**. The initial
failed observer attempt retains five additional observed program executions.
Guest PIDs may repeat in different Linux sessions and are not globally unique.

All **six actual retained default PNG files**, including the failed observer
attempt's two files, were independently rehashed: 1,280 × 720, 7,427 bytes,
SHA256 `0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5`.
The four PNGs belonging to successful qualifications match that same fixture.

Image response counts describe observed HTTP response headers, not complete
bodies or wire-byte totals. In the final preload qualifier, **884 keyed image
requests** were captured and required by a gate. Combined v2's optional
key-capture regex was overescaped and captured none; key capture was not a
gate in that controller. Its service-worker, cache-acceptance and lifecycle
checks passed. Missing telemetry is not backfilled from another attempt.

The combined profile reports both guarded cached-data entries accepted in
each default Run: four accepted bundle loads over that successful attempt.
The syntax and recovery probes do not import Playwright, so their zero-load
reports are expected. These are guest-loader reports, not proof inferred from
the presence of cache files. Timing exports retained 49 rows for combined v2
and 47 for preload v1, with the correct second-Run/session identities.

## Preserved observer failure

Combined v1 completed its lifecycle checks but then failed with
`TypeError: Invalid URL` in the qualification harness. The observer flattened
Blob URLs into malformed strings and subsequently reparsed them while checking
for execution-API traffic. The correction preserves URL protocol/path fields
and handles Blob requests separately. This was a local harness defect, not an
identified Unkernel, Playwright or browser defect. The successful retry does
not change v1's failed status.

Exact as-run controller copies are retained for combined v2 and preload v1,
with SHA256 recorded in the public summary. No exact controller copy was
retained for combined v1; its source identity remains unknown rather than
being reconstructed from a later revision.

## Build and artifact identity

The tested frontend was built with runtime edits still uncommitted atop the
displayed footer base `2bd7f96`. The footer is **not a clean source-build pin**.
Current frontend runtime files match commit
`bd04267eb75ff2fdc42866b1bda6f1be63e5de0b`, and no frontend source changes
occurred after that build. The public summary retains actual post-run hashes
for 106 built frontend files and the runtime source files, with frontend asset
inventory SHA256
`13d70312cae5fe54f5c2aeb05759dc6ad22697578b97474fe2adfc96f2f803cf`.
These are retained-file checks, not per-response body hashes.

After qualification, the final combined staging added the Try Playwright MIT
notice and normalized Apache-license line endings. Its **27 SDK/cache runtime
payload files and config bytes are identical** to the combined asset tree
used by the successful v2 qualification. Notice and manifest changes are
recorded separately. Staging the
freshly downloaded published cache assets also succeeds with the same runtime
payload. No additional guest execution is inferred from those build checks.

The [cache prerelease](https://github.com/mxschmitt/try-playwright-testing/releases/tag/performance-cache-20261211-v1)
is published at target commit
`f9d9ddae34c6882c872d634384e85a08f1a9079c`. All **11 files / 3,618,256 bytes**
were downloaded afresh and matched their reviewed source hashes. The release
contains the cache descriptor, six runtime cache/helper assets and four
provenance/license notices. It contains no private raw journals or credentials.
The site's build downloads these assets and publishes them with the frontend;
visiting browsers fetch same-origin cache files, not the GitHub release URL.

## Checks and limits

The production frontend build/typecheck and **19 frontend functional checks**
passed. The final finite suite passed **95 tests, zero failures or skips**, and
retained Pages evidence checks passed. The final 95 include the eight real
artifact-staging checks; the earlier 87-test and eight-test logs remain
retained and must not be added to 95 as independent tests. These commands
reached terminal exit 0. The controlled preview was stopped intentionally;
no browser or preview server is left running for this qualification.

The [reviewed qualification summary](performance/shipping-qualification.json)
records receipt/controller/build/PNG hashes, structured lifecycle witnesses,
source/runtime equivalence, release download verification and control-log
hashes. Raw receipts and screenshots remain in ignored local storage.

This covers fixed offline Chromium programs on one Linux host. It does not
qualify every Playwright API, the upstream suite, Firefox/WebKit, other
languages, every boot/download/Cancel race or memory-leak freedom. Cache-loader
identity mismatch retains ordinary source compilation; missing/corrupt cache
delivery fails preparation visibly. Public CDN deployment qualification is
separate from the successful local preview and published cache prerelease.
