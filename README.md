# Try Playwright: GitHub hosting experiment

An isolated public experiment using the browser-local Chromium frontend from
[`mxschmitt/try-playwright`](https://github.com/mxschmitt/try-playwright), source
commit `60cffda55e2ce91cbde09777752c3712794fdb00`.

The proposed path is a versioned GitHub Release asset, downloaded and verified
by GitHub Actions, then published alongside the frontend on GitHub Pages.
Linux, Node, Playwright and Chromium execute in the visitor's browser.
There is no browser-execution server or guest Internet relay.

This repository also tests anonymous, direct browser access to release assets.
Successfully downloading an asset from a build machine does not establish that
cross-origin browser fetches work.

The deployment is experimental. A source/build check is not a measured guest
boot. Results and the exact tested deployment will be recorded in `results/`.

## Deployment

The Pages workflow initially permits a probe-only deployment. Its diagnostics
page checks anonymous release fetches from the actual Pages origin.
The complete deployment additionally downloads the pinned Chromium image,
stages the pinned Unkernel SDK and builds with the repository's Pages base path.

The release image and generated SDK assets are intentionally absent from Git.
Their redistribution notices and source/build provenance must accompany the
release. Never upload credentials or private research journals.

Read [UNKERNEL.md](UNKERNEL.md) for guest preparation and runtime limits.
