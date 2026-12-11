# Stock Playwright cached-data confirmation

December 11, 2026. A newly generated, guarded V8 cache reduced the median
first Run from **20.182 to 15.491 seconds** and the second Run from
**18.321 to 13.042 seconds** in this fixed offline Chromium example.
All six cached tasks accepted both entries; all twelve confirmation tasks
produced the identical expected PNG. This is evidence for this exact cache,
task and configuration, with three independent rows per arm.

## What was compared

The control uses stock `require('playwright')`. The candidate adds a Node
preloader and read-only `/work/cache` mount containing cached data for the
two **unchanged** stock Playwright 1.64.1 CommonJS bundles. It preserves a
fresh Node process and fresh Chromium launch for every Run. Linux is reused
between the two Runs within a row; each row starts a fresh outer browser
and Linux session. The source mounts a fresh `/work` MemoryFs for each Run
and releases it afterward. The candidate changes the CommonJS compilation
path using a qualified helper; identical source/effects do not establish
equivalence for every Node or Playwright API.

The selected cache was generated **after executing this same default task**.
Its code-cache contents can contain compilation information for paths that
task reached. This is a default-task-warmed cache, not a require-only cache
or an independent task benchmark. It contains no persistent JavaScript heap,
open browser or retained Node process.

The serial sequence was control1, cache1, cache2, control2, control3, cache3,
from 20:12:14 to 20:15:51 UTC. Each row ran the known task twice. Generation
rows and the earlier selection smoke are excluded from every aggregate below.
The smoke selected the candidate before these confirmation rows. This is
a small, paired comparison, not a randomized population estimate.

All rows used the original `0ad068abddb5ecf31e3c1c8a82b3c68eacec607b`
frontend build, SDK `0.3.0-261211-8c60aa6`
(`8c60aa603a3e57e385b2abc7217702faf9a6cf81`), the same 213,225,472-byte
Chromium-only image, four guest CPUs, 2,048 MiB guest RAM and HTTP range
storage. The host was Linux x64, Node 24.15.0, Chrome 159.0.8154.58;
the outer Chrome tree was constrained to logical CPUs 24–31. Transport was
unshaped loopback, identity encoding and native cross-origin isolation.
This cohort does not include the lazy Editor candidate or a public network.

## Run and startup results

Entries are median [minimum–maximum], with three observations per cell.
Guest Run/import values are the exact recorded milliseconds; outer navigation
values are shown to six decimal milliseconds, without implying that accuracy.

| Metric (ms) | Stock control | Guarded cache |
| --- | ---: | ---: |
| First Run | 20,182 [20,027–20,397] | 15,491 [15,418–15,564] |
| Second Run, same Linux | 18,321 [18,119–18,693] | 13,042 [12,856–13,946] |
| First `Load Playwright` | 11,356 [11,226–11,474] | 6,840 [6,762–6,982] |
| Second `Load Playwright` | 11,035 [10,988–11,660] | 6,307 [6,125–7,037] |
| Navigation → Linux ready | 1,503.095853 [1,476.352328–1,581.370765] | 1,475.206629 [1,465.066049–1,543.131742] |
| Navigation → editor ready | 523.796845 [513.916096–541.133093] | 516.659501 [509.786202–524.803826] |
| Navigation → interactive | 1,503.103895 [1,476.361242–1,581.378170] | 1,475.215280 [1,465.074277–1,543.141499] |
| Navigation → first result | 21,738.767461 [21,630.650630–22,059.263858] | 17,112.073175 [16,972.312342–17,123.267919] |

The median first Run is 4.691 seconds, or **23.24%**, shorter; the second
is 5.279 seconds, or **28.81%**, shorter. Navigation to the first result is
4.626694 seconds, or **21.28%**, shorter. Every cache row is faster than
its numbered control on first Run, second Run and navigation to first result.
These are ratios of the arm medians, not the median of paired percentages.

