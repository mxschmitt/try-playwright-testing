# Deeper image transport diagnosis

December 11, 2026. This separates an instrumented diagnostic from performance
qualification. No change to the deployed demo is implied.

## Worker-visible fetch versus server requests

The bounded `deeper-range-diagnostic-1` attempt passed its fixed Chromium task,
screenshot and browser/server/owned-root-PID closure checks. Its receipt SHA256
is `18fe7990b1b9f1d6ff9e5fdd5d952ed9ef06adeccca84c5c22cc0cc96c70f26a`.
The private full receipt remains under `.local/performance/runs/`.

A pinned copy of December 11 SDK was instrumented by
[`transport-diagnostic-stage.mjs`](../scripts/performance/transport-diagnostic-stage.mjs).
It changes only the embedded main worker in `web.mjs`, with an exact source
preimage hash, one exact validation-catch seam and complete file inventories.
It preserves the actual Response, stream and reader objects, introduces no
clone or extra fetch, and does not change kernel Wasm, JIT or guest image.
Method wrapping and logging may change timing, so this is not a speed result.
Eight finite mocked-fetch controls verified identity, delegation, error
propagation, header capture, non-image bypass and the 4,096-record log bound,
without launching a browser or making network requests.

The actual instrumented attempt recorded **114 worker `fetch()` calls and
114 valid responses**, with zero logged fetch errors, body/reader cancels,
reader errors or swallowed cache-validation failures. The server nevertheless
recorded **130 image responses, including 16 partial responses**.

For the first known example, the server starts range
`127926272–128974847`, accepts 262,144 bytes, then observes client close and a
successful exact-range retry. The worker calls `fetch()` **once**, using
`force-cache`, and receives a valid 206 response after approximately 120 ms.
The returned Content-Range and ETag match the immutable source image.

This rules out an SDK JavaScript retry or SDK explicit stream cancellation
for this diagnostic. The extra HTTP attempts happen below the observed
JavaScript fetch boundary, in the browser HTTP/cache/network machinery. It
does not yet identify the Chromium source path, show a standards violation
or establish an upstream bug.

## Why cache policy is the next factor

The pinned readable `dist/_chunks/core.mjs` implements:

- `rangeSize`, lines 9283–9289: exact status and Content-Range validation, then
  explicit body cancellation on failure.
- `HttpBase.open`, 9334–9371: initial `no-cache` range and validator capture.
- `#check`, 9430–9434: size/validator rejection with cancellation.
- `#get`, 9437–9460: later `force-cache` request followed by a `reload` fetch
  only if JavaScript validation rejects the first response. The diagnostic
  records the otherwise swallowed rejection. No such rejection occurred.
- `#blockUrl`, 9485–9487, and turn handling, 9462–9479: optional per-block
  query keys and same-key serialization.
- `#fetchRun`, 9514–9585: chunk promises may settle before the full response
  ends; this does not itself cancel the stream.

Latest browser defaults enable cache turns, while the earlier controlled
experiments explicitly disabled them to retain the observer URL contract.
The default policy may help, but that is a hypothesis until measured.

## Preregistered reduced experiment

Before launching the reduced experiment, prepare
[`reproduce-range-cache.mjs`](../scripts/performance/reproduce-range-cache.mjs).
It loads a tiny page and replays the first five actual `fetch` ranges and
relative launch times from the diagnostic. It loads **no SDK, Wasm or Linux**.
The same pinned source image and finite loopback response server are used;
every response must match native source bytes, SHA256, length and range.
The fixed 60-second deadline and owned browser/server closure remain required.
Default Chrome NetLog is retained in ignored local storage for diagnosis.

Run each policy in a new outer browser/profile, serially:

1. Original same-URL `force-cache` policy.
2. Same timing/ranges with later requests using `no-store`.
3. Same timing/ranges with per-4-MiB query keys (`keyed`). This isolates URL
   keys; it does not reproduce the SDK's separate turn/fold semantics.
4. If needed, sequential same-URL `force-cache` to isolate overlap.

If five calls do not reproduce it, the separately identified ten-call
sequence is an explicit follow-up, not a silently changed original result.
Report application fetch count, server attempts, partial bytes and exact
content outcomes. Do not call an unobserved cancellation a reproduced bug,
and do not treat this small network-only diagnostic as whole-task latency.

The body-rate model remains 40 ms before response headers and a shared
20 MiB/s body cap on loopback. It is not real Internet RTT, HTTP/2/3 or CDN
measurement. The outcomes below were recorded after this preparation.

## Measured pure-fetch reproduction

The original five-call replay reproduced the extra transaction on its first
attempt. It loads **no SDK, Wasm or Linux**. The repeated same-policy attempt
reproduced it again. All five attempts below returned exact source bytes,
lengths, ranges and hashes, and passed browser/server/owned-root-PID closure.

