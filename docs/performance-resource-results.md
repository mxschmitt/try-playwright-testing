# CPU and guest-memory screen

Six completed configurations passed twelve offline Chromium Runs on
December 11, 2026. Each configuration has one fresh-browser/Linux row and
one repeat Run retaining Linux while starting fresh Node, Chromium and
`/work`. These are screening observations, with no established timing
winner, significance or memory-leak conclusion.

All used Chrome `159.0.8154.58`, SDK `0.3.0-261211-8c60aa6`, the exact stock
213,225,472-byte Chromium-only image, outer Chrome affinity `24-31`, HTTP
disk with `cacheTurns:false`, native isolation headers, identity content
encoding and unshaped loopback. CPU counts below are configured guest CPU
counts, confirmed in application boot-start events; these receipts do not
independently count started secondary CPU workers.

Times are seconds. “Run” uses `warm_run_end.data.runElapsedMs`, including
workspace cleanup. Navigation measurements use the controller's monotonic
clock; guest import uses the separate `Load Playwright` timer inside Run.
They must not be summed.

| Configured CPUs | Allocated guest MiB | Navigation → Linux ready | First Run | Repeat Run | Navigation → first PNG | Guest import first / repeat |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2,048 | 1.112 | 24.632 | 21.699 | 25.840 | 12.741 / 12.228 |
| 2 | 2,048 | 1.430 | 21.347 | 19.107 | 22.860 | 11.489 / 11.105 |
| 4 | 2,048 | 1.358 | 20.332 | 17.717 | 21.787 | 11.276 / 10.688 |
| 8 | 2,048 | 1.473 | 19.855 | 18.183 | 21.413 | 11.073 / 10.944 |
| 4 | 512 | 1.444 | 20.467 | 18.503 | 22.005 | 11.653 / 11.301 |
| 4 | 1,024 | 1.444 | 19.996 | 18.134 | 21.523 | 11.319 / 10.957 |

The one-CPU row booted sooner and finished its program later than the
multi-CPU rows. The eight-CPU row had the shortest first Run and a longer
repeat than the four-CPU reference. This single observation per setting
cannot determine the best CPU count.

## Resource accounting

| Configured CPUs | Allocated guest MiB | Sampled CPU seconds, whole row | Peak sampled-tree RSS bytes |
| ---: | ---: | ---: | ---: |
| 1 | 2,048 | 59.25 | 2,404,200,448 |
| 2 | 2,048 | 64.21 | 2,480,832,512 |
| 4 | 2,048 | 66.93 | 2,531,401,728 |
| 8 | 2,048 | 71.53 | 2,606,637,056 |
| 4 | 512 | 70.48 | 2,464,485,376 |
| 4 | 1,024 | 70.28 | 2,496,135,168 |

CPU seconds are summed sampled process CPU, not wall time, CPU utilization
or guest-only cost. The observer can miss short-lived processes or children
forked by other threads, so CPU is a lower bound. RSS is an incomplete sum
of sampled processes, including shared pages more than once. It is not
PSS/USS or uniquely charged memory. Peaks can occur at different phases;
these two-Run rows do not establish leaks or leak freedom.

The SDK's actual `session_kernel_progress` memory-stage event, beyond the
boot-start request, matches all requested sizes. For example, the 512 MiB
row contains:

```json
{"stage":"memory","mib":512,"requestedMiB":512,"failures":[],"memory64":false}
```

All six events have no allocation failures; the 1,024/2,048 MiB rows report
their corresponding allocated sizes. Thus 512 MiB was applied, but it did
not produce fourfold lower outer RSS: its sampled peak was only
66,916,352 bytes (63.82 MiB, 2.64%) below the earlier 2,048 MiB reference.
This difference is descriptive, not a causal memory-saving estimate.

At exact SDK source `8c60aa603a3e57e385b2abc7217702faf9a6cf81`,
`js/core/kernel.ts:1338–1361` requests fixed Wasm linear-memory capacity with
initial equal to maximum; `js/web/memory.ts:20–30` explains that untouched
guest memory need not consume host memory. Guest RAM is not a budget for
the entire outer browser. Host image-chunk caches, frontend/editor JS,
compiled Wasm/JIT code and engine metadata are additional allocations.
CPUs share guest RAM but have separate host JIT instances; guest emulator
state itself occupies 9 MiB per CPU inside that RAM. The source does not
assign measured RSS shares to these categories. See the
[memory source audit](performance-memory-notes.md) for initialization,
reservation, JIT collection and source boundaries.

## Verification and provenance limits

Independent receipt/PNG review confirmed all twelve Runs had matching
Run/session identities, fresh guest PIDs, fresh `/work` mounts, process exit
code zero, successful workspace release and retained Linux. Each physical PNG
was 1280×720 and 7,427 bytes with SHA-256
`0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5`.
All rows had no page errors, observer/server overflow, run error or cleanup
error. Readiness/first/repeat/final HTTP snapshots were settled without
request errors or ambiguous body bytes. Browser/server closure and root-PID
absence were recorded; all six recorded root PIDs were independently absent
from `/proc`. This does not enumerate every possible unobserved descendant.

The four-CPU/2,048 MiB reference is the earlier
`image-cohort-sdk-latest-1`, not a newly interleaved resource control.
Following it, resource rows ran serially as CPUs 1, 2, 8, memory 512, then
memory 1,024. Controller source hashes differ: the reference is `9494b511…`,
CPUs 1/2/8 and memory 512 are `99914ede…`, and memory 1,024 is `60064e18…`.
All share server SHA-256
`6eddeb670a3eb854251810f7dc703074fe4b97b65dd64c699a3b4c04207a63cf`
and fixture SHA-256
`26d75a80faf4049c1e0f9f2ad356084f3f544c3de4cc4654d06e42d112b73e67`.
This is not a fully frozen, randomized six-arm confirmation.

Receipts are retained under ignored `.local/performance/runs/<row>/result.json`:

| Row | Guest PIDs first → repeat | Result JSON SHA-256 |
| --- | --- | --- |
| `transport-cohort-cpus-1-1` | 96 → 175 | `2bc549853723609958c40d32de1c4324b581a25d2797e4ac2ecbd7805e51f23e` |
| `transport-cohort-cpus-2-1` | 116 → 197 | `fc9e644bb9d817f2afa08fbde4175c9e3c70aef11cc2ba3d7746eff50288d055` |
| `image-cohort-sdk-latest-1` | 127 → 215 | `2fba47366b131c2cd8f9e1144b23dd0c0dddd8910c308dc586598ba03c7fe851` |
| `transport-cohort-cpus-8-1` | 146 → 246 | `ce160a5ccad1b8cc5d615b3e7751ca3ff9d2e68033457979e126e10a9d520170` |
| `transport-cohort-memory-512-1` | 125 → 214 | `e845b4cf3fa2331b5935e920c338dac6af88220407ce80aa52d236a4e20d38f9` |
| `transport-cohort-memory-1024-1` | 125 → 215 | `751e94facfa7907a3369df2ae445a9d36259d2e577b18d0ccb68f1b2195e4611` |
