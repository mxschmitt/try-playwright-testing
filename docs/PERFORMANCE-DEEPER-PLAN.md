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
