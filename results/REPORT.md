# GitHub Release and Pages hosting: measured result

The browser-local playground works at
<https://mxschmitt.github.io/try-playwright-testing/> in the tested desktop
Chrome 159.0.8154.58 on Linux. Open it and run the supplied offline example.
No browser-execution server, serverless function or guest Internet relay is used.

The measured deployment is source commit
`400d2851dca624c594edea05369dc1d86a16481d`, built and deployed by
[workflow 48849074440](https://github.com/mxschmitt/try-playwright-testing/actions/runs/48849074440).
These measurements retain that original build. Subsequent theme, progress and
editor changes are recorded in [the follow-up](OBSERVABILITY.md); report-only
commits do not automatically deploy. Observer source is checkpoint `59f1202`, with its exact
file SHA-256 in [summary.json](summary.json).

## What worked and what failed

| Tested path | Result |
| --- | --- |
| Anonymous command-line Release download | Works; tiny range returned 206 |
| Full Release image downloaded during local staging | Exact size and SHA-256 verified |
| Release image downloaded during Actions build | Exact size and SHA-256 verified |
| Browser fetch of ordinary Release asset URL | Blocked by CORS |
| Browser fetch of binary Release API endpoint | Redirect reaches an asset origin without the required CORS header |
| Browser fetch of Release metadata API | Works; does not establish binary access |
| Same-origin Pages image, 64-byte range | Exactly 64 bytes, HTTP 206 and correct Content-Range |
| Same-origin Pages invalid image range | HTTP 416 and correct total length |
| Entire image fetched from Pages | All 213,225,472 bytes match the release's pinned SHA-256 |
| Actual Linux/Node/Chromium/Playwright guest | Passes first/repeat Runs, Reset, failure, Cancel and recovery |

The qualified architecture is:

```text
GitHub Release: chromium.erofs + checksum + distribution materials
        ↓ downloaded and verified by GitHub Actions
GitHub Pages: frontend + SDK + read-only filesystem image
        ↓ browser requests filesystem byte ranges
Unkernel Worker: Linux → Node → Playwright → Chromium
```

The browser does not fetch the image directly from Releases. A service worker
cannot bypass the CORS failure; it supplies isolation for the same-origin Pages
application. GitHub Packages/GHCR was not tested in this experiment.

## Changes required for Pages

The frontend is copied from Try Playwright source checkpoint
`60cffda55e2ce91cbde09777752c3712794fdb00`. Existing playground PRs are untouched.
The experiment changes deployment and asset loading:

- Vite uses `/try-playwright-testing/` as its base path.
- SDK, configuration and image URLs resolve correctly below that base.
- Generated configuration uses relative image/SDK paths, with same-origin
  validation preserved.
- The pinned MIT `coi-serviceworker` adds COOP/COEP on fetched responses.
  A clean first visit reloads once. The resulting page is cross-origin
  isolated with SharedArrayBuffer available.
- The build uses `VITE_LOCAL_ONLY=1`; analytics, bot checks, execution services
  and shared-snippet loading are absent.

No Unkernel kernel or Playwright package patch was needed for this deployment.
The SDK notices, guest notices/package metadata and image source/build references
are retained with the image distribution.
Before deployment, all eleven packaging controls, four Chromium configuration/
quota/server-mode checks and a separate real-browser subpath/fallback check passed.
The production Pages build and GitHub Actions deployment both passed.

## Actual guest checks

The first and repeated default programs ran in the same Linux session, with
different Run identities and actual guest process IDs 128 and 215. Both exited
zero, unmounted their Run workspace and returned identical PNGs:

```text
1280 × 720; 7,427 bytes
SHA-256 0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5
```

Reset completely retired that session and booted another. Invalid JavaScript
exited with a SyntaxError, removed the previous PNG and retired its session.
Cancellation followed observed guest stdout and an actual spawn; it retired the
session and reported failure. A subsequent small program passed in a fresh
Linux session.

There were no page errors or observer overflows, and no execution API or
artifact-upload requests. All 544 recorded image responses were valid HTTP 206
byte ranges. This count covers multiple Linux sessions across the whole
qualification; it is not a first-boot download-byte measurement.

The outer browser closed, and an independent process check confirmed its PID
was absent. The separate fetch-diagnostics browser also closed and was absent.
No local server was needed for the actual hosted checks.

## Timing observations

| Observation | Time |
| --- | ---: |
| Navigation to Linux command readiness, including first-visit reload | 2.755 s |
| Linux preparation, as reported by session-ready | 1.729 s |
| First default Run, already-prepared Linux | 23.396 s |
| Repeated default Run in the same Linux session | 28.414 s |
| Guest Playwright import, first/repeat | 11.723 / 20.260 s |

These are one qualification's observations, not a provider benchmark. The
browser profile was fresh, but the independent full-image HTTP check warmed the
CDN before navigation. Other host activity was not controlled. Reuse was
verified, but the repeat was slower; this is no evidence of a reuse speedup.
The reason for that import-time difference was not isolated here.

This uses the stock product guest and fresh Node/Chromium per Run. It does not
include the separate research variant retaining Node/Chromium or its warmed
Playwright import cache.

## Evidence and reproduction

- [Protocol and scope](EXPERIMENT.md)
- [Machine-readable summary](summary.json)
- [Guest events, process identities and requests](guest-qualification.json)
- [Actual-host HTTP checks, including full image SHA-256](pages-http.json)
- [Browser fetch/CORS results](browser-fetch.json)
- [Initial small-file probe](initial-browser-fetch.json)
- [Timing export](timings.json)
- [Browser cleanup reconciliation](cleanup.json)
- [Screenshot of the working playground](pages-demo.png)
- [First PNG](guest-first.png) and [repeat PNG](guest-repeat.png)

The published browser-fetch log omits temporary signed redirect queries; it
preserves the canonical asset URLs, relevant origins and CORS failures.
See the repository README for commands to rerun the actual-host checks.
`node scripts/check-results.mjs` reproduces the retained image, range, CORS,
PNG, timing, lifecycle and cleanup assertions without another guest launch.

The temporary releases remain available so the demo can be tried and rebuilt.
No AWS resources or execution backend were created. This check does not qualify
Firefox/Safari hosts, guest Internet access, arbitrary snippets, all upstream
Playwright tests, memory/CPU leak behavior or hostile-code isolation.
