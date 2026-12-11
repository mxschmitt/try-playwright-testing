# Selective image preloading: prepared worker experiment

December 11, 2026. This note records source review, trace analysis, finite
helper controls, prepared SDK derivatives and completed selection screens.
The root controller owns serialized browser measurements; this independent
audit only reads their completed receipts.

## Why another preloading experiment is useful

The completed full-image prefetch screen moves work before Linux readiness
and transfers the whole 213,225,472-byte image. A fixed Chromium task used
about 142 MB of lazy image bodies instead. That does not answer whether warming
the boot blocks or the task's observed blocks ahead of demand reduces serial
response waits without downloading all the unused regions.

This is a scheduling experiment, not a smaller-image experiment. It changes
when unchanged image bytes enter the runtime's cache. A task-derived plan
explicitly knows one fixed offline workload and cannot establish a generic
arbitrary-script improvement. The boot-derived plan has a broader intended
scope but still comes from one retained boot trace and needs validation.

## The actual SDK cache boundary

The pinned December 11 SDK exports `HttpBase`, whose public `chunks` and
`pending` maps retain completed/in-flight image chunks. Its `read(off,len)`
coalesces demand, reuses in-flight chunks and drives adaptive read-ahead.
However, the playground's actual instance is inside the kernel worker.
Creating a separate owner-thread `HttpBase` does not warm that instance.

Worker mode accepts a structured HTTP disk spec; a custom JavaScript block
device cannot cross the worker boundary. Its supported `prefetch` only streams
a prefix beginning at byte zero, not a list of scattered ranges. A page-level
fetch followed by ordinary SDK reads would rely on HTTP-cache reuse and could
simply download the bytes twice. This experiment avoids that ambiguity.

Readable source is the staged package's `dist/_chunks/core.mjs`, `HttpBase`
at line 9309, `open` at 9334, `read` at 9373, `#prefetch` at 9595, and worker
options validation around 29420. The consumed browser package is
`unkernel@0.3.0-261211-8c60aa6`, revision
`8c60aa603a3e57e385b2abc7217702faf9a6cf81`.

## Frozen plans

The source is existing successful, fully closed attempt `confirm-latest-1`.
Its retained receipt SHA256 is
`c211806208f09842bba85a95d44ee0d20e068947c35425f4efdebc3dddd3f4da`.
The image SHA256 is
`cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651`.

Only complete successful image range responses ending before the recorded
phase boundary are included. Boot uses the first Linux-ready lifecycle event;
task uses the first successful Run-end event. The server's per-response start
UTC plus relative end duration is compared to that recorded UTC boundary.
Ranges are aligned to the experimental SDK chunk size, deduplicated, and
coalesced up to 4 MiB in first-observed request order. They are not reordered
from new execution results. The source's body ranges include read-ahead,
not exact guest file demand or useful byte counts.

| Frozen plan | Chunk size | Planned read calls | Unique covered bytes |
| --- | ---: | ---: | ---: |
| Boot | 256 KiB | 24 | 9,175,040 |
| First fixed task | 256 KiB | 223 | 141,819,904 |
| Boot | 1 MiB | 18 | 20,971,520 |
| First fixed task | 1 MiB | 114 | 163,577,856 |

Larger chunk alignment alone expands these plans: the 1 MiB boot plan is
over twice the 256 KiB boot plan. An earlier report's roughly 8 MB boot example
comes from a different control; it is not substituted for this exact receipt.

Private generated plans are in `.local/performance/preload/` under names
`boot-256k-plan.json`, `task-256k-plan.json`, `boot-1m-plan.json` and
`task-1m-plan.json`. They are prepared artifacts, not execution receipts.

## Isolated SDK derivative

