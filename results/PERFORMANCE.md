# Browser-local Playwright performance investigation

December 11, 2026. This report measures the browser-local Chromium playground.
It separates new measurements from the earlier `cdp-lab` research.
The public Pages demo remains on its previously qualified runtime.

A [subsequent investigation](PERFORMANCE-DEEPER.md) tests selective preloading,
a meaningfully smaller image and the supported cache-turn policy. The
measurements below retain their original controlled `cacheTurns:false` policy.

## Result

The clearest confirmed improvement is **prebuilt, runtime-matched V8 cached
data for the existing Playwright bundles**. Three independent rows per arm,
with controls interleaved, reduced median navigation-to-first-screenshot
from **21.739 s to 17.112 s, 21.3%**. Median first Run fell from
**20.182 s to 15.491 s**, and the repeat Run from **18.321 s to 13.042 s**.
Both arms retain Linux and start fresh Node and Chromium for every Run.

Changing filesystem compression did not establish a speed improvement in
the initial screen. An uncompressed image was 2.63 times the stock size,
without making the task appreciably faster. Conservatively trimming Debian
administration reduced the whole image by 2.93%, but slightly increased the
image response bytes used by this task.

With an added 40 ms per response and a shared 20 MiB/s body-rate cap, the
confirmed package—matched cache, 1 MiB lazy-read chunks, lazy Editor and
compressed static assets—reduced median first-result latency from
**35.539 s to 27.254 s, 23.3%**. Both controls and candidates use gzip.
This is a modeled server condition, not a measured Internet speedup.

## What runs underneath the page

There are three compilation layers: Chrome compiles the kernel Wasm;
Unkernel translates ARM64 guest instructions into further Wasm;
guest Node's V8 parses, compiles and initializes Playwright JavaScript.
Optimizing one does not automatically eliminate the others.

| Step | What happens | What the investigation captures |
| --- | --- | --- |
| Frontend | Download/parse JavaScript and CSS; initialize React, Monaco and the type library | Resource timings, long tasks, separate editor readiness |
| Isolation | Obtain shared-memory isolation; Pages uses an isolation service worker and initial reload | Navigation events and actual service-worker path |
| SDK | Read configuration, import SDK and check browser capabilities | Config/import lifecycle events |
| Kernel | Fetch Wasm, compile its SMP form, start workers and allocate guest memory | Download/compile/worker/memory/instantiate events |
| Linux | Read demanded EROFS blocks, boot and execute `/bin/true` | Linux command readiness, exact ranges and response bodies |
| Workspace | Mount a bounded fresh `/work`, spawn Node, close stdin | Mount/spawn acknowledgement and actual guest PID |
| Program | Initialize Node, load Playwright, launch Chromium, create a page, interact and take a screenshot | Node uptime at entry, six guest timers and fixed screenshot hash |
| Completion | Close Chromium, observe exit zero, collect output, release `/work`, retain Linux | Exit, unmount and retention witnesses; decoded screenshot visibility |

On the loopback control, Linux is ready in about 1.5 seconds. Playwright
loading alone takes about 11 seconds inside an approximately 20-second first
Run. Fresh Node initialization before the first program marker is another
measured interval. This is why focusing only on Linux boot or the full image
size misses much of the wait.

For example, one confirmation control observed SDK import in 64 ms, a
240 ms kernel compile window, and 550 ms from kernel creation to command
readiness. The kernel's 47 ms download lies inside the compile window.
These windows overlap and must not be added to the full navigation time.
The per-Run guest timers are also nested inside Run.

## Method and evidence

The [plan](../docs/PERFORMANCE-PLAN.md) preceded the matrix. Every independent
row starts a fresh outer Chrome profile and Linux guest. Its second Run
reuses Linux, with a new workspace, Node PID and Chromium process.
Rows execute serially; compression and builds finished before timing.
Lightweight source review continued in parallel.

The fixed offline task must click its page button, print `It works!`, exit
zero and produce the same 1,280×720, 7,427-byte PNG:
`0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5`.
The controller checks actual spawn, exit, workspace release, session
retention and browser/server closure. Cache rows additionally require both
exact bundle caches accepted; silent fallback is a failure of that arm.

