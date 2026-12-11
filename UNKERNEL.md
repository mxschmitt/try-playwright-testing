# Experimental browser-local Chromium

This opt-in frontend runs guest Linux, Node and Chromium inside the visiting
browser, using Unkernel in a Web Worker. The existing server runner remains
the default. Select **This browser (experimental)** or open
`?execution=unkernel`. This first integration supports JavaScript/CommonJS and
Chromium only.

Linux prepares when local mode opens and remains alive between successful
Runs. Each Run mounts a fresh bounded `/work` folder and starts a new Node
process. The example explicitly launches and closes Chromium. Processes and
files elsewhere in Linux can persist: use **Reset Linux** to discard them.
Cancel, failure, switching away from local mode, closing the page and fifteen
idle minutes retire the session. Closing the page relies on browser Worker
teardown; this is not a persistent background runtime.
If cleanup cannot confirm that the old worker stopped, later session creation
remains blocked until the page reloads. Reset does not clear that unknown state.

## Execution boundary

`frontend/src/execution/` exposes an `ExecutionBackend` with a shared request,
streaming updates and response, plus explicit languages, sharing and bot-check
capabilities. Its optional session interface owns prepare, reset, cancel and
dispose. The server adapter preserves the existing HTTP/SSE contract; the
browser adapter lazily imports the guest runtime. Selecting Server never
consults the URL again and does not load the SDK or start Linux.

The App imports only `execution/react`: a generic controller, execution controls
and execution status. The controller coordinates capabilities and session
operations; URL serialization lives in execution preferences. A separate
presentation registry supplies browser-only labels, Linux help, Reset controls
and progress. Backend transport contracts remain independent of React, and App
contains no backend IDs, runtime imports or kernel-specific behavior.

The editor keeps a separate draft and language for each backend. Returning to
Server restores its draft, including Python, Java, .NET and Playwright Test
selections. Browser mode currently accepts JavaScript only. Late shared-code
responses cannot overwrite newer edits or another backend's draft. Mode
changes clear output and close the departing session; pending imports, resets
and preparation errors cannot reactivate or update a later selection.

## Prepare assets

A clone contains source, not a guest image or precompiled SDK assets.
Use Node 24.20 or newer for the SDK tools:

```sh
npm ci --prefix tools/unkernel
node tools/unkernel/stage.mjs \
  --image /absolute/path/to/chromium.erofs \
  --sha256 VERIFIED_IMAGE_SHA256
npm ci --prefix frontend
npm run dev --prefix frontend
```

The staging helper pins Unkernel `0.2.0-261127-3b71fa5`, verifies the supplied
image hash before and after copying, and keeps the SDK's `LICENSE`,
`LICENSE-MIT` and `THIRD-PARTY.md`. Generated assets live in ignored
`frontend/public/unkernel/`. It never downloads or executes a guest image.
Use a new `--out` directory when restaging; `--sdk` can select an already
installed copy of this exact package.

Open `http://127.0.0.1:5173/?execution=unkernel` in desktop Chrome. Vite binds
loopback and sets the required isolation headers. The prepared integration
has been exercised in outer Chrome 158 on Linux; other host browsers and
operating systems need qualification.

### Optional performance profiles

Choose a profile before staging assets. `standard` keeps the original SDK;
`task-preload` and `task-preload-cache` use pinned SDK
`0.3.0-261211-8c60aa6` and the same full Chromium image. Use **Node 24.20 or
newer** and install dependencies with `npm ci --prefix tools/unkernel` and
`npm ci --prefix frontend`. The [performance note](docs/browser-performance.md)
describes measured gains, transfer costs and workload limits.

From a clean checkout without generated `frontend/public/unkernel/` assets,
stage selective warming with:

```sh
UNKERNEL_IMAGE_PATH=/absolute/path/to/chromium.erofs \
BROWSER_PERFORMANCE_PROFILE=task-preload \
node tools/unkernel/prepare-preview.mjs
```

The helper verifies the pinned image and writes same-origin SDK/config assets.
To download instead, set `UNKERNEL_IMAGE_URL` to the pinned release asset.
It does not execute Linux during staging. For restaging into a separate output, use
`stage.mjs --profile task-preload --out NEW_DIRECTORY` with the ordinary image
and SHA256 arguments above.

For the combined profile, first download the exact public cache assets:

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

This also requires the generated output to be absent. Staging checks the
descriptor, cache/helper files, SDK and image pins, and retains their notices.
The cache files are published with the frontend and fetched from the site's
origin on the first Run. Source/runtime rejection falls back to ordinary
compilation; missing or corrupt cache delivery fails preparation visibly.

Build and serve normally after staging. On GitHub Pages, select the same
`performance_profile` in the **GitHub Pages experiment** workflow; the workflow
downloads and verifies the required assets. The default remains `standard`.

### Guest contents

Prepare a Debian 13 **arm64** root based on the pinned Unkernel Debian distro
(`fetchDistro('debian')` in its Node SDK verifies the release image). Inside
that disposable preparation guest, as root:

```sh
apt-get update
apt-get install -y nodejs npm ca-certificates
npm install --prefix /opt playwright@1.64.1
PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
  /opt/node_modules/.bin/playwright install --with-deps --only-shell chromium
```