| Policy and scheduling | Browser fetch calls | Server image responses | Partial responses | Server image body bytes |
| --- | ---: | ---: | ---: | ---: |
| Same URL, force-cache, original overlap | 5 | 6 | 1 | 8,650,752 |
| Same URL, no-store, original overlap | 5 | 5 | 0 | 8,388,608 |
| Per-4-MiB query key, force-cache, overlap | 5 | 5 | 0 | 8,388,608 |
| Same URL, force-cache, sequential | 5 | 5 | 0 | 8,388,608 |
| Same URL, force-cache, original overlap, repeat | 5 | 6 | 1 | 8,650,752 |

The two reproductions each charge an additional 262,144 server body bytes.
One control per alternative is a mechanism diagnostic, not a general
performance estimate. The sequence returns eight MiB to the application;
server write callbacks measure accepted body bytes, not browser receipt or
packet traffic. Query keys in this reduced fixture do not implement the
SDK's additional same-key turn/folding behavior.

[Reviewed public evidence](../results/performance/deeper-range-cache-repro.json)
preserves all five receipt hashes, code pins, outcomes and a strictly filtered
NetLog excerpt. The full NetLogs remain private because Chrome also records
unrelated background activity. No such activity is included in the excerpt.

### One browser request, two internal transactions

In the first attempt's NetLog, **URL_REQUEST source 954** sends
`Range: bytes=127926272-128974847` with the correct If-Range validator at
relative time 0 ms. It receives a valid 206 at 47 ms. At 72 ms the shared
sparse-cache entry, source 90, records ENTRY_DOOM. At 73 ms the **same request
954** sends the same range again, with a new stream job 1198 and without
If-Range. The second response has correct range, validator and bytes. This
directly observes a restart inside Chrome rather than an application retry.

The matching browser source was retrieved directly from the Chromium GitHub
mirror, using tag `159.0.8154.58`. `git ls-remote` resolves that tag to
`dddaafb376caed960222ec039fe068737c3bb2db`; raw tag and raw commit bytes match.
The public evidence records the source URLs and SHA256 hashes. API access
was rate-limited; neither the failed API lookup nor a `main` revision supplies
the pin.

