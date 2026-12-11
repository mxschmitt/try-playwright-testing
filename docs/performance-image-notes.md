# Filesystem image investigation

Prepared December 11, 2026. This is a separate experiment from the deployed
GitHub Pages qualification. Six image candidates have passed native packing,
filesystem and source-identity checks. No browser timing or guest mount has
been collected by this investigation, and no candidate has been promoted.
All native compression finished before the root controller's browser
measurement window opened.

The deployed filesystem is already Chromium-only. Removing Firefox or WebKit
assets elsewhere cannot reduce this image's reads: neither engine is present.

## Verified retained inputs

The stock image contains 213,225,472 bytes, SHA-256
`cffe14c6af743d1937b2eaf134990145f5b561275f5b12bb34fda022a4aa4651`.
Its normalized tar contains 564,203,520 bytes, SHA-256
`9b25afedfdf7f873cd61a3032135bc85e1117cfe566a252dfac5c5b64f23d890`.
The earlier data-only audit compared all 5,899 tar members against the exact
EROFS extraction with zero file/link/directory mismatches.

The retained native erofs-utils 1.8.6 tools built this image with zstd level 9,
128 KiB physical clusters, label `kwroot`, timestamp zero and UUID zero.
The exact `mkfs.erofs` SHA-256 is
`95d7fe9f35ffb7184cb5878ab3389c37c7d0c5288b94deef06d3b16ff1e6cddd`;
the exact `fsck.erofs` SHA-256 is
`3fcbe7ee8e30aa1fa5d429d6575fb8920cc57ded9542b76be12035d09ef05fb5`.
They support zstd and deflate, but were deliberately built without LZ4.

## What occupies the filesystem

The following are regular-file bytes before EROFS compression, not compressed
attribution or bytes actually requested by a task. Duplicate file contents
under different paths are counted separately.

| Group | Bytes |
| --- | ---: |
| Chromium headless-shell bundle | 288,373,077 |
| Native libraries under `/usr/lib/aarch64-linux-gnu` | 167,755,653 |
| `/usr/bin` programs | 35,194,394 |
| Fonts | 13,987,568 |
| Playwright Core | 13,656,167 |
| `/usr/sbin` programs | 6,568,167 |
| Sound resources | 5,969,788 |
| Debian copyright/documentation | 5,885,301 |
| Externalized Node runtime JavaScript | 5,491,310 |
| Unkernel guest tools | 5,141,011 |
| All regular files | 559,679,375 |

The largest files are Chromium's executable (197,791,120 bytes), Node's shared
library (50,544,192), system ICU data (31,917,696), Chromium SwiftShader
(16,917,464) and Chromium ICU data (10,822,000). These are distinct runtime
components. Their presence does not establish that every page of each file is
read during the supplied fixture.

## Prepared controlled variants

Every compression-only variant will use the same immutable normalized tar:
file bytes, ownership, modes, symlinks, directories and notices remain the
same. Each output gets its own directory, packing receipt, exact hash and
terminal filesystem check. The stock image and SDK symlink targets remain
untouched.

| Arm | Change | Question | Scheduling estimate |
| --- | --- | --- | --- |
| Stock | Existing zstd-9 / 128 KiB image | Current control | None |
| Zstd-3 | Level 3, 128 KiB clusters | Does compression/decompression tradeoff help? | 30–120 s |
| Zstd-small-cluster | Level 9, 4 KiB clusters | Does reduced decompression amplification help? | 60–180 s |
| Uncompressed | Same logical filesystem, no compressor | Is guest decompression a material execution cost? | Under 15 s |
| Prebuilt-runtime trim | Stock compression, explicitly scoped administrative removals | Does removing unused administration reduce demanded bytes? | 60–180 s |

These are scheduling estimates, not observed build or browser durations.
Historical stock packing took about 94 seconds. Uncompressed output is
expected to exceed the current 512 MiB deployment-preparation limit; it is
initially a local diagnostic and is not eligible for the current publisher.
The HTTP disk's read granularity and prefetch policy remain unchanged.

The trim must preserve every browser/shared-library file, externalized Node
builtin, font, locale, NSS dynamically loaded module, CA lookup path, boot
mount directory, ordinary user home and license. It can only remove explicit
package-state/administration entries whose payload and metadata match the
retained registration. It intentionally gives up package management, Perl,
the tiny editor and named configuration tools; it is not a general Debian
development environment. No additional native library pruning is justified
by the current read evidence.

The retained older upstream kernel configuration specifically documents an
LZ4 limitation: its scattered-page `vmap`/`vm_map_ram` path fails under
`VMALLOC_FLAT` with `ENOMEM`. That is historical source-reported evidence, not
a failure reproduced against every SDK. Upstream subsequently added the
EROFS LZ4 bounce-buffer repair in change #260. The transport investigation
separately stages SDK `0.3.0-261208-e33fa0c` and
`0.3.0-261211-8c60aa6`, which include the repair.

