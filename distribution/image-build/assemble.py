#!/usr/bin/env python3
"""Assemble pinned headless guest roots without executing guest binaries.

Requires an explicitly hashed tar export from a prepared Debian 13 arm64
guest. It never installs host packages or mounts host directories in a guest.
Outputs normalized tar streams for mkfs.erofs --tar=f, preserving ownership.
"""

import argparse
import base64
from collections import deque
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import posixpath
import shutil
import stat
import tarfile
import time
import urllib.request
import zipfile


HERE = Path(__file__).resolve().parent
PSEUDO = {"dev", "proc", "sys", "run", "tmp", "mnt", "media"}
BOOT_MOUNTPOINTS = {
    "dev": 0o755, "proc": 0o755, "sys": 0o755, "run": 0o755,
    "tmp": 0o1777, "data": 0o755, "mnt": 0o755,
}
NODE_DATA_ROOT = "usr/share/nodejs"
NODE_EXTERNALIZED = (
    "cjs-module-lexer/lexer.js",
    "cjs-module-lexer/dist/lexer.js",
    "undici/undici-fetch.js",
    "acorn/dist/acorn.js",
    "acorn-walk/dist/walk.js",
    "minimatch/dist/cjs/index.bundle.js",
)
DROP = (
    "var/cache/apt",
    "var/lib/apt/lists",
    "var/log",
    "usr/share/man",
    "usr/share/info",
    "usr/share/lintian",
    "usr/share/locale",
    "usr/lib/locale",
    "usr/include",
    "usr/share/nodejs",
    "usr/lib/node_modules/npm",
    "usr/lib/node_modules/corepack",
    "root/.cache",
    "home/user/.cache",
    "opt/pw",
    "opt/ms-playwright",
    "opt/node_modules/playwright-core",
    "opt/node_modules/playwright",
)


def digest(path, algorithm="sha256"):
    value = hashlib.new(algorithm)
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1 << 20), b""):
            value.update(chunk)
    return value.hexdigest()


def relative(name):
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts:
        raise ValueError(f"unsafe archive member: {name!r}")
    parts = tuple(part for part in path.parts if part not in ("", "."))
    return Path(*parts) if parts else Path(".")


def remove(path):
    if path.is_symlink() or path.is_file():
        path.unlink()
    elif path.exists():
        shutil.rmtree(path)


def ensure_parent(root, rel):
    current = root
    for part in rel.parts[:-1]:
        current /= part
        if current.is_symlink():
            raise ValueError(f"archive parent is a symlink: {rel}")
        current.mkdir(exist_ok=True)


def unpack_tar(archive, root, strip=0, omit_pseudo=False,
               include_prefixes=None, exclude_prefixes=()):
    """Materialize regular files first, then links; never write through links."""
    owners = {}
    links = []
    directories = []
    with tarfile.open(archive, "r:*") as source:
        for member in source:
            original = relative(member.name)
            parts = original.parts[strip:]
            if not parts:
                continue
            rel = Path(*parts)
            name = rel.as_posix()
            if include_prefixes is not None and not any(
                    name == prefix or name.startswith(prefix + "/")
                    for prefix in include_prefixes):
                continue
            if any(name == prefix or name.startswith(prefix + "/")
                   for prefix in exclude_prefixes):
                continue
            if omit_pseudo and rel.parts[0] in PSEUDO:
                continue
            dest = root / rel
            owners[rel.as_posix()] = [member.uid, member.gid, member.mode]
            if member.issym() or member.islnk():
                links.append((rel, member))
                continue
            if not member.isdir() and not member.isfile():
                if omit_pseudo:
                    continue
                raise ValueError(f"unsupported archive member: {member.name}")
            ensure_parent(root, rel)
            if member.isdir():
                dest.mkdir(exist_ok=True)
                directories.append((dest, member.mode))
            else:
                stream = source.extractfile(member)
                if stream is None:
                    raise ValueError(f"missing member contents: {member.name}")
                with dest.open("wb") as out:
                    shutil.copyfileobj(stream, out)
                dest.chmod(member.mode & 0o777)
        for rel, member in links:
            ensure_parent(root, rel)
            dest = root / rel
            if dest.exists() or dest.is_symlink():
                raise ValueError(f"duplicate archive destination: {rel}")
            if member.issym():
                dest.symlink_to(member.linkname)
            else:
                target = relative(member.linkname)
                target = Path(*target.parts[strip:])
                if not target.parts:
                    raise ValueError(f"empty hardlink target: {rel}")
                current = root
                for part in target.parts[:-1]:
                    current /= part
                    if current.is_symlink():
                        raise ValueError(f"hardlink parent is a symlink: {target}")
                source_path = root / target
                if not source_path.is_file() or source_path.is_symlink():
                    raise ValueError(f"invalid hardlink target: {member.linkname}")
                os.link(source_path, dest)
    for dest, mode in reversed(directories):
        dest.chmod(mode & 0o777)
    return owners


