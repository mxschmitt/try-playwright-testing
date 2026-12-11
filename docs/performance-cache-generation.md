# Cache tag mismatch and fresh guest generation

December 11, 2026. The retained stock-cache smoke ran the default task
successfully, but its cache guard rejected the runtime identity. It is
excluded as a cache success. The old cache files and metadata are preserved.

The old descriptor expected V8 tag **288914376**. SDK
`0.3.0-261211-8c60aa6` actually reported **2960025426**, with the same image,
Node 20.19.2, V8 `11.3.244.8-node.38`, ARM64/Linux, CommonJS wrapper and
explicit Node flags. Its preloader reported `available:false` and did not
attempt cached compilation. The program fell back to stock loading and
exited zero. That behavior is the intended guard.

## Source-supported explanation

Node 20.19.2's bundled V8 implements `CachedDataVersionTag()` as a hash of:

1. V8's version hash.
2. V8's flag-list hash.
3. Detected CPU features.

Matching version strings therefore do not guarantee cache compatibility.
The reviewed `deps/v8/src/api/api.cc:3027` contains that implementation.
On Linux ARM64, `deps/v8/src/base/cpu.cc:744–746` obtains JSCVT, dot-product
and LSE support from the process's HWCAP values.

Unkernel's `src/a64/common.zig` at `3b71fa5` declares eight optional
implemented features. At `8c60aa603a3e57e385b2abc7217702faf9a6cf81` it
additionally declares `jscvt` and `dotprod`. Its source states that enabled
implemented ISA features are advertised through `AT_HWCAP`.
The expanded virtual CPU is a concrete explanation for why a newer SDK
can invalidate caches even though its root image and Node binary are unchanged.

Fresh generation has now completed in **both** pinned guests using the same
image, default task, generator, helper hashes and explicit Node invocation:

| Guest SDK | V8 cache tag | `AT_HWCAP` | `AT_HWCAP2` | Additional `/proc/cpuinfo` features |
| --- | ---: | --- | --- | --- |
| `0.2.0-261127-3b71fa5` | 288914376 | `0x2209fb` | `0x0` | — |
| `0.3.0-261211-8c60aa6` | 2960025426 | `0x3229fb` | `0x0` | `jscvt asimddp` |

Both reported 4 KiB pages, Node 20.19.2, V8 `11.3.244.8-node.38`,
ARM64/Linux, the same CommonJS wrapper hash,
`--require /work/cache/generate-preload.cjs` and
`NODE_OPTIONS=--unhandled-rejections=strict`.
The observed HWCAP difference is `0x102000`, the JSCVT and ASIMDDP bits.
This directly measured comparison agrees with the V8 source mechanism and
Unkernel's expanded feature mask. It is stronger than matching version
strings, but it is not an isolated one-feature toggle experiment or a
measurement of V8's internal flag-list hash. No host flag, CPU-feature setting
or stored cache tag was modified. This is a compatibility constraint, not an
established upstream defect.

The official source bytes, retrieval URLs and SHA-256 values are retained in
`.local/performance/runtime/tag-source-v1/`. Those include the exact Node
20.19.2 sources and both pinned Unkernel revisions.

## Completed generation experiment

The new generation overlay imports the original selected SDK. It mounts only
three small, read-only trusted helpers at `/work/cache`, and adds
`--require /work/cache/generate-preload.cjs` to the ordinary fresh Node
invocation. The editor's default task and Chromium lifecycle remain intact.
Each generation row used exactly **one Run**, marked `generateCache`, and
is excluded from timing comparisons.

The guest preloader checks the runtime, wrapper and exact two stock source
hashes. It compiles/evaluates each CommonJS bundle once using the retained
compiler helper. At successful process exit, after the default task, it
serializes **new** cached data and records the actual runtime identity,
source hashes, helper hashes and CPU capabilities. It never loads or edits
the old cache metadata.

Generated metadata and binaries are written into the fresh `/work` filesystem.
Before child/parent unmount, the adapter captures four bounded files into
`window.__cacheGeneration`, with exact byte counts, hashes and base64 content.
The controller exported them into a new run's `generated-cache/` directory
after the task/PNG passed and before closing the outer browser.

These caches are warmed by the default task, unlike a require-only generator.
Any subsequent gain must be described as the effect of this newly generated
cache, not attributed solely to repairing the tag mismatch.

The retained preparation rows are:

- `.local/performance/runs/prepare-cache-generation-1/`: current SDK, Run
  21,703 ms, generated cache payload 3,595,536 bytes; four exported files total
  3,598,360 bytes including metadata and the generation receipt.
- `.local/performance/runs/prepare-cache-generation-stock-1/`: old SDK, Run
  21,917 ms, generated cache payload 3,595,672 bytes; four exported files total
  3,598,480 bytes.

Both rows completed the unchanged offline task, produced the expected
1,280×720 PNG and record successful outer-browser/server closure. A later
read-only audit rehashed the physical exported files against each result's
export manifest. These preparation durations are not performance results.
The old-SDK generation establishes the direct capability/tag comparison;
its newly generated cache was not used in a consumer timing comparison.

## Packaging and qualification

`cache-stage-generated.mjs` requires all of:

```text
--generated-dir RUN/generated-cache
--generation-result RUN/result.json
--helper-source-dir RETAINED_STOCK_HELPER_DIRECTORY
--out NEW_OVERLAY_DIRECTORY
--sdk-id ORIGINAL_SDK_ID
--sdk-revision FULL_EXPECTED_SDK_SOURCE_REVISION
--expected-tag EXPLICIT_ACTUAL_GUEST_TAG
```

It checks the successful one-Run preparation, exact default source/PNG, SDK
revision, controller/server and generator provenance, all exported bytes,
actual guest metadata and fixed loader helper pins. It copies metadata and
binaries byte-for-byte into a new overlay and emits a new trusted descriptor.
No previous overlay or descriptor is rewritten.

The adapter and receipt reader now accept an explicitly supplied validated
descriptor. Their omitted-argument default still expects **288914376**.
Each descriptor must contain one fixed tag, exact stock source hashes and the
unchanged loader helper hashes. There is no wildcard-tag or forced-acceptance
option. A separate fresh consumer smoke then reported both caches accepted
on each of two Runs, the unchanged effect/PNG and successful cleanup.

The staged current overlay is
`.local/performance/cache-overlay-current-v1/`. Its six mounted assets total
3,602,166 bytes and its descriptor SHA-256 is:

```text
9904931fffc1f34ef6c78aed16733977961faa84e273de9c85efae71ed8c9210
```

`smoke-current-cache-1` completed in 15,310 and 13,119 ms. This selection
smoke is excluded from confirmation aggregates. The subsequent frozen-source
three-control/three-cache confirmation completed successfully; its results,
phase timings, CPU/RSS limits and independent physical-artifact audit are in
[performance-cache-results.md](performance-cache-results.md).

The original `smoke-stock-cache-1` remains a **failed cache qualification**:
its task exited zero in 20,303 ms, but the preloader disabled itself at the
runtime-identity guard and the controller rejected the cache arm. Its output
contains one `status:"disabled"` record, not an actual cached compilation or
a V8 `cachedDataRejected` result. Qualification stopped before extracting the
task PNG, so that failed row has only a UI failure screenshot. Do not fold it
into cache-success or confirmation statistics.
