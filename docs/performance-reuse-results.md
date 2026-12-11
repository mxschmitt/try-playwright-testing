# Six-Run Linux reuse observation

Two completed sessions passed all twelve offline Chromium Runs on
December 11, 2026: one baseline session, followed serially by one session
using the fresh guest-generated Playwright bytecode cache. Each session
reused Linux for six executions of the same fixture, starting fresh Node,
Chromium and `/work` each time. Each result collection was followed by an
intentional five-second idle observation. No observer-requested forced
garbage collection was used; ordinary browser and SDK collection behavior
remained active.

This is one session per arm with six dependent tasks, not six independent
browser comparisons. It provides bounded reuse and idle observations,
not proof of leak freedom, a causal resource attribution or a long-duration
stability result. The repeated cache timing confirmation is a separate
experiment.

## Fixed inputs and execution evidence

Both sessions used Chrome `159.0.8154.58`, SDK
`0.3.0-261211-8c60aa6` at source
`8c60aa603a3e57e385b2abc7217702faf9a6cf81`, four configured guest CPUs,
2,048 MiB actual allocated guest memory, outer Chrome affinity `24-31`,
native isolation headers, HTTP disk with `cacheTurns:false`, identity
content encoding and unshaped loopback. The cache arm added the separately
pinned overlay and retained the same SDK, image and program source.

Image SHA-256:
`cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651`.
Fixture SHA-256:
`26d75a80faf4049c1e0f9f2ad356084f3f544c3de4cc4654d06e42d112b73e67`.
Both controller hashes were
`60064e18be9aa5bf2d76105ecaae82c1dbfaa8814d95a3f1e91c64a34170b1d3`
and both server hashes were
`6eddeb670a3eb854251810f7dc703074fe4b97b65dd64c699a3b4c04207a63cf`.

The independent audit verified one Linux session ID, six distinct Run IDs
and six distinct guest Node PIDs within each session. Every Run had the
matching `spawn_ready`, `fixture_exit` code zero, fresh `/work` mount,
`freshMemoryFsReleased:true`, successful `warm_run_end`, and incrementing
`session_retained.completedRuns` from one through six. All six timing
labels were finite and output contained `It works!`.

Every physical PNG matched its recorded metadata: 1280×720, 7,427 bytes,
SHA-256
`0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5`.
The cache session additionally accepted both exact stock bundles on every
Run, with runtime cache tag `2960025426`, and recorded readonly cache mount
and release events for all six Runs.

## Execution and image/cache reads

Times are seconds. Run time is the application's complete
`warm_run_end.data.runElapsedMs`, including workspace release. Import is
the separate guest `Load Playwright` timer inside Run; do not add it.

| Run | Baseline PID | Baseline Run | Cache PID | Cache Run | Guest import baseline / cache |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 126 | 19.781 | 129 | 15.327 | 10.986 / 6.826 |
| 2 | 216 | 17.942 | 219 | 13.711 | 10.801 / 6.897 |
| 3 | 298 | 17.304 | 305 | 13.060 | 10.435 / 6.373 |
| 4 | 380 | 17.072 | 392 | 13.140 | 10.286 / 6.403 |
| 5 | 460 | 17.810 | 481 | 13.058 | 10.894 / 6.470 |
| 6 | 541 | 17.125 | 564 | 13.261 | 10.427 / 6.589 |

Baseline navigation to first visible PNG was 21.405 seconds; cache was
16.751 seconds. The six Run times summed to 107.034 and 81.557 seconds.
These observations include the first cache fetch/check/mount; they do not
include producing the cache beforehand. They are descriptive session
totals, not an independent estimate with six replicates.

| Session | Cumulative image bodies at readiness | Image bodies after Run 1 | Image bodies after Run 6 | Cache asset bodies after Run 1 / Run 6 |
| --- | ---: | ---: | ---: | ---: |
| Baseline | 9,175,040 | 141,819,904 | 141,819,904 | 0 / 0 |
| Cache | 8,126,464 | 141,819,904 | 141,819,904 | 3,602,166 / 3,602,166 |

