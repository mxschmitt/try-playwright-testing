# Confirmation under a shaped local network

December 11, 2026. The selected package reduced median navigation-to-first-result
from **35.539 to 27.254 seconds**, against a baseline that already uses gzip.
Its first Run fell from **32.693 to 24.226 seconds** and its second Run from
**18.648 to 13.245 seconds**. It also delivered more image data and used more
sampled RSS. This is a three-row-per-arm confirmation in one local network
model, not a measurement of the public Internet or GitHub Pages.

## Configuration and selection

Both arms apply a fixed **40 ms delay before each response's headers** and
one **aggregate 20 MiB/s body budget** across all connections, with a 64 KiB
burst allowance. This is server-side shaping on loopback, not a real 40 ms
network RTT. It does not model DNS, TLS, packet loss, Internet routing, a CDN,
HTTP/2 or HTTP/3. Both arms use native cross-origin-isolation headers, so this
comparison also excludes the first-visit Pages service-worker bootstrap.

| Setting | Compressed baseline | Selected package |
| --- | --- | --- |
| Static asset encoding | gzip, level 6 | gzip, level 6 |
| Editor | Original eager import | Lazy boundary, same Monaco functionality |
| Frontend build commit | `0ad068abddb5ecf31e3c1c8a82b3c68eacec607b` | `d180a26dad335c8adc5ec399b937643143ad7459` |
| Node Playwright load | Stock `require('playwright')` | Guarded stock cached-data overlay |
| HTTP image storage | SDK default chunk size | Explicit 1,048,576-byte chunk size |
| Underlying SDK | `0.3.0-261211-8c60aa6` | Same SDK, benchmark-only cache adapter |
| Image | Same 213,225,472-byte Chromium-only image | Same image |
| Guest resources | Four CPUs, 2,048 MiB RAM | Same |
| Process lifetime | Reuse Linux; fresh Node and Chromium each Run | Same |
| SDK `cacheTurns` option | Explicit `false` | Explicit `false` |

The selection record reports that the live Pages main JavaScript asset already
negotiated gzip. A compressed control therefore avoids presenting ordinary
HTTP compression as an incremental improvement over that deployment. This
audit did not make a new Pages request.

Static compression was prepared before timed navigation. Image and range
responses remain identity encoded. The candidate combines three changes;
this confirmation cannot isolate the contribution of each. Earlier screen
rows selected the package and are excluded from the aggregates here.

The frozen decision is retained in
`.local/performance/network-confirmation-decision.json`, source
`9ba40c7c53da4ceb5bad7a67f6e38e8246971700`. The serial order was baseline1,
candidate1, candidate2, baseline2, baseline3, candidate3, from 20:29:25 to
20:34:28 UTC. Each row starts a new outer Chrome and Linux session, then
executes the same known offline task twice. The candidate caches were
generated after that same task, as described in
[performance-cache-generation.md](performance-cache-generation.md).

## Timing results

Seconds, median [minimum–maximum], rounded to 0.001 seconds, three observations
per cell. Percentages below compare arm medians.

| Metric | Compressed baseline | Selected package |
| --- | ---: | ---: |
| First Run | 32.693 [32.595–33.098] | 24.226 [23.956–24.383] |
| Second Run, same Linux | 18.648 [18.472–18.688] | 13.245 [13.058–13.295] |
| Navigation → first result | 35.539 [35.474–35.953] | 27.254 [26.995–27.405] |
| Navigation → Linux ready | 2.762 [2.761–2.775] | 2.941 [2.941–2.948] |
| Navigation → editor ready | 0.595 [0.592–0.624] | 0.538 [0.537–0.540] |
| Navigation → interactive | 2.762 [2.761–2.775] | 2.941 [2.941–2.948] |

The first Run is **25.90%** shorter, the second **28.97%** shorter, and
navigation to first result **23.31%** shorter. Every candidate row is faster
than its numbered baseline on all three measures. Linux-ready time instead
increases by 179.322 ms, or 6.49%; editor-ready time decreases by 57.049 ms.
A smaller initial JavaScript bundle does not by itself establish a faster
Linux startup.

Every primary row is listed below. Run milliseconds are exact; navigation
times are rounded to 0.001 ms. `B` means baseline and `C` the candidate.