| Retained row | First Run (ms) | Second Run (ms) | Guest Node PIDs | Outer Chrome PID |
| --- | ---: | ---: | --- | ---: |
| `confirm-latest-1` | 20,027 | 18,119 | 126 → 216 | 2237241 |
| `confirm-cache-1` | 15,564 | 13,042 | 128 → 222 | 2242894 |
| `confirm-cache-2` | 15,418 | 12,856 | 129 → 220 | 2248613 |
| `confirm-latest-2` | 20,182 | 18,693 | 125 → 219 | 2252206 |
| `confirm-latest-3` | 20,397 | 18,321 | 126 → 213 | 2258915 |
| `confirm-cache-3` | 15,491 | 13,946 | 128 → 220 | 2264613 |

Guest PIDs are scoped to each Linux session. A repeated number in another
row is not a shared process.

## Guest phases

Seconds, median [minimum–maximum], rounded to 0.001 seconds. The guest
`console.time` phases exclude Node entry, mounting, output collection and
unmounting, so their sum is not the complete Run time.

| Phase | Stock first | Cache first | Stock second | Cache second |
| --- | ---: | ---: | ---: | ---: |
| Load Playwright | 11.356 [11.226–11.474] | 6.840 [6.762–6.982] | 11.035 [10.988–11.660] | 6.307 [6.125–7.037] |
| Launch Chromium | 1.933 [1.921–1.944] | 1.872 [1.851–1.895] | 0.970 [0.941–1.016] | 0.849 [0.806–1.016] |
| Create page | 1.063 [1.053–1.176] | 0.793 [0.782–0.796] | 0.876 [0.868–0.895] | 0.600 [0.569–0.638] |
| Set content and click | 1.725 [1.682–1.740] | 1.381 [1.360–1.382] | 1.665 [1.612–1.677] | 1.254 [1.239–1.293] |
| Screenshot | 0.457 [0.457–0.466] | 0.425 [0.424–0.436] | 0.457 [0.389–0.515] | 0.416 [0.341–0.420] |
| Close Chromium | 0.411 [0.408–0.424] | 0.326 [0.317–0.326] | 0.414 [0.414–0.423] | 0.306 [0.305–0.308] |

Most of the absolute first-Run change appears in the import. The other phases
also change: this intervention does not isolate parsing cost from subsequent
JIT/compiler state and execution effects. There is no uninstrumented control
split of source-read, parse, compile and evaluation time.

The cached loader reports the following internal times, in seconds. Its
`readAndGuard` includes the source/cache reads and guard work. Its evaluation
calls execute real module initialization; `coreBundle` initialization can
require `utilsBundle`, so these nested times must **not** be added together.

| Cache loader phase | First Run | Second Run |
| --- | ---: | ---: |
| `coreBundle` read/guard | 0.181 [0.172–0.183] | 0.152 [0.143–0.171] |
| `coreBundle` compile | 0.273 [0.271–0.282] | 0.215 [0.209–0.249] |
| `coreBundle` evaluate | 6.082 [5.999–6.223] | 5.664 [5.487–6.332] |
| `utilsBundle` read/guard | 0.115 [0.106–0.122] | 0.104 [0.103–0.105] |
| `utilsBundle` compile | 0.145 [0.123–0.164] | 0.118 [0.118–0.123] |
| `utilsBundle` evaluate | 3.782 [3.752–3.907] | 3.573 [3.472–3.961] |

All six cache Runs report `available:true`, the exact expected runtime and
invocation, and exactly two `status:"accepted"` entries, with no fallback.
The cache sizes are 2,291,984 and 1,303,552 bytes. Including the three fixed
helpers and metadata, the six assets total **3,602,166 bytes**. The HTTP ledger
records those six complete asset bodies once during the first Run and no
additional asset requests on the second. Their delivery, verification and
mounting are inside the Run measurement. These server body counters exclude
HTTP/TCP framing and are not a measurement of public-network wire traffic.

