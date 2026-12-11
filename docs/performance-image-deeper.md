# Deeper image-size and demanded-range investigation

December 11, 2026. This note records new **offline file/range analysis and
native image preparation**, not a guest performance result. The controller
must qualify the new image with a fresh browser/guest before interpreting
startup or task latency. No cloud resources or public deployment changed.

## A meaningfully smaller, deliberately narrower image

The previous administrative trim reduced the stock image by only 2.93%.
The new `minimal-english-latin-v1` image is **184,123,392 bytes (175.59 MiB)**,
versus **213,225,472 bytes (203.35 MiB)** stock: **13.65% smaller**.
Its SHA-256 is
`e4357350a1ef2f104e30f495b35ad68826f082bd7e89d9e0a3ac40f66b93ac89`.

This is an explicit capability tradeoff, not equivalent general Chromium:

- Apply the existing registered administrative/package-state trim.
- Remove Chromium's packaged UI locales outside `en-US` and `en-GB`.
- Remove the IPA Japanese Gothic font and its alternative link.
- Remove the TimGM General MIDI soundfont and its two alternative links.

Keep SwiftShader, Chromium's executable and other graphics resources, every
shared library beyond the already registered administrative trim, Node,
both ICU data files, Playwright JavaScript, Liberation/DejaVu fonts and all
notices. Removing UI translations is distinct from removing document Unicode
data, but this does not establish arbitrary locale/API compatibility.
Japanese rendering and MIDI synthesis can change. This candidate must not
silently replace the general playground image.

The additional selection removes 217 entries and 61,988,416 regular-file
bytes beyond the previous trim. In total it removes 680 entries and
80,845,116 regular-file bytes, retaining 5,219 entries and 478,834,259
regular-file bytes.

Preparation used the same pinned normalized tar, zstd level 9, 128 KiB
physical clusters, erofs-utils 1.8.6, zero filesystem timestamp/UUID and
`kwroot` label. Native packing took **83.428 s** and the full native
filesystem extraction/check took **0.816 s**, both exit zero. These are host
preparation costs, not visitor latency. Preparation finished before the
root controller's timed browser rows.

Every retained tar member has the original metadata and exact bytes.
Full native extraction agrees with retained files, modes and link targets.
A separate direct EROFS inode walk checks UID, GID, mode, type and regular
size for all 5,219 entries, with zero mismatches. No newly unresolved guest
symlink is introduced. These are source/filesystem checks, not runtime
feature qualification.

The portable [preparation helper](../scripts/performance/prepare-minimal-image.py)
uses the pinned [selection manifest](../scripts/performance/minimal-image-manifest.json)
and existing pinned administrative manifest/helper. It writes only a new
output namespace, records failures, and never executes a guest binary.
The removed row set is verified with a canonical SHA-256, not just filename
patterns and total size. Exact source, tool and helper identities accompany
the public [static evidence summary](../results/performance/image-deeper-static.json).

## Which large files were actually fetched?

The retained unshaped stock row `image-cohort-sdk-latest-1` provides exact
completed HTTP ranges. Intersecting their physical byte intervals with
`dump.erofs` file extents produces the following:

| File/group | Compressed file bytes | First-task range overlap |
| --- | ---: | ---: |
| Chromium executable | 80,224,256 | 77,602,816 |
| Node shared library | 15,355,904 | 11,685,888 |
| System ICU data | 12,238,848 | 3,325,952 |
| SwiftShader | 6,295,552 | 6,295,552 |
| Chromium ICU data | 4,632,576 | 2,273,280 |
| Japanese IPA Gothic font | 4,112,384 | 4,112,384 |
| General MIDI soundfont | 5,603,328 | 622,592 |
| Non-English Chromium UI locales, substantive files | 13,082,624 | 45,056 |
| LAPACK | 3,219,456 | 0 |
| Xwayland satellite | 1,908,736 | 0 |

