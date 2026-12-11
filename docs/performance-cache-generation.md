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

This remains a source-supported attribution rather than a measured comparison
of both guests' exact capability masks. The new generator captures current
`AT_HWCAP`/`AT_HWCAP2` and `/proc/cpuinfo` features to test it. No host flag,
CPU-feature setting or stored cache tag is modified.

The official source bytes, retrieval URLs and SHA-256 values are retained in
`.local/performance/runtime/tag-source-v1/`. Those include the exact Node
20.19.2 sources and both pinned Unkernel revisions.

## Prepared generation experiment

The new generation overlay imports the original selected SDK. It mounts only
three small, read-only trusted helpers at `/work/cache`, and adds
`--require /work/cache/generate-preload.cjs` to the ordinary fresh Node
invocation. The editor's default task and Chromium lifecycle remain intact.
Configure exactly **one Run**, mark it `generateCache`, and exclude the
whole row from timing comparisons.

The guest preloader checks the runtime, wrapper and exact two stock source
hashes. It compiles/evaluates each CommonJS bundle once using the retained
compiler helper. At successful process exit, after the default task, it
serializes **new** cached data and records the actual runtime identity,
source hashes, helper hashes and CPU capabilities. It never loads or edits
the old cache metadata.

Generated metadata and binaries are written into the fresh `/work` filesystem.
Before child/parent unmount, the adapter captures four bounded files into
`window.__cacheGeneration`, with exact byte counts, hashes and base64 content.
The controller must export them into a new run's `generated-cache/` directory
after the task/PNG passes and before closing the outer browser.

These caches are warmed by the default task, unlike a require-only generator.
Any subsequent gain must be described as the effect of this newly generated
cache, not attributed solely to repairing the tag mismatch.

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
option. A fresh consumer smoke must separately report both caches accepted,
the unchanged effect/PNG and successful cleanup before any timing campaign.

At this preparation checkpoint these new scripts and controls have not been
run. Syntax checks, fabricated controls, guest generation, export verification
and fresh-process consumption remain pending. No new speedup or upstream
defect is established.
