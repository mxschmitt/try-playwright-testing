# Deeper image, preloading and transport investigation

December 11, 2026. Continuation of [the first performance report](PERFORMANCE.md).
The [new plan](../docs/PERFORMANCE-DEEPER-PLAN.md) preceded these experiments.
The measurements below concern experimental builds. An opt-in performance
build is being prepared separately; this report does not claim that its
optimizations are already deployed on the public Pages demo.

**Preloading the working set helps materially; downloading the entire image
is less effective.** In nine fresh confirmation rows, median first screenshot
falls from **33.425 s to 22.015 s** with selective preloading, and to
**18.046 s** when combined with the matched compiled-code cache. All delivery
and warm-read costs are timed from navigation. These results use a controlled
server model, not a measured Internet speedup. A 13.65% smaller image did not
establish a useful lazy-startup gain in its single screen.

## What the new investigation isolates

Image size and startup latency are different quantities. The Linux disk is
read lazily: removing an unused file reduces a full download but does not
necessarily remove a single demanded read. Preloading changes when reads
occur and can overlap them with guest work, or merely delay boot. HTTP cache
behavior can add requests even when JavaScript calls fetch only once.

The new matrix keeps the existing offline task, four-CPU/2,048-MiB Linux,
eight-core-affinity outer Chrome 159, exact screenshot and first/repeat process
lifecycle. Gzip is common to the new timed arms. Each independent row starts
a fresh browser profile and Linux; repeats preserve Linux with fresh Node,
Chromium and workspace. All frontend/SDK/compression preparation is excluded
from timed navigation; image delivery and warm reads are included. Source
hashes and intermediate failures remain retained.

## Transport: a reduced browser-only reproduction

One instrumented full task observed **114 JavaScript fetch calls and 114 valid
responses**, with no SDK cancellations, fetch errors or validation retries.
The server nevertheless saw **130 image responses, 16 partial**. This put
the extra attempts below the JavaScript fetch boundary. Instrumented timing
is excluded from performance comparisons.

A reduced page then reproduced it without any SDK, Wasm, Linux or Playwright
execution. The harness uses Playwright only to control the outer browser. Five
plain image-range fetches with overlapping lifetimes produce six HTTP attempts.

| Pure-fetch policy | Independent attempts | JS fetches per attempt | HTTP responses | Partial bodies | Accepted image-body bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Same URL, parallel force-cache | 2 | 5 | 6 | 1 | 8,650,752 |
| Same URL, parallel no-store | 1 | 5 | 5 | 0 | 8,388,608 |
| Different block keys, parallel force-cache | 1 | 5 | 5 | 0 | 8,388,608 |
| Same URL, sequential force-cache | 1 | 5 | 5 | 0 | 8,388,608 |

Every returned range passed native source-byte SHA256/length/Content-Range
checks; owned browser and server closed. A partial 262,144-byte prefix is
charged, not silently discarded. These are mechanism controls, not task
latency confirmations. NetLog directly records one logical request sending
twice. The exact cache-lock interpretation and pinned primary source are in
[the diagnosis](../docs/performance-transport-diagnosis.md) and
[filtered evidence](performance/deeper-range-cache-repro.json).

## What a smaller image actually removes

The existing image already uses official ARM64 **Chromium headless-shell**.
It is not a full headed browser that can be replaced by a smaller supported
headless download. Chromium itself, Node and runtime data dominate its size.

A new deliberately English/Latin-scoped image is **184,123,392 bytes (175.59 MiB)**
versus **213,225,472 bytes (203.35 MiB)**: **13.65% smaller**. It removes administration,
non-English UI translations, the IPA Japanese font and MIDI soundfont. It
keeps SwiftShader, shared libraries, Node, ICU, Latin fonts and notices.
All 5,219 retained filesystem entries preserve original metadata/bytes; full
native extraction and independent inode checks passed, with no newly
unresolved symlinks. This is a capability tradeoff, not equivalent rendering
for all languages or browser APIs.

