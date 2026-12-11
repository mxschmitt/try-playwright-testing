# Chromium filesystem distribution materials

This prepared Debian 13 arm64 EROFS image contains Node20.19.2, Playwright-core1.64.1 and Chromium headless shell156.0.8078.4. See image-provenance.json for exact artifact and public dependency pins.

The image retains507 copyright/license/notice files, including Debian package copyright files, Playwright LICENSE/NOTICE and Chromium LICENSE.headless_shell. image-notices.tar.gz makes those exact files separately accessible. Unkernel SDK redistribution must separately retain its LICENSE, LICENSE-MIT and THIRD-PARTY.md and matching public source/build materials.

packages.json reflects installed-package metadata in the prepared Debian root; the final reduced image does not retain every package payload. It is not a precise software bill of materials. Source/build materials for the matching binary versions must accompany distribution as applicable; the notices archive alone is not a corresponding-source archive.

A data-only audit scanned559,679,375 regular-file bytes and compared all5,899 normalized tar members against the exact EROFS extraction with zero mismatches. No credential or private-data finding remained. The sole credential-pattern match was upstream Playwright documentation using the GitHub Actions expression `${{ secrets.GITHUB_TOKEN }}`, not an actual token. Root/user home data, pseudo-filesystems and work/temp mounts were inspected; all19 shadow accounts were locked, without password hashes. The guest's ordinary Debian machine-id is retained; this is a prepared guest image rather than a production host disk. Pattern scans cannot prove absence of every possible secret encoding.