The host is Linux x86-64 on an Intel Xeon Platinum 8488C. Outer Chrome
159.0.8154.58 runs with affinity to eight physical cores, CPUs 24–31.
The default guest has four CPUs and 2,048 MiB. SDKs are browser artifacts;
the host's Node 24.15 does not execute their Node entry.
The image contains ARM64 Node 20.19.2, Playwright Core 1.64.1 and Chromium
156.0.8078.4.

All SDK comparisons use `cacheTurns:false`, plus only the arm's stated disk
settings. This avoids conflating kernel changes with a new SDK cache-query
policy that the current image observer does not accept. The old SDK ignores
the additional setting. This is a common-policy comparison, not a
measurement of every newer SDK default.

Screening has one independent row per setting and cannot establish small
timing differences. Observer/witness/export helpers evolved during screening;
their hashes are retained. The cache confirmation and subsequent network
matrix use the same frozen controller/server source. Confirmation medians
and ranges apply only to this small fixed workload and host.

The initial SDK screens returned first screenshots in 22.589 s
(`0.2.0-261127-3b71fa5`), 22.596 s (`0.3.0-261208-e33fa0c`) and 21.817 s
(`0.3.0-261211-8c60aa6`). Those single rows do not establish an SDK-only win.
The latest SDK was selected as a common LZ4-capable runtime for the remaining
image comparisons. The actual isolation-service-worker path also passed;
the main confirmation uses native headers, as explicitly recorded.

## Filesystem size and compression

The stock image is already Chromium-only: **213,225,472 bytes, 203.35 MiB**.
Its logical regular files total about 560 MB. Chromium, Node, ICU and their
runtime libraries dominate; this is not a 200 MB Linux kernel.
Four large files account for 53.5% of compressed image bytes.

The lazy HTTP disk does not download the whole file before boot. One control
used **8,126,464 image response bytes** through readiness and
**141,819,904 bytes** through the first task. Its repeat added zero.
Removing files that are never requested does not save those demanded reads.

| Image | Whole image MiB | First Run s | Repeat Run s | Navigation → first PNG s |
| --- | ---: | ---: | ---: | ---: |
| Stock zstd-9, 128 KiB clusters | 203.35 | 20.332 | 17.717 | 21.787 |
| No compression | 534.22 | 20.868 | 18.129 | 22.404 |
| zstd-3, 128 KiB | 211.87 | 20.227 | 19.157 | 21.817 |
| zstd-9, 4 KiB | 235.90 | 20.333 | 18.267 | 21.861 |
| LZ4, 128 KiB | 287.50 | 20.093 | 18.611 | 21.500 |
| LZ4, 4 KiB | 318.25 | 21.214 | 17.655 | 22.831 |
| Administration trim, stock compression | 197.39 | 20.459 | 17.291 | 22.019 |

These are individual screens, not a ranked confirmation. All compression-only
images have the same 5,899 logical filesystem entries, bytes, ownership,
modes and links, checked by native extraction and direct inode inspection.
LZ4 actually mounted and ran successfully with the December 11 SDK.
The uncompressed image exceeds the current publisher's 512 MiB limit.

The trim removes 463 administrative/state entries and 18,856,700 raw bytes,
retaining browser files, fonts, libraries, Node data, boot paths and notices.
It saves 6,246,400 compressed bytes but gives up those administration tools.
First-task image response bodies were 671,744 bytes **higher**, due to the
changed layout/read granularity. It is not a demonstrated latency optimization.

Smaller clusters create more extents and larger files. Faster native packing
with LZ4 does not imply faster visitor execution. All repeats fetched zero
additional image response bodies while still spending 10–12 seconds importing
Playwright. Image download cannot explain that repeated import delay.

Exact hashes, packing times, commands and full data tables:
[image preparation](../docs/performance-image-notes.md) and
[independently audited image results](../docs/performance-image-results.md).

## Playwright loading and the cache result

Playwright is **already bundled**. Stock `coreBundle.js` is 3,585,406 bytes;
`utilsBundle.js` is 3,085,095 bytes. Generic rebundling alone is not a demonstrated
fix. The stock entry also initializes graphs for other browser families even
though this filesystem contains only Chromium.

