# Lazy editor candidate: build and functional checks

December 11, 2026. This is a prepared performance candidate, with functional
checks and static build inventories. No performance comparison has run in
this record.

The unchanged baseline is `0ad068abddb5ecf31e3c1c8a82b3c68eacec607b`.
The candidate is the editor-only commit
`d180a26dad335c8adc5ec399b937643143ad7459`.
It moves the existing implementation into `MonacoEditor.tsx` and puts
`React.lazy`/`Suspense` in `Editor/index.tsx`. The placeholder reserves the
same flexible area with a 220px minimum height.

App and the execution boundary are unchanged. All Monaco imports, supported
languages, editor options, theme, type declarations and keyboard behavior are
retained. After normalizing only the component/interface names, the moved
implementation is byte-identical to the baseline source. Its SHA-256 is
`90691b6ab577be6ca00af953c061669c9a752199aa13705001d63f7d3276b4e0`.
The wrapper SHA-256 is
`bf489c6e81bfdaad2e12b0a07b8ccb63049bacac0e1d2e6ea53d014f3a727294`.

## Static builds

Both builds passed using `VITE_LOCAL_ONLY=1`, `VITE_GITHUB_PAGES=1`,
`VITE_BASE_PATH=/try-playwright-testing/` and each variant's real commit as
`VITE_GIT_SHA`. No frontend source changed during either build. All retained
baseline asset hashes were checked again after the candidate build.

| Emitted content | Baseline bytes | Candidate bytes |
| --- | ---: | ---: |
| Main JavaScript entry | 6,930,733 | 543,854 |
| Delayed Monaco implementation | Included above | 3,655,648 |
| Delayed editor API shared chunk | Included above | 2,735,445 |
| Main stylesheet | 664,290 | 478,249 |
| All emitted JavaScript, including workers/language chunks | 16,884,548 | 16,888,922 |
| All emitted stylesheets | 664,290 | 664,292 |

This moves work behind an asynchronous boundary; it does not remove Monaco
or meaningfully reduce the complete distribution. Emitted asset bytes are
not measured browser transfers or elapsed speedups. Editor-ready and
Linux-ready must be measured separately, including first-visit service-worker
reload behavior.

The baseline source inventory SHA-256 is
`b64903f381c696abbf442a21e24a8121be9536c9014bd25047f5ef4047c10474`.
The candidate source inventory SHA-256 is
`b11fa9812773a8b21ba66bc1c6bb89a7ff5b70b58848f255960f5cf756e0411c`.
The baseline-to-candidate Editor patch SHA-256 is
`7ec4a5a225a40e0bf02ef29a1c87308c0b4cf775820f7e0f16224ec01a8f70f6`.

## Functional verification

Type checking and 26 existing checks passed: 13 each in Chromium and Firefox.
They cover the actual application entry point at four viewport sizes with
collapsed/expanded progress, readiness, Run routing, drafts, server mode and
the generic App boundary.

Two additional actual-entry checks deliberately held the Monaco module
request. In both browsers, the fabricated runtime reached readiness while
the model was absent and the reserved placeholder remained visible. Releasing
the request initialized the real editor. Desktop/mobile layouts retained at
least 219px of visible editor area, within the existing test tolerance for
the 220px minimum. Ctrl+Enter then executed exactly once through the actual
controller with the current editor code and collected the expected output.
No Linux guest or guest browser was started by these fixtures.

The first extra helper timed out using an exact output-text locator. Its
corrected version separately checks spawn count and output containment and
passes; no product change was made for that instrumentation correction.
The first development server also refused a codicon font through the shared
dependency symlink. The corrected helper used a private loopback-only Vite
configuration allowing that exact dependency installation. Production builds
emit the font normally; product server configuration was not changed.

All captured test/browser process births were absent after cleanup. Owned
Vite PIDs `2023100` and `2044823` exited; TCP port 3100 had no listener.
The exposure scan found only loopback production-helper listening code and
documentation/type-definition examples.

Ignored local receipts are under `.local/performance/frontend/`: immutable
`baseline/`, `lazy-editor/`, `build-comparison.json`,
`implementation-equivalence.json`, `checks/` and `checks-held-v2/`.
These include source/asset hashes, exact build commands, the failed helper
attempt, browser results, layout samples, screenshots and process cleanup.
They do not transfer with a source clone.