Each intermediate Run snapshot had those same first-Run totals. The cache
assets were absent at readiness and fetched once during Run 1. Their
descriptor SHA-256 was
`9904931fffc1f34ef6c78aed16733977961faa84e273de9c85efae71ed8c9210`;
all six retained asset files independently matched their staged sizes and
hashes. The two bytecode payloads were 2,291,984 and 1,303,552 bytes; helpers
and metadata make up the remainder. A retained host payload supplies the
new readonly cache mount for each fresh process.

Image counts sum HTTP rows with `urlClass === 'image'`. Cache counts match
the `/cache-assets/` URL path: the server classifies these rows as `sdk`,
so a nonexistent `cache` class would incorrectly report zero. The counts
are accepted server body writes, not unique blocks, browser receipt or
wire traffic. All captured readiness/Run/final snapshots were settled,
without request errors, ambiguous bytes or overflow. Zero additional
bodies after Run 1 applies only to this repeated fixed fixture.

## Idle CPU and RSS

RSS values below are exact bytes. CPU values are sampled process CPU
seconds accumulated within each idle window, rounded to two decimals.
All endpoints sampled nine browser-tree processes. Each window began after
result collection and ended before the next Run; each measured at least
five seconds.

| Run | Baseline idle RSS start → end | Cache idle RSS start → end | Idle CPU baseline / cache |
| ---: | ---: | ---: | ---: |
| 1 | 2,512,248,832 → 2,508,345,344 | 2,537,459,712 → 2,533,773,312 | 0.01 / 0.01 |
| 2 | 2,431,868,928 → 2,427,985,920 | 2,456,797,184 → 2,449,973,248 | 0.01 / 0.10 |
| 3 | 2,453,282,816 → 2,449,600,512 | 2,489,081,856 → 2,485,170,176 | 0.02 / 0.01 |
| 4 | 2,465,222,656 → 2,461,016,064 | 2,512,424,960 → 2,506,379,264 | 0.01 / 0.01 |
| 5 | 2,497,511,424 → 2,493,689,856 | 2,527,055,872 → 2,523,373,568 | 0.01 / 0.03 |
| 6 | 2,517,471,232 → 2,513,018,880 | 2,546,143,232 → 2,542,280,704 | 0.01 / 0.01 |

The six idle windows totalled 30.006 seconds in each session. Baseline
accumulated 0.07 sampled CPU seconds; cache accumulated 0.17. These small
sampled counters are lower bounds with process-clock granularity, not a
proof of zero background CPU.

Whole-lifecycle sampled CPU was 166.06 seconds for baseline and 134.35 for
cache. Peak sampled-tree RSS was 2,531,991,552 and 2,560,684,032 bytes.
These totals include observer/output work and the final outer-page
screenshot; they are not guest-only execution counters.

RSS decreased within every idle window. Across Runs, the endpoint dropped
after Run 2 and then rose through Run 6 in both sessions. First-to-last
idle-end changes were +4,673,536 bytes for baseline and +8,507,392 for cache.
Reporting those small net changes alone would hide the intervening drop
and subsequent growth. Six tasks cannot distinguish retained image/JIT
caches, allocator or collector behavior, measurement effects and a leak.
No persistent-memory plateau or leak rate was established.

The observer's process traversal can miss processes; summed RSS can count
shared pages in more than one process. It is not PSS, USS or guest memory
usage. [The resource screen](performance-resource-results.md) and
[memory source audit](performance-memory-notes.md) explain these boundaries.

## Closure and retained receipts

Both rows had no page errors, diagnostic overflow, run error or cleanup
error. Browser/server closure and root-PID absence were recorded. The
independent audit found baseline root PID `2357145` and cache root PID
`2372832` absent from `/proc`. This verifies the captured lifecycle, not
every possible unobserved descendant.

Receipts remain in ignored local storage:

- `.local/performance/runs/resource-baseline-1/result.json`, SHA-256
  `9d092416dce8fdf66d43759cf566748a23fb70d7a6127e04f8f83ddbe7174c05`.
- `.local/performance/runs/resource-cache-1/result.json`, SHA-256
  `027cfc47c4e3ca77867ce50ac1b9a8aa251420ac01d61b36387fb430a689d435`.
