# Playwright and frontend startup: source audit

December 11, 2026. Baseline playground source: `0ad068a`.
This note records source inspection and previously retained measurements.
No new guest, browser, build or timed experiment was launched for this audit.
The older research arms are not implementations in this playground.

The best first candidate is a guarded cache for the existing stock Playwright
bundles. It can retain the present fresh-Node-per-Run behavior. A reduced
Playwright entry and lazy utilities deserve a separate arm. Keeping Node and
Chromium alive has the largest qualified historical benefit across several
tasks, but changes the execution contract for arbitrary editor programs.

## What this playground executes

`browserSession.ts` starts a new `node /work/run.cjs` for every Run. Linux
survives between successful Runs; Node's module cache and JavaScript heap do
not. The environment sets `NODE_OPTIONS=--unhandled-rejections=strict`,
`NODE_PATH=/opt/node_modules:/usr/lib/node_modules:/usr/local/lib/node_modules`
and the browser installation path. There is no bytecode preloader in the
baseline.

The prepared image is 213,225,472 bytes, SHA-256
`cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651`.
Its retained extracted files were inspected read-only:

| Input | Actual identity |
| --- | --- |
| SDK | `0.2.0-261127-3b71fa5` |
| Guest | Debian 13, Linux ARM64, Node 20.19.2 |
| Guest V8 | `11.3.244.8-node.38` |
| Playwright | 1.64.1, source `cfe490d941f992655948eee8fd4fd94e1c4234bf` |
| Chromium shell | 156.0.8078.4 |
| Configuration | Four guest CPUs, 2,048 MiB |

`/opt/node_modules/playwright` is a symlink to `playwright-core`, rather than
the full Playwright Test package. The CommonJS entry loads `lib/bootstrap.js`,
then exports `require('./lib/coreBundle').inprocess.playwright`.

| Existing stock file | Bytes | SHA-256 |
| --- | ---: | --- |
| `lib/coreBundle.js` | 3,585,406 | `829521b67ed7be90c7d6d6098ff39f2241562d47e4ad7ccab13710924a56001d` |
| `lib/utilsBundle.js` | 3,085,095 | `75f1431ea7ee00b2b291a0a72d4fa1c07ae04d999f21a00cd03b8f454a5840fc` |
| `lib/bootstrap.js` | 5,739 | `39dd64cc9472275d1b25c170fefa2a98353bcca598b741788faac2e6e15fc737` |

Playwright is already bundled. Its stock `coreBundle.ts` barrel exports the
CLI, CLI test stub, tools, registry, remote and out-of-process implementations
as well as the in-process API. The in-process initializer constructs both
client and server connections, protocol objects and dispatchers. Its server
constructor eagerly creates Chromium/BiDi Chromium, Firefox/BiDi Firefox,
WebKit, Electron and Android objects. The client connection also imports the
protocol-object factories.

A Chromium-only **filesystem** therefore does not make this JavaScript
initialization Chromium-only. A smaller image can reduce transfer and reads;
removing those JavaScript paths requires a changed entry or lazy initialization.

## What earlier measurements actually established

These are separate `cdp-lab` research reports, inspected at
`25a5436dba0e04dc8b9eaf300af992ff69fb2256`. Their raw ignored artifacts
are not supplied by a clone of this playground.

| Prior report | Result and limit |
| --- | --- |
| `results/unkernel-playwright-import-trace.md` | On the retained SDK, stock import controls were 11.656/13.136 s; reduced entry plus lazy utilities 6.435/6.790 s; the latter plus accepted cached data 3.775/3.731 s. Nine fixed functional runs passed. Instrumented profiles added 21–36% elapsed time, so profile timings are attribution diagnostics. |
| `results/unkernel-startup-attribution.md` | Already reduced/cached import remained about 3.9 s. Simulated 80 ms image-response latency made the first offline Run about 33 s versus 14.6 s at zero simulated delay; repeats were about 12 s with no new image bytes. Fixed-order, sparse diagnostic, not a causal performance confirmation. |
| `results/unkernel-warmed-reuse-confirmation.md` | On source-built SDK `07f198b…`, three-task cohorts fell from median 42.346 s to 19.525 s, ratio 2.168818, 95% interval [2.071443, 2.272415]. Both Node/browser retention **and** a warmed cache changed. All 48 tasks passed. This is a combined workflow result, not a cache-only effect or editor integration. |
| `results/unkernel-warmed-cache-profile-confirmation.md` | With Node and Chromium retained in both arms, changing the cache alone improved the complete three-task median by 7.1%; import itself changed from 3.478 to 3.550 s. Cache grew by 436,470 bytes. |
| `results/unkernel-cpu-profile-confirmation.md` | With resident processes, four CPUs took 21.930 s versus 30.204 s for one CPU. Faster single-CPU Linux creation did not offset the slower workload. Keep four as the starting point. |
| `results/unkernel-current-kernel-application.md` | Whole-SDK `3b71fa5` versus `07f198b` diagnostic, same reduced/cached application: repeat medians 12.585/12.423 s, interval crossing no change. Lightweight checks overlapped the timing window, contrary to its protocol. No resolved SDK performance gain. |
| `results/unkernel-node-startup-snapshot.md` | Directly snapshotting Playwright was rejected before any guest benchmark: Node 20 snapshot construction failed importing HTTP; a minimal HTTP-only reproduction failed too. Node 24's HTTP-only builder trapped. Deferred HTTP restored but still initialized HTTP later. |
| `results/unkernel-kwemu-engine-tuning.md` | Existing SIMD made a vector-loop microbenchmark much faster; scalar workloads did not inherit that gain. Eager compilation made cold scalar workloads slower. No Playwright speedup or default change was qualified. |
| `results/unkernel-v8-tier-development.md` | Both Liftoff and TurboFan compilation were observed under tracing. Executing tier and application bottleneck were not established. Trace durations are excluded from performance evidence. |