A private LZ4-capable erofs-utils 1.8.6 was therefore compiled against pinned
LZ4 1.10.0 source. No host packages were installed. This produces separate
128 KiB and 4 KiB LZ4 candidates; a host-side filesystem check does not prove
that a particular guest SDK can mount them. Initial old-SDK failure and
new-SDK success, if observed, must retain their separate outcomes. Compression
comparisons must hold the SDK constant; an old-SDK/zstd versus new-SDK/LZ4
comparison alone cannot isolate the image's effect.

All six candidates were subsequently built sequentially on logical CPUs
16–19. Their actual results are below. Native packing times concern image
preparation on the host; they say nothing about visitor execution speed.

| Arm | Image bytes | Change from stock | Native packing |
| --- | ---: | ---: | ---: |
| Stock | 213,225,472 | — | Existing artifact |
| Zstd-3 / 128 KiB | 222,158,848 | +4.19% | 24.498 s |
| Zstd-9 / 4 KiB | 247,361,536 | +16.01% | 131.002 s |
| Uncompressed | 560,168,960 | +162.71% | 2.718 s |
| LZ4 / 128 KiB | 301,469,696 | +41.39% | 1.717 s |
| LZ4 / 4 KiB | 333,713,408 | +56.51% | 1.917 s |
| Prebuilt-runtime trim / zstd-9 / 128 KiB | 206,979,072 | −2.93% | 91.548 s |

Each native packing and full extraction/filesystem check exited zero. For
the five compression-only variants, all 5,899 entries and 559,679,375
regular-file bytes match the original normalized tar. A separate direct
EROFS inode walk also checks every entry's UID, GID, type and permissions,
plus every regular-file size. It finds zero mismatches. This owner check
reads the image itself; it does not infer guest ownership from an unprivileged
host extraction.

The trim removes exactly 463 entries: the registered 60 administrative
entries and 403 package-state entries. Their regular data totals 18,856,700
bytes. Every retained tar byte and logical metadata field is unchanged;
the resulting 5,436 EROFS entries match that trimmed tar, and there are zero
newly unresolved guest symlinks. This preserves fonts, locales, browser files,
Node data, native libraries and notices. It does not restore the deliberately
removed administration features or establish runtime compatibility.

The exact candidate hashes are:

| Arm | SHA-256 |
| --- | --- |
| Zstd-3 / 128 KiB | `ea9b9c7e79b557b52faaf4bf4251b2746e408cec041b39efe9a7ab0b297bdf47` |
| Zstd-9 / 4 KiB | `37c234137199b902c8fa31c789675525185dad64c7eb13bcd3062bc0c5d59b14` |
| Uncompressed | `18bab91714ecd72738b00498b6f6de492cde6ca733efd57be8d3c7cf76b50a79` |
| LZ4 / 128 KiB | `b0d646852f475116ea292ae028869ff9b4ec32f1fdd576076702b22eaa43fe78` |
| LZ4 / 4 KiB | `45f0462361697c22da59157b1b45b0c4b2bb76c1b4fb0864c5f9eb21d72d94f5` |
| Prebuilt-runtime trim | `1c2cc5a42b564494afe735c4f8271e1f4ca966ab92cf02052b999740e524fa7a` |

The local LZ4 packer's SHA-256 is
`a704cb12513a2faa5964721851938aea26fecf8f5615c5b9f183268a316e70ae`,
and its matching filesystem checker is
`70651845c3649f65b050ff9a98250863a9cc3cb2f3fac6c9c34c7ab103c47ca9`.
The erofs-utils source archive is pinned to
`5b221dc3fd6d151425b30534ede46fb7a90dc233a8659cba0372796b0a066547`;
LZ4 1.10.0 source is pinned to
`537512904744b35e232912055ccf8ec66d768639ff3abe5788d90d792ec5f48b`.
Build receipts retain all commands and their exit codes. The original packer,
filesystem image, SDK and public deployment remain untouched.

## Compressed extents of files the program loads

Native `dump.erofs` inspection provides compressed attribution for named
files, independently of which ranges a particular run requests:

| Arm | `coreBundle.js` disk bytes / extents | `libnode.so.115` disk bytes / extents |
| --- | ---: | ---: |
| Stock | 630,784 / 5 | 15,355,904 / 148 |
| Zstd-3 / 128 KiB | 729,088 / 6 | 16,125,952 / 154 |
| Zstd-9 / 4 KiB | 831,488 / 203 | 18,513,920 / 4,520 |
| Uncompressed | 3,585,406 / 2 | 50,544,192 / 2 |
| LZ4 / 128 KiB | 1,171,456 / 9 | 23,740,416 / 302 |
| LZ4 / 4 KiB | 1,400,832 / 342 | 27,107,328 / 6,618 |
| Prebuilt-runtime trim | 630,784 / 5 | 15,339,520 / 148 |