[`preload-extension.mjs`](../scripts/performance/preload-extension.mjs)
fails closed unless the original browser entry has SHA256
`ccdec27a04d1ad6439ed2aafce2cef2943b85384b41242b6c2c3cb739185fc90`.
It decodes only the actual embedded kernel-worker literal, checks an exact
unique `HttpBase.open` seam, and starts bounded own-cache reads immediately
after the normal opening range/setup. The original SDK tree is not modified;
each derivative goes into a new directory with source/derived inventories.
Only `web.mjs` may differ. The derived worker is syntax-compiled, never run
by preparation. Kernel Wasm, CPU workers, main-thread core and all unrelated
assets remain byte-identical.

Modes:

- `background`: start four concurrent warm-read loops before returning the
  opened base. Linux demand overlaps their progress and shares the same
  completed/in-flight chunk maps.
- `wait`: await all planned reads before returning the base, explicitly
  delaying subsequent boot work. This exposes the tradeoff that a short Run
  can come from more time spent preparing Linux.

The worker calls its existing `HttpBase.read()` and does not change
`cacheTurns`, `readAhead`, request-size defaults, chunk storage or guest work.
Calling reads can itself trigger unchanged adaptive read-ahead. All actual
HTTP bodies and extra SDK script bytes must therefore be charged; planned
covered bytes are not a transfer measurement. The initial range may already
cover plan bytes and is reused normally. The helper retains no second image
copy beyond the normal SDK cache and transient read assembly buffers.

Compact `[performance-preload]` JSON start/end/error messages go through the
existing SDK `log` callback and frontend `runtime-log` diagnostics. End records
include completion/errors, elapsed worker time and deltas of SDK request/body
statistics. In background mode these deltas also include concurrent demand
reads; they do not isolate preload-only traffic. The controller should require an observed successful end, in
addition to normal task/PNG/cleanup checks, before qualifying an arm.
Background failures are explicitly logged and cannot be treated as successful
preload evidence. Worker termination owns cancellation; this prototype adds
no external worker/server or persistent background service.

Three derivatives were staged without launching a browser:

| Directory under `.local/performance/preload/` | Derived `web.mjs` SHA256 |
| --- | --- |
| `boot-256k-background/sdk` | `ba63a627d08e2d724715252e4345ae8f399c048a705298fd9f70d171d9cf7599` |
| `task-256k-background/sdk` | `00bedb609d5fa205e45524287d4b33ddaa031acf81fa93353d2a4637980d7d4b` |
| `boot-256k-wait/sdk` | `bcc5dc1a481c9b63fc4b370742368e921f29a314009dd58e705aa8ab04c8785e` |

The manifests retain complete source and derived asset inventories, frozen
plan and options. These are experimental SDK patches, not supported product
configuration or evidence of upstream acceptance.

## Preparation commands

```sh
node --test scripts/performance/preload-extension.test.mjs

node scripts/performance/preload-extension.mjs \
  --receipt .local/performance/runs/confirm-latest-1/result.json \
  --phase boot --chunk-size 262144 \
  --plan-out /absolute/path/NEW-boot-plan.json

node scripts/performance/preload-extension.mjs \
  --sdk .local/performance/transport/assets/unkernel-0.3.0-261211-8c60aa6/package/dist \
  --plan /absolute/path/NEW-boot-plan.json \
  --out /absolute/path/NEW-sdk-derivative --mode background --parallel 4
```

The six finite controls verify phase boundaries, deduplication/accounting,
rejection of incomplete/inconsistent traces, plan alignment/overlap/bounds,
bounded warming concurrency/completion and observable failed reads. They use
fabricated receipts/block bases; no SDK, Linux or browser executes.

For timing, compare unchanged lazy control, unchanged supported full prefetch,
boot background, fixed-task background and boot wait. Keep image, chunk size,
frontend, compression, CPU/RAM and cache policy fixed within each comparison.
Use fresh outer profiles/Linux and count navigation → PNG, Linux readiness,
first/repeat Run, actual body bytes/requests and warming completion together.
Interleave confirmation only after bounded selection screens; do not report
shorter post-preload Run time as faster end-to-end startup.