def unpack_zip(archive, root, omit_gtk=False):
    links = []
    with zipfile.ZipFile(archive) as source:
        for member in source.infolist():
            rel = relative(member.filename)
            if omit_gtk and rel.parts and rel.parts[0] == "minibrowser-gtk":
                continue
            if not rel.parts:
                continue
            dest = root / rel
            ensure_parent(root, rel)
            mode = member.external_attr >> 16
            if member.is_dir():
                dest.mkdir(exist_ok=True)
            elif stat.S_ISLNK(mode):
                links.append((dest, source.read(member).decode("utf-8")))
            else:
                with source.open(member) as stream, dest.open("wb") as out:
                    shutil.copyfileobj(stream, out)
                dest.chmod((mode & 0o777) or 0o644)
    for dest, target in links:
        if dest.exists() or dest.is_symlink():
            raise ValueError(f"duplicate ZIP destination: {dest}")
        dest.symlink_to(target)


def verify_inputs(archives, pins, download):
    for name, pin in pins["archives"].items():
        path = archives / pin["filename"]
        if not path.exists() and download:
            temp = path.with_suffix(path.suffix + ".part")
            with urllib.request.urlopen(pin["url"], timeout=60) as response:
                with temp.open("wb") as out:
                    shutil.copyfileobj(response, out)
            temp.rename(path)
        if path.stat().st_size != pin["bytes"] or digest(path) != pin["sha256"]:
            raise ValueError(f"{name} differs from its public archive pin: {path}")
    core = pins["playwright_core"]
    path = archives / core["filename"]
    if not path.exists() and download:
        with urllib.request.urlopen(core["url"], timeout=60) as response:
            with path.open("wb") as out:
                shutil.copyfileobj(response, out)
    algorithm, encoded = core["integrity"].split("-", 1)
    actual = bytes.fromhex(digest(path, algorithm))
    if actual != base64.b64decode(encoded):
        raise ValueError("playwright-core differs from npm version integrity")


def prune(root):
    before = tree_bytes(root)
    for rel in DROP:
        remove(root / rel)
    for directory in (root / "usr/lib", root / "usr/lib/aarch64-linux-gnu"):
        if directory.exists():
            for pattern in ("*.a", "*.la"):
                for path in directory.glob(pattern):
                    remove(path)
    # Keep distribution licensing even though manuals/examples are discarded.
    docs = root / "usr/share/doc"
    if docs.exists():
        for directory in docs.iterdir():
            if directory.is_symlink() or not directory.is_dir():
                continue
            for path in directory.iterdir():
                if not path.name.lower().startswith(("copyright", "license", "copying")):
                    remove(path)
    # The builder's tool is not needed at runtime.
    for name in ("mkfs.erofs", "dump.erofs", "fsck.erofs", "erofsfuse"):
        for directory in ("usr/bin", "usr/sbin", "sbin"):
            remove(root / directory / name)
    for name in ("npm", "npx", "corepack"):
        remove(root / "usr/bin" / name)
    return {"bytes_before": before, "bytes_after": tree_bytes(root)}


def tree_bytes(root):
    return sum(path.stat().st_size for path in root.rglob("*")
               if path.is_file() and not path.is_symlink())


def tree_fingerprint(root):
    """Bind a retention proposal to exact bytes, links, modes and membership."""
    value = hashlib.sha256()
    for path in sorted(root.rglob("*"), key=lambda p: p.relative_to(root).as_posix()):
        rel = path.relative_to(root).as_posix()
        mode = path.lstat().st_mode
        row = {"path": rel, "mode": stat.S_IMODE(mode)}
        if path.is_symlink():
            row.update(type="link", target=os.readlink(path))
        elif path.is_file():
            row.update(type="file", sha256=digest(path))
        elif path.is_dir():
            row.update(type="directory")
        else:
            raise ValueError(f"unsupported staged file: {rel}")
        value.update((json.dumps(row, sort_keys=True, separators=(",", ":")) + "\n").encode())
    return value.hexdigest()