| Row | First Run (ms) | Second Run (ms) | Nav → result (ms) | Nav → Linux (ms) | Nav → editor (ms) | Nav → interactive (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| B1 | 32,595 | 18,648 | 35,473.750 | 2,761.847 | 595.275 | 2,761.857 |
| C1 | 24,226 | 13,058 | 27,253.532 | 2,941.168 | 536.646 | 2,941.175 |
| C2 | 23,956 | 13,245 | 26,994.567 | 2,948.222 | 538.226 | 2,948.230 |
| B2 | 33,098 | 18,472 | 35,952.718 | 2,774.700 | 591.846 | 2,774.708 |
| B3 | 32,693 | 18,688 | 35,538.842 | 2,760.576 | 624.178 | 2,760.586 |
| C3 | 24,383 | 13,295 | 27,404.721 | 2,941.155 | 540.012 | 2,941.162 |

Guest phase times, seconds, median [minimum–maximum]:

| Phase | Baseline first | Candidate first | Baseline second | Candidate second |
| --- | ---: | ---: | ---: | ---: |
| Load Playwright | 11.524 [11.347–11.656] | 7.325 [7.028–7.370] | 11.367 [11.220–11.523] | 6.534 [6.155–6.742] |
| Launch Chromium | 9.905 [9.879–9.941] | 7.262 [7.196–7.351] | 0.995 [0.938–0.998] | 0.848 [0.788–0.862] |
| Create page | 2.313 [2.276–2.389] | 1.129 [1.113–1.134] | 0.888 [0.867–0.931] | 0.591 [0.553–0.609] |
| Set content and click | 1.845 [1.830–1.852] | 1.343 [1.306–1.345] | 1.636 [1.614–1.654] | 1.258 [1.250–1.276] |
| Screenshot | 0.466 [0.465–0.471] | 0.429 [0.416–0.434] | 0.450 [0.365–0.539] | 0.411 [0.408–0.428] |
| Close Chromium | 0.443 [0.411–0.455] | 0.306 [0.296–0.308] | 0.412 [0.393–0.413] | 0.308 [0.290–0.331] |

The first launch is much slower than the second in both arms. The HTTP ledger
also records no additional requests during the second Run, so those repeat
results describe retained Linux/image-cache state with fresh processes.
These guest phases omit Node entry, mounts and collection/unmount work and
must not be substituted for complete Run time.

## Traffic and request counts

All byte counts below are **server body bytes accepted by successful writable
callbacks**, including partial bodies from client-closed responses. They
exclude HTTP/TCP framing and are not Internet wire bytes or proof that every
byte was consumed by the guest. Advertised `encodedSize`, `decodedSize` or
range length must not be summed as delivered bytes for an interrupted response.

| Whole-row metric | Compressed baseline | Selected package |
| --- | ---: | ---: |
| Total requests | 311 [311–312] | 159 [159–160] |
| Total body bytes | 152,045,388 [152,045,388–152,307,532] | 191,375,608 [191,310,072–191,637,752] |
| Image requests | 293 [293–294] | 129 [129–130] |
| Image body bytes | 142,999,552 [142,999,552–143,261,696] | 178,716,672 [178,651,136–178,978,816] |
| Other requests | 18 [18–18] | 30 [30–30] |
| Other body bytes | 9,045,836 [9,045,836–9,045,836] | 12,658,936 [12,658,936–12,658,936] |
| Gzip responses | 13 [13–13] | 20 [20–20] |
| Encoded bodies of gzip responses | 8,777,147 [8,777,147–8,777,147] | 8,789,065 [8,789,065–8,789,065] |
| Decoded asset bytes for those complete gzip responses | 29,849,298 [29,849,298–29,849,298] | 29,866,614 [29,866,614–29,866,614] |
| Client-closed image responses | 3 [3–4] | 15 [15–16] |
| Accepted bytes from those partial responses | 393,216 [393,216–655,360] | 3,604,480 [3,538,944–3,866,624] |

The candidate makes **55.97% fewer image requests**, while delivering
**24.98% more image-body bytes**. Total accepted bodies increase 25.87%.
The larger chunk setting trades more fetched data for fewer request delays
in this model; it is not a generally optimal bandwidth setting. SDK reads can
combine multiple chunks into a single range, so a 1 MiB chunk setting does
not mean that every HTTP response is exactly 1 MiB.

Every row's traffic totals:

| Row | Requests, all / image | Body bytes, all | Image body bytes | Other body bytes | Partial image responses / accepted bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| B1 | 311 / 293 | 152,045,388 | 142,999,552 | 9,045,836 | 3 / 393,216 |
| C1 | 159 / 129 | 191,375,608 | 178,716,672 | 12,658,936 | 15 / 3,604,480 |
| C2 | 159 / 129 | 191,310,072 | 178,651,136 | 12,658,936 | 15 / 3,538,944 |
| B2 | 312 / 294 | 152,307,532 | 143,261,696 | 9,045,836 | 4 / 655,360 |
| B3 | 311 / 293 | 152,045,388 | 142,999,552 | 9,045,836 | 3 / 393,216 |
| C3 | 160 / 130 | 191,637,752 | 178,978,816 | 12,658,936 | 16 / 3,866,624 |

All partial responses are image ranges with the server's
`Client closed the response` error. Tasks still pass and the final ledgers are
idle with zero ambiguous bytes. The audit does not establish why each request
was canceled or whether different SDK scheduling would improve this.

The candidate's initial main JavaScript response shrinks from 1,571,933 to
166,299 encoded bytes, but the subsequently loaded editor chunks retain the
full editor. Total frontend response bodies are 3,528,422 versus 3,534,702
bytes: the lazy boundary changes scheduling, not the size of the complete editor.

Each candidate row fetches six cache assets during the first Run: 3,602,166
decoded bytes and **3,601,676 body bytes**, because metadata JSON is gzipped.
The binary cache files and CJS helpers remain identity encoded. This cost is
inside the first-Run result; no new cache or image HTTP requests occur on the
second Run. The larger candidate payload is therefore included in the result,
not hidden in a preparation row.

## CPU and memory

Whole-row sampled Chrome-tree metrics, not per-Run attribution:

| Row | Sampled CPU seconds | Peak sampled-tree sum RSS, bytes |
| --- | ---: | ---: |
| B1 | 69.00 | 2,454,786,048 |
| C1 | 55.01 | 2,629,238,784 |
| C2 | 54.99 | 2,631,041,024 |
| B2 | 71.43 | 2,464,661,504 |
| B3 | 70.68 | 2,473,775,104 |
| C3 | 55.95 | 2,628,452,352 |
| Baseline median [range] | 70.68 [69.00–71.43] | 2,464,661,504 [2,454,786,048–2,473,775,104] |
| Candidate median [range] | 55.01 [54.99–55.95] | 2,629,238,784 [2,628,452,352–2,631,041,024] |

Sampled CPU falls 22.17%; sampled peak RSS increases 164,577,280 bytes,
or 6.68%. The main-thread child traversal can miss processes created from other
threads; CPU is a lower bound and summed RSS is incomplete and includes
shared pages more than once. This is not USS or a memory-leak test.

## Integrity and limits

The independent read-only audit checked all six completed rows against the
same controller and server source hashes, each selected frontend build's
physical requested assets, the same default program and image fingerprint,
and the exact retained cache descriptor/assets. Browser ResourceTiming
encoded/decoded sizes agree with the corresponding negotiated gzip responses.
The full 213 MB image was not rehashed during another serial measurement
cohort; its recorded hash, byte length and physical fingerprint match.

All twelve physical 1,280×720, 7,427-byte PNGs have valid chunk CRCs and
decompression and match the previously inspected expected image:

```text
0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5
```

Every task logs the expected title and clicked “It works!” heading, exits zero
and releases its fresh workspace. Each row has a distinct Linux session ID;
each of its two Runs has a distinct Run ID and guest Node PID. All six
candidate tasks report the exact current runtime, both cache entries accepted,
and no fallback. Cache child mounts are read-only and released before the
parent workspace. The unchanged task launches and closes Chromium each time.
Guest lifecycle evidence comes from the retained source and diagnostics;
host `/proc` cannot independently inspect guest PIDs.

All rows record successful outer-browser/server closure, no timeout or page
errors, no observer/HTTP overflow and zero remaining in-flight requests.
All **54 recorded host PID:birth identities** were absent at audit time.
This verifies sampled identities rather than an exhaustive process census.

The 2,548 artifact-integrity assertions and full-precision values are retained
in `.local/performance/runtime/network-confirmation-audit-v1.json`; these are
not 2,548 workload executions. Receipt/source identities:

```text
audit receipt: 49046b76ffc928d36849122b055056976d2a57def1feae018cbb89384662b888
controller:    60064e18be9aa5bf2d76105ecaae82c1dbfaa8814d95a3f1e91c64a34170b1d3
server:        6eddeb670a3eb854251810f7dc703074fe4b97b65dd64c699a3b4c04207a63cf
default code:  26d75a80faf4049c1e0f9f2ad356084f3f544c3de4cc4654d06e42d112b73e67
cache:         9904931fffc1f34ef6c78aed16733977961faa84e273de9c85efae71ed8c9210
```

These six rows confirm this selected package on a fixed, previously known
offline program in one network model. They do not establish arbitrary-script
compatibility, upstream-suite conformance, optimal chunking on other networks,
long-term memory stability, real Pages latency or service-worker first-visit
performance. See [performance-cache-results.md](performance-cache-results.md)
for the separate unshaped cache comparison and
[performance-editor-experiment.md](performance-editor-experiment.md) for the
editor boundary and its earlier implementation checks.
