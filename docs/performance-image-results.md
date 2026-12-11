# Image packing screen

Seven independent browser rows completed on December 11, 2026. All fourteen
Runs passed the same offline Chromium fixture. This is one first/repeat pair
per image, with no timing winner, statistical significance or production
recommendation established.

The image is already Chromium-only. The six candidates and their native
filesystem checks are described in [the preparation notes](performance-image-notes.md).
Five candidates preserve the exact logical filesystem; the trim removes
registered administrative tools and package state while retaining browser,
Node, libraries, fonts, runtime data and notices.

## Matched conditions and clocks

Every row used Chrome `159.0.8154.58`, SDK
`0.3.0-261211-8c60aa6`, four guest CPUs, 2,048 MiB guest memory, outer Chrome
affinity `24-31`, HTTP disk, identity HTTP content encoding, native isolation
headers and unshaped loopback transport. The explicit benchmark wrapper set
`cacheTurns:false`. No public deployment changed.

Each row started a fresh outer browser/profile and Linux session. The repeat
Run retained that Linux session, with a fresh Node process, Chromium instance
and `/work` memory filesystem. The serial order was uncompressed, zstd3/128,
zstd9/4, stock, LZ4/128, LZ4/4, then trim; controls were not interleaved.
The rows share controller SHA-256
`9494b511ae4dc6062826a1b8b922cdfc644ed505677295743da9d8b1956b5d6d`,
server SHA-256
`6eddeb670a3eb854251810f7dc703074fe4b97b65dd64c699a3b4c04207a63cf`
and fixture SHA-256
`26d75a80faf4049c1e0f9f2ad356084f3f544c3de4cc4654d06e42d112b73e67`.

“Run” is the application's `warm_run_end.data.runElapsedMs`, including its
workspace, execution, output collection and workspace release. It starts
after Linux is ready. “Navigation → PNG” uses the controller's monotonic
clock from navigation to the first visible PNG. It includes preparation
before the Run button. “Import” is the separate guest `console.time`
measurement named `Load Playwright`; do not add it to Run time.
Timings below are seconds, rounded to three decimals.

| Image recipe | Image bytes | First Run | Repeat Run | Navigation → first PNG | Guest import first / repeat |
| --- | ---: | ---: | ---: | ---: | ---: |
| Stock zstd9 / 128 KiB | 213,225,472 | 20.332 | 17.717 | 21.787 | 11.276 / 10.688 |
| Uncompressed | 560,168,960 | 20.868 | 18.129 | 22.404 | 11.276 / 10.949 |
| zstd3 / 128 KiB | 222,158,848 | 20.227 | 19.157 | 21.817 | 11.334 / 11.741 |
| zstd9 / 4 KiB | 247,361,536 | 20.333 | 18.267 | 21.861 | 11.434 / 11.181 |
| LZ4 / 128 KiB | 301,469,696 | 20.093 | 18.611 | 21.500 | 11.088 / 11.309 |
| LZ4 / 4 KiB | 333,713,408 | 21.214 | 17.655 | 22.831 | 11.825 / 10.610 |
| Trim zstd9 / 128 KiB | 206,979,072 | 20.459 | 17.291 | 22.019 | 11.499 / 10.339 |

Navigation to Linux readiness ranged from 1.304 to 1.519 seconds. The
application's session-preparation measure ranged from 0.778 to 1.001 seconds;
these are different clock boundaries. All fourteen Runs reported Linux ready
before the click.

## Cumulative image response bodies

Exact byte sums use `urlClass === 'image'` and `bodyBytes` from
`beforeRunsServer`, `runs[0].server` and `runs[1].server`. “Ready” is the
controller snapshot after both Linux and the editor are ready. First/repeat
snapshots occur after collecting each visible PNG, rather than at an exact
guest execution boundary. Counts include preparation and earlier Runs.

| Image recipe | Through readiness | Through first PNG collection | Through repeat PNG collection | Image requests through first |
| --- | ---: | ---: | ---: | ---: |
| Stock zstd9 / 128 KiB | 8,126,464 | 141,819,904 | 141,819,904 | 286 |
| Uncompressed | 16,777,216 | 324,009,984 | 324,009,984 | 681 |
| zstd3 / 128 KiB | 9,437,184 | 147,587,072 | 147,587,072 | 304 |
| zstd9 / 4 KiB | 13,107,200 | 163,840,000 | 163,840,000 | 389 |
| LZ4 / 128 KiB | 9,175,040 | 193,986,560 | 193,986,560 | 389 |
| LZ4 / 4 KiB | 14,942,208 | 213,647,360 | 213,647,360 | 478 |
| Trim zstd9 / 128 KiB | 10,633,216 | 142,491,648 | 142,491,648 | 287 |