Do not multiply these ratios. They use different process lifetimes, SDKs,
cache contents, host versions and workloads. The historical reports' “current
demo” describes their research stage, not this stock Pages deployment.

## Interpreting the approximately 12-second import

The current stock import observation agrees with the older stock controls.
The strongest source-supported explanation is a large amount of parsing,
compilation and JavaScript initialization inside emulated ARM64 Node, alongside
Node builtin initialization. It is not a measured claim that filesystem reads
or compilation alone account for all twelve seconds.

The earlier profiles put `wrapSafe` compilation at the top of stock self
samples; generated bundle initializers and `compileForInternalLoader` were
also substantial. Accepted cached data reduced compilation, but evaluation,
builtin initialization and `vm.Script` work remained. The generated protocol
validator represented about 4% of cached-profile self samples, below that
investigation's 15% candidate threshold. It was not implemented as an
optimization. Bundle interop/property-copy helpers were another visible cost,
but changing them needs module-interop equivalence tests.

Stock bootstrap already offers `PW_PROFILE_DIR` and `PW_INSTRUMENT_MODULES`.
Module instrumentation cannot reveal every logical source module flattened
inside one bundle. Run either bounded profiling diagnostics or ordinary
timing controls; quantify observer overhead, and do not present the profile's
elapsed time as the uninstrumented result.

## Three bounded experiments

1. **Stock package with accepted V8 cached data.** Keep this image, SDK,
   package source, fresh Node process and Chromium lifecycle unchanged. Compare
   stock loading with an allowlisted preloader for the two exact bundles above.
   Previously retained compatible ARM64 cache delivery totaled 3,231,823 bytes,
   including a 1,331-byte descriptor; its six payload/helper files total
   3,230,492 bytes. Require both cache entries to be accepted;
   check Node/V8/architecture/version tag, wrapper, source and payload hashes.
   Guard failures must fall back before evaluation, and evaluation failures
   must propagate without evaluating twice. Measure click-to-artifact including
   initial asset fetch/hash/install, and measure repeats separately. Check
   package resolution from `/work/run.cjs`, export surface, error propagation,
   the offline interaction, screenshot and browser/process cleanup.

2. **Reduced entry and lazy utilities, with cache as a separate factor.**
   Use the exact official source and unchanged stock bootstrap. The retained
   in-process entry reduced core inputs from 406 to 298 and its generated core
   bundle from 3,585,406 to 2,871,150 bytes. Its lazy utility bundle was larger
   than stock: 3,264,587 versus 3,085,095 bytes. The point is deferred work,
   not a demonstrated smaller distribution. Compare stock, reduced/lazy, and
   reduced/lazy plus accepted cache; do not attribute the combined gain to
   bundling alone. Verify original Chromium APIs, events, selectors, tracing,
   screenshots, errors and cleanup; preserve package resources and licenses.
   Lazy exports can change initialization/error timing and property
   descriptors, so record their changed contract. A prior generator accidentally
   loaded an ancestor stock package despite `NODE_PATH`; physical source
   witnesses from the actual editor namespace are mandatory.

3. **Resident execution as an explicitly different mode.** For a fixed trusted
   task API, keep imported Playwright resident, then test Chromium retention
   separately using a fresh browser context per task. Count preparation,
   per-task work and final retirement. Require settled callbacks, zero
   contexts/pages and process/worker cleanup. This has historical promise for
   repeated work, but is not transparently equivalent to arbitrary fresh
   CommonJS programs: globals, module state, timers, listeners, `process.exit`,
   environment mutation and files can survive or terminate the runner.
   Keep the current fresh-process path available until a precise supported
   contract and recovery behavior are qualified.

Use interleaved pairs/cohorts on one controlled browser with no overlapping
owned build or benchmark. Report cold first visit, warm Linux/fresh Node Run,
and resident task as different measurements. Preserve failed attempts and
null/unobserved fields. Report complete user-visible latency and its phases;
nested guest and outer clocks are not additive.

## Frontend initial load is a separate budget

The Editor eagerly imports the full Monaco 0.57 entry and a 2,386,397-byte,
63,325-line `types.txt`. The installed Monaco entry registers approximately
80 language definitions plus CSS/HTML/JSON/TypeScript services and editor
contributions. The application offers five languages; the browser backend
currently offers JavaScript only.

A retained production build inspected read-only had a 6,930,733-byte main
JavaScript file (1,563,095 bytes with local gzip), 664,290 bytes of CSS
(88,104 gzip), and a 6,927,783-byte TypeScript worker. These are static
inventory figures for that retained build, not a fresh build or measured
network transfer. Emitted language chunks and workers are not proof that the
browser downloads or executes all of them.

After the guest experiments, compare a deliberately selected Monaco entry
and language contributions, and defer the large Playwright type library or
editor module. Preserve syntax highlighting, suggestions, diagnostics,
keyboard Run, editing during preparation, theme and resize behavior. Measure
first paint/editor-ready, long tasks, actual resource transfers and Linux
preparation independently. Merely moving bytes into a required dynamic import
can postpone rather than remove cost. The retained local-only main contained
no Sentry DSN/token; deleting its source import is not yet a demonstrated win.

No affinity, host-tier override, guest `--jitless`, Linux snapshot, precompiled
guest-JIT cache or native-client transport was promoted by this audit.
Existing source-only proposals and fixed-task native-client prototypes should
not be described as general editor support or new startup measurements.

The subsequent [lazy editor candidate](performance-editor-experiment.md)
retains all features and has passed build/functional checks. Its effect on
editor-ready, Linux-ready and complete Run latency remains unmeasured.