Physical extent analysis shows why nominal size is insufficient: 13.08 MB of
non-English UI locale data overlaps only 45 KB of this task's fetched ranges.
The 4.11 MB Japanese font overlaps entirely, though overlap alone is not a
file-open witness: chunk granularity and read-ahead also fetch adjacent data.
See [the image audit](../docs/performance-image-deeper.md) and
[static evidence](performance/image-deeper-static.json).

Whole-file gzip saves only 3.28%, Brotli quality 4 saves 4.33% of the already
zstd-compressed image in offline tests. Those encoded representations cannot
be substituted blindly for the original lazy disk's byte offsets. A separate
full-preload/decode path would need its own memory and timing qualification.

## Selective preload is a separate scheduling experiment

Three experimental SDK derivatives warm the actual kernel worker's existing
chunk cache, rather than fetching into an unrelated owner-thread object or
assuming a browser HTTP-cache hit. Frozen plans come from a previously
completed receipt: 9,175,040 bytes for boot and 141,819,904 for this one fixed
task. All cost is timed from navigation. Boot-background overlaps warming
with Linux; boot-wait explicitly delays boot until warming completes; task-
background uses knowledge of the fixed workload and is not generic demand.

The helper preserves kernel Wasm, SMP, read-ahead and other SDK files. Six
finite helper checks passed before guest execution. Arms additionally require
a successful own-cache warming completion/error witness, exact PNG/exit,
workspace release, session retention and browser/server closure. Actual
server-body totals, not planned warm bytes, measure transfer. Method and
reproduction commands are in [the preload note](../docs/performance-preload-deeper.md).

## Single-row screens: preload, size and network factors

These are **one independent row per setting**, each with two program Runs.
They select hypotheses; small differences are not established wins. All
passed the exact PNG/exit/workspace/session and browser/server closure guards.
The first nine rows use 40 ms added response delay plus 20 MiB/s shared body
cap. The last three isolate those conditions. Gzip and native isolation are
common; no V8 cached-data overlay is used here.

Image bodies are accepted server writes across both Runs, including partial
responses. They exclude frontend/SDK/cache assets, framing and ambiguous wire
bytes. All final ledgers have zero ambiguous bytes and no overflow. Repeated
execution adds no image transfer in these cases.

| Setting | Linux ready s | First PNG s | First / repeat Run s | Image MiB | Image GETs | Partial GETs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Lazy control, 256 KiB | 2.756 | 35.352 | 32.517 / 18.155 | 136.38 | 293 | 3 |
| Boot blocks, background | 2.306 | 34.117 | 31.731 / 17.923 | 136.94 | 287 | 5 |
| Boot blocks, wait | 2.845 | 35.123 | 32.191 / 18.087 | 136.94 | 287 | 5 |
| Default-task blocks, background | 2.272 | 22.817 | 20.455 / 17.452 | 149.19 | 283 | 63 |
| Full image preload | 12.404 | 31.847 | 19.342 / 17.913 | 203.35 | 3 | 0 |
| Smaller image, lazy | 2.907 | 35.152 | 32.151 / 17.986 | 130.91 | 288 | 2 |
| Smaller image, full preload | 11.020 | 30.046 | 18.933 / 17.668 | 175.59 | 3 | 0 |
| 1 MiB, cache turns off | 3.069 | 31.748 | 28.594 / 18.060 | 170.81 | 131 | 17 |
| 1 MiB, cache turns on | 3.112 | 31.407 | 28.215 / 18.032 | 166.00 | 105 | 0 |
| 40 ms only, no body-rate cap | 2.345 | 32.091 | 29.664 / 18.142 | 135.50 | 288 | 0 |
| 20 MiB/s only, no added delay | 1.881 | 28.326 | 26.356 / 18.034 | 146.06 | 350 | 60 |
| Unshaped loopback | 1.572 | 21.501 | 19.845 / 17.703 | 135.25 | 286 | 0 |

The smaller image removes 13.65% of the full file but only 4.01% of demanded
response bodies in this screen. Its lazy first result is 35.152 s versus
35.352 s: no useful speedup is established. Full preloading benefits more
from its smaller size: 31.847 → 30.046 s, while readiness improves 12.404 → 11.020 s.
That is a single ordered screen with capability losses, not a recommendation
to remove fonts from the general playground.

