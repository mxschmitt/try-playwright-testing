# Browser execution performance

December 11, 2026. The optional profiles keep the full Chromium image and
reuse Linux between successful Runs. Each Run starts a fresh Node process; the default program launches and
closes Chromium on each Run. Choose the profile at build time; visitors do not select a runtime
flag. See [UNKERNEL.md](../UNKERNEL.md#optional-performance-profiles) for setup.

| Profile | Runtime | Behavior |
| --- | --- | --- |
| `standard` | Original pinned SDK | Ordinary lazy image reads; deployment default |
| `task-preload` | Pinned current SDK | Warm the default task's image regions through the worker's own cache |
| `task-preload-cache` | Same current SDK | Task warming plus guarded compilation caches for two Playwright bundles |

## What helped

Three fresh browser/Linux rows per arm, in interleaved order, ran the same
offline Chromium task twice. The host was desktop Chrome on Linux, with four
guest CPUs and 2,048 MiB. The server added 40 ms before response headers and
shared a 20 MiB/s body budget. Timings include navigation, image delivery and
cache preparation; the second Run reuses Linux with fresh processes.

| Median | Current-SDK lazy control | Task preload | Preload + compilation cache |
| --- | ---: | ---: | ---: |
| Navigation to first screenshot | 33.425 s | 22.015 s | 18.046 s |
| First Run | 30.697 s | 19.932 s | 15.904 s |
| Repeat Run | 18.116 s | 17.511 s | 13.252 s |

Selective preload reduced first-result waiting by **34.14%**; adding the
matched compilation cache reduced it by **46.01%**, versus the same-policy
control. The control uses the current SDK and is not the older `standard`
profile. These are controlled-loopback results, not Pages latency promises.

Both candidates transferred **4.65% more image-body bytes**. Sampled peak
summed RSS rose 2.27% with preloading and 5.13% with preloading plus caches.
RSS includes shared pages and an incomplete process tree; it is not guest-only
memory or a leak test. The warming plan is specific to one image and default
task. Arbitrary programs may need different regions; lazy reads remain available.

## Smaller images and full preloading

A scoped image that removed administrative files, translations and some fonts
was **13.65% smaller**. Its one lazy-loading screen did not establish a useful
speedup: 35.152 s versus 35.352 s. Removing unused files does not remove demanded
reads, and font removal changes rendering capabilities. Keep the full stock
zstd image for the general playground.

Full-image preloading transferred about 203 MiB and delayed Linux readiness
to roughly 12 s versus 3 s in one shaped-network screen. Selective background
warming overlaps execution and was the stronger candidate. It does not require
the image-access counter to reach 100% before Linux becomes ready.

## Transport findings and fixes

Five overlapping range fetches reproduced six HTTP requests without loading
Unkernel or Linux. Supported block-keyed cache turns avoided those partial
retries in the controlled screens. The image observer now accepts only valid
`kwb` keys and forwards them to the fixed same-origin image URL, preserving
the SDK's cache keys. This is a local integration change; the exact browser
cache-lock source path remains an inference, not an established upstream bug.

The deployed Pages range probes used HTTP/2 and returned correct bytes. One
cold CDN miss waited about 6 s for headers; a following cache hit was much
faster. Different CDN cache states prevent attributing that difference to
query keys. Network latency and bandwidth can matter alongside guest execution.

The qualification harness also had a Blob-URL recording bug. It was corrected
locally, and the failed attempt was retained during investigation. This was
not an Unkernel or Playwright defect.

## Qualification and delivery

Both optional profiles passed real first/repeat Runs, identical screenshots,
Linux reuse, Reset, syntax failure, Cancel and recovery through the isolation
and image-observer service worker. The combined profile reported both cached
bundles accepted in each default Run. This covers authored offline Chromium
programs on one host, not every upstream test, browser engine, language or
cancellation race. No memory-leak freedom or new upstream correctness bug is
claimed.

GitHub Actions downloads the pinned image and, for the combined profile, the
11 cache/provenance/notice assets from `performance-cache-20261211-v1`.
Staging checks exact image, SDK, plan and cache hashes. Visitors receive all
assets from the site's origin. Guest runtime/source mismatch falls back to
ordinary compilation; missing or corrupt cache delivery fails visibly.

For this demo, `task-preload-cache` is the fastest tested option. Keep it
opt-in while broader workloads are qualified. The default workflow choice
remains `standard`; publishing source changes does not redeploy the site.