The final filesystem must retain the distro's boot files, ordinary `user`
account/home, `/dev`, `/proc`, `/sys`, `/run`, `/data`, `/mnt`, `/tmp`, all
installed Node runtime data, Chromium libraries, dynamically loaded NSS
modules and certificate lookup paths. Keep the matching browser revision
installed by Playwright. This experiment does not require hand-pruning.

Export the prepared guest filesystem with ownership, modes and symlinks
preserved, excluding only the **contents** of live pseudo-filesystems and
host mounts. Keep their empty mount-point directories. Pack that normalized
tar with native erofs-utils 1.8.6, for example:

```sh
mkfs.erofs -L kwroot --tar=f -z zstd,9 -C 131072 chromium.erofs chromium.tar
fsck.erofs chromium.erofs
sha256sum chromium.erofs
```

This is an image-preparation recipe, not an automated image builder or a
claim that every resulting filesystem works. Retain exact source/package
versions, the exported tar and image hashes; boot and test the resulting
image separately. The frontend expects `node` on PATH, Playwright under
`/opt/node_modules` and Chromium under `/opt/ms-playwright`. Debian Node
20.19.2 and Playwright 1.64.1 are the measured guest combination. Large images
and corresponding source/build archives belong outside Git. The Unkernel
package identifies its combined license as `MIT AND GPL-2.0-only`; consult
its retained notices and source before redistributing binaries. Guest
packages retain their own notices, including Debian copyright files.

## Static build and configuration

For a frontend with local execution only:

```sh
cd frontend
VITE_LOCAL_ONLY=1 npm run build
npm run preview -- --port 4173
```

The local-only build removes analytics/bot-check bootstrap scripts, does not
initialize Sentry and skips shared-snippet loading. It uses no execution
API, queue, worker service, artifact upload or remote sharing. A static host
still supplies the frontend, SDK and lazily read image ranges.

The optional `/unkernel/config.json` schema is:

```json
{
  "sdk": "/unkernel/sdk/web.mjs",
  "images": { "chromium": "/unkernel/chromium.erofs" },
  "memoryMiB": 2048,
  "cpus": 4,
  "timeoutMs": 180000,
  "nodePath": "/opt/node_modules:/usr/lib/node_modules:/usr/local/lib/node_modules",
  "browsersPath": "/opt/ms-playwright"
}
```

SDK/image URLs must be same-origin and have no credentials, query or fragment.
Memory is 512–4096 MiB, CPUs 1–8 and timeout 1000–180000 ms; values are bounded
integers. Unknown options are rejected. A missing config uses these defaults.
Changing a config does not mutate an already running Linux session: Reset or
reload before using the new settings.

The build helper can additionally write a `performance` object with `profile`
(`task-preload` or `task-preload-cache`), `imageSha256` and `sdkVersion`. Only the
qualified image/SDK identity is accepted. This config is produced by verified
staging; editing the metadata does not verify replacement image or SDK bytes.
Omitting it preserves the standard behavior. Profiles explicitly enable the
SDK's block-keyed HTTP cache turns; the image observer preserves those keys
while retaining a fixed same-origin image destination. URL query parameters
cannot select a performance profile.

Use an origin root with HTTP byte ranges, correct JavaScript/WebAssembly MIME
types and these response headers:

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Without cross-origin isolation, local mode fails with a visible explanation.
Keep development listeners on loopback; use ordinary HTTPS hosting for an
intended public deployment. Do not open `index.html` directly.

## Optional Internet access

The supplied `page.setContent()` example works offline. To enable public
website navigation, a site owner can set `"wisp": "wss://relay.example/wisp/"`
in the static config. Loopback `ws://` is also accepted for development.
The relay must accept the page's exact Origin and the SDK's bare Wisp v1
WebSocket client. No relay is included or started by this PR.

Guest traffic passes through that relay while Playwright and Chromium execute
in the browser tab. Normal Chromium/Node certificate verification stays on.
Configure relay authentication, destination/port limits and private-network
denial for the deployment's audience; an Origin check alone is not
authentication. Do not put credentials in the config URL.

## Progress and limits

The timeline separates Linux preparation, Run workspace setup, process spawn,
program execution, output collection and cleanup. Its times are outer-page
observations. **Running your program** includes Node initialization, Playwright
loading, browser startup, page actions, screenshot generation and browser close.
**Collecting screenshots and output** only copies already generated artifacts.
The supplied local example logs program entry and separate `console.time`
intervals for imports, browser launch, page work, screenshot and close. Those
guest clocks are separate from outer observations; do not sum nested intervals.
The downloadable timeline contains IDs/timings, without source or output.

Optional profiles also emit the selected profile and image/SDK pins, structured
preload start/end/error events, and guest-cache acceptance/fallback counts.
Cache counts are guest-loader reports emitted at process exit. Runtime/source
cache rejection falls back to ordinary compilation. Preload completion describes
the fixed warming plan, not completion of an entire-image download or proof
that arbitrary programs will be faster.

Snippets are limited to 1 MiB, console output to 1 MiB, `/work` growth/writes
to 20 MiB and entries to 256. Artifact symlinks are refused and old Blob URLs
are revoked on the next Run or when local mode closes. These controls concern
the host-mounted work folder; they do not establish hostile-workload isolation
or a memory-leak guarantee. Traces download locally because a remote Trace
Viewer cannot fetch this page's Blob URLs.

This PR does not qualify Python, Java, C#, TypeScript transpilation, Playwright
Test, arbitrary websites, all upstream tests, browser retention or production
resource behavior. The existing service/E2E stack remains separate.