## Completed isolated selection screens

Six fresh outer-browser/Linux rows completed successfully. All use four guest
CPUs, 2,048 MiB, 256 KiB lazy chunks, `cacheTurns:false`, gzip static delivery,
native isolation, no guest compiled-code cache, and the same fixed offline
Chromium task. The server adds 40 ms before response headers and one aggregate
20 MiB/s body budget. Each row contains two Runs, keeping Linux but starting
fresh Node/Chromium. **There is one independent row per setting.**

| Arm | Linux ready s | Nav → PNG s | Run 1 / 2 s | Actual image body bytes | Image / all requests |
| --- | ---: | ---: | ---: | ---: | ---: |
| Lazy control | 2.756 | 35.352 | 32.517 / 18.155 | 142,999,552 | 293 / 311 |
| Boot blocks, background | 2.306 | 34.117 | 31.731 / 17.923 | 143,589,376 | 287 / 305 |
| Full image prefetch | 12.404 | 31.847 | 19.342 / 17.913 | 213,225,472 | 3 / 21 |
| Fixed-task blocks, background | 2.272 | 22.817 | 20.455 / 17.452 | 156,434,432 | 283 / 301 |
| Boot blocks, wait before boot | 2.845 | 35.123 | 32.191 / 18.087 | 143,589,376 | 287 / 305 |
| Smaller English/Latin image | 2.907 | 35.152 | 32.151 / 17.986 | 137,265,152 | 288 / 306 |

All task PNGs match; closure witnesses pass; final request ledgers are closed,
non-overflowed, with zero ambiguous write bytes. Partial client-closed bodies
remain charged. The [independent audit JSON](../results/performance/preload-deeper-audit.json)
retains source/receipt hashes, all clocks, actual counters and parsed preload
events. Server bodies are successful writable callbacks, not TCP bytes or
proof of browser receipt.

All three selective arms have exactly one start and successful end witness:
24/24 boot-plan reads or 223/223 task-plan reads completed with zero errors.
Boot background finishes about 29 ms after observed Linux readiness and
23 ms after the first Run click. Boot wait finishes about 482 ms before
Linux readiness. Their similar byte demand and small timing differences do
not establish a reliable boot-only preload gain.

Task background finishes 8.786 s after readiness, 8.780 s after the first Run
click. Its warming overlaps actual program execution; the roughly 9.639 s
warm interval is included in navigation → PNG. This single row reduces first
result by **35.46%**, while increasing image bodies by **9.40%**. It is a strong
confirmation candidate, but uses a frozen default-task response plan. It
does not establish the same gain for arbitrary scripts. The helper's SDK
byte delta includes demand concurrent with warming and is not preload-only.

Full prefetch reduces first result by 9.91% in this screen while increasing
image bodies by 49.11% and making Linux ready about 9.65 seconds later. The
opening chunk is already cached; the server receives the remaining tail as
`bytes=262144-213225471`. Thus a supported whole-image fetch can be transformed
by the browser cache into missing-range transport. Full actual image bodies,
not the SDK's requested full length, establish what was transferred here.

The smaller image is 184,123,392 bytes, 13.65% below the stock image, but
this task's actual image bodies fall only 4.01%. Its 35.152 s first result
differs little from 35.352 s control. The image restricts font/locale resources
and requires separate compatibility qualification; this screen does not
establish a faster universal minimal distribution.

## Explicit cache/preload composition

The original guest-cache packaging helper requires its historical generation
controller/server pins. Those are preserved rather than bypassed. A separate
[`preload-cache-stage.mjs`](../scripts/performance/preload-cache-stage.mjs)
composes the already-qualified current cache overlay with the task-background
SDK. It checks the parent's stage, exact descriptor, every cache/helper asset,
adapter and complete preload SDK inventory; all cache metadata/bytes remain
unchanged. Only the overlay's two import/export references change from
`../latest/web.mjs` to `../preload-task-256k-background/web.mjs`.