The new experiment retains those exact source files. A benchmark-only SDK
adapter mounts six pinned helper/cache files read-only, and starts the
ordinary fresh Node with a preloader. Its 3,602,166 decoded asset bytes are
fetched, hashed and mounted during the first Run; that cost is included.
HTTP gzip can change encoded body bytes. Later Runs reuse
the downloaded bytes, with a new read-only mount and fresh Node.

The cached bytecode was generated inside the matching guest after the fixed
default task. Generation is a separate preparation row, excluded from
performance comparisons. The cache stores compiled code, not a resident
Node heap or open Chromium session. Source/runtime/hash guards and V8
acceptance must all pass.

| Confirmed metric | Stock median s | Cache median s |
| --- | ---: | ---: |
| Navigation → first decoded PNG | 21.739 | 17.112 |
| First Run, including workspace cleanup | 20.182 | 15.491 |
| Repeat Run | 18.321 | 13.042 |
| First Playwright import | 11.356 | 6.840 |
| Repeat Playwright import | 11.035 | 6.307 |

Three fresh rows per arm, ordered control/cache/cache/control/control/cache.
No process-retention or reduced-API-entry optimization is mixed into this
comparison. Evaluation still costs seconds: cached data avoids some
compilation, not all module initialization. Core/utility evaluation timers
nest and must not be summed.

### A cache portability limitation found and explained

The first attempted old cache correctly failed its identity guard:

| Same image and Node binary | Old SDK | December 11 SDK |
| --- | --- | --- |
| SDK | `0.2.0-261127-3b71fa5` | `0.3.0-261211-8c60aa6` |
| V8 cached-data tag | 288914376 | 2960025426 |
| Guest `AT_HWCAP` | `0x2209fb` | `0x3229fb` |
| CPU feature difference | — | Adds `jscvt`, `asimddp` |

Both guests were directly probed with the trusted generator. Node's V8
source hashes CPU features into this tag, alongside its version and flags.
The source change and measured masks explain why version strings alone
were insufficient. This is expected cache invalidation, not an unexplained
Playwright or Unkernel defect.

The old attempt did **not** reach V8 cached-data consumption: the preloader
disabled itself first, fell back to stock loading and exited zero. It remains
an excluded failed cache arm. No stored tag was patched. Fresh metadata and
binary payloads were generated, exported, hash-checked and packaged unchanged.

See [generation and reproduction](../docs/performance-cache-generation.md)
and the [runtime audit](../docs/performance-runtime-notes.md).
The [cache confirmation](../docs/performance-cache-results.md) contains every
row, ranges and independently verified artifacts. A small standalone
[runtime-tag probe](../scripts/performance/cache-runtime-probe.cjs) is also
provided; the actual comparison above used the generator's guest probes.

## Delivery, preloading and frontend

The SDK's lazy disk already coalesces adjacent missing chunks and performs
adaptive read-ahead. `prefetch:false` does not disable that read-ahead.
The worker API has no supported byte-buffer distro mode, so downloading a
page buffer and pretending it is a supported worker disk is not a working
alternative. Full-image prefetch uses the SDK's own streaming chunk cache.

The network model adds 40 ms before every response's headers and applies one
aggregate 20 MiB/s body budget across all connections, with a 64 KiB burst.
It is not an Internet RTT emulator or a physical link benchmark.
Static gzip is prepared before navigation, outside the timed window.
EROFS image ranges keep identity encoding and unchanged byte offsets.

Selected single-row screens:

| Same network model | Linux ready s | First Run s | Navigation → first PNG s |
| --- | ---: | ---: | ---: |
| Stock, identity static delivery | 3.772 | 33.124 | 36.984 |
| Full-image streaming prefetch | 13.543 | 19.396 | 33.036 |
| 1 MiB lazy chunks | 4.079 | 29.150 | 33.307 |
| 4 MiB lazy chunks | 5.891 | 27.505 | 33.494 |
| Gzip static delivery | 2.754 | 33.076 | 35.916 |
| Lazy Editor | 3.436 | 33.097 | 36.614 |
| LZ4 / 128 KiB image | 4.021 | 37.327 | 41.448 |
| zstd-9 / 4 KiB image | 4.051 | 37.159 | 41.295 |
| Matched bytecode cache | 3.753 | 28.140 | 31.983 |
| Cache + 1 MiB chunks | 4.031 | 23.924 | 28.043 |
| Cache + full prefetch | 13.432 | 15.486 | 29.014 |
| Cache + 4 MiB chunks | 5.894 | 23.398 | 29.373 |
| Cache + 1 MiB + lazy Editor + gzip | 2.945 | 24.404 | 27.447 |