def resolve_guest(root, name):
    """Resolve absolute/relative guest links inside the staged guest root."""
    def normalize(parts):
        result = []
        for part in parts:
            if part in ("", "/", "."):
                continue
            if part == "..":
                if result:
                    result.pop()
            else:
                result.append(part)
        return result
    pending = deque(normalize(PurePosixPath(name).parts))
    resolved, links = [], []
    for _ in range(256):
        if not pending:
            return "/".join(resolved), links
        part = pending.popleft()
        rel = "/".join([*resolved, part])
        path = root / rel
        try:
            mode = path.lstat().st_mode
        except FileNotFoundError:
            return None, links
        if stat.S_ISLNK(mode):
            links.append(rel)
            target = os.readlink(path)
            base = [] if target.startswith("/") else resolved
            pending = deque(normalize([*base, *PurePosixPath(target).parts, *pending]))
            resolved = []
        else:
            resolved.append(part)
    raise ValueError(f"excessive guest symlink traversal: {name}")


def capture_retention_input(root, destination):
    """Keep the exact proposal input before retention and runtime additions."""
    if destination.exists() or destination.is_symlink():
        raise ValueError("retention input snapshot must be new")
    source_sha256 = tree_fingerprint(root)
    shutil.copytree(root, destination, symlinks=True)
    if tree_fingerprint(destination) != source_sha256:
        raise ValueError("retention input snapshot does not match its source")
    return {
        "directory": destination.name, "source_tree_sha256": source_sha256,
        "scope": "Before static retention and Node-data/boot/home restoration.",
    }


def apply_retention(root, folder):
    manifest = json.loads((folder / "retention-manifest.json").read_text())
    if manifest.get("source_tree_sha256") != tree_fingerprint(root):
        raise ValueError("retention proposal does not bind this exact assembled tree")
    retained = set()
    for line in (folder / "retained-paths.txt").read_text().splitlines():
        rel = relative(line).as_posix()
        if rel == ".":
            continue
        path = root / rel
        if not path.exists() and not path.is_symlink():
            raise ValueError(f"retention path is absent: {rel}")
        retained.add(rel)
        for parent in PurePosixPath(rel).parents:
            if parent.as_posix() != ".":
                retained.add(parent.as_posix())
    # A kept link must not become a new dangling link. The pseudo-filesystems
    # are supplied at boot; links into those runtime mounts are allowed.
    for rel in sorted(retained):
        path = root / rel
        if not path.is_symlink():
            continue
        target = os.readlink(path)
        joined = target if target.startswith("/") else posixpath.join("/", posixpath.dirname(rel), target)
        target_rel = posixpath.normpath(joined).lstrip("/")
        if target_rel.split("/", 1)[0] in PSEUDO:
            continue
        resolved, links = resolve_guest(root, rel)
        if not resolved or resolved not in retained or any(link not in retained for link in links):
            raise ValueError(f"retention would break guest symlink: {rel} -> {target}")
    before = tree_bytes(root)
    paths = sorted(root.rglob("*"), key=lambda p: len(p.relative_to(root).parts), reverse=True)
    removed = []
    for path in paths:
        rel = path.relative_to(root).as_posix()
        if rel not in retained:
            remove(path)
            removed.append(rel)
    return {
        "manifest_sha256": digest(folder / "retention-manifest.json"),
        "paths_sha256": digest(folder / "retained-paths.txt"),
        "source_tree_sha256": manifest["source_tree_sha256"],
        "bytes_before": before, "bytes_after": tree_bytes(root),
        "removed_entries": len(removed),
        "limits": "Static dependency pruning requires independent browser smoke qualification."
    }


def normalized_tar(root, destination, owners):
    with tarfile.open(destination, "w", format=tarfile.PAX_FORMAT) as archive:
        for path in sorted(root.rglob("*"), key=lambda p: p.relative_to(root).as_posix()):
            rel = path.relative_to(root).as_posix()
            info = archive.gettarinfo(str(path), arcname=rel)
            info.uid, info.gid, mode = owners.get(rel, [0, 0, info.mode])
            info.mode = mode
            info.uname = info.gname = ""
            info.mtime = 0
            info.pax_headers = {}
            if info.isfile():
                with path.open("rb") as stream:
                    archive.addfile(info, stream)
            else:
                archive.addfile(info)


