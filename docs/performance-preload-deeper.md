# Selective image preloading: prepared worker experiment

December 11, 2026. This note records source review, trace analysis, six finite
helper controls and prepared SDK derivatives. **It is not a new browser timing
result.** The root controller owns serialized browser measurements.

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