The stock core bundle has five compressed extents of roughly 106–128 KiB;
each expands to approximately 0.53–0.83 MiB of JavaScript. Small clusters
trade many more extents and greater compressed size against smaller
decompression units. Node's executable mapping can touch scattered pages,
while loading the full Playwright bundle reads the entire bundle. These
facts motivate measurement; they do not establish the active bottleneck.

Stock Chromium's executable occupies 80,224,256 compressed bytes, Node's
library 15,355,904, system ICU data 12,238,848 and SwiftShader 6,295,552.
Those four files account for 114,114,560 compressed bytes, about 53.5% of the
whole image. The file mapping does not prove that all those extents are
requested by the default page fixture.

## What must be measured

Image size alone is insufficient. The SDK reads disk ranges lazily. Removing
an unrequested file can leave task transfer unchanged, while repacking can
move unrelated demanded extents. Smaller compression clusters can reduce
guest decompression work but increase metadata and total compressed bytes;
the unchanged outer 256 KiB HTTP chunk policy can still fetch adjacent data.

The comparison must retain exact image identity, range count and image-body
bytes, Linux readiness, fresh Node/process startup, Playwright import,
Chromium launch, page/screenshot correctness and complete first/repeat Run
time. Guest `console.time` measurements and outer-page observation clocks
remain separate. Each arm needs actual guest qualification and cleanup before
its speed is interpreted. Browser benchmarks are scheduled by the root
controller and must not overlap native compression.

Prior research measured a 5,971,968-byte administrative/state saving from the
older Chromium base, but its complete two-Run median was 1.10% slower in that
small comparison. That is historical evidence against treating nominal size
as a startup prediction, not a result for these newly prepared variants.

## Source references

The original assembly, conservative minimization, exact administrative
removal registration and NSS repair are retained in cdp-lab commit
`7a2c08a33d46f9c52829c3de4bc61fe77680ea34`:

- `tools/try-playwright-unkernel/IMAGE-BUILD.md`
- `tools/try-playwright-unkernel/assemble.py`
- `tools/try-playwright-unkernel/minimize.py`
- `tools/try-playwright-unkernel/native-pack.py`
- `tools/try-playwright-unkernel/performance-v2/inputs/minimal-os-admin-v1.json`
- `tools/try-playwright-unkernel/network-relay/restore-nss.py`
- `tools/try-playwright-unkernel/network-relay/nss-debian13-arm64.json`

The image's exact public dependency pins and accessible notices remain in
`distribution/`. Variant artifacts and detailed local receipts live in the
ignored `.local/performance/images/` namespace. `variants.json` binds all six
exact artifacts and source tar hashes; each arm has `receipt.json` and
`metadata-reconciliation.json`. `hot-file-extents-final.json` retains exact
logical/physical extent maps for twelve large or startup-relevant files.
The private helpers are `prepare.py`, `build-lz4-tools.py` and
`audit-metadata.py`. They prepare data and native tools only, and never execute
guest programs.

## Portable packing interface

The committed `scripts/performance/prepare-images.py` exposes the six exact
recipes without private paths or bundled images. The companion
`scripts/performance/image-trim-manifest.json` freezes the original normalized
tar identity, package-state prefixes, all sixty administrative entries and
their source mapping/hash, expected removal totals and declared capability
losses. Its SHA-256 is
`b43ffc84273040677bf02ccc1b6ca8fb0b2856bdd42760b58e91781b96ca4101`.

For example, with the original normalized tar and native tools supplied
separately:

```sh
python3 scripts/performance/prepare-images.py \
  --variant zstd3-128k \
  --tar /owned-inputs/chromium.tar \
  --mkfs /owned-tools/erofs-utils-1.8.6/mkfs/mkfs.erofs \
  --mkfs-sha256 95d7fe9f35ffb7184cb5878ab3389c37c7d0c5288b94deef06d3b16ff1e6cddd \
  --fsck /owned-tools/erofs-utils-1.8.6/fsck/fsck.erofs \
  --fsck-sha256 3fcbe7ee8e30aa1fa5d429d6575fb8920cc57ded9542b76be12035d09ef05fb5 \
  --out /owned-output/zstd3-128k
```

Select another recipe with `--variant`; `--list` prints all six. LZ4 requires
the separate LZ4-capable tool paths and their explicit hashes above. Do not
reuse the same output directory. The helper fully hashes the source and tools,
preserves retained tar bytes/metadata for the trim, runs native packing and a
complete encoded-data filesystem check, and retains commands, terminal status,
failures, hashes and elapsed preparation times. It executes no guest binary.
It does not silently install or upgrade host packages.

The measured candidate artifacts above were built by the earlier private
preparer with additional extraction and direct inode reconciliation. This new
portable wrapper has been source/syntax inspected but has not packed another
image during the browser timing window. Its native checks are not a substitute
for actual guest/runtime qualification. A clone also does not contain the
required normalized tar or native tools.

The separate [startup source audit](performance-startup-notes.md) explains
existing Wasm/SIMD behavior, supported compiled-module sharing and snapshot
options without claiming a new measured startup gain.
