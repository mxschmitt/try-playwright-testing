# Try Playwright: GitHub hosting experiment

**Working demo:** <https://mxschmitt.github.io/try-playwright-testing/>.
Use desktop Chrome and click **Run** on the supplied offline example.
The first visit reloads once to activate the isolation service worker.

Use **Theme** to choose System, Light or Dark. The runtime card shows the current
boot or program stage, then **Ready to run** with a **Run code** button.
Open **Show timing timeline** for image-access statistics and other diagnostics,
and **Download timings** for a debug report.
The editor stays visible while the status area scrolls independently.
See the [theme, progress and editor follow-up](results/OBSERVABILITY.md) for
implementation details and verification status.
The [readiness follow-up](results/READINESS.md) explains why image coverage is
not a startup percentage.

The [performance investigation](results/PERFORMANCE.md) traces delivery, boot,
Playwright loading and execution, with image/compression/preload comparisons
and confirmed cache/transport results. Its experimental branch includes a
manual loopback viewer and reproducible measurement helpers. Those experiments
have not automatically redeployed the public site.

The [deeper follow-up](results/PERFORMANCE-DEEPER.md) measures selective worker-cache
preloading, a smaller scoped image, browser range-cache retries and real Pages
HTTP/2 delivery. Its confirmation keeps the full stock image and fresh Node/
Chromium processes per Run.

An isolated public experiment using the browser-local Chromium frontend from
[`mxschmitt/try-playwright`](https://github.com/mxschmitt/try-playwright), source
commit `60cffda55e2ce91cbde09777752c3712794fdb00`.

The verified path is a versioned GitHub Release asset, downloaded and verified
by GitHub Actions, then published alongside the frontend on GitHub Pages.
Linux, Node, Playwright and Chromium execute in the visitor's browser.
There is no browser-execution server or guest Internet relay.

Direct browser downloads from Releases failed CORS checks, including the binary
API redirect. Same-origin image reads from Pages worked. The full image was
downloaded and checksum-verified both during deployment and from the deployed site.

The deployed frontend passed real Chromium guest first/repeat Runs with identical
screenshots, Linux reuse, Reset, syntax failure, Cancel and recovery.
See [the measured report](results/REPORT.md), [raw guest result](results/guest-qualification.json)
and [HTTP diagnostics](https://mxschmitt.github.io/try-playwright-testing/diagnostics.html?autorun).
This is one Chrome qualification, not a performance or memory-leak benchmark.

## Deployment

Run **GitHub Pages experiment** in the Actions tab, with `probe_only` unchecked.
The workflow downloads the pinned Chromium image from the temporary release,
verifies it, stages the pinned SDK and builds with the repository's Pages base
path. Publishing results commits does not automatically redeploy the site.

The `performance_profile` input defaults to **standard**, retaining the original
SDK. Choose **task-preload** to warm the measured task's image regions in the
worker, or **task-preload-cache** to add guarded Playwright compiled-code caches.
All profiles retain the full image and reuse Linux between successful Runs.
The choice is fixed at build time; it adds no per-visitor runtime switch.
See [profile setup and tradeoffs](tools/unkernel/README-PERFORMANCE.md).
Both optional profiles passed a production-build loopback qualification through
the isolation service worker, including first/repeat Runs, Reset and Cancel.
The [shipping report](results/PERFORMANCE-SHIPPING.md) records the checks,
published cache assets and the corrected verification-script failure.

In the controlled offline comparison, median navigation to the first screenshot
was **33.425 s** for current-SDK lazy loading, **22.015 s** for task preloading,
and **18.046 s** for task preloading plus caches. These measurements use a
shaped loopback server and three fresh rows per arm; they are not Pages latency
promises or a comparison with the original standard SDK.

The release image and generated SDK assets are intentionally absent from Git.
Their redistribution notices and source/build provenance must accompany the
release. Never upload credentials or private research journals.

Read [UNKERNEL.md](UNKERNEL.md) for guest preparation and runtime limits.

Check the retained public evidence without launching a browser:

```sh
node scripts/check-results.mjs
```

To reproduce the actual-host checks:

```sh
npm ci --prefix frontend
npx --prefix frontend playwright install chromium
mkdir -p .local
node scripts/http-probe.mjs \
  --url https://mxschmitt.github.io/try-playwright-testing/ \
  --out .local/http-result.json --full-image
node scripts/qualify-pages.mjs \
  --url https://mxschmitt.github.io/try-playwright-testing/ \
  --out .local/new-guest-attempt
```

The qualification requires a new receipt directory. Set `CHROME_EXECUTABLE` if
using an installed Chrome instead of Playwright's downloaded Chromium.
