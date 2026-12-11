#!/usr/bin/env python3
"""Reproduce one fixed Chromium image recipe; never execute guest binaries.

Accepts the separately distributed normalized tar and native erofs-utils tools.
Outputs are new immutable namespaces. Native/source checks are not guest or
performance qualification. Run --list to inspect all six recipes without I/O.
"""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess
import tarfile
import time

RECIPES = {
    "uncompressed": [],
    "zstd3-128k": ["-z", "zstd,3", "-C", "131072"],
    "zstd9-4k": ["-z", "zstd,9", "-C", "4096"],
    "lz4-128k": ["-z", "lz4", "-C", "131072"],
    "lz4-4k": ["-z", "lz4", "-C", "4096"],
    "trim-zstd9-128k": ["-z", "zstd,9", "-C", "131072"],
}
MANIFEST_SHA = "b43ffc84273040677bf02ccc1b6ca8fb0b2856bdd42760b58e91781b96ca4101"
FIELDS = ("name", "mode", "uid", "gid", "size", "mtime", "type", "linkname",
          "uname", "gname", "devmajor", "devminor")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1 << 20), b""):
            value.update(chunk)
    return value.hexdigest()


def member_name(member):
    name = member.name.removeprefix("./")
    path = PurePosixPath(name)
    require(not path.is_absolute() and ".." not in path.parts, "Unsafe tar path")
    require(member.isfile() or member.isdir() or member.issym(), "Unsupported tar member")
    return name


