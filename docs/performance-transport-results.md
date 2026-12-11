# Transport and SDK screening results

December 11, 2026. These completed screens identify tradeoffs to test, not
winners. Each setting has **one independent row**: fresh outer Chrome and
Linux, followed by two executions of the fixed offline Chromium task. All
rows below passed task, fixed-PNG and recorded cleanup checks. No browser,
guest, build or benchmark was launched to write this note.

The selected combined package subsequently received a separate three-pair
[shaped-network confirmation](performance-network-confirmation.md). Use that
report's fresh confirmation medians; do not pool them with selection screens.
The [54-attempt summary](../results/performance/summary.json) also preserves
failed attempts and cache-generation preparation, excluded from timing claims.

## Accounting and common configuration

Times are seconds. Linux readiness and navigation → PNG are outer-controller
observations from navigation. Run 1 / 2 are the page's complete Run intervals,
including workspace release. PNG visibility adds collection/render observation.
Guest phase timers are nested inside Run and must not be added to it. Run 2
retains Linux but starts fresh Node and Chromium.

Body counts are **actual server body bytes accepted by successful writable
callbacks**, over the entire row, including partial client-closed responses.
Other bodies include frontend/document, SDK, configuration/wrapper and any
cached-data assets. They are not advertised range sizes, decoded inventories,
TCP traffic or proof of browser/guest receipt. Request counts include partial
responses. All tabulated final ledgers are non-overflowed and idle, with zero
ambiguous write bytes; partial response errors remain retained.

Unless specified otherwise: stock 213,225,472-byte image, December 11 SDK,
four guest CPUs, 2,048 MiB, native isolation headers and identity encoding.
All SDKs use the common `cacheTurns:false` policy. Gzip level 6 is prepared
before navigation, only for eligible static assets; images/ranges remain
identity. Native headers avoid the Pages COI-worker registration/reload.

## Three SDK screens

| Arm | Linux ready s | Nav → PNG s | Run 1 / 2 s | Image body bytes | Other body bytes | Requests |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Nov 27 stock | 1.437 | 22.589 | 21.052 / 23.657 | 141,819,904 | 27,774,480 | 304 |
| Dec 8 | 1.912 | 22.596 | 20.604 / 18.602 | 141,819,904 | 30,273,400 | 304 |
| Dec 11 | 1.524 | 21.817 | 20.207 / 18.014 | 141,819,904 | 30,117,983 | 304 |

Versions: `0.2.0-261127-3b71fa5`, `0.3.0-261208-e33fa0c`, and
`0.3.0-261211-8c60aa6`. Their source/package pins are in the
[preparation note](performance-transport-notes.md). These single rows do not
establish an SDK-only or SIMD/JIT-specific win; the stock repeat is unusually
slower than its first Run. The newer runtime also enables the LZ4 image tests.
Instrumentation evolved across the initial SDK screens, with distinct retained
controller hashes. Their SDK metadata fields are null as-run; separately
staged package evidence is not silently substituted into those receipts.

## Unshaped loopback screens

| Arm | Linux ready s | Nav → PNG s | Run 1 / 2 s | Image body bytes | Other body bytes | Requests |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Latest control recheck | 1.503 | 21.631 | 20.027 / 18.119 | 141,819,904 | 30,117,983 | 304 |
| 64 KiB chunks | 1.524 | 22.436 | 20.831 / 18.322 | 127,598,592 | 30,118,021 | 559 |
| 1 MiB chunks | 1.355 | 21.038 | 19.585 / 17.473 | 175,112,192 | 30,118,029 | 130 |
| 4 MiB chunks | 1.464 | 21.958 | 20.397 / 18.453 | 196,448,256 | 30,118,029 | 65 |
| Full image prefetch | 1.668 | 20.928 | 19.173 / 17.175 | 213,225,472 | 30,118,031 | 21 |
| Gzip static assets | 1.438 | 22.033 | 20.515 / 17.893 | 141,819,904 | 9,045,820 | 304 |
| Lazy editor | 1.176 | 21.288 | 20.012 / 18.711 | 141,819,904 | 30,122,296 | 308 |
| Real isolation service worker | 1.489 | 21.801 | 20.233 / 18.146 | 141,819,904 | 32,861,561 | 314 |