Task-background preloading is the stronger candidate: 22.817 s versus 35.352 s,
with Linux ready at 2.272 s. Warm completion occurs 9.639 s after warming starts,
about 8.786 s *after* Linux readiness, during Run 1. Thus work overlaps execution
and is counted, rather than being hidden before navigation. It transfers
156,434,432 image-body bytes versus 142,999,552 control (+9.40%), including
63 partial responses. Boot-only warming cannot remove most program I/O.

The network factor screens show both costs. Unshaped first result is 21.501 s;
added 40 ms response delay alone gives 32.091 s; a 20 MiB/s cap alone gives 28.326 s;
both give 35.352 s. These differences must not be added: request, transfer and
guest work overlap. Faster scheduling can hide serial waits even when the
number of transferred bytes grows. No DNS/TLS/CDN/HTTP/2 or HTTP/3 is in this model.

## Combining preload and compiled-code caching

The V8 overlay is the exact previously generated, runtime-matched cache for
the unchanged stock Playwright sources. An explicit composition changes only
two SDK import/export references, retaining cached bytes, descriptor, loader,
image and kernel. It does not bypass generation checks or patch a cache tag.
Actual acceptance of both caches in each fresh Node process remains required.
First-fetch/mount/hash costs remain inside the first Run.

| Combination screen | First PNG s | First / repeat Run s | Image bytes | Partial responses |
| --- | ---: | ---: | ---: | ---: |
| Task preload + V8, cache turns off | 18.687 | 16.229 / 13.705 | 157,614,080 | 70 |
| Task preload + V8, cache turns on | 17.983 | 15.846 / 13.333 | 147,587,072 | 0 |
| Task preload, cache turns on | 22.004 | 19.932 / 17.526 | 147,587,072 | 0 |

All preload reads completed; both caches were actually accepted in all four
cached Runs, with runtime tag 2960025426. First-delivery cache asset bodies
are 3,601,676 bytes (3,602,166 decoded bytes), separately charged. The supported
cache-turn policy removes partial retries in these screens and changes turn/
fold scheduling too; the whole-policy difference is not solely attributable
to a query suffix. These n=1 screens are excluded from confirmation.

## Completed frozen confirmation

All nine fresh rows completed in preregistered **B, P, K, K, P, B, P, B, K**
order, with three independent rows per arm and two Runs per row. All use
`cacheTurns:true`, the stock image, 256 KiB chunks, gzip, native isolation and
the baseline frontend. **B** has ordinary lazy demand and no cache overlay;
**P** adds the frozen response-derived task preload; **K** adds the existing
matched V8 cache to P. No candidate was retuned from the demand diagnostic.

Seconds, in actual launch order:

| Arm / row | Linux ready | First PNG | First Run | Repeat Run |
| --- | ---: | ---: | ---: | ---: |
| B1 | 2.672 | 33.891 | 31.137 | 18.576 |
| P1 | 1.990 | 22.085 | 19.998 | 18.033 |
| K1 | 2.040 | 18.046 | 15.904 | 13.252 |
| K2 | 2.058 | 17.770 | 15.631 | 12.805 |
| P2 | 1.986 | 22.015 | 19.932 | 17.048 |
| B2 | 2.676 | 33.389 | 30.624 | 18.116 |
| P3 | 1.994 | 21.911 | 19.836 | 17.511 |
| B3 | 2.646 | 33.425 | 30.697 | 18.072 |
| K3 | 2.065 | 18.082 | 15.939 | 13.513 |

| Median measure | B: lazy | P: preload | K: preload + cache |
| --- | ---: | ---: | ---: |
| Navigation → first PNG | 33.425 s | 22.015 s | 18.046 s |
| First Run | 30.697 s | 19.932 s | 15.904 s |
| Repeat Run | 18.116 s | 17.511 s | 13.252 s |
| Image-body bytes, both Runs | 141,033,472 | 147,587,072 | 147,587,072 |
| All body bytes, both Runs | 150,079,376 | 156,636,809 | 160,243,512 |
| Image requests | 250 | 222 | 222 |
| Sampled cumulative CPU | 69.48 s | 66.44 s | 55.06 s |
| Peak sampled summed RSS | 2.307 GiB | 2.359 GiB | 2.425 GiB |