Full prefetch's shorter Run is not a 14-second complete startup saving:
much of that work moved before readiness. It transfers all **213,225,472**
image bytes instead of roughly 142 MB of lazy image responses. On loopback
the entire prefetch finished before readiness; under the network model,
Linux readiness stretched to 13.5 seconds. It may help when the user spends
long enough editing first, but it pays the full transfer even before a Run.

One MiB chunks preserve lazy access and reduce small-request overhead.
Four MiB had no resolved advantage and delayed readiness. The default
256 KiB can still be preferable when transferred bytes matter more than
latency. The best policy depends on bandwidth, response latency and workload.

The lazy Editor lowers the eager main JS entry from **6,930,733 to 543,854**
bytes. It later loads about 6.39 MB of editor chunks; total emitted JS grows
4,374 bytes. This is scheduling, not removal. Linux and Editor readiness
are measured independently. Its build, type check, 26 existing
Chrome/Firefox checks and held-chunk/layout/keyboard checks passed.
No kernel name or backend detail was added to App.
See [Editor preparation](../docs/performance-editor-experiment.md).

Live hosting HEAD checks found gzip for both the Pages main JS and kernel
Wasm, with `Vary: Accept-Encoding`. HEAD negotiation does not prove every GET
or reproduce CDN behavior. It does establish why the final confirmation uses
a gzip control: existing production compression must not count as a new gain.

### Fresh three-pair network confirmation

| Metric | Compressed control median s | Optimized package median s |
| --- | ---: | ---: |
| Navigation → first decoded PNG | 35.539 | 27.254 |
| First Run | 32.693 | 24.226 |
| Repeat Run | 18.648 | 13.245 |
| Navigation → Linux ready | 2.762 | 2.941 |

Control first-result range: **35.474–35.953 s**.
Candidate range: **26.995–27.405 s**.
Order: control/candidate/candidate/control/control/candidate.
Both arms use the stock image, latest pinned SDK, four CPUs, 2,048 MiB,
native isolation headers, gzip and fresh Node/Chromium per Run.
The candidate additionally changes the cache, chunk size and Editor boundary;
this measures that package, not a causal estimate for each individual change.

In the first confirmation pair, image response bodies rose from
**142,999,552 to 178,716,672 bytes**, while image requests fell from
**293 to 129**. All server body bytes rose from 152,045,388 to 191,375,608,
including cache delivery and static content. These are server writes,
not wire traffic; cache/read-ahead timing can vary the demanded ranges.
Repeat Runs added no image response bodies. The package exchanges more
bytes for fewer delayed requests and less guest compilation.

The [transport source notes](../docs/performance-transport-notes.md) document
the common cache policy, HTTP behavior and unsupported modes.
[All SDK and transport screen tables](../docs/performance-transport-results.md)
retain every setting and its actual body/request counts.

## CPU, memory and reuse

One CPU reduced boot time but slowed the workload: first Run **24.632 s**
versus the four-CPU reference's **20.332 s**. Eight CPUs had a slightly faster
first Run but a slower repeat and more sampled CPU use than four.
There is no established benefit from changing the four-CPU default.

512 and 1,024 MiB guests both completed the task. Actual SDK allocation events
confirm those sizes without failures. Their observed process RSS did not
fall in proportion: the 512 MiB row peaked at 2.46 GB summed RSS versus
2.53 GB for the 2,048 MiB reference. Guest RAM capacity is not a browser
memory budget; host code, caches, editor and other processes sit outside it.
This task does not establish headroom for arbitrary scripts.

