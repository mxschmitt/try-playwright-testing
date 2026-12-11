#!/usr/bin/env python3
"""Build a deliberately English/Latin-scoped Chromium image in a new directory.

Never executes guest code. Source tar, removals and reused helper are pinned.
This is an experiment, not general Chromium or locale compatibility proof.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import posixpath
import subprocess
import tarfile
import time

HELPER_SHA = "218639e28e71842a9c7b8c83e14b5caf8889902072c8f2b4232fdc9e902d3965"


def sha(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def unresolved(members):
    entries = {m.name.removeprefix("./"): m for m in members}
    missing = set()
    for m in members:
        if not m.issym():
            continue
        original = current = m.name.removeprefix("./")
        for _ in range(64):
            parts = current.split("/")
            replacement = None
            for index in range(len(parts)):
                prefix = "/".join(parts[:index + 1])
                entry = entries.get(prefix)
                if entry is not None and entry.issym():
                    target = entry.linkname
                    target = target.lstrip("/") if target.startswith("/") else posixpath.join(posixpath.dirname(prefix), target)
                    replacement = posixpath.normpath(posixpath.join(target, *parts[index + 1:]))
                    break
            if replacement is None:
                if current not in entries:
                    missing.add(original)
                break
            current = replacement
        else:
            missing.add(original)
    return missing


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("tar", "mkfs", "fsck", "out"):
        p.add_argument("--" + name, type=Path, required=True)
    for name in ("mkfs-sha256", "fsck-sha256"):
        p.add_argument("--" + name, required=True)
    p.add_argument("--timeout", type=int, default=600)
    a = p.parse_args()
    if not 1 <= a.timeout <= 1800:
        raise ValueError("Bound each native command to 1..1800 seconds")
    here = Path(__file__).resolve().parent
    helper = here / "prepare-images.py"
    assert sha(helper) == HELPER_SHA, "Pinned preparation helper changed"
    spec = importlib.util.spec_from_file_location("image_helpers", helper)
    lib = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(lib)
    manifest_path = here / "minimal-image-manifest.json"
    manifest = json.loads(manifest_path.read_text())
    base_path = here / "image-trim-manifest.json"
    assert sha(base_path) == manifest["baseTrimManifestSha256"]
    base = json.loads(base_path.read_text())
    source = a.tar.resolve()
    assert source.stat().st_size == manifest["sourceTar"]["bytes"]
    assert sha(source) == manifest["sourceTar"]["sha256"]
    assert sha(a.mkfs) == a.mkfs_sha256 and sha(a.fsck) == a.fsck_sha256
    out = a.out.resolve()
    assert not out.exists(), "Preserve old results; output must be a new namespace"
    out.mkdir(parents=True)
    receipt = {"kind": manifest["kind"], "sourceTarSha256": sha(source),
               "helperSha256": sha(Path(__file__)), "reusedHelperSha256": HELPER_SHA,
               "manifestSha256": sha(manifest_path), "mkfsSha256": a.mkfs_sha256,
               "fsckSha256": a.fsck_sha256, "startedAtUnix": time.time(),
               "scopeLoss": manifest["scopeLoss"], "guestExecuted": False,
               "runtimeQualified": False, "commands": []}
    def save():
        (out / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    save()
    try:
        base_tar = out / "base-trim.tar"
        removed = lib.prepare_trim(source, base_tar, base)
        selected = set(manifest["extraPaths"])
        locale = manifest["localeSelector"]
        extra = []
        target = out / "chromium.tar"
        with tarfile.open(base_tar) as src, tarfile.open(target, "w", format=tarfile.PAX_FORMAT) as dst:
            for m in src:
                n = lib.member_name(m)
                locale_remove = (n.startswith(locale["browserPrefix"]) and locale["segment"] in n
                                 and not n.split("/")[-1].startswith(tuple(locale["keepBasenamePrefixes"])))
                if n in selected or locale_remove:
                    row = {"path": n, "uid": m.uid, "gid": m.gid, "mode": m.mode,
                           "type": "file" if m.isfile() else "link" if m.issym() else "directory"}
                    if m.isfile():
                        data = src.extractfile(m).read()
                        assert not data.startswith(b"\x7fELF"), "Additional removal is an ELF"
                        row.update(bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
                    elif m.issym():
                        row["target"] = m.linkname
                    extra.append(row)
                else:
                    dst.addfile(m, src.extractfile(m) if m.isfile() else None)
        assert len(extra) == manifest["extraRemovedEntries"]
        assert sum(r.get("bytes", 0) for r in extra) == manifest["extraRemovedRegularBytes"]
        encoded = json.dumps(extra, sort_keys=True, separators=(",", ":")).encode()
        assert hashlib.sha256(encoded).hexdigest() == manifest["extraRemovedRowsCanonicalSha256"]
        removed += extra
        (out / "removed.json").write_text(json.dumps(removed, indent=2) + "\n")
        removed_names = {r["path"] for r in removed}
        with tarfile.open(source) as src, tarfile.open(target) as dst:
            before, after = src.getmembers(), dst.getmembers()
            remaining = {m.name: m for m in after}
            for m in before:
                if lib.member_name(m) in removed_names:
                    assert m.name not in remaining
                    continue
                other = remaining.pop(m.name)
                assert all(getattr(m, k) == getattr(other, k) for k in lib.FIELDS), m.name
                if m.isfile():
                    assert src.extractfile(m).read() == dst.extractfile(other).read(), m.name
            assert not remaining
            newly_missing = sorted(unresolved(after) - unresolved(before))
            assert not newly_missing, newly_missing
            receipt.update(retainedEntries=len(after), removedEntries=len(removed),
                           removedRegularBytes=sum(r.get("bytes", 0) for r in removed),
                           retainedRegularBytes=sum(m.size for m in after if m.isfile()),
                           retainedOriginalTarMetadataAndBytesEqual=True,
                           newlyUnresolvedSymlinks=newly_missing)
        image = out / "chromium.erofs"
        commands = [[str(a.mkfs.resolve()), "--quiet", "-L", "kwroot", "-T", "0", "-U",
                     "00000000-0000-0000-0000-000000000000", "--tar=f", "-z", "zstd,9",
                     "-C", "131072", str(image), str(target)],
                    [str(a.fsck.resolve()), "--preserve-perms", "--extract=" + str(out / "root"), str(image)]]
        for index, command in enumerate(commands):
            row = {"argv": command, "exit": None}
            receipt["commands"].append(row)
            save()
            start = time.monotonic()
            try:
                with (out / f"command-{index}.stdout").open("wb") as stdout, (out / f"command-{index}.stderr").open("wb") as stderr:
                    result = subprocess.run(command, stdout=stdout, stderr=stderr, timeout=a.timeout)
                row["exit"] = result.returncode
            except subprocess.TimeoutExpired:
                row["timedOut"] = True
            finally:
                row["elapsedSeconds"] = time.monotonic() - start
                save()
            assert row["exit"] == 0, "Native failure retained in receipt"
        with tarfile.open(target) as src:
            for m in src:
                n = lib.member_name(m)
                path = out / "root" / n
                if m.isfile():
                    assert path.read_bytes() == src.extractfile(m).read(), n
                elif m.issym():
                    assert path.is_symlink() and str(path.readlink()) == m.linkname, n
                else:
                    assert path.is_dir(), n
                if not m.issym():
                    assert (path.stat().st_mode & 0o7777) == m.mode, n
        receipt.update(imageBytes=image.stat().st_size, imageSha256=sha(image),
                       inputTarSha256=sha(target), inputTarBytes=target.stat().st_size,
                       nativeFilesystemAndExtractedBytesPassed=True)
    except Exception as error:
        receipt["error"] = str(error)
        raise
    finally:
        receipt["finishedAtUnix"] = time.time()
        save()
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
