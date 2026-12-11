# Deeper image and transport investigation

Prepared December 11, 2026, before any new browser row. This continues the
54-attempt investigation, preserving its measurements and failures.

## Questions and controlled comparisons

1. Are incomplete image responses SDK validation/cache retries, and can the
   current supported cache-turn policy avoid them? First capture one diagnostic
   row with worker-visible fetch/validation/cancel evidence. Diagnostic logging
   is excluded from performance conclusions. Native isolation headers keep this
   experiment independent of the older query-rejecting service worker.
2. Does selective preloading into the *actual worker's chunk cache* help more
   than ordinary lazy reads or full streaming prefetch? Freeze boot-only and
   default-task region manifests from earlier receipts, before new runs. These
   include read-ahead, not exact demand, and are workload-specific hints. Keep
   preloading cost inside navigation-to-first-result; report readiness, bytes
   and first/repeat Runs. An SDK derivative is explicitly experimental.
3. Does materially trimming optional guest capabilities or changing image
   layout reduce demanded bytes, rather than just nominal download size? Audit
   physical extents and exact retained filesystem identity before selecting one
   bounded image variant. Preserve notices. State lost capabilities and qualify
   only the tested program. No claim that a fixed screenshot proves full APIs.
4. Separate latency from body bandwidth: run selected transport policies under
   independent latency-only and rate-only controls as needed. The server model
   remains loopback HTTP, not real CDN/TLS/HTTP2/3 Internet measurement.

## Measurement and stopping

Use the existing eight-core-affinity outer Chrome, four-CPU/2048-MiB Linux,
fixed offline Chromium task and exact PNG/exit/session/workspace/closure guards.
Fresh outer profile and Linux for each independent row, fresh Node/Chromium
per Run. Serialize browser measurements and pause packing/builds during them.
Keep source hashes, diagnostics, failed attempts and setup costs.

Screen at most one row per new combination. Confirm a useful selected policy
with three fresh rows per arm and interleaved order; do not pool selection
rows. Do not multiply gains from separate experiments. Test obvious mechanism
controls before expanding the matrix. Log any change to this plan before using
it. All assets remain in ignored local storage, reports/helpers are committed.
No paid cloud resources, new deployment or public demo changes are required.

## Prospective follow-up after the first selective-preload screen

The task-background screen completed with all warming/task/cleanup guards and
first result 22.817 s versus 35.352 s control, with extra image transfer. Before
any combined run, select this mechanism for three-pair fresh confirmation.
Also screen its composition with the already qualified exact-source V8 cache,
and the supported cache-turn policy, at most one row per new combination.
Retain image/query/SDK identity and cache acceptance guards. No claim from
selection rows is pooled into confirmation. A successful combination can
receive its own fresh interleaved confirmation with a same-policy control.

Pure-browser and actual Pages range probes are diagnostic, separately counted
from Linux task timing. Synthetic sparse fixtures retain original range
geometry with deterministic bytes; exact native hashes and cleanup are still
required. Public Pages probes use only the fixed diagnostics/image URLs, no
SDK/guest, no user credentials, and no request interception. Record protocol
and content checks; real CDN ordered timings are not causal performance A/Bs.

## Bounded raw-demand follow-up

Before running it, add one diagnostic SDK derivative that aggregates
HttpBase.read demand at 256 KiB granularity, with cumulative bitmaps emitted
through existing runtime logs at most 512 times, each below 600 characters.
No preload helper runs in this diagnostic. Keep the original image and one
fixed first task, then drain pending diagnostics for one second after success.
Diagnostic timing is excluded. Require a non-overflowed final bitmap, exact
source pins and normal task/closure witnesses before deriving a new hot plan.
The bitmap measures guest disk read demand at chunk granularity, including
possible internal retry calls; it is not exact useful file bytes or semantic
feature usage. If covered bytes are at least 5% lower than the frozen 141,819,904-byte
response-derived plan, screen one own-cache preload candidate
using its frozen bitmap; retain the original response-derived plan as-run.

## Frozen confirmation selection

After the 12 initial screens and three combination screens, before any new
confirmation row, select three arms using the stock image, 256 KiB chunks,
gzip, native isolation, baseline frontend, four guest CPUs/2048 MiB, and explicit
`cacheTurns:true` in all arms. B uses the latest SDK without preload or
V8 overlay; P adds the frozen response-derived task-background plan; K adds
the exact existing matched V8 cache to P. Run three fresh rows each, two Runs each, in order
B, P, K, K, P, B, P, B, K. Do not pool selection screens or change hot manifests
from demand diagnostics into these arms. Compare medians/ranges with bytes,
readiness and source/process witnesses, without general arbitrary-script
claims. Raw-demand diagnostic/candidate results remain a separate mechanism
follow-up and cannot retune this frozen confirmation.
