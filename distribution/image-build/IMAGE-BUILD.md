# Pinned headless guest images

These helpers assemble separate Debian 13 arm64 images from an explicitly
hashed export of a prepared guest. Successful packaging does not establish
engine compatibility, minimum size or quick browser-page startup; retain
separate runtime receipts for those outcomes.

`pins.json` binds Playwright Core 1.64.1 and its npm integrity value, plus the
exact public browser archives downloaded on November 28, 2026. Browser hashes
are local reproducibility pins, not publisher signatures. The scripts never
download rolling `latest` versions or install host system packages.

## Assemble

Prepare guest Node and native browser dependencies first. Retain the complete
guest export, SHA-256, package status and preparation output outside Git.

```sh
python3 tools/try-playwright-unkernel/assemble.py \
  --rootfs /owned-artifacts/base-root.tar \
  --rootfs-sha256 EXACT_EXPORT_SHA256 \
  --archives /owned-downloads \
  --out /owned-artifacts/candidate-tars \
  --keep-retention-inputs \
  --keep-roots
```

An output folder must be empty. `--download` fetches missing archives only at
their pinned URLs. The initial conservative profile discards apt caches,
manuals/examples, locales, headers, static libraries and builder binaries,
while retaining copyright/license files, initialization and native libraries.
It retains the prepared native dependency union.

The live-root export excludes mounted pseudo-filesystems. After any retention
proposal, the assembler restores empty root-owned `/dev`, `/proc`, `/sys`,
`/run`, `/data` and `/mnt` directories with mode 0755 and `/tmp` with mode 1777.
The initramfs moves existing mounts into these paths before distro init runs.
Their absence caused the retained v2 image's actual boot failure; the successor
records the restored destinations in its manifest. Pseudo-filesystem contents
remain excluded, and a file or link at a destination is refused.

Debian's Node library reads six externalized JavaScript builtins from
`/usr/share/nodejs`. After static retention, the assembler restores this
installed runtime-data tree from the same verified export, excluding
Corepack, and records its tree hash and byte count. It requires the compiled-in
cjs-module-lexer, undici-fetch, acorn, acorn-walk and minimatch entry files,
retains existing installed transitive dependencies and validates links.
Removing this data passed ELF closure but caused the retained v3 Node SIGABRT.

After retention, the assembler also restores the stock ordinary session's
empty `/home/user` directory from the export's exact ownership/mode metadata.
It verifies passwd's `user` UID/GID 1000 and `/home/user` assignment, requires
the source-owned 0700 home and root-owned 0755 parent, and refuses files or
links at either path. It copies no home profile or configuration contents.
The missing home caused the normalized Firefox image's profile-folder
failure; a paired trusted guest diagnostic passed after restoring this
directory. Two subsequent fresh browser-page runs of the repaired image
also passed the full fixture.

Each image adds `/opt/node_modules/playwright-core`, a `playwright` alias and
its engine's expected cache under `/opt/ms-playwright`. The default excludes
ffmpeg/video recording; `--with-ffmpeg` retains it. Chromium uses headless
shell. WebKit retains headless WPE and excludes the duplicate GTK tree;
`--webkit-headed` retains both. No headed-browser claim follows from WPE.

`--keep-roots` leaves the completed `ENGINE-root/` for static inspection.
`--keep-retention-inputs` separately snapshots `ENGINE-retention-input/`
before retention and Node-data/boot/home restoration, recording its exact
tree fingerprint. Generate proposals from those inputs. A completed root
includes runtime additions and has a different fingerprint, so using it
as the proposal input would fail when the next assembly checks its earlier
candidate tree.

The separate `minimize.py` walks static ELF dependencies without executing
guest binaries. For headless WebKit, declare its runtime-loaded Mesa software
EGL seeds and GLES library so their linked dependencies are retained too:

```sh
python3 tools/try-playwright-unkernel/minimize.py \
  --root /owned-artifacts/candidate-tars/webkit-retention-input \
  --baseline /owned-downloads/debian-trixie-rootfs.tar.gz \
  --baseline-sha256 EXACT_PRISTINE_BASELINE_SHA256 \
  --engine webkit \
  --keep-path usr/share/glvnd/egl_vendor.d/50_mesa.json \
  --keep-path usr/lib/aarch64-linux-gnu/libEGL_mesa.so.0 \
  --keep-path usr/lib/aarch64-linux-gnu/dri/swrast_dri.so \
  --keep-path usr/lib/aarch64-linux-gnu/libGLESv2.so.2 \
  --out /owned-artifacts/retention/webkit
```