Smaller chunks reduce fetched bodies while increasing requests: the 64 KiB
screen makes 559 requests, while 4 MiB makes 65 and fetches 196.4 MB of image
bodies. SDK chunk sizes do not imply fixed HTTP response sizes: adjacent
misses can coalesce and adaptive read-ahead runs concurrently.

Full prefetch streams the entire image into the SDK's own chunk cache:
213,225,472 image-body bytes versus 141,819,904 in the recheck, about 50% more.
The worker API has no transferable buffer-distro arm; this uses genuine SDK
prefetch, without an extra page fetch that assumes HTTP-cache reuse.
Readiness alone does not prove a background stream has completed; the final
response completion is retained separately. Gzip reduces other bodies from
30,117,983 to 9,045,820 bytes. Lazy editor schedules the same editor later,
without reducing its complete payload. These n=1 timings do not prove gains.

The real isolation/observer service-worker path also passes. Its reload,
extra requests and all worker processing belong to that arm, so this whole
path comparison does not isolate telemetry overhead. See the separate
[resource](performance-resource-results.md) and
[image](performance-image-results.md) reports for CPU/RAM and packing screens.

## Nine shaped-network screens

The model adds **40 ms before each response's headers** plus one shared
**20 MiB/s body budget**, with a 64 KiB burst allowance. This is server shaping
on loopback, not real Internet RTT: DNS, TLS, packet loss, CDN, HTTP/2 and
HTTP/3 are absent. Both executions and all bodies are included.

| Arm | Linux ready s | Nav → PNG s | Run 1 / 2 s | Image body bytes | Other body bytes | Requests |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Latest identity control | 3.772 | 36.984 | 33.124 / 18.134 | 142,999,552 | 30,117,999 | 311 |
| Full image prefetch | 13.543 | 33.036 | 19.396 / 18.471 | 213,225,472 | 30,118,047 | 21 |
| 1 MiB chunks | 4.079 | 33.307 | 29.150 / 17.985 | 178,913,280 | 30,118,045 | 148 |
| Matched V8 cache | 3.753 | 31.983 | 28.140 / 13.764 | 142,737,408 | 33,732,114 | 318 |
| LZ4 / 128 KiB image | 4.021 | 41.448 | 37.327 / 17.641 | 195,166,208 | 30,118,010 | 420 |
| zstd-9 / 4 KiB image | 4.051 | 41.295 | 37.159 / 17.688 | 164,626,432 | 30,118,010 | 424 |
| Lazy editor | 3.436 | 36.614 | 33.097 / 18.462 | 143,261,696 | 30,122,312 | 315 |
| Gzip static assets | 2.754 | 35.916 | 33.076 / 18.201 | 142,999,552 | 9,045,836 | 311 |
| Lazy editor + gzip | 2.579 | 36.357 | 33.696 / 17.920 | 142,999,552 | 9,052,126 | 316 |

Prefetch moves work into startup: Linux readiness is 13.543 s instead of
3.772 s. A shorter first Run yields first PNG at 33.036 s versus 36.984 s in
these single rows, while transferring **49.1% more image bodies** than this
shaped control. Preparation while editing can hide waiting, but cannot make
those bytes free. Larger chunks trade bandwidth for fewer response delays;
the benefit depends on the connection. Neither alternative image compression
improves first-result time in this screen.

## Five additional completed network combinations

These are follow-up selection screens, not confirmation of a preselected
winner. The [matched cache](performance-cache-results.md) is guarded,
runtime-matched Playwright cached data, whose fetch/mount cost is timed.

| Arm | Linux ready s | Nav → PNG s | Run 1 / 2 s | Image body bytes | Other body bytes | Requests |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 4 MiB chunks | 5.891 | 33.494 | 27.505 / 18.463 | 199,135,232 | 30,118,045 | 76 |
| Matched cache + 1 MiB chunks | 4.031 | 28.043 | 23.924 / 13.835 | 178,716,672 | 33,732,154 | 155 |
| Matched cache + 4 MiB chunks | 5.894 | 29.373 | 23.398 / 13.384 | 199,135,232 | 33,732,154 | 84 |
| Matched cache + full prefetch | 13.432 | 29.014 | 15.486 / 13.414 | 213,225,472 | 33,732,158 | 29 |
| Matched cache + 1 MiB + lazy + gzip | 2.945 | 27.447 | 24.404 / 13.285 | 178,978,816 | 12,658,936 | 160 |

