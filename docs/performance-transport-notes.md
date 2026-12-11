# Transport preparation, December 11, 2026

This is source review, static preparation and finite HTTP controls. No new
browser/guest benchmark was launched by this work. The root controller owns
serialized measurements. Shared dependencies, baseline SDK and image are
unchanged.

## Pinned baseline and existing mechanisms

The baseline is Unkernel `0.2.0-261127-3b71fa5`. Its published `dist/web.mjs`
SHA256 is `4a288b646d77858c3d408080031bf8050c5f64a05d76b024bad68bb016cd37be`.
The package's embedded Worker and readable `_chunks/core.mjs` implement:

- 256KiB chunks by default; adjacent missing chunks are coalesced up to a
  4MiB request. Completed chunks and in-flight promises remain in that worker.
- Adaptive sequential read-ahead, initially four chunks and doubling up to
  4MiB. `prefetch:false` disables header prefetch/background warming, **not**
  this read-ahead.
- An opening range with `cache:"no-cache"`. With an opening validator, later
  ranges try `force-cache`, then `reload` if validation fails. Without one,
  they use ordinary fetch. These are SDK request policies, not measured
  HTTP-cache acceptance.
- `HttpDiskSpec` forwards `chunkSize`/`prefetch`, but not baseline
  `HttpBaseOptions.readAhead`/`maxRequest`. Passing extra options to the
  application spec does not activate those private controls.
- A prefetch equal to image size starts a plain streaming GET and fills the
  SDK's own chunk map. `open()` returns before that stream necessarily ends;
  kernel/program completion does not prove all background bodies finished.

Read the installed `dist/_chunks/index.d.mts` interfaces `HttpBaseOptions`,
`HttpBase`, `HttpDiskSpec` and `CreateKernelOptions`, plus `web.mjs`'s
`webDevices.http` and embedded `HttpBase.open`, for the exact contract.

## Full buffers and trace ranges

There is **no supported bytes/buffer distro spec in worker mode**, in either
baseline or the staged newer SDKs. `DiskSpec` contains file/http/data; file is
Node-only. The worker guard explicitly rejects a custom `BlockDevice` distro
because its methods cannot cross to the worker. A custom memory block device
is inline-only, which changes the execution architecture.

Use `disk:{mode:"http",prefetch:IMAGE_BYTES}` for a genuine SDK streaming
prefetch arm. Charge its complete transfer and wait for real server response
completion if calling it fully prefetched. A separate page fetch followed by
ordinary ranges would test ambiguous HTTP-cache reuse instead.

Private preparation helpers, under `.local/performance/transport/`:

- `prepare-read-ahead.py`: fail-closed exact-baseline generator for 0, 1MiB or
  stock 4MiB embedded-worker read-ahead. It copies into a new directory and
  preserves every other SDK asset. Syntax checked; not materialized/launched.
- `prepare-hot-ranges.mjs`: bounded offline union of completed SW or server
  response intervals, splitting at a maximum 4MiB. It never fetches anything.
  `default-program-hot-range-proposal.json` derives 31 merged regions,
  54 bounded requests and 141,819,904 covered bytes from the retained
  readiness attempt, for image SHA
  `cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651`.
  This is one fixed program's response trace, including read-ahead, not exact
  file demand or evidence that other programs need these regions. Another
  compression/layout requires a new trace.

## Earlier experiments to preserve

The cdp-lab report `results/unkernel-playwright-development.md`, “Embedded-worker
read-ahead transfer diagnostic”, retains stock versus zero read-ahead:
143,917,056→133,169,152 image-response bytes and 288→358 requests per Run.
That 7.47% body reduction is one ordered transfer diagnostic, not a causal
startup-speed result.

