#!/usr/bin/env python3
"""Restore pinned NSS runtime and CA lookup entries without rewriting guest files."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import tarfile
import tempfile
from pathlib import Path, PurePosixPath


SHA_LENGTH = 64
MAX_RECIPE_BYTES = 128 * 1024
MAX_FILES = 64
MAX_FILE_BYTES = 16 * 1024 * 1024
MAX_TAR_BYTES = 4 * 1024 * 1024 * 1024
MAX_MEMBERS = 100_000
BLOCK = 1024 * 1024


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(BLOCK):
            value.update(chunk)
    return value.hexdigest()


def valid_sha(value: object) -> bool:
    return (
        isinstance(value, str)
        and len(value) == SHA_LENGTH
        and all(character in "0123456789abcdef" for character in value)
    )


def safe_path(value: object) -> str:
    if not isinstance(value, str) or "\\" in value or "\x00" in value:
        raise ValueError("Expected a portable relative path.")
    path = PurePosixPath(value)
    if not value or path.is_absolute() or ".." in path.parts or str(path) != value:
        raise ValueError(f"Unsafe path: {value!r}")
    if value == ".":
        raise ValueError("The archive root is not a file path.")
    return value


def read_recipe(path: Path, expected_sha256: str) -> dict:
    if (
        not valid_sha(expected_sha256)
        or path.is_symlink()
        or not path.is_file()
        or path.stat().st_size > MAX_RECIPE_BYTES
        or digest(path) != expected_sha256
    ):
        raise ValueError("Recipe pin or regular-file bound mismatch.")
    recipe = json.loads(path.read_text())
    if not isinstance(recipe, dict) or recipe.get("schema") != 1:
        raise ValueError("Unsupported NSS recipe schema.")
    for group in ("base_matches", "files"):
        rows = recipe.get(group)
        if not isinstance(rows, dict) or not 1 <= len(rows) <= MAX_FILES:
            raise ValueError(f"Invalid bounded recipe group: {group}")
        for name, row in rows.items():
            safe_path(name)
            if (
                not isinstance(row, dict)
                or type(row.get("bytes")) is not int
                or not 0 < row["bytes"] <= MAX_FILE_BYTES
                or not valid_sha(row.get("sha256"))
            ):
                raise ValueError(f"Invalid pinned recipe record: {name}")
            if group == "files" and (
                type(row.get("uid")) is not int or row["uid"] != 0
                or type(row.get("gid")) is not int or row["gid"] != 0
                or row.get("mode") not in (0o644, 0o755)
            ):
                raise ValueError(f"Unsupported added-file metadata: {name}")
    for group, fields, mode in (
        ("directories", {"uid", "gid", "mode"}, 0o755),
        ("symlinks", {"uid", "gid", "mode", "target", "target_witness"}, 0o777),
    ):
        rows = recipe.get(group, {})
        if not isinstance(rows, dict) or len(rows) > MAX_FILES:
            raise ValueError(f"Invalid bounded recipe group: {group}")
        for name, row in rows.items():
            safe_path(name)
            if (
                not isinstance(row, dict) or set(row) != fields
                or type(row.get("uid")) is not int or row["uid"] != 0
                or type(row.get("gid")) is not int or row["gid"] != 0
                or row.get("mode") != mode
            ):
                raise ValueError(f"Unsupported {group} metadata: {name}")
            if name in recipe["files"] or name in recipe["base_matches"]:
                raise ValueError(f"Overlapping recipe entry: {name}")
            if group == "symlinks":
                target = row.get("target")
                if (
                    not isinstance(target, str)
                    or not target.startswith("/")
                    or target.startswith("//")
                ):
                    raise ValueError(f"Expected a canonical absolute link target: {name}")
                safe_path(target[1:])
                witness = safe_path(row.get("target_witness"))
                if witness not in recipe["base_matches"]:
                    raise ValueError(f"Link target needs a pinned base witness: {name}")
                if name in recipe.get("directories", {}):
                    raise ValueError(f"Overlapping recipe entry: {name}")
    return recipe


def source_file(root: Path, name: str, row: dict) -> Path:
    path = root
    for part in PurePosixPath(name).parts:
        path /= part
        if path.is_symlink():
            raise ValueError(f"NSS source path contains a symlink: {name}")
    if (
        not path.is_file()
        or path.stat().st_size != row["bytes"]
        or digest(path) != row["sha256"]
    ):
        raise ValueError(f"NSS source pin mismatch: {name}")
    if "mode" in row and path.stat().st_mode & 0o7777 != row["mode"]:
        raise ValueError(f"NSS source mode mismatch: {name}")
    return path


def source_structure(root: Path, name: str, row: dict, kind: str) -> None:
    path = root
    parts = PurePosixPath(name).parts
    for index, part in enumerate(parts):
        path /= part
        if index < len(parts) - 1 and path.is_symlink():
            raise ValueError(f"Source structural parent contains a symlink: {name}")
    if kind == "directory":
        if path.is_symlink() or not path.is_dir():
            raise ValueError(f"Source directory mismatch: {name}")
    elif not path.is_symlink() or str(path.readlink()) != row["target"]:
        raise ValueError(f"Source link target mismatch: {name}")
    if path.lstat().st_mode & 0o7777 != row["mode"]:
        raise ValueError(f"Source structural mode mismatch: {name}")


def member_digest(archive: tarfile.TarFile, member: tarfile.TarInfo) -> str:
    if not member.isfile():
        raise ValueError(f"Expected an existing regular library: {member.name}")
    value = hashlib.sha256()
    stream = archive.extractfile(member)
    assert stream is not None
    with stream:
        while chunk := stream.read(BLOCK):
            value.update(chunk)
    return value.hexdigest()


def restore(
    base_tar: Path,
    expected_tar_sha256: str,
    nss_root: Path,
    recipe_path: Path,
    expected_recipe_sha256: str,
    out: Path,
) -> dict:
    if (
        base_tar.is_symlink()
        or not base_tar.is_file()
        or base_tar.stat().st_size > MAX_TAR_BYTES
        or not valid_sha(expected_tar_sha256)
        or digest(base_tar) != expected_tar_sha256
    ):
        raise ValueError("Base tar pin or regular-file bound mismatch.")
    base_tar = base_tar.resolve(strict=True)
    root = nss_root.resolve(strict=True)
    if not root.is_dir():
        raise ValueError("NSS source root must be a directory.")
    if out.is_symlink():
        raise ValueError("Output must not be a symlink.")
    out = out.resolve(strict=False)
    if out.exists() or root == out or root in out.parents or out == base_tar.parent:
        raise ValueError("Output must be a new directory outside the source inputs.")
    recipe = read_recipe(recipe_path, expected_recipe_sha256)
    for group in ("base_matches", "files"):
        for name, row in recipe[group].items():
            source_file(root, name, row)
    for group, kind in (("directories", "directory"), ("symlinks", "symlink")):
        for name, row in recipe.get(group, {}).items():
            source_structure(root, name, row, kind)
    existing = {}
    missing = {}
    existing_structure = {"directories": {}, "symlinks": {}}
    missing_structure = {"directories": {}, "symlinks": {}}
    regular_bytes = 0
    prefix_bytes = 0
    with tarfile.open(base_tar, "r:") as archive:
        members = {}
        for member in archive:
            name = safe_path(member.name)
            if name in members or len(members) >= MAX_MEMBERS:
                raise ValueError("Duplicate or oversized base tar inventory.")
            members[name] = member
            regular_bytes += member.size if member.isfile() else 0
            prefix_bytes = max(
                prefix_bytes, member.offset_data + ((member.size + 511) // 512) * 512
            )
        if not members or archive.pax_headers:
            raise ValueError("Expected a nonempty tar without global PAX overrides.")
        def require_parent_directories(name: str) -> None:
            for parent in PurePosixPath(name).parents:
                if str(parent) == ".":
                    continue
                present = members.get(str(parent))
                if (
                    present is not None and present.isdir()
                    or str(parent) in missing_structure["directories"]
                ):
                    continue
                raise ValueError(f"Missing or non-directory library parent: {parent}")

        for group, kind in (("directories", "directory"), ("symlinks", "symlink")):
            for name, row in recipe.get(group, {}).items():
                member = members.get(name)
                if member is None:
                    missing_structure[group][name] = row
                    continue
                compatible = member.isdir() if kind == "directory" else (
                    member.issym() and member.linkname == row["target"]
                )
                if not compatible or (
                    member.uid, member.gid, member.mode
                ) != (row["uid"], row["gid"], row["mode"]):
                    raise ValueError(f"Refusing to replace different existing {kind}: {name}")
                existing_structure[group][name] = row
        for group in missing_structure.values():
            for name in group:
                require_parent_directories(name)
        for name, row in recipe["base_matches"].items():
            member = members.get(name)
            if (
                member is None
                or member.size != row["bytes"]
                or member_digest(archive, member) != row["sha256"]
            ):
                raise ValueError(f"Existing base library pin mismatch: {name}")
        for name, row in recipe.get("symlinks", {}).items():
            target = row["target"][1:]
            member = members.get(target)
            witness = row["target_witness"]
            if member is None or not (member.isfile() or member.isdir()):
                raise ValueError(f"Link target is not a canonical base file/directory: {name}")
            if not (
                member.isfile() and witness == target
                or member.isdir() and PurePosixPath(target) in PurePosixPath(witness).parents
            ):
                raise ValueError(f"Link target does not contain its pinned witness: {name}")
            require_parent_directories(target)
        for name, row in recipe["files"].items():
            if name in members:
                member = members[name]
                if (
                    member.size != row["bytes"]
                    or member_digest(archive, member) != row["sha256"]
                ):
                    raise ValueError(f"Refusing to replace different existing bytes: {name}")
                existing[name] = row
            else:
                require_parent_directories(name)
                missing[name] = row
        original_members = len(members)
    with base_tar.open("rb") as source:
        source.seek(prefix_bytes)
        trailer_bytes = 0
        while chunk := source.read(BLOCK):
            if any(chunk):
                raise ValueError("Base tar has nonzero data after its member prefix.")
            trailer_bytes += len(chunk)
        if trailer_bytes < 1024 or base_tar.stat().st_size % 512:
            raise ValueError("Base tar lacks normalized terminal zero blocks.")
    out.parent.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix=f".{out.name}-", dir=out.parent))
    try:
        target = temporary / "chromium.tar"
        if not missing and not any(missing_structure.values()):
            shutil.copyfile(base_tar, target)
        else:
            with base_tar.open("rb") as source, target.open("xb") as destination:
                remaining = prefix_bytes
                while remaining:
                    chunk = source.read(min(BLOCK, remaining))
                    if not chunk:
                        raise ValueError("Base tar changed while copying.")
                    destination.write(chunk)
                    remaining -= len(chunk)
                with tarfile.open(fileobj=destination, mode="w", format=tarfile.PAX_FORMAT) as additions:
                    for name, row in sorted(
                        missing_structure["directories"].items(),
                        key=lambda entry: (len(PurePosixPath(entry[0]).parts), entry[0]),
                    ):
                        source_structure(root, name, row, "directory")
                        member = tarfile.TarInfo(name)
                        member.type = tarfile.DIRTYPE
                        member.uid, member.gid, member.mode = row["uid"], row["gid"], row["mode"]
                        member.mtime = 0
                        member.uname = member.gname = ""
                        additions.addfile(member)
                    for name, row in sorted(missing.items()):
                        path = source_file(root, name, row)
                        member = tarfile.TarInfo(name)
                        member.size = row["bytes"]
                        member.uid, member.gid, member.mode = row["uid"], row["gid"], row["mode"]
                        member.mtime = 0
                        member.uname = member.gname = ""
                        with path.open("rb") as stream:
                            additions.addfile(member, stream)
                    for name, row in sorted(missing_structure["symlinks"].items()):
                        source_structure(root, name, row, "symlink")
                        member = tarfile.TarInfo(name)
                        member.type = tarfile.SYMTYPE
                        member.linkname = row["target"]
                        member.uid, member.gid, member.mode = row["uid"], row["gid"], row["mode"]
                        member.mtime = 0
                        member.uname = member.gname = ""
                        additions.addfile(member)
        if digest(base_tar) != expected_tar_sha256:
            raise ValueError("Base tar changed during restoration.")
        with tarfile.open(target, "r:") as archive:
            for name, row in missing.items():
                member = archive.getmember(name)
                if (
                    member.size != row["bytes"]
                    or member_digest(archive, member) != row["sha256"]
                    or (member.uid, member.gid, member.mode, member.mtime)
                    != (row["uid"], row["gid"], row["mode"], 0)
                ):
                    raise ValueError(f"Appended NSS file differs from its pin: {name}")
            for group, kind in (("directories", "directory"), ("symlinks", "symlink")):
                for name, row in missing_structure[group].items():
                    member = archive.getmember(name)
                    correct_type = member.isdir() if kind == "directory" else (
                        member.issym() and member.linkname == row["target"]
                    )
                    if not correct_type or (
                        member.uid, member.gid, member.mode, member.mtime, member.size
                    ) != (row["uid"], row["gid"], row["mode"], 0, 0):
                        raise ValueError(f"Appended structural entry differs from its pin: {name}")
        manifest = {
            "schema": 1,
            "profile": "headless",
            "engines": {
                "chromium": {
                    "tar": "chromium.tar",
                    "tar_bytes": target.stat().st_size,
                    "tar_sha256": digest(target),
                    "regular_file_bytes": regular_bytes + sum(row["bytes"] for row in missing.values()),
                }
            },
            "nss_restoration": {
                "base_tar": str(base_tar),
                "base_tar_sha256": expected_tar_sha256,
                "recipe_sha256": expected_recipe_sha256,
                "helper_sha256": digest(Path(__file__)),
                "package": recipe.get("package"),
                "original_members": original_members,
                "original_member_prefix_bytes": prefix_bytes,
                "original_member_prefix_preserved_verbatim": True,
                "matching_base_libraries": recipe["base_matches"],
                "already_present": existing,
                "added": missing,
                "already_present_directories": existing_structure["directories"],
                "already_present_symlinks": existing_structure["symlinks"],
                "added_directories": missing_structure["directories"],
                "added_symlinks": missing_structure["symlinks"],
                "source_root": str(root),
                "runtime_qualification": "Not performed by this assembly helper.",
            },
        }
        (temporary / "assembly-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
        if out.exists() or out.is_symlink():
            raise ValueError("Output appeared during restoration.")
        temporary.rename(out)
        return manifest
    except BaseException:
        shutil.rmtree(temporary)
        raise


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-tar", required=True, type=Path)
    parser.add_argument("--base-tar-sha256", required=True)
    parser.add_argument("--nss-root", required=True, type=Path)
    parser.add_argument("--recipe", required=True, type=Path)
    parser.add_argument("--recipe-sha256", required=True)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    manifest = restore(
        args.base_tar, args.base_tar_sha256, args.nss_root,
        args.recipe, args.recipe_sha256, args.out,
    )
    print(json.dumps(manifest["engines"], indent=2))


if __name__ == "__main__":
    main()