P lowers median first-result latency **34.14%**, while K lowers it **46.01%**,
versus the same-policy B control. First Run falls 35.07% and 48.19%; repeat
Run falls 3.34% and 26.85%. These are measured direct comparisons, not a
multiplication of earlier screen percentages. First-result ranges are
33.389–33.891 s for B, 21.911–22.085 s for P and 17.770–18.082 s for K.

The cost is **4.65% more image-body bytes** in both candidates. Total bodies
rise 4.37% for P and 6.77% for K; K includes 3,601,676 encoded cache-asset body
bytes. Sampled peak RSS rises 2.27% and 5.13%, while sampled cumulative CPU
falls 4.38% and 20.75%. These resource samples retain the incomplete-tree and
shared-page limits below. No image response is partial, and every final
ledger has zero ambiguous write bytes.

All six preload rows completed the exact frozen 223-read plan with zero
errors. All six K Runs accepted both bundle caches: 12 actual accepted loads,
not silent fallback. All 18 PNG files were independently rehashed, and the
exit/workspace/session/browser/server checks passed. The separate
[confirmation report](../docs/performance-deeper-confirmation.md) and
[audit data](performance/deeper-confirmation.json) retain source pins,
individual results, cache identities, all counters and qualification records.

## Is the preload plan carrying unnecessary blocks?

A separate bounded worker diagnostic records actual HttpBase.read demand,
with no preload helper. It aggregates a 256 KiB bitmap and call counters,
publishing only compact dirty snapshots every 200 ms. A dedicated diagnostic
wrapper avoids the product's 60-message log cap. Four probe controls and six
receipt-integrity controls precede the run. Timer/logging measurements are
excluded from performance summaries.

The one-first-task diagnostic qualified 36 contiguous snapshots, 746 read calls,
113,401,856 requested call-bytes and **510 unique 256 KiB chunks / 133,693,440 bytes**.
All exact task/PNG/source/closure guards passed; the final snapshot drained
before the measured 1,201 ms idle ended. Raw requested bytes include repeated
calls and are not unique useful file bytes. The bitmap is a chunk-aligned
union of guest disk requests, not file-open/semantic-feature evidence.

This is 5.73% below the original 141,819,904-byte response-derived plan and
met the predeclared 5% follow-up threshold. The separate 195-read candidate
then returned its first PNG in **22.292 s**, versus **22.004 s** for the
response-plan selection screen: no latency win was established. Its actual
image bodies were **142,344,192 bytes**, **3.55% fewer** than the response
plan's 147,587,072 bytes. Both the warming set and priority changed, so this
single row does not isolate one cause or supersede the frozen confirmation.

New chunks are ordered by their first snapshot bucket, ascending inside each
200 ms bucket, not exact per-call order. The diagnostic and new candidate
remain separate from the confirmation. See the
[demand audit](performance/demand-deeper-audit.json) and the follow-up screen
in the [preload audit](performance/preload-deeper-audit.json).

## Actual GitHub Pages transport

Separate probes opened only the public diagnostics page and fetched five
exact image ranges, without any SDK, Wasm or Linux. Both used HTTP/2,
returned all eight MiB with correct native hashes and had no disk/service-
worker cache flags. The first same-URL probe waited 6.04 s for first image
headers: connection setup was approximately 18 ms, while CDN reported MISS and
6.014 s remote processing. Its other requests queued behind the first.

The later keyed probe reported HIT and 31.8 ms first headers. This is a
cold-MISS→warm-HIT sequence; **the timing difference is not a causal query-key
speedup**. Both probes issued five actual HTTP/2 requests. Four internal
cache-state restarts in the original probe occurred before transmission;
they are not duplicate wire attempts. Pages advertised max-age=600 s, unlike
the model server's one-year immutable cache headers.

The observed cold CDN wait is a real additional source of delay, distinct
from the controlled request-latency matrix. We did not measure origin-byte
traffic and cannot claim the CDN read the entire image for a small range.
Preloading can move a cache warmup earlier; these two observations do not
quantify generic first-user benefit. Full evidence and exact failure status
are in [the network probes](performance/deeper-network-probes.json).