CPU is a sampled owned-Chrome-tree lower bound. RSS is an incomplete sampled
process sum that includes shared pages; it is not USS/PSS. The traversal can
miss children forked by other threads and short-lived processes. Do not call
these numbers guest-only memory or proof of leaks.

Two longer sessions each completed six Runs and six five-second idle windows.
Both retained one Linux session while producing six distinct Node PIDs and
fresh workspaces. Every task, screenshot and cleanup check passed.
The cache session accepted both bundles on every Run.

| Six-Run session | Total idle wall s | Sampled CPU during idle s | Change in end-idle RSS, first → last |
| --- | ---: | ---: | ---: |
| Stock | 30.006 | 0.07 | +4,673,536 bytes |
| Matched cache | 30.006 | 0.17 | +8,507,392 bytes |

Both RSS series dropped after Run 2, then rose through Run 6. The small
first-to-last change must not hide that later rise: this window establishes
neither a memory plateau nor a leak. Longer allocation/PSS profiling is needed
to distinguish retained code/caches, garbage collection and a leak.
There was no forced garbage collection. First-task image bodies were retained
without additional image transfers on Runs 2–6. Cache assets were fetched
once, with none on subsequent Runs. Root browser PIDs were absent after closure.
See [the complete reuse observations](../docs/performance-reuse-results.md).

[Resource screen](../docs/performance-resource-results.md) and
[memory implementation notes](../docs/performance-memory-notes.md).

## Prebooting, compiled kernels and process retention

**Keep reusing Linux.** The product already does this and prepares it while
the user edits. It retains the worker, guest page cache and emulator state.
It still imports Playwright in a fresh Node process on every Run.

**Precompile once if a page must create multiple Linux sessions.** The SDK
accepts an existing `WebAssembly.Module`. It can share the prepared SMP module
across resets in the same page. This targets a roughly 0.2-second loopback
compile window, not the approximately 11-second Playwright import. The earlier
two-kernel diagnostic established support, not a latency win. Browser-native
compiled modules are not a portable static file supplied by the SDK.

**A boot snapshot is supported, but is not presently the best first fix.**
Current SDKs can restore host mounts with matching providers and reset
ordinary exec/pipe/TCP connections. Snapshot/image/kernel/CPU identities must
match. Guest memory is saved; outer JavaScript and generated host JIT objects
are not. A prior successful boot-only snapshot was 46.7 MB gzip, versus
roughly 8 MB of image responses needed by the present boot. Its older
restore diagnostic did not beat creation, under unequal conditions; it is
not a new matched benchmark here.

**Retaining imported Node or Chromium is a separate execution mode.** Earlier
research found a large benefit for a fixed trusted multi-task API. Arbitrary
editor programs can leave globals, listeners, timers, environment mutations,
files and `process.exit` effects. Preserving those processes changes that
contract. Keep it opt-in with a precise supported API, fresh browser contexts,
failure recovery and complete retirement accounting.

**SIMD and adaptive JIT are already enabled when supported.** Earlier vector
microbenchmarks are not Playwright speedups. Eager compilation previously
slowed scalar workloads; neither forcing host compiler flags nor enabling
every translation ahead of time is supported by the current evidence.

Details and historical/current distinctions:
[Wasm, SIMD and snapshot source audit](../docs/performance-startup-notes.md).

## Bugs, compatibility and open observations

No new upstream correctness defect was demonstrated by the fixed offline
task. The cache-tag mismatch has an expected explanation and a small probe,
not a request to weaken V8's compatibility checks.

The newer default SDK's `?kwb=` cache-key URLs conflict with **our** image
observer's no-query route. The controlled matrix explicitly disables that
feature. It is an integration compatibility issue to resolve before a default
SDK swap, rather than evidence that the newer kernel cannot run Chromium.

The SDK's short worker-entry prose also differs from its detailed option and
implementation: compilation defaults to the owner side while the worker
starts. This is a source/documentation finding, not a measured kernel failure.