The 27.447 s first result selected the combined candidate for fresh
confirmation against **gzip**, because retained Pages HEAD probes already
show gzip on the deployed main JS and kernel Wasm. The receipts are
`.local/performance/hosting-headers.json` and `hosting-wasm-headers.json`.
Identity-versus-gzip screens must not be presented as incremental gains over
that deployment. The [confirmation](performance-network-confirmation.md)
retains three fresh rows per arm and their bandwidth/RSS tradeoffs.

## Partial image responses and exact-range retries

Confirmation has 3–4 client-closed image responses per control row and 15–16
per combined-candidate row. The server observes close before writable
completion; it does not diagnose a guest I/O failure. Accepted partial bytes
remain charged, with zero ambiguous writes. All tasks pass. This does not
establish that retrying is costless.

In `network-confirm-best-1`, all 15 partial responses occur during boot/first
Run, before that Run ends at 20:30:52.416 UTC and before the second ends at
20:31:05.575. Each exact range is later completed successfully. Final browser
cleanup does not explain the closes. Three pairs from the retained ledger:

| IDs, partial → complete | Requested byte range | Partial start UTC | Partial body bytes | Retry start UTC | Complete body bytes |
| --- | --- | --- | ---: | --- | ---: |
| 29 → 30 | 127926272–128974847 | 20:30:26.943 | 262,144 | 20:30:27.016 | 1,048,576 |
| 85 → 86 | 30408704–31457279 | 20:30:42.528 | 262,144 | 20:30:42.602 | 1,048,576 |
| 155 → 156 | 70254592–74448895 | 20:30:49.023 | 196,608 | 20:30:49.100 | 4,194,304 |

Published December 11 `HttpBase` source does **not** cancel read-ahead merely
because a demanded read completed. It resolves chunk promises independently
while streaming continues. Explicit cancel occurs after range/validator
rejection or in stream error handling. With a validator, `#get` first tries
`force-cache` and may retry `reload` after response validation fails. These
are possible source paths, not evidence either caused these observations.

The receipts lack SDK-visible response headers/cache-validation rejection
and Chromium cancellation initiators. **The canceling layer and exact reason
remain unknown.** Neither deliberate read-ahead cancellation nor an upstream
SDK/Chromium bug is established. A diagnosis requires a separate deterministic
repro capturing those missing observations.

A simpler no-V8-overlay, 1 MiB network screen shows the same pattern. The
public [reduced trace and bounded recipe](../results/performance/range-retry-example.json)
retains one partial/exact-range retry, arm settings, source/receipt hashes,
clocks and honest accounting. It is not a standalone minimal reproducer.
The private `transport/cancelled-image-ledger-excerpt.json` retains three
candidate pairs, phase boundaries and source hashes under `.local/performance/`.

An **unverified next A/B** would compare latest `cacheTurns:true/false` after
narrowly allowing only valid `?kwb=` keys in the observer. Source implements
per-block cache keys and serializes same-key turns, but the retained December
11 release note only links a changelog and does not explicitly attribute this
pattern to an HTTP-cache fix. The current observer rejects queries, so common
`false` avoids changing that contract. No such A/B was run, and no improvement
from it is claimed.

Readable source: staged December 11 `dist/_chunks/core.mjs`, `rangeSize`
(line 9283), `HttpBase.open` (9334), `#get` (9437), `#blockUrl` (9485),
`#fetchRun` and its reader-error cancel (9579), plus stream-error cancel (9701).
The package revision is `8c60aa603a3e57e385b2abc7217702faf9a6cf81`.

## Evidence mapping

Every table row maps to `inputPath` in the public JSON summary. Names are
`screen-sdk-*`, `confirm-latest-1`, `transport-cohort-*`,
`network-screen-network-*` and `network-extra-network-*`. That summary retains
raw-receipt SHA256, source/frontend and helper hashes, guest phase timings,
outer clocks and cleanup. [CSV](../results/performance/summary.csv) is also
public. Raw `.local/performance/runs/` receipts do not travel with a clone.
These fixed Chromium-task screens establish no general website speed or
Firefox/WebKit behavior.