All listed image requests returned complete HTTP 206 responses. Every
readiness, first, repeat and final snapshot had zero active/inflight requests,
zero ambiguous body bytes and no overflow. Attempted image bytes equalled
accepted body bytes. No further image response body was observed during any
repeat Run.

These are response bodies accepted by successful server write callbacks.
They exclude HTTP/TCP framing and do not prove browser receipt, packet-level
traffic, unique EROFS coverage or guest bytes consumed. SDK read-ahead,
overlapping ranges, HTTP cache and the retained guest page cache affect the
counts. Readiness is not a whole-image preload. The test imposes no Internet
latency/rate limit and does not measure Pages/CDN behavior.

## What the screen supports

The stock image transferred 135.25 MiB of image response bodies before the
first result, versus its 203.35 MiB total image size. The conservative trim
saved 6,246,400 bytes (2.93%) in the complete image, but its first-result body
sum increased by 671,744 bytes (0.47%). Repacking changes block placement and
which ranges the fixed workload demands; removing unused administrative
files does not guarantee fewer demanded bytes.

Both LZ4 images mounted and ran successfully on the staged latest SDK. This
closes their compatibility question for this fixture and SDK; it does not
establish support on the older deployed SDK. Removing compression increased
first-result image bodies from 135.25 MiB to 309 MiB. Smaller 4 KiB clusters
also increased the image and first-result body sums within both tested
codecs. None removed the roughly eleven-second Playwright import in these
rows. The data does not isolate decompression CPU cost.

Keeping Linux provided a second successful fresh-process Run with no
additional image response bodies for the fixed fixture. That observation
does not mean a new script or browser task would need no additional blocks.
For delivery optimization, measure demanded ranges and complete
navigation-to-result time alongside image size. The single rows do not
justify promoting a codec, cluster size or trim as a speed improvement;
repeated controls and a defined network model are still needed.

## Independent result and cleanup audit

The audit read all seven complete result receipts and fourteen PNG files;
it launched no browser or workload. For every Run it verified matching
Run/session IDs on the spawn, exit, release and retention events; a fresh
`/work` mount; `fixture_exit` code zero; `freshMemoryFsReleased:true`;
`warm_run_end.success:true`; six finite nonnegative guest timing labels;
and output containing `It works!`.

The two Runs in each row used one session ID and different Run IDs and guest
PIDs. All PNG files independently matched the retained result metadata:
1280×720, 7,427 bytes, SHA-256
`0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5`.
All rows had empty page-error lists and no browser observer overflow.
Recorded resources were same-origin; server receipts contained only GETs
for the document, frontend, config, wrapper, SDK and image.

Every row recorded browser close, root-PID absence and server close with no
error or cleanup error. The independent audit additionally found all seven
recorded outer Chrome root PIDs absent from `/proc`. This verifies the
captured lifecycle and root cleanup, not every possible unobserved
descendant, persistent leak freedom or security isolation.

Receipts remain under ignored `.local/performance/runs/<row>/result.json`.
Their identities are:

| Row | Guest PIDs first → repeat | Result JSON SHA-256 |
| --- | --- | --- |
| `image-cohort-sdk-latest-1` | 127 → 215 | `2fba47366b131c2cd8f9e1144b23dd0c0dddd8910c308dc586598ba03c7fe851` |
| `image-cohort-image-uncompressed-1` | 125 → 209 | `0507a50666e9012cd56a868dd3d828eb93b993a1f94c94590487c74fe22fd46d` |
| `image-cohort-image-zstd3-128k-1` | 126 → 219 | `228af65824dd431a5376894ef5fb743888761b7e31724e3844f0ea0b33d3e357` |
| `image-cohort-image-zstd9-4k-1` | 124 → 213 | `3b415febdb5fe589b56852bcacb5d8458831d7ebe0b2a8cc0b1d3f4bb4f7a6fd` |
| `image-cohort-image-lz4-128k-1` | 128 → 215 | `9b2f07dd4f68b730414f3d811403396496a07d58bfeb60e652df28ca516ad177` |
| `image-cohort-image-lz4-4k-1` | 125 → 216 | `3679956944359b6d1b6caff4e7621af4383635de0dac39af99840fb30383f50e` |
| `image-cohort-image-trim-zstd9-128k-1` | 126 → 212 | `0aad0e4a2ce8db1c594761f0f1c376a71c95deac6994b5b1670874ec3d01c6fe` |