## CPU and memory observations

These are whole-row observations spanning navigation and both Runs, not
per-Run CPU or memory attribution.

| Metric | Stock control | Guarded cache |
| --- | ---: | ---: |
| Sampled Chrome-tree CPU seconds | 69.47 [68.37–70.23] | 55.70 [52.35–56.22] |
| Peak sampled-tree sum RSS, bytes | 2,544,193,536 [2,539,638,784–2,550,620,160] | 2,587,672,576 [2,579,517,440–2,594,246,656] |
| Same RSS in GiB | 2.369 [2.365–2.375] | 2.410 [2.402–2.416] |

The sampled CPU median falls 19.82%; the RSS median increases
43,479,040 bytes, or 1.71%. The sampler traverses children from the main
thread and can miss processes created by other threads. CPU is a lower
bound; summed RSS is incomplete and counts shared pages more than once.
It is neither USS nor a memory-leak test. Two Runs cannot establish long-term
memory stability, and 2,048 MiB guest RAM is not a cap on total host RSS.

## Independent retained-artifact audit

A read-only audit rechecked the six completed result files, all twelve
physical task PNGs, generation exports, mounted helpers and descriptor.
It also matched the controller/server source against selected commit
`f41e81274467a29a326713776efc40f1f7e8fdac` and rebuilt the default program's
hash from its retained source. It launched no browser, server or guest.

Every row has two distinct guest Node PIDs and Run IDs, a shared session ID
within that row, and a distinct Linux session ID across rows. The event
sequences witness a fresh MemoryFs, fresh Node spawn, exit zero, release of
the workspace and retained Linux after each Run. Cache child mounts are
read-only and released before the parent workspace. The unchanged program
launches Chromium and awaits `browser.close()` each time. These are diagnostic
and source witnesses; host `/proc` cannot independently inspect guest PIDs.

All rows record successful browser/server closure, no page errors, no
timeout, no HTTP/observer overflow and no remaining in-flight HTTP requests.
The audit additionally checked all **57 distinct recorded host PID:birth**
identities against `/proc`; all were absent at audit time. This covers the
sampled identities, not an exhaustive host process census.

All twelve PNGs are 1,280×720, 7,427 bytes and byte-identical, with SHA-256:

```text
0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5
```

The audit checked PNG chunk CRCs, decompression and a nonblank decoded
raster; visual inspection shows the expected “It works!” heading and button.
All task logs also report the expected page title and clicked heading.
This verifies this small offline effect, not general Playwright conformance.

The image's declared hash, length and physical device/inode/mtime fingerprint
match across all rows. The 213 MB image was not rehashed during another
serial timing cohort; the exact extracted stock bundle files were rehashed.
The full-precision metrics, twelve PNG identities, six result-file hashes
and bounded cleanup checks are retained in
`.local/performance/runtime/cache-confirmation-audit-v1.json`.
Its 1,293 checks are artifact-integrity assertions, not 1,293 task executions.

```text
audit receipt: b5b09edc8d3ee5cafb6589542f2a00f0ae3e25e692d715a546d8952a80158e45
default code:  26d75a80faf4049c1e0f9f2ad356084f3f544c3de4cc4654d06e42d112b73e67
controller:    60064e18be9aa5bf2d76105ecaae82c1dbfaa8814d95a3f1e91c64a34170b1d3
server:        6eddeb670a3eb854251810f7dc703074fe4b97b65dd64c699a3b4c04207a63cf
descriptor:    9904931fffc1f34ef6c78aed16733977961faa84e273de9c85efae71ed8c9210
```

The cache is a promising bounded candidate for this demo. Before making it
a product default, it still needs a broader independently chosen script set,
normal Node/Playwright behavior checks, public-network delivery measurements,
and a reproducible cache refresh process tied to exact runtime/source identity.
The CPU capability/tag mismatch and fresh generation are documented in
[performance-cache-generation.md](performance-cache-generation.md).
