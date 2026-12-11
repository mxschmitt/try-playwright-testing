# Stock cached-data arm: prepared integration

December 11, 2026. The benchmark-only implementation is prepared but has not
been syntax-checked, staged, run in a browser or functionally qualified in
this record. Active timing rows were left undisturbed. This is a concrete
next experiment, not an established speedup.

The retained ARM64 Node 20.19.2 stock caches match the image's exact
Playwright 1.64.1 `coreBundle.js` and `utilsBundle.js` source hashes.
The six cache/helper inputs total 3,230,492 bytes. The earlier v13 delivery
also included a 1,331-byte descriptor, making its total 3,231,823 bytes.
This overlay embeds the pins in its adapter instead. Pins are in
`scripts/performance/cache-extension.mjs`; the exact local input paths were
previously verified in `.local/performance/runtime/retained-inputs.json`.

## Mechanism

`cache-stage.mjs` creates a **new** SDK overlay directory after verifying
all six retained regular files. Its entry imports/reexports the selected
original SDK. Existing SDK/image files and the frontend are untouched.
The original SDK identifier must remain in the benchmark server's `sdks`
registry alongside the new overlay identifier.

The adapter wraps only the fresh `/work` mount and the exact existing Node
invocation. After mounting `/work`, it fetches and hashes the six assets,
then mounts a fresh read-only `MemoryFs` at `/work/cache`. It adds
`--require /work/cache/preload.cjs` to the Node arguments. It leaves
`NODE_OPTIONS=--unhandled-rejections=strict` unchanged. Node is spawned once;
the editor program still starts and closes Chromium in its ordinary way.
The cache mount unmounts before `/work`; failure blocks reuse and propagates
to the existing product's Linux-retirement path.

Asset bytes are retained only in that kernel adapter for subsequent Runs.
Each Run still gets a new workspace/cache filesystem and Node process.
First-Run asset fetch/hash/mount cost must be included in complete Run timing;
repeat Runs may reuse fetched bytes. The extra nested 9p mount and guard work
may offset some compilation savings.

The original retained preloader checks Node/V8/architecture, cached-data
version tag, module wrapper, helper metadata, exact source/payload hashes
and V8 acceptance. Before-evaluation guard failures fall back to the original
loader. Errors during evaluation propagate without a second evaluation.
It reports `execArgv` and `NODE_OPTIONS` but does **not** validate them.
The adapter therefore enforces the exact incoming playground invocation;
`cache-receipt.mjs` additionally requires the expected invocation and both
accepted bundle loads, with no disabled/fallback/extra rows.

## Qualification before measurement

After the quiet window, run syntax checks and the finite
`cache-receipt.test.mjs` controls. Those fabricated receipt tests qualify
only the receipt reader; they do not qualify the SDK adapter or caches.
Review/probe successful nested mounting, child-before-parent unmount,
failed fetch/hash cleanup, cancellation and fresh second Run.

Stage into a new directory outside the immutable frontend builds:

```sh
node scripts/performance/cache-stage.mjs \
  --source-dir RETAINED_STOCK_CACHE_DIRECTORY \
  --out .local/performance/cache-overlay-v1 \
  --sdk-id ORIGINAL_SDK_ID
```

Add that directory to a new benchmark configuration's `sdks` map. A new arm
can select the overlay without changing `server.mjs`, the frontend or an
image. The controller still needs a small explicit qualification hook:
call `qualifyStockCacheReceipt(row.output)` after **each** successful Run,
and preserve the returned identity and phase observations. The original
PNG/effect, timing, fresh-process and cleanup checks remain required.
The optional `try-playwright:performance-cache` events identify asset,
mount, spawn and release stages; the existing observer does not yet collect
that additional event type.

One real smoke must show both entries accepted under the selected SDK and
the unchanged offline task/PNG. Only then schedule an interleaved stock
versus stock-cache comparison with identical frontend, SDK, image and
Chromium lifecycle. Do not use silent fallback as a successful cache arm.