“Overlap” is compressed physical file space covered by accepted response
bodies. It is **not** a file-open or decompression witness: larger chunks
and adjacent read-ahead can fetch file bytes the program never uses.
Small inline locale files are excluded from the locale group; the candidate
selection still freezes every removed file, including those tiny files.

The stock row fetched 8,126,464 unique image bytes through readiness, in
14 merged intervals. Through the first task it fetched 141,819,904 unique
bytes in 31 merged intervals. In this particular complete-response row,
unique bytes equal accepted body bytes. Other network-shaped rows have
partial responses and retries; this equality must not be generalized.

This explains why a large nominal saving can have little task benefit:
almost none of the 13 MB of non-English UI resources was fetched. Removing
LAPACK or Xwayland would not directly remove any of this task's recorded
file extent overlap. Conversely, the Japanese font's entire compressed file
was fetched for a simple Latin fixture, so font discovery/cache behavior is
a more promising place to investigate than deleting unrelated programs.
Repacking changes physical positions and HTTP read-ahead; old overlaps do
not predict the exact new image's transfer count.

## The image already uses official headless shell

The 197,791,120-byte Chromium ELF is **already `chrome-headless-shell`**,
not the complete Chrome application. The image has only
`/opt/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux-arm64/`.
There is no full `chromium-1248` cache to remove. The original assembly
[instructions](../distribution/image-build/IMAGE-BUILD.md) explicitly select
headless shell and omit ffmpeg by default.

Small official-source reads independently confirm Playwright Core 1.64.1,
revision 1248 and Chromium 156.0.8078.4. The npm metadata identifies source
commit `cfe490d941f992655948eee8fd4fd94e1c4234bf`; that revision's official
`browsers.json` is byte-identical to the image's file, SHA-256
`2cfd419f71ac6475d81e1301fa86c34cf2a2a6bae2a0da4b5a2b18310216b6bf`.

HEAD requests to the exact official ARM64 archives returned HTTP 200:

| Archive | Advertised bytes |
| --- | ---: |
| `chrome-headless-shell-linux-arm64.zip` | 125,711,061 |
| Complete `chrome-linux-arm64.zip` | 199,750,508 |

Both are under the pinned CDN's `builds/cft/156.0.8078.4/linux-arm64/` path
and redirect to Google's public Chrome-for-Testing bucket. No archive body
was downloaded in this check. The headless archive identity already retained
by the assembly is SHA-256
`81ab9d4d3c301dc5fdfb6c541b9e6632b16fc819a6a854460f40a76fe2b2c476`.
HEAD does not reverify those downloaded bytes or provide decompressed ELF
sizes for the complete Chrome sibling.

The matching Playwright source chooses `chromium-headless-shell` for a
default headless launch. Relevant arguments include `--headless`,
`--remote-debugging-pipe`, a fresh `--user-data-dir`, `--no-startup-window`
and its other standard Chromium switches; the offline fixture requests
`chromium.launch()` with no custom channel or executable. Choosing headed
mode or `channel: 'chromium'` selects the complete Chromium installation,
which this image does not include. Adding it would increase the image and
require separate display/new-headless compatibility qualification.

Consequently, switching to official headless shell is **not a new size
optimization** for this image. The executable also has no `.symtab` or
`.debug*` sections in native `readelf -S` inspection, so ordinary debug-symbol
stripping is not an evident further reduction. A smaller Chromium build
would require different build/features or binary-layout work, with its own
source build, compatibility and timing evidence. It was not built here.
The official metadata/HEAD and source-read receipts are retained locally in
`headless-official-reads.json` and `headless-source/sources.json`, and curated
into the public static evidence.

## Font cache observations and a rejected hypothesis

The image retains 17 Debian Fontconfig `-le64.cache-9` files. Ten refer to
font directories already absent from the minimized image. The directory
timestamps are normalized to zero, while the embedded cache checksum
timestamps retain the source image's dates.