Prepared composition is `.local/performance/preload-task-cache-overlay-v1`,
entry SHA256 `fef525038d071740d2d6fa02156571dc8d3084961ced9f69a14e235d273fc116`.
Descriptor SHA256 remains
`9904931fffc1f34ef6c78aed16733977961faa84e273de9c85efae71ed8c9210`,
tag 2960025426, and 3,602,166 cache bytes. Its explicit composition receipt and
unchanged parent receipt are retained. File staging and syntax checks passed;
subsequent completed selection rows qualified actual fresh-process acceptance
and successful preload end as recorded below. Broader program/reset/failure
qualification remains necessary before production adoption.

Three subsequent screens all completed with the same frozen task plan and
223/223 warm reads, zero warm errors. In each combined row, both fresh Node
processes reported exactly two accepted caches, correct cached-data lengths
and actual tag 2960025426. Acceptance is independently parsed from captured
program output, rather than inferred from existence of cache files.

| Task-preload setting | Nav → PNG s | Run 1 / 2 s | Actual image bodies | Image requests | Partial responses |
| --- | ---: | ---: | ---: | ---: | ---: |
| Cache overlay, `cacheTurns:false` | 18.687 | 16.229 / 13.705 | 157,614,080 | 291 | 70 |
| Cache overlay, `cacheTurns:true` | 17.983 | 15.846 / 13.333 | 147,587,072 | 222 | 0 |
| No overlay, `cacheTurns:true` | 22.004 | 19.932 / 17.526 | 147,587,072 | 222 | 0 |

Each cache row includes 3,601,676 actual encoded cache-asset body bytes. Partial
image bytes in the `false` row remain charged: 8,978,432 bytes. Both `true`
rows have zero partial image responses, and all rows have zero ambiguous
write bytes. These are **one-row selection screens**. Their cache-policy
difference is explicit and must not be attributed to preloading alone.

Before further launches the root controller selected a fresh three-arm
confirmation: B = current SDK/lazy demand; P = frozen task preloading; K =
same task preloading plus matched V8 cache. All use `cacheTurns:true`, stock
image, 256 KiB chunks, baseline frontend, gzip, native isolation, identical
resource allocation/network model. Prospective order is **B,P,K,K,P,B,P,B,K**,
three independent rows per arm. Demand diagnostics are separate and cannot
retune this frozen confirmation or enter its timing summaries.

## Separate demand diagnostic

Response-derived plans include read-ahead. To measure what the guest actually
asks the HTTP disk to read, a separate
[`demand-probe-stage.mjs`](../scripts/performance/demand-probe-stage.mjs)
wraps the actual worker `HttpBase.read` entry and accumulates a 256 KiB bitmap,
call count and raw requested-byte sum. Calls can overlap or be internal retries;
the bitmap deduplicates coverage. It represents demanded **disk chunks**,
not file bytes or exact useful byte counts.

Only a dirty cumulative snapshot emits, every 200 ms, bounded to 512 snapshots.
The stock image needs 814 bits/102 bytes; its base64 bitmap is 136 characters,
so full snapshots fit below the 600-character capture bound. Invalid reads,
counter overflow and snapshot overflow are explicit failure signals. Four
fabricated controls passed for deduplication/boundaries/final partial chunk,
invalid/zero reads, overflow and bounded dirty snapshot behavior.

The product callback normally caps runtime logs at 60. The dedicated
diagnostic entry intercepts only `[performance-demand]` messages and dispatches
the already-captured `runtime-log` event directly, with a separate 514-message
bound. It leaves ordinary SDK logs on the original callback. These records
lack a product session ID, so the product UI store ignores them. The frozen
benchmark still captures them. This routing is an explicit diagnostic
instrument, not a product logging change.

