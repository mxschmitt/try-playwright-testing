#!/usr/bin/env python3
"""Build pinned upstream erofs-utils in an owned folder; no system install."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tarfile
import time
import urllib.request

URL = "https://deb.debian.org/debian/pool/main/e/erofs-utils/erofs-utils_1.8.6.orig.tar.gz"
SHA256 = "5b221dc3fd6d151425b30534ede46fb7a90dc233a8659cba0372796b0a066547"
CONFIGURE = ["./configure", "--without-uuid", "--disable-lz4",
             "--disable-lzma", "--disable-fuse", "--without-selinux",
             "--with-libzstd"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.out.exists() and any(args.out.iterdir()):
        raise ValueError("build folder must be empty; previous builds are retained")
    args.out.mkdir(parents=True, exist_ok=True)
    archive = args.out / "erofs-utils_1.8.6.orig.tar.gz"
    with urllib.request.urlopen(URL, timeout=60) as response:
        archive.write_bytes(response.read())
    if hashlib.sha256(archive.read_bytes()).hexdigest() != SHA256:
        raise ValueError("source archive differs from the Debian source-index pin")
    with tarfile.open(archive) as source:
        for member in source:
            parts = Path(member.name).parts
            if member.name.startswith("/") or ".." in parts or not parts or parts[0] != "erofs-utils-1.8.6":
                raise ValueError("source archive contains an unexpected path")
            if member.issym() or member.islnk() or member.isdev():
                raise ValueError("unexpected source archive link/device")
        source.extractall(args.out)
    root = args.out / "erofs-utils-1.8.6"
    receipt = {"schema": 1, "source_url": URL, "source_sha256": SHA256, "commands": []}
    receipt_path = args.out / "build-receipt.json"
    for index, command in enumerate((["./autogen.sh"], CONFIGURE, ["make", "-j4"])):
        started = time.monotonic()
        with (args.out / f"build-{index}.stdout").open("wb") as out:
            with (args.out / f"build-{index}.stderr").open("wb") as err:
                result = subprocess.run(command, cwd=root, stdout=out, stderr=err, timeout=180)
        receipt["commands"].append({"argv": command, "exit": result.returncode,
                                     "elapsed_seconds": time.monotonic() - started})
        receipt_path.write_text(json.dumps(receipt, indent=2) + "\n")
        if result.returncode != 0:
            raise RuntimeError(f"build command {index} failed: inspect retained logs")
    receipt["tools"] = {}
    for directory, name in (("mkfs", "mkfs.erofs"), ("fsck", "fsck.erofs"), ("dump", "dump.erofs")):
        path = root / directory / name
        receipt["tools"][name] = {"path": str(path.resolve()),
                                  "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
    receipt_path.write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps(receipt["tools"], indent=2))


if __name__ == "__main__":
    main()