Run the same command for Chromium and Firefox with their engine/input paths
and without the four WebKit seed options. The software alias and recursive
ELF closure are retained, rather than the whole hardware-driver directory.
The stock Mesa closure includes LLVM, Gallium and Z3; disabling a runtime
feature or changing the driver is a separate compatibility variant.

Apply all three proposals to a new assembly with
`--retention-dir /owned-artifacts/retention` and a new `--out` folder such as
`/owned-artifacts/normalized-tars`. Each
`ENGINE/` folder must contain `retained-paths.txt` and
`retention-manifest.json` with `source_tree_sha256` matching
`assemble.tree_fingerprint()`. Mismatched source trees and newly broken kept
symlinks are refused. Static linkage does not cover all dynamic loading:
pruned images require fresh runtime controls.

## Pack with a native tool

Native compression avoids emulating the image builder:

```sh
python3 tools/try-playwright-unkernel/build-erofs.py \
  --out /owned-artifacts/erofs-toolchain
python3 tools/try-playwright-unkernel/native-pack.py \
  --input /owned-artifacts/normalized-tars \
  --out /owned-artifacts/images \
  --mkfs /owned-artifacts/erofs-toolchain/erofs-utils-1.8.6/mkfs/mkfs.erofs \
  --mkfs-sha256 EXACT_BUILT_MKFS_SHA256 \
  --fsck /owned-artifacts/erofs-toolchain/erofs-utils-1.8.6/fsck/fsck.erofs \
  --fsck-sha256 EXACT_BUILT_FSCK_SHA256 \
  --cluster-bytes 131072
```

`build-erofs.py` checks erofs-utils 1.8.6 against the source checksum retained
from Debian's source index, then compiles in the named folder. It requires an
existing compiler, autotools, zlib and zstd development files. It installs
nothing in the system. Its receipt records command exits and binary hashes.
The native packer checks the supplied binary hashes, normalized tar hashes,
terminal packing/filesystem checks, retained logs and image sizes/hashes.
Normalized tar preserves guest ownership, modes and links with fixed times.
Use `--engines chromium` (or another named entry) to pack a qualified engine
independently into a new output folder. The receipt retains the full source
assembly-manifest hash and the selected entry list. Each output folder remains
immutable; use separate folders for separately qualified engine attempts.

When engines were assembled independently from the same source export/pins,
`collect-assembly.py --source ENGINE ASSEMBLY_DIR` accepts one source for
each of Chromium, Firefox and WebKit and `--out NEW_FULL_ASSEMBLY`. It
verifies each complete normalized tar, refuses differing base export/pins/
pruning/profile, and hardlinks the unchanged tars into a full assembly.
Each original manifest/hash is retained in its provenance. This permits a
narrow engine repair without rebuilding the other two engines.

Use `reuse-pack.py` to collect separately packed engines without compressing
them again. It requires one source tuple per target manifest entry:

```sh
python3 tools/try-playwright-unkernel/reuse-pack.py \
  --input /owned-artifacts/normalized-tars \
  --out /owned-artifacts/combined-images \
  --source chromium /owned-artifacts/chromium-images /owned-artifacts/normalized-tars \
  --source firefox /owned-artifacts/firefox-images /owned-artifacts/normalized-tars \
  --source webkit /owned-artifacts/webkit-images /owned-artifacts/normalized-tars
```

The helper reads and verifies the complete source and target normalized tar
files, manifest bindings, original successful packing/filesystem checks, image
sizes/hashes and consistent compression/tool parameters. It creates hardlinks
in a new folder, copies the original receipts under `provenance/`, and records
their hashes and original exits in the combined receipt. Original files and
receipts are retained. It does not rerun packing or filesystem checks.

## Share the common runtime

`split.py --input /owned-artifacts/normalized-tars --out
/owned-artifacts/shared-tars` separates `/opt/ms-playwright` from the guest
root. It merges common paths only when type, bytes, guest ownership, mode and
link target agree. Pack the resulting four tars with the same native helper:
`common.erofs` receives `kwroot`; each engine payload receives `kwbrowser`.
Mount the selected engine filesystem at `/opt/ms-playwright`. A cached common
runtime can be reused when switching engines. First-engine totals can be
larger than a standalone image because the common disk contains the union of
native libraries.

When only the common runtime changes, pack `--engines common` into a new folder
and use `reuse-pack.py` with that folder for `common`, plus the previously
verified payload folders and their original assembly folders for the three
engines. Byte-for-byte equality of each normalized payload tar is required
before reuse; merely matching browser versions is insufficient.