Prepared SDK is `.local/performance/demand-probe-v1/sdk`, entry SHA256
`cc43c25bf75ff47eedb90ff871d5583a7e7456ced4f5ba4b164f44ae26f45ced`,
patched original entry
`835ff39ca584eadf3c54669e56aa4ead7b1be339c80d7a2fa1e9ef56fe92bec3`.
Exact source hash and open/read seams are checked; kernel/CPU/JIT assets remain
unchanged. Syntax/staging checks passed without launching a browser.

Use one first task plus at least one second idle before closure, require
contiguous snapshot sequence and monotonic bitmap/counters with no overflow,
then derive any reduced plan from that completed receipt. Snapshots are
periodic observations, not exact Linux-ready or Run-end boundaries. This
timer-bearing SDK is excluded from timing comparisons and candidate defaults.

[`demand-receipt.mjs`](../scripts/performance/demand-receipt.mjs) provides pure
event and whole-receipt qualification. Six controls cover contiguous sequence,
monotonic bitmap/clocks/counters, canonical bitmap encoding/length, padding,
reported-union agreement, explicit overflow/invalid flags and source identity.
Whole-receipt qualification additionally binds the exact raw JSON bytes,
requires one successful exact task/PNG, recorded observer/process/HTTP closure
and at least a measured one-second idle drain. Events alone cannot establish
those conditions or authorize a derived task plan.

A derived plan orders newly demanded chunks by their first observed snapshot,
ascending within each 200 ms observation bucket, coalescing up to 4 MiB and
passing the standard hot-plan validator. This is deterministic approximate
priority, not exact per-call order. No reduced plan is derived before the
diagnostic receipt passes those checks.

The separate `deeper-demand-diagnostic-1` now passed without waiving a guard.
Its exact retained receipt SHA256 is
`d9807e2e06339c4efab6788050d9e0da434012dfe9add5eeb6812c7467dc7568`.
There are 36 contiguous snapshots, zero invalid/overflow flags, 746 observed
read calls and 113,401,856 raw requested bytes. The deduplicated union is
**510 chunks / 133,693,440 bytes**. The actual server image bodies are
141,819,904 bytes across 286 image requests, zero partial image responses.
The smaller raw call-byte sum and larger aligned union are different measures:
calls can overlap while 256 KiB alignment includes unrequested neighboring
bytes. Neither is a useful-file-byte count.

One exact task/PNG, all recorded closure/observer guards and a measured
1,201.004 ms idle drain passed. The final snapshot precedes the drain end
by 1,391.544 ms. The [qualified diagnostic audit](../results/performance/demand-deeper-audit.json)
retains all normalized records, union and source pins. **Its timing is excluded
from every performance comparison**, despite the frozen controller's generic
row kind. Event integrity and recorded drain establish the stated diagnostic
scope, not absence of all possible future/cleanup disk reads.

The resulting demand-derived plan is 5.730% smaller than the original
141,819,904-byte response-derived plan, meeting the separately declared
at-least-5% gate for one additional candidate screen. It contains 195 bounded
reads, ordered from the periodic snapshots. Image bytes remain unchanged;
this reduces the proposed warming set, not the whole distribution. The
separate new SDK is `.local/performance/preload/task-demand-256k-background/sdk`,
entry SHA256 `3912dd9ca03354118effbb5f29a8e3656716116fa4dce6104e534496f04954c9`.
The separate candidate screen subsequently passed all task/PNG/closure guards
and 195/195 preload reads with zero errors. It transferred 142,344,192 image
body bytes across 181 image requests, zero partials, versus 147,587,072 bytes
and 222 requests for the response-plan `cacheTurns:true` screen: **3.55% fewer
actual image bodies**. First result was **22.292 s versus 22.004 s**, with
first/repeat Run 20.237/18.005 s. This one row establishes no speed improvement.
It remains separate in the [screen audit](../results/performance/preload-deeper-audit.json),
excluded from the frozen response-plan confirmation. Its different warming
set and approximate priority do not isolate whole-image size reduction.
