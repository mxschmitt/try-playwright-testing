# Browser-local performance investigation

Prepared before the new timed browser matrix on December 11, 2026.
This is a bounded engineering investigation, not a provider-wide performance
claim. The public demo stays on its qualified build during experiments.

## Fixed baseline and outcome

The baseline checkout is `0ad068abddb5ecf31e3c1c8a82b3c68eacec607b`.
Its frontend matches the deployed readiness UI. The pinned runtime is Unkernel
`0.2.0-261127-3b71fa5`, Node 20.19.2, Playwright Core 1.64.1 and Chromium
156.0.8078.4. The Chromium-only image is 213,225,472 bytes, SHA-256
`cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651`.
Do not replace these assets in place.

A successful timed row must boot Linux, execute the supplied offline program
through the real application/controller, exit zero and return the expected
1280×720 PNG:
`0157ab988888e7acb3ac02c282af68da0d98e9f2be16c07b7912d649d738fbb5`.
Each independent row uses a fresh outer browser/profile and Linux session.
Its second Run reuses Linux but starts fresh Node and Chromium, preserving
current product semantics. Failures remain in the results.

## Attribution

Measure the following separately:

1. Navigation, isolation-worker registration/reload and frontend resources.
2. Editor readiness and Linux readiness; neither substitutes for the other.
3. SDK import, runtime download, compile, worker/memory/boot and command readiness.
4. Run workspace setup, spawn request/acknowledgement and first program marker.
5. Guest-reported Playwright import, Chromium launch, page creation/actions,
   screenshot and close.
6. Exit/output collection, workspace cleanup and visible result.
7. Server response body bytes/ranges, request latency and concurrent reads.
8. Outer browser process-tree CPU time and RSS where supported.

Use outer observations and guest monotonic timers as separate clocks. Do not
sum nested phases. Server body bytes include retries/cache-served responses
and are not packet-level network traffic. Diagnostic CPU profiles are separate
rows and excluded from normal timing summaries.

## Candidate screening

Prepare artifacts in parallel, then pause compression, builds and other agent
browser activity during timed runs. Serialize measurements. Record host load,
CPU availability, package/tool/source hashes, invocation and outcome.

Screen one first/repeat pair per available candidate before spending repeats:

- Baseline, actual published Dec 8 SDK and latest exact Dec 11 SDK, using a
  common compatible HTTP-disk policy.
- Exact logical filesystem with zstd level 3 / 128KiB clusters, zstd level 9 /
  4KiB clusters, uncompressed, and LZ4 if tools/kernel support it.
- Conservative administrative-state trim, retaining all application/browser
  files, fonts, libraries, Node runtime data, boot directories and notices.
- SDK-owned streaming prefetch, alternative HTTP chunk sizes, and trace-driven
  ranges if supported. Treat unsupported buffer-disk modes explicitly.
- Native isolation headers versus the real service-worker path.
- Baseline frontend versus a lazy editor with unchanged editor features.
- Exact stock-source guarded Node bytecode cache if its runtime/source checks
  remain valid. Reduced API entries or resident processes are distinct
  semantics and must not be presented as drop-in improvements.

Newer SDK query/cache behavior must not silently break the current image
observer. A common explicit policy isolates kernel/SDK performance; test a
different transport policy as its own arm.

## Confirmation and network model

Select promising supported arms from screening and run at least three
independent rows, with baseline controls interleaved and order recorded.
Report median, range and individual rows, not significance or broad hardware
claims from this small sample.

Measure CPU-dominated loopback separately from a deterministic server model
with added response latency and an aggregate body-rate cap. Label those values
as simulated server conditions, not measured Internet RTT or a real user's
network. Attribute preload cost to navigation-to-first-result; never claim
speedup by moving uncounted work ahead of the Run button.

Keep cold navigation, first Run, repeat Run and total navigation-to-result
separate. Record configured CPUs/memory and preload traffic/memory tradeoffs.
Repeat a check only for a new failure, change or unresolved concern.

## Outputs

Preserve complete attempt receipts and binaries in ignored local storage.
Commit reproducible helpers, source changes, reviewed summaries and a final
Markdown report with recommendations, unsupported cases, failures and limits.
Do not claim memory-leak freedom, all upstream Playwright test compatibility,
physical-mobile/macOS qualification or production speed from these checks.
