# Optional Playwright compilation cache

These V8 cached-data files were generated from the unchanged official
Playwright Core 1.64.1 ARM64 guest sources. They accelerate compilation and
do not replace the original sources, Linux image, browser or source license.
The Apache 2.0 license and upstream NOTICE accompany this distribution.
The small loader helpers are from this repository under its MIT license.

Source package: https://registry.npmjs.org/playwright-core/-/playwright-core-1.64.1.tgz
Upstream project: https://github.com/microsoft/playwright

The exact source hashes, generated-data hashes, runtime version and generation
receipt hashes are in descriptor.json. The image is separately pinned to
SHA-256 cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651.
Node 20.19.2 / V8 11.3.244.8-node.38 / Linux arm64 / cache tag 2960025426
is the qualified guest combination. Guest code checks source and runtime
identity; incompatible cached data falls back to source compilation.

This is an experimental fixed-workload optimization, with fresh Node and
Chromium processes on every Run. Full measurement and limitations are in
results/PERFORMANCE-DEEPER.md in the source repository. It does not establish
all upstream tests, broad language support or a memory-leak guarantee.