That mismatch alone **does not diagnose stale caches**. Source inspection
of upstream Fontconfig 2.15.0, matching the image's Debian package version
`2.15.0-2.3`, shows `FcCacheTimeValid` explicitly accepts a directory whose
mtime is zero. The initial timestamp-invalidation hypothesis was rejected
before changing a cache or image based on it.

There is a stronger separate lead. Chromium's ELF has no `DT_NEEDED`
dependency on `libfontconfig`; its embedded cache-name string is
`-le64.cache-12`, once at offset 16,891,085. It contains no corresponding
cache-8/cache-9 filename strings. The executable SHA-256 is
`0f696dbaf73f8cfe8e387a5f41e2ff822b96526d57d8aac952f10899ff59d29e`.
The filesystem supplies only cache-9 names. This suggests that the packaged
system caches may not serve Chromium's bundled Fontconfig implementation.
It does not prove which paths Chromium actually opens, why every Japanese
font extent is fetched, or how much time a format-matched cache would save.

A bounded next diagnostic should capture Chromium font-cache opens/cache
debug output, then build a cache with the exact bundled format and retained
font membership. Keep all fonts for that separate candidate, and verify
font matching, glyph rendering and browser startup. Do not patch cache
version headers or checksum fields to make old bytes appear compatible.

The source audit retained upstream `src/fccache.c` and `src/fcint.h` at tag
`2.15.0` under ignored local storage. `FcCacheTimeValid` is at lines 813–846;
`struct _FcCache` begins at line 416. Their source URLs and SHA-256 values
are in the static evidence. Runtime cache-open evidence is still absent.

## Compressing the already compressed image for transport

A separate full-file streaming compression diagnostic used host Node
24.15.0, with no guest/browser workload. Output went to a hash/count sink;
no additional image artifact was published.

| Representation | Encoded bytes | Reduction | Host preparation elapsed |
| --- | ---: | ---: | ---: |
| Existing zstd EROFS | 213,225,472 | — | Existing artifact |
| Whole file gzip level 6 | 206,232,202 | 3.28% | 4.938 s |
| Whole file Brotli quality 4 | 203,992,923 | 4.33% | 1.447 s |

CPU usage was 4.860 user + 0.213 system seconds for gzip and 1.331 + 0.222
seconds for Brotli. These one-time preparation measurements are not browser
decompression timings or a codec speed ranking.

This is a small size saving because the filesystem payload is already
compressed. More importantly, blindly enabling HTTP content compression for
the lazy image changes the relationship between byte ranges, encoded body
lengths and the decoded disk offsets the SDK requires. The measured lazy
disk continues to require the original identity byte representation.
Whole-file compression could be a different full-preload container with an
explicit decode/storage path; it is not a drop-in range-transport gain.

At the existing 20 MiB/s model, the smaller image's 29,102,080-byte nominal
saving corresponds to only 1.39 seconds of ideal full-file body transfer.
That is a bandwidth-only arithmetic difference, not a predicted startup
gain: lazy demand, concurrency, response delay, guest compilation and
repacking all change the critical path. Early targeted preload may remove
serial waiting without carrying cold resources; the controller's separate
preload/transport experiments must measure the complete navigation clock.

## Retained local evidence

All new native commands have terminated. The original image, normalized tar,
SDK and public demo are unchanged. Private receipts are under
`.local/performance/deeper-image/`:

- `minimal-english-latin-v1/receipt.json`, `removed.json`, native command logs
  and `inode-reconciliation.json`;
- `offline-image-audit.json`, binding the retained stock receipt and extents;
- `chromium-font-cache-static.json` and `chromium-dynamic.txt`;
- `fontconfig-source/sources.json` with source hashes;
- `recompression.json` with encoded hashes, byte counts and CPU/elapsed costs.

The new native image is ready for serial guest qualification. This note
contains no claim that its smaller size improved a browser task.