Some image responses were client-closed before their planned response ended,
especially with larger chunks. Their actual accepted write prefixes remain
in the byte totals; planned full lengths are not counted as transfers.
Tasks and closure checks passed. The same exact range is subsequently retried
successfully; these closes happen during execution, before final cleanup.
The [reduced trace and bounded reproduction recipe](performance/range-retry-example.json)
preserve a case without the V8 overlay. It is not a standalone minimal repro.
The canceling layer remains unknown. A client-close record alone does not
identify an upstream bug or explain the cancellation. The resource rise described
above is likewise an open allocation observation, not a diagnosed leak.

## Recommendation and implementation boundary

1. Keep the stock zstd image, lazy reads and reused Linux as the safe baseline.
   File removal alone did not fix the latency.
2. Carry the runtime-matched cache forward as an explicit backend capability.
   Keep its generation, source/runtime guards, delivery, acceptance diagnostics
   and cleanup behind the execution abstraction. App does not need kernel
   names. Before production, qualify cancellation, Reset, failures, cache
   invalidation and broader APIs/programs against the pinned runtime.
3. Use compressed static delivery for ordinary JS/CSS/Wasm. Preserve image
   byte offsets and HTTP ranges; do not gzip the EROFS range representation
   as though it were an ordinary full-response text asset.
4. Choose prefetch/chunk policy from the network results and actual target
   network. One MiB lazy chunks are the current latency candidate; retain
   256 KiB for the lower-transfer option. Count bytes, readiness and first
   result together. Full-image prefetch is not the default recommendation.
5. Investigate a reduced/lazy Playwright entry next as a separately validated
   upstream optimization. Earlier research is promising, but its results use
   different SDKs and entry graphs and must not be multiplied into this gain.
6. Isolate the range retries. After narrowly supporting valid cache-key queries
   in the observer, compare the latest SDK's default `cacheTurns:true` against
   the controlled `false` policy. This is an untested next A/B, not a claimed
   fix or additional speedup.

This branch contains research instruments and the separately checked lazy
Editor candidate. It does not silently upgrade the deployed SDK or image.
The current observer rejects URL queries; a newer default `cacheTurns:true`
SDK upgrade needs a separately tested compatibility change.

## Reproduction and limits

The investigation retained **54 fresh-browser attempts and 113 Run records**:
53 attempts passed; one old-cache guard failure remains failed. Two successful
cache-generation preparations are excluded from timing, leaving 51 eligible
performance/observation attempts and 110 successful timed/observed Runs.
Every attempt's browser/server closure flags passed.
The final read-only reconciliation found all 467 recorded process birth
identities absent; its traversal is incomplete, so this is not an assertion
about every possible subprocess.

The finite HTTP/cache-receipt/summary controls passed **38 tests**. Existing
retained-host evidence checks passed. The manual loopback viewer also passed
HTTP/isolation-header and graceful-shutdown checks without launching a browser.
Frontend builds/type checking and the 26 functional checks are separate from
these controls and the real guest tasks.

- [Readable evidence index and reproduction commands](performance/README.md)
- [All attempt summaries](performance/summary.json) and [CSV](performance/summary.csv)
- [Closure reconciliation and receipt hashes](performance/reconciliation.json)
- [Network confirmation](../docs/performance-network-confirmation.md)
- [Example actual guest screenshot](performance/example.png)

For manual inspection with the prepared local assets:

```sh
node scripts/performance/serve.mjs \
  --config .local/performance/config.json --arm current-cache --port 8123
```

Open the printed loopback URL and use **Run code**. The evidence index describes
the combined network-model arm and rebuilding the pinned assets. The viewer is
a separate command; no benchmark server is intentionally left running.

These are fixed offline Chromium tasks on one Linux desktop Chrome host.
They are not all upstream Playwright tests, Firefox/WebKit or language
qualification, physical-mobile/macOS timings, native AWS/Lambda performance
or a production Internet distribution. CPU/RSS samples do not establish
memory-leak freedom. Cold browser profiles still benefit from a warm host
filesystem cache. Small screening differences should not be promoted.
The host affinity did not reserve those cores exclusively from unrelated
system work. The user's earlier unidentified 31.9-second script was not
reconstructed; this report measures the explicitly recorded default fixture.

Full receipts, binaries and generated caches remain in ignored local storage;
the reviewed summaries are not a substitute for those raw artifacts.
