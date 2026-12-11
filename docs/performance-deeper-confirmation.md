# Confirmed task preloading and matched-cache result

December 11, 2026. Nine new independent outer-browser/Linux rows confirm the
selected task-background preloading mechanism on the fixed offline Chromium
fixture. **Median first visible result falls from 33.425 s to 22.015 s with
preloading, and to 18.046 s with preloading plus matched V8 cached data.**
These are reductions of 34.14% and 46.01% under the stated server model.

The complete [independent audit JSON](../results/performance/deeper-confirmation.json)
contains individual rows, receipt hashes, source pins, guest timings, actual
transfer/resource counters and all observed qualification records.

## Prospective comparison

The [selection plan](PERFORMANCE-DEEPER-PLAN.md#frozen-confirmation-selection)
was recorded before these confirmation launches. Three fresh rows each run
in **B, P, K, K, P, B, P, B, K** order:

- **B:** current SDK with ordinary lazy demand, no selective preloading and
  no guest compiled-code overlay.
- **P:** B plus the frozen response-derived task-background preload plan.
- **K:** P plus the existing runtime-matched compiled-code cache.

Every arm uses explicit `cacheTurns:true`, stock Chromium-only image,
256 KiB SDK chunks, baseline frontend, gzip static delivery, native isolation,
four guest CPUs and 2,048 MiB. The server adds 40 ms before every response's
headers and shares one 20 MiB/s body budget, burst allowance 64 KiB. This is
controlled loopback server shaping, not measured real-world RTT/CDN/HTTP2/3.

Each row starts a fresh outer Chrome profile and Linux guest. Its two Runs
retain Linux but use new workspaces, Node and Chromium processes. Timings
start at navigation; preload and first cache delivery are counted. Images
remain ranged identity responses; gzip applies only to eligible static assets.

All selection screens, the one demand-derived follow-up screen and both
instrumented diagnostics are excluded from these medians. The frozen task
plan was not changed after viewing the demand diagnostic.

## Individual observations

Seconds; rows appear in actual launch order. First-result time is navigation
to the decoded fixed PNG. Run intervals include workspace release. Linux
readiness and guest phase timers are nested observations, not extra times
to add to navigation → PNG.

| Arm / row | Linux ready | Nav → PNG | First Run | Repeat Run |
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

| Metric | B median [min–max] | P median [min–max] | K median [min–max] |
| --- | ---: | ---: | ---: |
| Linux ready s | 2.672 [2.646–2.676] | 1.990 [1.986–1.994] | 2.058 [2.040–2.065] |
| Nav → PNG s | 33.425 [33.389–33.891] | 22.015 [21.911–22.085] | 18.046 [17.770–18.082] |
| First Run s | 30.697 [30.624–31.137] | 19.932 [19.836–19.998] | 15.904 [15.631–15.939] |
| Repeat Run s | 18.116 [18.072–18.576] | 17.511 [17.048–18.033] | 13.252 [12.805–13.513] |

P improves the first Run by 35.07% and repeat by 3.34%. K improves the first
Run by 48.19% and repeat by 26.85% versus B. Repeat Linux already retains
the requested image chunks, so its smaller preloading benefit is consistent
with the mechanism. The cache still benefits fresh guest JavaScript processes.
These are direct comparisons, not multiplication of earlier speedup claims.

## Actual transfer and resource tradeoffs

Body/request values below are identical in all three rows of each arm and
cover both Runs, including startup. Body counts are successful server
writable callbacks, excluding framing/TCP; they do not prove browser receipt.

| Per-row measure | B | P | K |
| --- | ---: | ---: | ---: |
| Image body bytes | 141,033,472 | 147,587,072 | 147,587,072 |
| Other body bytes | 9,045,904 | 9,049,737 | 12,656,440 |
| All body bytes | 150,079,376 | 156,636,809 | 160,243,512 |
| Image requests | 250 | 222 | 222 |
| All requests | 268 | 240 | 248 |
| Partial image responses | 0 | 0 | 0 |

Both P and K transfer **4.65% more image bodies** than B. Total bodies rise
4.37% for P and 6.77% for K. K includes 3,601,676 encoded cache-asset body
bytes per row, with later Runs reusing the delivered assets. The preload
manifest's 141,819,904 covered bytes are a plan, not a transfer measurement;
unchanged adaptive read-ahead can fetch additional bytes. There are zero
ambiguous server write bytes in every row.

| Sampled whole-row resource measure | B median [min–max] | P median [min–max] | K median [min–max] |
| --- | ---: | ---: | ---: |
| Cumulative CPU seconds | 69.48 [69.20–70.85] | 66.44 [65.02–68.02] | 55.06 [53.42–55.66] |
| Peak summed RSS GiB | 2.307 [2.304–2.357] | 2.359 [2.355–2.377] | 2.425 [2.405–2.429] |

P's sampled CPU falls 4.38% while peak RSS rises 2.27%; K's CPU falls 20.75%
while RSS rises 5.13%, versus B. These are 250 ms samples of an incomplete
Chrome process-tree traversal. CPU is a lower bound; summed RSS can double
count shared pages and miss processes. This is neither guest-only RAM nor
USS/PSS, and establishes no memory-leak claim. Raw byte values remain in JSON.

## Source and execution witnesses

All nine rows record the same controller SHA256
`715d6a368535e7df30effcbf71753c091ca2ec668595c269217f9607e5175fdc`
and server SHA256
`82864ad12faaedbd2b7ed4d95aab7fc62242a0f1dedc386fdba1e7a80e4c519f`.
The source image SHA256 is
`cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651`,
213,225,472 bytes, with the same recorded file fingerprint in every row.
The three-arm treatment changes SDK JavaScript as explicitly staged; kernel,
CPU-worker/JIT and other SDK assets are preserved and checked against the
prepared inventories.

All use the baseline frontend from commit
`0ad068abddb5ecf31e3c1c8a82b3c68eacec607b`. Every served frontend/document
ledger tuple—asset path, encoding, decoded/encoded length and actual body
count—matches across all nine. The audit additionally hashes the current
served frontend sources after completion; those are not per-request body
hashes. Server immutable-source/fingerprint checks remain in force.

All rows record Chrome 159.0.8154.58 and the same 24–31 outer CPU affinity,
eight visible physical cores. The image's Node 20.19.2 / Playwright Core
1.64.1 / Chromium 156.0.8078.4 remain unchanged. The task SHA256 is
`26d75a80faf4049c1e0f9f2ad356084f3f544c3de4cc4654d06e42d112b73e67`.

All six P/K rows observe the original response-derived plan: background mode,
four parallel loops, 223 ranges / 141,819,904 covered bytes, correct image SHA,
one start and one successful end with 223 completed reads and zero errors.
This is the exact frozen task SDK, entry SHA256
`00bedb609d5fa205e45524287d4b33ddaa031acf81fa93353d2a4637980d7d4b`.
The raw-demand follow-up's 195-range plan is not substituted.

All six K Runs independently report exactly two accepted cached-data loads,
correct original sources/data lengths, tag 2960025426 and expected invocation
identity. That is 12 actual accepted bundle loads, parsed from captured
program output. The descriptor SHA256 remains
`9904931fffc1f34ef6c78aed16733977961faa84e273de9c85efae71ed8c9210`.

All 18 Runs print the expected success marker, exit normally, release their
workspaces and produce the same PNG. The audit rehashes all 18 retained PNG
files, rather than trusting only their reported hashes. Each row has one
retained Linux session and two distinct guest Node PIDs; outer browser PIDs
and session IDs are distinct across all nine. All recorded browser/server
closure and outer-root-PID-absence flags pass. This is the recorded process
scope; it is not a universal subprocess absence or isolation proof.

## Interpretation

Preloading **the right workload regions through the runtime's own cache**
can materially reduce first-result waiting. It overlaps many serial guest
disk reads instead of requiring the whole image before Linux is ready. Its
cost is more transferred image data and higher sampled RSS. The matched cache
then reduces repeated guest JavaScript compilation with fresh processes.

The hot set was learned from one retained default task and exact image, not
predicted for arbitrary user programs. Other scripts may use other files;
fonts/locales, browser engines, upstream suites and physical mobile/macOS
behavior are not qualified. A product implementation would need a general
boot/Playwright/browser hot-set policy, runtime/source identity guards,
cancellation/reset handling and broader workload testing. This evidence
justifies that work; it does not silently change the public deployment.