def restore_boot_mountpoints(root, owners):
    """Keep empty mount destinations that the initramfs moves mounts into.

    Exporting a live guest omits pseudo-filesystem contents and their root
    directories. The initramfs mounts into these paths before guest services
    run, so restore directories after static retention with guest root owners.
    """
    for rel, mode in BOOT_MOUNTPOINTS.items():
        destination = root / rel
        if destination.is_symlink() or (destination.exists() and not destination.is_dir()):
            raise ValueError(f"boot mount point is not a directory: {rel}")
        destination.mkdir(exist_ok=True)
        destination.chmod(mode)
        owners[rel] = [0, 0, mode]
    return {"/" + rel: {"uid": 0, "gid": 0, "mode": mode}
            for rel, mode in BOOT_MOUNTPOINTS.items()}


def restore_guest_home(root, owners):
    """Restore only the stock session home's source-bound directory metadata."""
    passwd = root / "etc/passwd"
    accounts = [line.split(":") for line in passwd.read_text().splitlines()
                if line.startswith("user:")]
    if (len(accounts) != 1 or len(accounts[0]) != 7
            or accounts[0][2:4] != ["1000", "1000"]
            or accounts[0][5] != "/home/user"):
        raise ValueError("guest session account does not match user 1000 /home/user")
    expected = {"home": [0, 0, 0o755], "home/user": [1000, 1000, 0o700]}
    restored = []
    for rel, metadata in expected.items():
        if owners.get(rel) != metadata:
            raise ValueError(f"source export lacks expected home directory metadata: {rel}")
        destination = root / rel
        if destination.is_symlink() or (destination.exists() and not destination.is_dir()):
            raise ValueError(f"guest home path is not a directory: {rel}")
        if not destination.exists():
            destination.mkdir()
            restored.append("/" + rel)
        destination.chmod(metadata[2])
    return {
        "source": "root_export", "passwd_sha256": digest(passwd),
        "path": "/home/user", "uid": 1000, "gid": 1000, "mode": 0o700,
        "restored_directories": restored,
        "contents_restored": False,
        "limits": "Only directory metadata is restored; no user profile/configuration files are copied."
    }


