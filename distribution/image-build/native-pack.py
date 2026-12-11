#!/usr/bin/env python3
"""Pack normalized guest tar streams with an explicitly hashed native tool."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import time


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1 << 20), b""):
            value.update(chunk)
    return value.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--mkfs", type=Path, required=True)
    parser.add_argument("--mkfs-sha256", required=True)
    parser.add_argument("--fsck", type=Path)
    parser.add_argument("--fsck-sha256")
    parser.add_argument("--level", type=int, default=9, choices=range(1, 23))
    parser.add_argument("--cluster-bytes", type=int, default=4096,
                        choices=(4096, 65536, 131072))
    parser.add_argument("--timeout-seconds", type=int, default=300)
    parser.add_argument("--engines", nargs="+",
                        choices=("common", "chromium", "firefox", "webkit"),
                        help="pack only these source-manifest entries, in this order")
    args = parser.parse_args()
    if args.timeout_seconds < 1 or args.timeout_seconds > 1800:
        raise ValueError("packing timeout must be 1..1800 seconds")
    if digest(args.mkfs) != args.mkfs_sha256:
        raise ValueError("native mkfs tool does not match the caller's hash")
    if args.fsck and digest(args.fsck) != args.fsck_sha256:
        raise ValueError("native fsck tool does not match the caller's hash")
    if args.out.exists() and any(args.out.iterdir()):
        raise ValueError("packing output must be empty; previous attempts are retained")
    args.out.mkdir(parents=True, exist_ok=True)
    path = args.input / "assembly-manifest.json"
    manifest = json.loads(path.read_text())
    selected = args.engines or list(manifest["engines"])
    if len(selected) != len(set(selected)) or any(name not in manifest["engines"] for name in selected):
        raise ValueError("engine selection must name distinct entries in the source manifest")
    receipt = {"schema": 1, "assembly_manifest_sha256": digest(path),
               "mkfs_sha256": args.mkfs_sha256, "fsck_sha256": args.fsck_sha256,
               "compression": f"zstd,{args.level}", "cluster_bytes": args.cluster_bytes,
               "selected_engines": selected,
               "engines": {}}
    receipt_path = args.out / "native-packing-receipt.json"
    for engine in selected:
        item = manifest["engines"][engine]
        allowed = ("common", "chromium", "firefox", "webkit") if manifest.get("profile") == "shared-base-headless" else ("chromium", "firefox", "webkit")
        if engine not in allowed or item["tar"] != engine + ".tar":
            raise ValueError("invalid engine/tar binding")
        source = args.input / item["tar"]
        if digest(source) != item["tar_sha256"] or source.stat().st_size != item["tar_bytes"]:
            raise ValueError(f"{engine}: normalized tar mismatch")
        image = args.out / f"{engine}.erofs"
        label = ("kwbrowser" if manifest.get("profile") == "shared-base-headless"
                 and engine != "common" else "kwroot")
        command = [str(args.mkfs.resolve()), "--quiet", "-L", label, "-T", "0",
                   "-U", "00000000-0000-0000-0000-000000000000",
                   "--tar=f", "-z", f"zstd,{args.level}", "-C", str(args.cluster_bytes),
                   str(image), str(source)]
        started = time.monotonic()
        row = {"argv": command, "exit": None, "timed_out": False}
        receipt["engines"][engine] = row
        receipt_path.write_text(json.dumps(receipt, indent=2) + "\n")
        with (args.out / f"{engine}.stdout").open("wb") as out:
            with (args.out / f"{engine}.stderr").open("wb") as err:
                try:
                    result = subprocess.run(command, stdout=out, stderr=err, timeout=args.timeout_seconds)
                    row["exit"] = result.returncode
                except subprocess.TimeoutExpired:
                    row["timed_out"] = True
                except OSError as error:
                    row["error"] = str(error)
        row["elapsed_seconds"] = time.monotonic() - started
        if image.exists():
            info = image.stat()
            row.update(image_apparent_bytes=info.st_size,
                       image_allocated_bytes=info.st_blocks * 512)
            # Tar mode reserves a 2 TiB sparse temporary tail, removed only by
            # successful finalization. Never scan that tail on a failed run.
            size_bound = item["tar_bytes"] + (64 << 20)
            row["finalized_size_bound"] = size_bound
            if row["exit"] == 0 and info.st_size <= size_bound:
                row.update(image_bytes=info.st_size, image_sha256=digest(image))
            elif row["exit"] == 0:
                row["finalization_error"] = "successful exit left oversized staging tail"
        if row["exit"] == 0 and not row.get("finalization_error") and args.fsck:
            with (args.out / f"{engine}.fsck.stdout").open("wb") as out:
                with (args.out / f"{engine}.fsck.stderr").open("wb") as err:
                    try:
                        result = subprocess.run([str(args.fsck.resolve()), str(image)],
                                                stdout=out, stderr=err, timeout=args.timeout_seconds)
                        row["fsck_exit"] = result.returncode
                    except subprocess.TimeoutExpired:
                        row["fsck_exit"] = None
                        row["fsck_timed_out"] = True
        receipt_path.write_text(json.dumps(receipt, indent=2) + "\n")
        if row["exit"] != 0 or row.get("finalization_error") or (args.fsck and row.get("fsck_exit") != 0):
            raise RuntimeError(f"{engine}: packing did not pass; inspect retained receipt/logs")
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