The synthetic sparse fixture also reproduces the range retry without
downloading a real image/SDK: five force-cache calls cause six responses;
no-store/keyed controls cause five. Its optional internal trace capture
**timed out**; content and cleanup passed. The exact 25 ms cache-lock branch
is still source-backed inference, not a directly captured result code.

## Recommendation and practical limits

Keep reused Linux and the full stock zstd image for general browser features.
The image already uses headless-shell and lacks ordinary debug-symbol tables.
Removing unrelated files gives limited lazy-read savings.

For this pinned Chromium workload, the completed confirmation supports an
**opt-in performance build** with selective own-cache background preload and
the matched compilation cache. Both optional build profiles have now passed
the separate [service-worker and lifecycle qualification](PERFORMANCE-SHIPPING.md).
Keep the capability behind the execution-backend abstraction, bound to its
source/image version, cancellable/resettable and opt-in until broader
workloads qualify. Expose warming separately from Linux readiness;
report fetched bytes, stage, retries and completion. A trace for this exact
default task does not establish a universal preloading policy. Preserve lazy
fallback for other scripts, and avoid downloading large resources for users
who never run them.

Use the latest supported cache-turn policy in qualified native-header hosts.
Before enabling it on the current Pages frontend, narrowly support valid
cache-key queries in the owner-scoped image observer **and forward them to
the backing image URL**. Merely accepting then stripping a key would keep
the shared HTTP-cache key. The staged profiles passed those service-worker,
Reset, Cancel and failure checks in the separate shipping qualification.
Public CDN deployment remains a separate check.

Keep matched V8 cache generation, source/runtime guards, delivery, actual
acceptance diagnostics and cleanup explicit. Its loader uses private Node
Module internals; the fixed example is not full API/upstream-test coverage.
Do not multiply a cache-only gain by a preload screen percentage.

For manual inspection with this host's already prepared assets:

```sh
node scripts/performance/serve.mjs \
  --config .local/performance/deeper-confirm-config-v1.json \
  --arm deeper-confirm-combined --port 8123
```

No server is intentionally left running. Portable
preparation/instrument commands are linked from the method notes.

## Verification and retained scope

This continuation contains **27 fresh-browser/Linux attempts and 52 program
Runs**: 25 eligible performance rows with 50 Runs, plus two successful
instrumented diagnostics with one Run each. Diagnostic timing is excluded
from performance claims. There are also **10 pure-browser range probes**:
five real-image mechanism controls, three synthetic-fixture controls and two
real Pages observations. These are separate from the earlier report's counts.

All 52 retained program PNG files were rehashed read-only and match the fixed
1,280 × 720, 7,427-byte fixture. The final pure implementation controls report
**56 passed, zero failed**; retained Pages evidence checks also passed. The
[validation receipt](performance/deeper-validation.json) records those log
hashes, the PNG checks and public-summary/raw-receipt comparisons.

The final read-only [reconciliation](performance/deeper-reconciliation.json)
covers all **37 attempt receipts and 256 recorded PID:birth identities**, all
absent at its check. This is the recorded process scope, not proof that every
possible subprocess was discovered. The failed optional trace capture remains
visible even though its task and cleanup succeeded. No new upstream
correctness bug or memory leak is established by these measurements.

The [complete JSON summary](performance/deeper-summary.json) and
[CSV](performance/deeper-summary.csv) retain screening, diagnostic and
confirmation outcomes. CSV attempt-level fields repeat per Run and must not
be summed. Private raw receipts, images, generated caches and NetLogs remain
ignored local artifacts.

All claims remain bounded to this offline Chromium task on the recorded
Linux/Chrome host. These are not all upstream Playwright tests, Firefox/
WebKit/language qualification, memory-leak proof, mobile/macOS measurements
or Lambda results. RSS is an incomplete sampled process-tree sum including
shared pages; CPU samples are lower bounds. Host filesystem/DNS/CDN caches
can be warm despite a fresh browser profile. Private receipts/binaries stay
ignored; reviewed summaries do not replace their raw evidence.