The later matched comparison in
`results/unkernel-upstream-compatibility-performance.md` combines asynchronous
CacheStorage persistence **and** zero read-ahead. It reduces two-Run body
demand 43.74–50.37%, but all six first/repeat click medians become slower on
the fast local connection. Chromium first/repeat:
15.328→16.180s / 15.129→15.750s. Do not repeat the combined arm as if it were
an untested latency fix or attribute it to only one change. Those images,
fixtures, source versions and hosts differ from this new protocol.

## Current observer cost

`frontend/public/image-observer.js` checks its owning window with
`clients.get()` and `clients.matchAll()` for each image request. It creates
one fetch of the original asset, observes one streaming reader, and returns
the same chunks through a new response. It contains no second download,
body clone or full-body buffer. Start/end messages are immediate; progress is
limited to once per 250ms **per request**. The COI worker adds response headers.
The diagnostics store also bounds rows/logs and throttles published snapshots.

The actual performance cost remains unmeasured. Native isolation versus real
COI-service-worker mode compares their whole paths; it does not independently
isolate telemetry overhead.

## Separately staged newer packages

Registry metadata, tarballs, decoded npm provenance and complete per-file
inventories are retained under `.local/performance/transport/`. Tarball npm
SHA512 and SHA1 plus inventory count/size were verified before extraction;
no package scripts or Node SDK entry points ran.

| SDK | Source revision | Tarball SHA256 |
| --- | --- | --- |
| `0.3.0-261208-e33fa0c` | `e33fa0cd7c874eda0f3d586eb58832b14ccea7b1` | `0b150f2c66cba963174b7a90ff82a08b4a1e536b022313e19a893f5f78a24926` |
| `0.3.0-261211-8c60aa6` | `8c60aa603a3e57e385b2abc7217702faf9a6cf81` | `8171889657a74a951d824f1bc9ab8b0347b3f124aa313a3cf4f6acd64ec75a74` |

Paths are
`.local/performance/transport/assets/unkernel-VERSION/package/dist`.
Each directory has its coherent JS/core/Wasm package. The npm SLSA payload
names the full commit; `git ls-remote` independently matches each release
tag. Attestation signatures were not independently verified.

Current npm `latest` is the December 11 version. The originally suggested
`0.2.0-261208-c8f6393` returns npm404 and is absent from current registry
versions/published tags. The actual December 8 release is the first row above.
Its release notes identify LZ4 EROFS bounce-buffer fix #260 and startup/cache
fixes #275/#257. These are source-reported changes, not new local runtime
results. The image investigator has independently prepared LZ4 candidates.

