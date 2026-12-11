# Image and SDK source/build references

The release includes the exact image, its notices and package inventory,
the image-build helper archive and the exact published SDK source archive.
`source-archives.json` pins those two source archives. These helper archives
do not include every Debian/Chromium dependency's corresponding source.

- Unkernel SDK `0.2.0-261127-3b71fa5`: source commit
  [`3b71fa5637821e8db851a5cd63a7899c9eefe0c3`](https://github.com/pithings/unkernel/tree/3b71fa5637821e8db851a5cd63a7899c9eefe0c3).
  Its source/build recipes and `THIRD-PARTY.md` identify the kernel and renderer
  sources/patches. Retain its GPL and MIT notices.
- Image assembly, pruning, native packing and NSS repair helpers are in
  `image-build/`, with their exact source manifest and build instructions.
  They were copied from source checkpoint
  `7a2c08a33d46f9c52829c3de4bc61fe77680ea34`. The normalized input tar/image
  and actual packing pins are separately recorded in `image-provenance.json`.
- Playwright: source commit
  [`cfe490d941f992655948eee8fd4fd94e1c4234bf`](https://github.com/microsoft/playwright/tree/cfe490d941f992655948eee8fd4fd94e1c4234bf);
  npm archive/integrity is recorded in `image-provenance.json`.
- Chromium: version `156.0.8078.4`, ARM64 headless-shell archive and exact
  SHA-256 in `image-provenance.json`; upstream source is
  <https://chromium.googlesource.com/chromium/src/+/156.0.8078.4/>.
  Its notices remain in the image and notices archive.
- Debian 13 package versions and `Source` fields are in `packages.json`;
  Debian source-package lookup is <https://sources.debian.org/>.
  In particular Node is Debian's `20.19.2+dfsg-1+deb13u3`.
  The installed metadata includes packages whose payloads were pruned; it is
  not a precise retained-payload software bill of materials.

These are exact provenance/build references, not a claim that a rebuild from
rolling package repositories necessarily reproduces the binary image.