In that pinned
[http_cache_transaction.cc](https://github.com/chromium/chromium/blob/dddaafb376caed960222ec039fe068737c3bb2db/net/http/http_cache_transaction.cc#L1477),
partial requests blocked by an exclusive cache writer get a 25 ms lock
timeout. `OnCacheLockTimeout` (3922) reports ERR_CACHE_LOCK_TIMEOUT;
`DoFinishHeadersComplete` (2534) routes it to
`DoHeadersPhaseCannotProceed` (2441), which discards the network transaction,
disables cache for the timeout and starts again. The observed 25 ms wait,
cache doom and unconditional second transaction fit this path closely.
**The exact internal result code is not in this NetLog**, so the lock-timeout
branch remains a source-backed inference. It is not an observed error code
or an established Chromium correctness bug.

## Self-contained fixture and optional internal trace

The reduced helper now also accepts a separate synthetic fixture. This
preserves the original 213,225,472-byte logical geometry and the five exact
ranges, while writing only eight MiB of deterministic bytes into a fresh sparse
file. Unrequested gaps are zero holes. It needs neither a downloaded image
nor an SDK. Its ETag is a stable opaque file fingerprint for that attempt;
it is not presented as a hash of a real Playwright image. Synthetic results
must be reported separately from the five measured real-image attempts above.

After installing this repository's frontend dependencies, a local operator can
run:

```sh
node scripts/performance/reproduce-range-cache.mjs \
  --synthetic --chrome /absolute/path/to/chrome \
  --out .local/performance/runs/synthetic-force-NEW \
  --mode force-cache --count 5 --trace
```

Use another new output directory and `--mode no-store`, `--mode keyed` or
`--serial` for the controls. The helper binds loopback, uses fresh Chrome,
requires every returned byte/hash/range, and closes its browser/server with
an owned-root-PID absence witness. Its fixed deadline is 60 seconds. The
Chrome log and optional bounded `disabled-by-default-net` tracing stream stay
in ignored local storage. Internal tracing may expose the state-machine
result code; its mere availability does not establish a diagnosis.

The synthetic outcomes and the unsuccessful optional trace capture are recorded
below; the source interpretation above remains explicitly bounded.

## Separate real Pages transport probe plan

The loopback reproduction uses HTTP/1.1. Before extrapolating it to the
deployed CDN, prepare
[`probe-pages-ranges.mjs`](../scripts/performance/probe-pages-ranges.mjs):

```sh
node scripts/performance/probe-pages-ranges.mjs \
  --config .local/performance/config.json \
  --out .local/performance/runs/pages-force-NEW --mode force-cache
```

Use a new output directory and `--mode keyed` for the alternate. The helper
opens only the fixed public Pages diagnostic document, does not activate its
Run button, and replays the five ranges against the same-origin image URL.
Image fetches omit credentials/referrer and reject redirects. Document and
image final URLs must match the allowlist. It launches no SDK or Linux and
requires a full native image pin plus exact hashes of every returned range.

CDP observes actual protocol, cache/service-worker flags, network phases and
resource timings. It performs no request interception, which could change the
HTTP cache under test. A fresh outer browser/profile, 60-second overall bound,
15-second fetch bounds, eight MiB of requested bodies and owned browser closure
are required. Internal browser retries are counted separately from the five
JavaScript calls using the private NetLog. Auxiliary diagnostic script/favicon
requests are explicit; arbitrary destinations and redirects fail qualification.

This probe observes one real CDN connection and its changing cache/network
conditions. Ordered runs cannot establish that query keys caused a latency
difference. Record the actual HTTP version and content outcomes, with failures
retained, before deciding how much the loopback finding applies to Pages.
The completed observations are recorded below and retain that limitation.

## Synthetic fixture results and trace-capture failure

All three synthetic attempts passed the exact-range/native-hash checks and
browser/server/owned-root-PID closure. They load no SDK or Linux, and use a
new sparse file with the same geometry and only eight MiB written.

| Synthetic fixture policy | Browser calls | HTTP responses | Partial responses | Accepted server image body bytes |
| --- | ---: | ---: | ---: | ---: |
| Parallel same-URL force-cache | 5 | 6 | 1 | 8,650,752 |
| Parallel same-URL no-store | 5 | 5 | 0 | 8,388,608 |
| Parallel keyed force-cache | 5 | 5 | 0 | 8,388,608 |

This removes the 203 MiB download/SDK dependency from the reproduction. It
does not establish behavior on every browser, server, HTTP version or timing.
The synthetic file is a deterministic byte fixture, not a bootable distro.

The optional internal tracing attempt **failed to collect its stream within
five seconds**. The range task and cleanup passed, while trace capture failed;
no `nettrace.json` hash or directly observed -409 result code exists. This
failure is retained in the
[public follow-up evidence](../results/performance/deeper-network-probes.json),
alongside all successful task outcomes. NetLog still reproduces the two HTTP
sends, but the precise 25 ms lock-timeout branch remains a source-backed
inference. The successful workload must not be used to hide this instrument
failure.

## Real Pages: HTTP/2, correct ranges, one slow cache miss

Two fresh-profile public Pages probes passed all five exact source ranges,
hashes, URL/redirect checks and browser closure. They used **HTTP/2**, not the
local HTTP/1.1 model. CDP reported no disk-cache or service-worker responses
for the five image fetches in either attempt. Both received eight MiB of
decoded image bytes; there is no complete wire-byte counter here.

| Observed public Pages attempt | First image headers | Last image body, from fetch-sequence start | First image CDN header | NetLog image HTTP sends |
| --- | ---: | ---: | --- | ---: |
| Same-URL force-cache, first | 6,041.9 ms | 6,155.8 ms | X-Cache: MISS | 5 |
| Keyed force-cache, next | 31.8 ms | 534.0 ms | X-Cache: HIT | 5 |

The first slow range spends about **18 ms establishing its connection** and
sends its request at 18.3 ms, but headers arrive at 6,040.5 ms. The response's
`X-Timer` reports `VE6014`, and `X-Cache` says MISS. These observations locate
most of that wait after request send, consistent with the reported CDN miss;
they do not show slow Wasm/guest execution, which this probe never starts.

Other original same-URL calls begin at the frozen 273–506 ms schedule but do
not send HTTP/2 headers until roughly six seconds into the sequence. NetLog
records four `HTTP_CACHE_RESTART_PARTIAL_REQUEST` events before these sends.
There are still only **five HTTP/2 request sends for five JavaScript calls**:
these cache-state restarts are not four extra network transactions. The local
duplicate-transaction observation must not be blindly asserted for this CDN.

The following keyed attempt reports cache HITs and much shorter waits. Its
cache state, CDN edge and order differ from the first attempt. **The 6.16 s
versus 0.53 s durations are not a causal query-key speedup**. They demonstrate
that cold CDN response latency can be material and that HTTP/2 range fetching
works with correct bytes on the deployed site. A balanced comparison with
controlled cache state would be needed for an optimization claim.

The public follow-up JSON retains source/receipt/NetLog hashes, actual CDP
timings and protocol flags, the allowlisted public CDN response headers, and
filtered request source IDs/send/restart events. Full background-browser
NetLog traffic stays private. No new production deployment is implied.