The current Unkernel image builder uses 128 KiB physical clusters. The helper
defaults to 4 KiB for explicit backward compatibility and supports
`--cluster-bytes 131072` for the separately measured successor. Zstandard
compression and physical-cluster sizes must be recorded together. The
successor does not use fragments or ztailpacking.

## Optional guest packer

`pack.mjs` runs only a fixed `mkfs.erofs --tar=f` command in a prepared guest:

```sh
node tools/try-playwright-unkernel/pack.mjs \
  --sdk /owned-runtime/node_modules/unkernel/dist/node.mjs \
  --distro /owned-runtime/debian.erofs \
  --data /owned-runtime/prepared.img \
  --input /owned-artifacts/normalized-tars \
  --out /owned-artifacts/images
```

Create the output folder first. Only the explicit input folder is mounted
read-only and output folder writable; there is no network backend, home or
repository mount. The preparer must have terminated before reusing its data
disk. The packer retains execution results and clean-shutdown/image receipts.

erofs-utils tar mode deliberately reserves a 2 TiB sparse staging tail in its
output and truncates it during finalization. An in-progress apparent file size
is not an image size. Both packers avoid hashing failed/oversized staging
files and retain apparent/allocated size observations instead. Consume only
files with successful packing, filesystem checks and final hashes. These
checks validate image structure; they do not prove that distro init boots.

Zstandard is used because current Unkernel supports it; its upstream kernel
notes report a broken LZ4 EROFS path. These helpers do not yet add an HTTP
prefetch hint or order the startup working set. Measure actual startup reads
before optimizing Range delivery and caching.

## Source review

Unkernel review used `b9db51200e83e0d045ade63ec8f1a6aebdf36189`:

- [Architecture and requirements](https://github.com/pithings/unkernel/blob/b9db51200e83e0d045ade63ec8f1a6aebdf36189/README.md):
  Wasm Linux with emulated/JITed aarch64 userspace, JSPI, worker/shared-memory
  requirements, vsock and networking.
- [Recorded browser UI observations](https://github.com/pithings/unkernel/blob/b9db51200e83e0d045ade63ec8f1a6aebdf36189/.agents/web.md):
  upstream Chromium 156 maps in 10–14 seconds; Firefox ESR 153 in 45–65
  seconds first and 24 seconds repeated with 2 GiB/four CPUs. This source
  review did not reproduce those measurements.
- [Guest-browser tests](https://github.com/pithings/unkernel/blob/b9db51200e83e0d045ade63ec8f1a6aebdf36189/test/wland/page-check.mjs):
  stock guest UI tests. Their outer Playwright Chromium does not establish
  Playwright inside the guest.
- [Image format and layout](https://github.com/pithings/unkernel/blob/b9db51200e83e0d045ade63ec8f1a6aebdf36189/guest/README.md):
  compressed EROFS, lazy HTTP Range reads and boot/warm-file ordering.
- [Pinned Playwright release](https://github.com/microsoft/playwright/tree/cfe490d941f992655948eee8fd4fd94e1c4234bf):
  Debian 13 arm64 targets. Official patched Firefox is required for
  Playwright; a stock Firefox UI launch alone is insufficient.

Local fixtures can execute with networking disabled and remove the remote
browser worker. Arbitrary external websites still require Wisp or another
qualified TCP transport; static asset delivery remains necessary.

The construction report is
[unkernel-image-build-development.md](../../results/unkernel-image-build-development.md).
The finalized v5 standalone images include mountpoint, Node-data and empty
session-home repairs. Headless WPE WebKit also retains its stock Mesa software
EGL closure. Sizes are 212,094,976 bytes for Chromium, 208,883,712 for Firefox
and 237,498,368 for WebKit. The combined receipt binds all three to the same
normalized assembly and preserves each original packing receipt. Chromium's
preceding image and the corrected Firefox image passed actual browser-page
fixtures. WebKit's v5 page fixture still failed; the debug run identifies a
further missing runtime-loaded `libGLESv2.so.2`. Its next source-bound repair
must pass a fresh page fixture. Image sizes and structural checks remain
distinct from Range-read transfer bytes and startup timing.

The finalized v6 WebKit successor restores only that source library/link
and is 237,514,752 bytes. The new full bundle preserves the unchanged v5
Chromium and Firefox images with their original receipts. Its WebKit
browser-page confirmation remains a separate gate.

The separately bounded [CPU comparison runner](BENCHMARK.md) stages new
immutable profiles and preserves UI, process-sampling and server-transfer
evidence. Its implementation does not itself qualify an engine or measure
a speedup.