def restore_node_runtime_data(archive, root, owners):
    """Retain Debian Node's externalized builtins and installed JS dependencies.

    The caller has already verified the full exported-root archive hash.
    Restoring this after ELF retention makes runtime data an explicit,
    separately recorded addition rather than an inferred DT_NEEDED dependency.
    """
    excluded = NODE_DATA_ROOT + "/corepack"
    restored = unpack_tar(archive, root, include_prefixes=(NODE_DATA_ROOT,),
                          exclude_prefixes=(excluded,))
    owners.update(restored)
    for name in NODE_EXTERNALIZED:
        rel = NODE_DATA_ROOT + "/" + name
        resolved, _ = resolve_guest(root, rel)
        if resolved is None or not (root / resolved).is_file():
            raise ValueError(f"Debian Node externalized builtin is missing: {rel}")
    for name in restored:
        if (root / name).is_symlink():
            resolved, _ = resolve_guest(root, name)
            if resolved is None:
                raise ValueError(f"restored Node data link is dangling: {name}")
    return {
        "source": "root_export",
        "root": "/" + NODE_DATA_ROOT,
        "excluded": ["/" + excluded],
        "required_externalized_builtins": list(NODE_EXTERNALIZED),
        "tree_sha256": tree_fingerprint(root / NODE_DATA_ROOT),
        "regular_file_bytes": tree_bytes(root / NODE_DATA_ROOT),
        "entries": len(restored),
        "limits": "Conservative installed runtime-data set; runtime qualification remains required."
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rootfs", type=Path, required=True)
    parser.add_argument("--rootfs-sha256", required=True)
    parser.add_argument("--archives", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--engines", nargs="+",
                        choices=("chromium", "firefox", "webkit"),
                        default=["chromium", "firefox", "webkit"])
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--with-ffmpeg", action="store_true")
    parser.add_argument("--webkit-headed", action="store_true",
                        help="retain GTK as well as headless WPE WebKit")
    parser.add_argument("--keep-roots", action="store_true")
    parser.add_argument("--retention-dir", type=Path,
                        help="exact-tree proposals in ENGINE/retention-manifest.json and retained-paths.txt")
    parser.add_argument("--keep-retention-inputs", action="store_true",
                        help="keep ENGINE-retention-input before retention/runtime restoration")
    args = parser.parse_args()
    if digest(args.rootfs) != args.rootfs_sha256:
        raise ValueError("exported rootfs differs from the caller's exact hash")
    if args.out.exists() and any(args.out.iterdir()):
        raise ValueError("output directory must be empty; no prior result is overwritten")
    args.out.mkdir(parents=True, exist_ok=True)
    args.archives.mkdir(parents=True, exist_ok=True)
    pins = json.loads((HERE / "pins.json").read_text())
    verify_inputs(args.archives, pins, args.download)
    base = args.out / "_base"
    base.mkdir()
    owners = unpack_tar(args.rootfs, base, omit_pseudo=True)
    if not (base / "usr/bin/node").exists():
        raise ValueError("root export lacks the installed guest Node runtime")
    package_status = base / "var/lib/dpkg/status"
    if package_status.exists():
        shutil.copy2(package_status, args.out / "installed-packages.txt")
    pruning = prune(base)
    manifest = {
        "schema": 1,
        "created_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "root_export": {"path": str(args.rootfs.resolve()), "sha256": args.rootfs_sha256},
        "pins": pins,
        "pruning": pruning,
        "profile": "headless",
        "limits": [
            "The prepared root contains the union of installed native dependencies.",
            "This is conservative file pruning, not a proven minimum dependency closure.",
            "Browser functionality and cold-page transfer must be measured separately.",
            "No network proxy, host folders, credential material or build tools are added."
        ],
        "engines": {}
    }
    for engine in args.engines:
        root = args.out / f"{engine}-root"
        shutil.copytree(base, root, symlinks=True)
        core_dest = root / "opt/node_modules/playwright-core"
        core_dest.mkdir(parents=True)
        core_owners = unpack_tar(args.archives / pins["playwright_core"]["filename"],
                                core_dest, strip=1)
        runtime_owners = {
            f"opt/node_modules/playwright-core/{name}": [0, 0, record[2]]
            for name, record in core_owners.items()
        }
        root.joinpath("opt/node_modules/playwright").symlink_to("playwright-core")
        pin = pins["archives"][engine]
        browser_dest = root / "opt/ms-playwright" / pin["cache_directory"]
        browser_dest.mkdir(parents=True)
        unpack_zip(args.archives / pin["filename"], browser_dest,
                   omit_gtk=engine == "webkit" and not args.webkit_headed)
        if args.with_ffmpeg:
            ffmpeg = pins["archives"]["ffmpeg"]
            destination = root / "opt/ms-playwright" / ffmpeg["cache_directory"]
            destination.mkdir(parents=True)
            unpack_zip(args.archives / ffmpeg["filename"], destination)
        browser_dest.joinpath("INSTALLATION_COMPLETE").touch()
        profile = root / "etc/profile.d/try-playwright.sh"
        profile.parent.mkdir(parents=True, exist_ok=True)
        profile.write_text("export PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright\n"
                           "export NODE_PATH=/opt/node_modules\n")
        retention_input = (
            capture_retention_input(root, args.out / f"{engine}-retention-input")
            if args.keep_retention_inputs else None
        )
        retention = (apply_retention(root, args.retention_dir / engine)
                     if args.retention_dir else None)
        engine_owners = {**owners, **runtime_owners}
        node_runtime_data = restore_node_runtime_data(args.rootfs, root, engine_owners)
        boot_mountpoints = restore_boot_mountpoints(root, engine_owners)
        guest_home = restore_guest_home(root, engine_owners)
        tar = args.out / f"{engine}.tar"
        normalized_tar(root, tar, engine_owners)
        manifest["engines"][engine] = {
            "tar": tar.name, "tar_bytes": tar.stat().st_size,
            "tar_sha256": digest(tar), "regular_file_bytes": tree_bytes(root),
            "browser_cache": pin["cache_directory"],
            "webkit_headed_retained": args.webkit_headed if engine == "webkit" else None,
            "ffmpeg_retained": args.with_ffmpeg,
            "retention": retention,
            "boot_mountpoints": boot_mountpoints,
            "node_runtime_data": node_runtime_data,
            "guest_home": guest_home
        }
        if retention_input:
            manifest["engines"][engine]["retention_input"] = retention_input
        if not args.keep_roots:
            shutil.rmtree(root)
    shutil.rmtree(base)
    (args.out / "assembly-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps(manifest["engines"], indent=2))


if __name__ == "__main__":
    main()
