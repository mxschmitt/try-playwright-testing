# Optional browser performance profiles

Keep `standard` for the original runtime. Opt into `task-preload` to overlap
the measured offline example's image reads, or `task-preload-cache` to add
runtime- and source-guarded Playwright compiled-code caches. These are site
build choices. Visitors receive the selected profile from static config.

| Build profile | SDK | Behavior |
| --- | --- | --- |
| `standard` | `0.2.0-261127-3b71fa5` | Original lazy image loading |
| `task-preload` | `0.3.0-261211-8c60aa6` | Four background loops warm the frozen task plan through the actual worker cache |
| `task-preload-cache` | Same pinned current SDK | Task warming plus guarded caches for two exact Playwright bundles |

All three publish the same **213,225,472-byte Chromium image**, reuse Linux
between successful Runs and start fresh Node/Chromium processes for each Run.
This does not retain a running browser between Runs. Reset, Cancel and failure
keep the ordinary worker retirement and cleanup rules.

## What was measured

The [nine-row confirmation](../../docs/performance-deeper-confirmation.md)
measured median navigation to the first decoded offline screenshot at
**33.425 s** for current-SDK lazy demand, **22.015 s** with task warming and
**18.046 s** with task warming plus caches. Each arm had three fresh outer
browser/Linux rows and two Runs per row. The baseline used the current SDK
with explicit HTTP cache turns; it is not the `standard` profile's older SDK.

The server model added 40 ms before response headers and shared a 20 MiB/s
body budget. Those figures are controlled loopback observations, not measured
Pages download speeds or a promise for other devices and programs. Both
optimized arms transferred 4.65% more image body bytes, and their sampled
peak summed RSS increased. The report retains the transfer/resource details
and sampling limitations; it establishes no memory-leak guarantee.

The frozen plan covers 223 ranges / 141,819,904 bytes in 256 KiB chunks for
one exact image and task. Demand reads remain available. Adaptive read-ahead
and overlap mean actual response bytes can exceed the plan. Image coverage
is not startup progress and need not reach 100%.

## GitHub Pages

Run the **GitHub Pages experiment** workflow with `probe_only` unchecked and
select `performance_profile`. Its default is `standard`.

For `task-preload-cache`, the workflow downloads only these named files from
release `performance-cache-20261211-v1` in the current repository:

```text
descriptor.json
compile.cjs
preload.cjs
spec.cjs
coreBundle.bin
utilsBundle.bin
metadata.json
CACHE-ASSETS.md
LICENSE-PLAYWRIGHT
NOTICE-PLAYWRIGHT
LICENSE-TRY-PLAYWRIGHT
```

The download uses the workflow's read-only repository token. No token enters
the frontend. The stager checks the descriptor, every required cache file,
original source pins and the exact SDK/image bytes before publishing assets.
Missing or changed release assets fail the build. Public releases contain only
the reviewed caches and their provenance/notices; private journals and image
build environments stay outside Git and deployment output.

The cache assets are published alongside the frontend, not fetched directly
from GitHub Releases by the visiting browser. The browser fetches and hashes
them on its first Run. Subsequent Runs reuse the host-side payload and mount
a fresh read-only cache alongside the fresh workspace. The guest loader checks
the actual Node/V8 identity, source and cache hashes before using either entry.
Rejection falls back to source compilation; a cache mount is not proof of
acceptance. Missing or corrupt downloaded cache assets fail preparation visibly.

## Local build

Use **Node 24.20 or newer** for the optimized SDK. Install both pinned SDKs:

```sh
npm ci --prefix tools/unkernel
npm ci --prefix frontend
```

Prepare a new asset output using the ordinary preview helper:

```sh
UNKERNEL_IMAGE_PATH=/absolute/path/to/chromium.erofs \
BROWSER_PERFORMANCE_PROFILE=task-preload \
node tools/unkernel/prepare-preview.mjs

VITE_LOCAL_ONLY=1 npm run build --prefix frontend
```

The preview helper verifies the image, stages the selected SDK and writes
same-origin config. It requires `frontend/public/unkernel/` to be absent: use
a clean checkout, or explicitly remove that generated directory before
restaging. See [the main setup](../../UNKERNEL.md)
for image provenance, preview serving and isolation headers.

For the combined profile, download the exact release files into an ignored
local directory first:

```sh
mkdir -p .local/performance-cache
for asset in descriptor.json compile.cjs preload.cjs spec.cjs coreBundle.bin utilsBundle.bin metadata.json CACHE-ASSETS.md LICENSE-PLAYWRIGHT NOTICE-PLAYWRIGHT LICENSE-TRY-PLAYWRIGHT; do
  gh release download performance-cache-20261211-v1 \
    --repo mxschmitt/try-playwright-testing --pattern "$asset" \
    --dir .local/performance-cache
done

UNKERNEL_IMAGE_PATH=/absolute/path/to/chromium.erofs \
BROWSER_PERFORMANCE_PROFILE=task-preload-cache \
BROWSER_PERFORMANCE_CACHE_DIR="$PWD/.local/performance-cache" \
node tools/unkernel/prepare-preview.mjs
```

The public helper `stage-performance.mjs` can also stage a separate SDK tree
directly. Its inputs are `--profile`, `--sdk-dist`, `--image`, `--out` and,
for the combined profile, `--cache-dir`; `--out` must be a new directory.
Its manifest records the exact source inventories, plan and derived files.
Staging executes no browser or guest and does not replace functional checks.

## Observe and verify

The runtime diagnostics record the effective profile and SDK/image identity,
preload start/end/error messages, and guest-reported accepted/fallback/disabled
cache counts at process exit. Structured preload messages remain observable
after the raw runtime-log display reaches its limit. Download the timing report
to inspect them. Guest cache rejection should leave a successful ordinary
program successful; worker-stop uncertainty still blocks another boot.

Run the finite staging and observer checks without launching a browser:

```sh
node --test scripts/image-observer.test.mjs \
  tools/unkernel/prepare-preview.test.mjs tools/unkernel/stage-performance.test.mjs
```

Then qualify the built site separately with real first/repeat Runs, screenshots,
Reset, syntax failure, Cancel/recovery and actual cache acceptance. The frozen
offline performance comparison does not establish those checks for a new
deployment or arbitrary programs.
