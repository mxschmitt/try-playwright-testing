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
path. Publishing source commits does not automatically redeploy the site.

The `performance_profile` input defaults to **standard**. Optional
**task-preload** warms the default task's image regions; **task-preload-cache**
also adds guarded Playwright compilation caches. All retain the full image
and reuse Linux. See the [performance findings and tradeoffs](docs/browser-performance.md)
and [local setup](UNKERNEL.md#optional-performance-profiles). These are build-time
choices; pushing source does not redeploy the site.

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