def prepare_trim(source, target, manifest):
    selected = {row["path"]: row for row in manifest["adminRows"]}
    removed, seen = [], set()
    with tarfile.open(source) as original, tarfile.open(target, "w", format=tarfile.PAX_FORMAT) as output:
        for member in original:
            name = member_name(member)
            registered = selected.get(name)
            package_state = any(name == prefix or name.startswith(prefix + "/")
                                for prefix in manifest["packageStatePrefixes"])
            if registered or package_state:
                row = {"path": name, "uid": member.uid, "gid": member.gid, "mode": member.mode,
                       "type": "file" if member.isfile() else "link" if member.issym() else "directory"}
                if member.isfile():
                    data = original.extractfile(member).read()
                    row.update(bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
                    require(not package_state or not data.startswith(b"\x7fELF"),
                            "Package-state selection contains ELF")
                elif member.issym():
                    row["target"] = member.linkname
                if registered:
                    require(all(row[key] == value for key, value in registered.items()),
                            "Registered removal changed: " + name)
                    seen.add(name)
                removed.append(row)
            else:
                output.addfile(member, original.extractfile(member) if member.isfile() else None)
    require(seen == set(selected), "Missing registered administrative entry")
    require(len(removed) == manifest["expectedRemovedEntries"], "Removal count changed")
    require(sum(row.get("bytes", 0) for row in removed) == manifest["expectedRemovedRegularBytes"],
            "Removal size changed")
    with tarfile.open(source) as original, tarfile.open(target) as output:
        remaining = {member.name: member for member in output}
        removed_names = {row["path"] for row in removed}
        count = regular_bytes = 0
        for member in original:
            if member_name(member) in removed_names:
                require(member.name not in remaining, "Removed entry remains")
                continue
            other = remaining.pop(member.name)
            require(all(getattr(member, key) == getattr(other, key) for key in FIELDS),
                    "Retained tar metadata changed: " + member.name)
            if member.isfile():
                require(original.extractfile(member).read() == output.extractfile(other).read(),
                        "Retained file changed: " + member.name)
                regular_bytes += member.size
            count += 1
        require(not remaining, "Unexpected added entry")
        require(count == manifest["expectedRetainedEntries"], "Retained count changed")
        require(regular_bytes == manifest["expectedRetainedRegularBytes"], "Retained size changed")
    return removed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--list", action="store_true")
    parser.add_argument("--variant", choices=RECIPES)
    parser.add_argument("--tar", type=Path)
    parser.add_argument("--mkfs", type=Path)
    parser.add_argument("--mkfs-sha256")
    parser.add_argument("--fsck", type=Path)
    parser.add_argument("--fsck-sha256")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--timeout", type=int, default=600)
    args = parser.parse_args()
    if args.list:
        print(json.dumps(RECIPES, indent=2))
        return
    require(all(getattr(args, name) is not None for name in
                ("variant", "tar", "mkfs", "mkfs_sha256", "fsck", "fsck_sha256", "out")),
            "Supply --variant, --tar, --mkfs, --mkfs-sha256, --fsck, --fsck-sha256 and --out")
    require(1 <= args.timeout <= 1800, "Timeout must be 1..1800 seconds per native command")
    manifest_path = Path(__file__).with_name("image-trim-manifest.json")
    require(digest(manifest_path) == MANIFEST_SHA, "Frozen trim manifest changed")
    manifest = json.loads(manifest_path.read_text())
    source = args.tar.resolve()
    require(source.is_file() and source.stat().st_size == manifest["sourceTar"]["bytes"],
            "Source must be the exact separately retained normalized tar")
    require(digest(source) == manifest["sourceTar"]["sha256"], "Normalized source tar changed")
    mkfs, fsck = args.mkfs.resolve(), args.fsck.resolve()
    require(digest(mkfs) == args.mkfs_sha256, "mkfs hash differs from explicit pin")
    require(digest(fsck) == args.fsck_sha256, "fsck hash differs from explicit pin")
    out = args.out.resolve()
    require(not out.exists(), "Output already exists; preserve it and choose a new namespace")
    out.mkdir(parents=True)
    receipt = {
        "kind": "fixed Chromium image preparation", "variant": args.variant,
        "sourceTarSha256": manifest["sourceTar"]["sha256"], "trimManifestSha256": MANIFEST_SHA,
        "mkfsSha256": args.mkfs_sha256, "fsckSha256": args.fsck_sha256,
        "helperSha256": digest(Path(__file__)), "guestExecuted": False,
        "runtimeQualified": False, "startedAtUnix": time.time(), "commands": [],
    }
    save = lambda: (out / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    save()
    try:
        if args.variant.startswith("trim-"):
            target = out / "chromium.tar"
            removed = prepare_trim(source, target, manifest)
            (out / "removed.json").write_text(json.dumps(removed, indent=2) + "\n")
            receipt["removedEntries"] = len(removed)
            receipt["removedRegularBytes"] = sum(row.get("bytes", 0) for row in removed)
            receipt["retainedOriginalTarMetadataAndBytesEqual"] = True
            receipt["scopeLoss"] = manifest["scopeLoss"]
            source = target
        receipt.update(inputTarSha256=digest(source), inputTarBytes=source.stat().st_size)
        image = out / "chromium.erofs"
        commands = [
            [str(mkfs), "--quiet", "-L", "kwroot", "-T", "0", "-U",
             "00000000-0000-0000-0000-000000000000", "--tar=f",
             *RECIPES[args.variant], str(image), str(source)],
            [str(fsck), "--extract", str(image)],
        ]
        for index, command in enumerate(commands):
            row = {"argv": command, "exit": None}
            receipt["commands"].append(row)
            save()
            started = time.monotonic()
            try:
                with (out / f"command-{index}.stdout").open("wb") as stdout, (out / f"command-{index}.stderr").open("wb") as stderr:
                    result = subprocess.run(command, stdout=stdout, stderr=stderr, timeout=args.timeout)
                row["exit"] = result.returncode
            except subprocess.TimeoutExpired:
                row["timedOut"] = True
            finally:
                row["elapsedSeconds"] = time.monotonic() - started
                save()
            require(row["exit"] == 0, "Native command failed; retain receipt and logs")
            if index == 0:
                require(image.stat().st_size <= source.stat().st_size + (64 << 20),
                        "Successful pack left an unfinalized sparse staging tail")
        receipt.update(imageBytes=image.stat().st_size, imageSha256=digest(image), nativeChecksPassed=True)
    except Exception as error:
        receipt["error"] = str(error)
        raise
    finally:
        receipt["finishedAtUnix"] = time.time()
        save()
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