Primary references:
[December 8 release](https://github.com/pithings/unkernel/releases/tag/v0.3.0-261208-e33fa0c),
[December 11 release](https://github.com/pithings/unkernel/releases/tag/v0.3.0-261211-8c60aa6),
[npm metadata](https://registry.npmjs.org/unkernel/latest).

Compatibility cautions:

- Latest requires host Node>=24.20; the current Node24.15 was not upgraded.
  Static extraction and browser-only SDK use avoid executing its Node entry.
- Static TypeScript contracts pass for all three SDK declarations on the
  consumed browser API: support/kernel, MemoryFs/FsError, command execution,
  mounts, process streams/end and stop. This does not prove a guest boots.
  An initial authored fixture incorrectly narrowed two nullable/optional
  types identically in all versions; its failed log remains retained.
- December 11 adds browser `cacheTurns:true` by default and `?kwb=<block>`
  image URLs. The current owner-scoped observer rejects any query. The
  benchmark wrapper sets `cacheTurns:false` in **both** arms; baseline ignores
  the unknown field. A production swap using default `cacheTurns` needs a
  separately tested route adaptation. December 8 does not have this option.
- Newer releases change JIT, SMP scheduling, guest ASLR defaults and HTTP
  behavior. A whole-release SDK/kernel comparison cannot attribute a gain to
  one SIMD lowering or to #260. Do not mix JS from one release with another
  release's kernel.

## Local benchmark server contract

`scripts/performance/server.mjs` exports `startPerformanceServer()`:

```js
const server = await startPerformanceServer({
  distRoot,
  sdks: {stock: baselineDist, latest: latestDist},
  images: {stock: {path: imagePath, sha256: imageSha256}},
  port: 0, nativeIsolation: true,
});
await server.prepareCompression(); // Outside timed navigation; optional.
server.setVariant({
  id: 'latest-gzip', sdk: 'latest', image: 'stock',
  cpus: 4, memoryMiB: 2048, contentEncoding: 'gzip',
  disk: {mode: 'http'},
  shaping: {latencyMs: 0, bytesPerSecond: 0, burstBytes: 65536},
}, {browserClosed: true});
// Controller owns browser lifecycle and observation deadlines.
const receipt = server.snapshot();
await server.stop();
```

The listener binds only `127.0.0.1`. It maps the fixed image URL and complete
SDK directories, emits a per-arm SDK wrapper/config, supports exact/open/suffix
206 ranges, HEAD/416, MIME and validators, and prevents path/symlink escapes.
Changing arms requires explicit prior-browser closure and no active responses.
`nativeIsolation:false` leaves isolation headers to the real COI worker.

The bounded request ledger records class/range/status, headers/first writable
callback/end clocks, completion/errors, attempted/confirmed/ambiguous body
bytes and representation metadata. Counters are server body writes, not
TCP traffic or proof of browser receipt.

One shared token budget limits body bytes across all connections. It holds
the queue through writes; blocked-write time earns no new credit. This is a
conservative synthetic response-rate instrument, excluding TCP/TLS/DNS/loss.
Fixed response latency is charged before headers.

`contentEncoding` defaults to `identity`. Optional gzip level6 precompresses
static JS/MJS/CSS/Wasm/JSON before navigation; timed requests never compress.
Accept-Encoding is honored and Vary/encoded length/decoded size are recorded.
Images and ranges always remain identity, as do the tiny generated config
and wrapper. Brotli is not implemented. Preparation metadata exposes its
inventory, sizes and excluded elapsed time.

Syntax plus 12 finite HTTP controls pass, including gzip raw-byte roundtrip,
negotiation/range exclusions, shared shaping, cancellation, immutable-source
guards, ledger bounds, both isolation modes and exact listener closure.
Receipts are private under `.local/performance/transport/`; these controls
are not browser benchmarks or application performance evidence.

## Receipt summaries

The read-only summarizer runs without SDK imports or browsers:

```sh
node scripts/performance/summarize.mjs \
  --json .local/performance/new-summary.json \
  --csv .local/performance/new-summary.csv \
  .local/performance/runs/ATTEMPT/result.json
```

Outputs must be new. JSON preserves incomplete/failed attempts, unknowns,
source/helper hashes, phase evidence, separate outer/page/guest clocks,
server-byte classes, sampled resources and recorded cleanup checks.
Compile and streaming-download intervals can overlap. Guest timers and
page-observed program stages are different observations; they are not added
to an enclosing Run total. A download's reported total0 stays unknown, with
the raw reported value retained. Cumulative sampled CPU uses its maximum,
not a sum of successive snapshots. Intermediate HTTP snapshots remain partial.

CSV has one row per Run, or one row for a failure before any Run. Its
`attempt_*` fields repeat and must not be summed across those rows.
Eleven pure accounting controls pass. SDK version/source fields remain null
when the controller did not capture them; staging receipts supply separate
package evidence rather than silently filling missing as-run provenance.
The source `kind` is retained. `timingEligible` requires finalized success,
no recorded error/cleanup error and all recorded cleanup checks true;
cache-generation preparations are retained and excluded. Per-Run cache
acceptance, identity and individual phase statistics remain intact, while
generation summaries contain metadata, receipts and file pins without cached
data payloads. Idle endpoint observations and their CPU/RSS deltas are kept
separately from reported deltas and do not establish a leak.
