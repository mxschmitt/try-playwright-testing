# Performance evidence and reproduction

Start with [the report](../PERFORMANCE.md). `summary.json` retains each
attempt's outcome, timing eligibility, source/receipt hashes, separate clocks,
HTTP accounting, cache qualification and preparation metadata. `summary.csv`
has one row per Run; attempt-level fields repeat and must not be summed.
Failed attempts and generation-only preparations remain visible.

The complete browser/server/process receipts and binary assets are ignored
local artifacts, not transferred by cloning. Summaries do not replace that
raw evidence. `config.template.json` records the measured options and image
hashes with explicit placeholder asset roots. It is not runnable unchanged.
The retained cache descriptor describes the measured bytes; a fresh generation
must use its own newly emitted descriptor, never force old hashes or tags.

## Recreate the setup

1. Build immutable frontend directories at baseline `0ad068a` and lazy-Editor
   candidate `d180a26`. Use `VITE_LOCAL_ONLY=1`, `VITE_GITHUB_PAGES=1`,
   `VITE_BASE_PATH=/try-playwright-testing/`, and each actual `VITE_GIT_SHA`.
   See [build inventories and functional checks](../../docs/performance-editor-experiment.md).
2. Stage the pinned image and complete browser SDK distributions. The original
   image's release/source provenance is in the repository's Pages workflow and
   [hosting report](../REPORT.md). Verify hashes before timing. Exact SDKs are
   `0.2.0-261127-3b71fa5`, `0.3.0-261208-e33fa0c` and
   `0.3.0-261211-8c60aa6`; use official package integrity/provenance.
   See [transport notes](../../docs/performance-transport-notes.md).
3. For image variants, supply the pinned normalized tar and native erofs-utils
   tools to `scripts/performance/prepare-images.py`. All paths and tool hashes
   are explicit; output namespaces must be new. See
   [image recipes and limitations](../../docs/performance-image-notes.md).
4. Generate caches inside the pinned guest with `cache-generate-stage.mjs`,
   a one-Run `generateCache` arm and the benchmark's bounded export hook.
   The required fixed helper sources are committed in
   `scripts/performance/cache-helpers/`. Package the resulting unmodified
   metadata and bins with `cache-stage-generated.mjs`. Supply the exact
   SDK revision and measured cache tag, then install its emitted descriptor
   in the new config. See [generation](../../docs/performance-cache-generation.md).
5. Run the actual fixed task in a **new** browser profile/guest. Both cache
   entries must be accepted; default task, PNG, fresh processes, workspace
   cleanup and browser/server closure must pass. Preparation is not timing.

After replacing the template paths and providing verified assets:

```sh
node scripts/performance/benchmark.mjs \
  --config .local/performance/config.json --arm current-cache \
  --out .local/performance/runs/NEW_ATTEMPT
```

Serialize performance rows and stop owned builds/compression/other browser
work. The measured host used an external `taskset -c 24-31` Chrome launcher.
`hostAffinity` in configuration is descriptive; it does not apply affinity.
Use equivalent recorded conditions on your host, rather than copying CPU
numbers that may not exist there.

For manual inspection on this host, using the existing prepared assets:

```sh
node scripts/performance/serve.mjs \
  --config .local/performance/config.json --arm current-cache --port 8123
```

Open the loopback URL it prints; use **Run code** and inspect the timeline/logs.
For the combined delivery candidate, select
`network-cache-chunk1m-lazy-gzip`; its configured network model intentionally
slows responses. Stop the viewer with Ctrl+C. Manual inspection is not an
automated cache-acceptance/performance qualification.

## Check and summarize

```sh
node --test scripts/performance/server.test.mjs \
  scripts/performance/cache-receipt.test.mjs \
  scripts/performance/summarize.test.mjs
node scripts/performance/summarize.mjs \
  --json NEW_SUMMARY.json --csv NEW_SUMMARY.csv \
  .local/performance/runs/ATTEMPT_1/result.json \
  .local/performance/runs/ATTEMPT_2/result.json
```

Summary outputs must be new. Do not drop failures, preparations, unknowns,
cancelled response prefixes or cleanup errors. Controller/page/guest clocks
are separate, phase windows can nest, server body bytes are not packet
traffic, and sampled RSS is not uniquely charged memory.

Detailed audits:

- [Image screens](../../docs/performance-image-results.md)
- [Cache confirmation](../../docs/performance-cache-results.md)
- [Resource settings](../../docs/performance-resource-results.md)
- [Network confirmation](../../docs/performance-network-confirmation.md)
- [SDK and transport screens](../../docs/performance-transport-results.md)
- [Range-retry reduced trace and recipe](range-retry-example.json)
- [Six-Run reuse observations](../../docs/performance-reuse-results.md)
- [Wasm/JIT/SIMD/snapshot behavior](../../docs/performance-startup-notes.md)


## Deeper follow-up

Read [the continuation report](../PERFORMANCE-DEEPER.md) for selective preloading,
the13.65% smaller scoped image and transport diagnosis. These results remain
separate from the54-attempt summary above.

- [Confirmation template](deeper-config.template.json): explicit settings and
  asset/preparation limits. A template contains placeholders, not binaries.
- [Default-task response-derived preload plan](preload-task-plan.json),
  [boot plan](preload-boot-plan.json), and
  [demand-derived follow-up plan](preload-demand-plan.json). Each pins the
  exact image and source receipt; they are workload-specific hints.
- [Image audit](image-deeper-static.json),
  [preload screen audit](preload-deeper-audit.json), and
  [raw-demand audit](demand-deeper-audit.json).
- [Browser-only range reproduction](deeper-range-cache-repro.json) and
  [synthetic/actual Pages probes](deeper-network-probes.json). The optional
  internal trace capture failed; content/closure outcomes remain separate.

To prepare the preload-only variant from the pinned SDK and public plan:

```sh
node scripts/performance/preload-extension.mjs \
  --sdk /absolute/path/unkernel-pinned-dist \
  --plan results/performance/preload-task-plan.json \
  --out /absolute/path/NEW-task-preload --mode background --parallel 4
```

Configure its `sdk` subdirectory under the exact registry id
`preload-task-256k-background`. Follow the template note to remove unused
cache descriptors if reproducing only the base/preload arms. The combined
variant on this host reuses the retained qualified cache overlay; clones do
not inherit those ignored artifacts. Fresh generation must produce and
qualify a new descriptor, then have its explicit composition pins reviewed.
