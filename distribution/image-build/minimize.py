#!/usr/bin/env python3
"""Propose an engine-specific file set from a prepared, copied guest root.

This is a static DT_NEEDED instrument, not a runtime or minimum-size proof.
It executes the host's trusted readelf, never a binary from the guest root.
The input tree is read-only; output must be a new directory. Runtime-loaded
libraries, plugins and data need independent browser checks and explicit
--keep-path additions before this proposal can become a usable image.
"""

import argparse
from collections import deque
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import tarfile


PSEUDO = {"dev", "proc", "sys", "run", "tmp", "mnt", "media"}
RUNTIME_DATA = (
    "etc", "usr/lib/kw", "usr/local", "usr/share/kw",
    "opt/node_modules/playwright-core", "opt/node_modules/playwright",
    "usr/share/nodejs", "usr/share/ca-certificates", "usr/share/fontconfig",
    "usr/share/fonts/truetype/liberation",
    "usr/share/fonts/truetype/liberation2",
    "usr/share/fonts/truetype/dejavu",
    "var/cache/fontconfig", "var/lib/dbus", "usr/share/sysv-rc",
    "usr/libexec/sudo", "usr/lib/aarch64-linux-gnu/security",
    "usr/lib/init", "usr/lib/lsb", "usr/lib/startpar",
)
RUNTIME_PROGRAMS = (
    "usr/sbin/init", "sbin/init", "usr/bin/kwbox", "usr/bin/kwcmd",
    "usr/bin/kwtty", "usr/bin/sudo", "usr/bin/setsid", "usr/bin/dbus-daemon",
    "usr/bin/dbus-run-session", "usr/bin/dbus-send",
    "usr/sbin/start-stop-daemon", "usr/sbin/invoke-rc.d",
    "usr/sbin/runlevel", "usr/sbin/service",
)
LIBRARY_DIRS = (
    "usr/lib/aarch64-linux-gnu", "lib/aarch64-linux-gnu",
    "usr/lib", "lib", "usr/local/lib",
)


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1 << 20), b""):
            value.update(chunk)
    return value.hexdigest()


def relative(name):
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts:
        raise ValueError(f"expected safe guest-relative path: {name!r}")
    return "/".join(p for p in path.parts if p not in ("", "."))


def normalize(parts):
    result = []
    for part in parts:
        if part in ("", ".", "/"):
            continue
        if part == "..":
            if not result:
                raise ValueError("guest path escapes its root")
            result.pop()
        else:
            result.append(part)
    return result


def resolve_guest(root, name):
    """Resolve absolute guest links relative to root, retaining link witnesses."""
    pending = deque(normalize(PurePosixPath(name).parts))
    resolved = []
    links = []
    for _ in range(128):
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


def inventory(root):
    rows = {}
    # os.walk does not follow symlink directories. Path.rglob().stat() would
    # accidentally resolve absolute guest links against the trusted host.
    for directory, dirs, files in os.walk(root, followlinks=False):
        for name in [*dirs, *files]:
            path = Path(directory) / name
            rel = path.relative_to(root).as_posix()
            mode = path.lstat().st_mode
            if not (stat.S_ISLNK(mode) or stat.S_ISDIR(mode) or stat.S_ISREG(mode)):
                raise ValueError(f"unsupported guest-root entry: {rel}")
            rows[rel] = {"kind": "link" if stat.S_ISLNK(mode) else
                         "directory" if stat.S_ISDIR(mode) else "file",
                         "bytes": path.lstat().st_size if stat.S_ISREG(mode) else 0}
    return rows


def tree_fingerprint(root, rows=None):
    """Hash lexical entries without resolving a guest link against the host."""
    value = hashlib.sha256()
    for rel, row in sorted((rows or inventory(root)).items()):
        path = root / rel
        record = {"path": rel, "type": row["kind"],
                  "mode": stat.S_IMODE(path.lstat().st_mode)}
        if row["kind"] == "file":
            record["sha256"] = digest(path)
        elif row["kind"] == "link":
            record["target"] = os.readlink(path)
        value.update((json.dumps(record, sort_keys=True, separators=(",", ":")) +
                      "\n").encode())
    return value.hexdigest()


def is_elf(path):
    with path.open("rb") as source:
        return source.read(4) == b"\x7fELF"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--baseline-sha256", required=True)
    parser.add_argument("--engine", choices=("chromium", "firefox", "webkit"), required=True)
    parser.add_argument("--browser-root", default="opt/ms-playwright",
                        help="explicit guest-relative cache root used by the assembler")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--keep-path", action="append", default=[])
    parser.add_argument("--readelf", default="readelf")
    args = parser.parse_args()
    root = args.root.resolve()
    if not root.is_dir():
        raise ValueError("input guest root is missing")
    if digest(args.baseline) != args.baseline_sha256:
        raise ValueError("pristine baseline archive differs from its expected hash")
    if args.out.exists():
        raise ValueError("output directory must not already exist")
    args.out.mkdir(parents=True)
    rows = inventory(root)
    pin_path = Path(__file__).resolve().parent / "pins.json"
    pins = json.loads(pin_path.read_text())
    browser_cache = pins["archives"][args.engine]["cache_directory"]
    browser_root = relative(args.browser_root)
    browser_prefix = f"{browser_root}/{browser_cache}"
    if browser_prefix not in rows:
        raise ValueError("guest root lacks this engine's pinned browser cache")
    explicit_paths = {}
    for requested in args.keep_path:
        requested = relative(requested)
        target, _ = resolve_guest(root, requested)
        if target is None:
            raise ValueError(f"explicit retained path is absent: {requested}")
        explicit_paths[requested] = target
    keep = set()
    reasons = {}
    unresolved = []
    dependencies = {}
    omitted_documentation_links = {}
    todo = deque()
    processed = set()

    def retain(name, reason, inspect_elf=False):
        rel = relative(name)
        if rel not in rows:
            target, links = resolve_guest(root, rel)
            if target is None:
                return False
            keep.update(links)
            rel = target
        keep.add(rel)
        reasons.setdefault(rel, []).append(reason)
        if rows[rel]["kind"] == "link":
            target, links = resolve_guest(root, rel)
            keep.update(links)
            if target is None:
                last_link = links[-1] if links else rel
                link = os.readlink(root / last_link)
                parent = [] if link.startswith("/") else list(
                    PurePosixPath(last_link).parent.parts)
                target_parts = normalize([*parent, *PurePosixPath(link).parts])
                target_name = "/".join(target_parts)
                if any(target_name == prefix or target_name.startswith(prefix + "/")
                       for prefix in ("usr/share/man", "usr/share/info",
                                      "usr/share/doc", "usr/share/locale")):
                    for source_link in links:
                        keep.discard(source_link)
                        omitted_documentation_links[source_link] = target_name
                    return False
                if not target_parts or target_parts[0] not in PSEUDO:
                    unresolved.append({"path": rel, "reason": "missing symlink target"})
                return False
            keep.add(target)
            if inspect_elf and rows[target]["kind"] == "file":
                todo.append(target)
        elif inspect_elf and rows[rel]["kind"] == "file":
            todo.append(rel)
        return True

    with tarfile.open(args.baseline, "r:*") as archive:
        for member in archive:
            rel = relative(member.name)
            if rel and rel.split("/")[0] not in PSEUDO:
                retain(rel, "pristine Debian baseline")
    # A native plugin selected through runtime evidence needs its own ELF
    # closure, even when it lives outside the browser archive. Resolve aliases
    # inside the guest before selecting a recursively retained directory.
    explicit_prefixes = set(explicit_paths) | set(explicit_paths.values())
    for requested in explicit_paths:
        retain(requested, "explicit runtime-loaded path", inspect_elf=True)
    prefixes = [relative(p) for p in [*RUNTIME_DATA, browser_root]]
    for rel in rows:
        explicit = any(rel == prefix or rel.startswith(prefix + "/")
                       for prefix in explicit_prefixes)
        if explicit or any(rel == prefix or rel.startswith(prefix + "/")
                           for prefix in prefixes):
            retain(rel, "declared runtime/data",
                   inspect_elf=explicit or rel.startswith(browser_root + "/"))
        if rel.startswith("usr/share/doc/") and PurePosixPath(rel).name.lower().startswith(
                ("copyright", "license", "copying")):
            retain(rel, "distribution licensing")
        if rel.startswith("usr/bin/kw"):
            retain(rel, "Unkernel guest command transport", inspect_elf=True)
    for rel in RUNTIME_PROGRAMS:
        retain(rel, "declared Unkernel init/session runtime", inspect_elf=True)
    if not retain("usr/bin/node", "guest Node runtime", inspect_elf=True):
        raise ValueError("prepared guest root lacks usr/bin/node")

    while todo:
        rel = todo.popleft()
        if rel in processed:
            continue
        processed.add(rel)
        path = root / rel
        if not is_elf(path):
            continue
        result = subprocess.run([args.readelf, "-d", "-l", str(path)],
                                capture_output=True, text=True, timeout=30, check=True)
        needed = re.findall(r"\(NEEDED\).*?\[([^\]]+)\]", result.stdout)
        interpreter = re.search(r"Requesting program interpreter: ([^\]]+)\]", result.stdout)
        rpaths = re.findall(r"\((?:RUNPATH|RPATH)\).*?\[([^\]]+)\]", result.stdout)
        origin = PurePosixPath(rel).parent.as_posix()
        search = []
        for rpath in rpaths:
            for item in rpath.split(":"):
                item = item.replace("${ORIGIN}", origin).replace("$ORIGIN", origin)
                if "$" in item or not item:
                    continue
                search.append("/".join(normalize(PurePosixPath(item).parts)))
        search.extend([origin, *LIBRARY_DIRS])
        # Official Firefox and WPE wrappers explicitly select their bundled libs.
        if rel.startswith(browser_prefix + "/"):
            parts = rel.split("/")
            if "minibrowser-wpe" in parts:
                search[:0] = [browser_prefix + "/minibrowser-wpe/lib",
                              browser_prefix + "/minibrowser-wpe/sys/lib"]
            elif "firefox" in parts:
                search.insert(0, browser_prefix + "/firefox")
        dependencies[rel] = {"needed": needed, "search": search}
        if interpreter:
            if not retain(interpreter.group(1).lstrip("/"), "ELF interpreter",
                          inspect_elf=True):
                unresolved.append({"path": rel, "needed": interpreter.group(1),
                                   "reason": "missing ELF interpreter"})
        for library in needed:
            if "/" in library:
                candidate = library.lstrip("/")
                candidates = [candidate]
            else:
                candidates = [directory + "/" + library for directory in search]
            found = None
            for candidate in candidates:
                target, _ = resolve_guest(root, candidate)
                if target is not None and rows.get(target, {}).get("kind") == "file":
                    if is_elf(root / target):
                        found = candidate
                        break
            if found is None:
                unresolved.append({"path": rel, "needed": library,
                                   "reason": "no matching DT_NEEDED file"})
            else:
                retain(found, f"DT_NEEDED by {rel}", inspect_elf=True)

    # Retain every parent, including guest /lib -> /usr/lib link witnesses.
    for rel in list(keep):
        for parent in PurePosixPath(rel).parents:
            if str(parent) != ".":
                retain(parent.as_posix(), "parent directory")
    manifest = {
        "schema": 1, "engine": args.engine, "input_root": str(root),
        "pins_sha256": digest(pin_path), "browser_cache": browser_cache,
        "browser_root": browser_root,
        "explicit_keep_paths": explicit_paths,
        "baseline_sha256": args.baseline_sha256,
        "source_tree_sha256": tree_fingerprint(root, rows),
        "source_tree_algorithm": "SHA256 of sorted lexical entries, each compact sorted-key JSON plus LF; path,type,mode, and sha256 for regular files or target for links",
        "scope": "Static file-set proposal; browser execution and minimum size unproven",
        "regular_bytes_before": sum(row["bytes"] for row in rows.values()),
        "regular_bytes_retained": sum(rows[rel]["bytes"] for rel in keep if rel in rows),
        "paths_before": len(rows), "paths_retained": len(keep),
        "unresolved": unresolved,
        "omitted_dangling_documentation_links": omitted_documentation_links,
        "limitations": [
            "DT_NEEDED does not discover dlopen plugins or runtime-loaded data.",
            "Search order models declared official wrappers and standard arm64 directories; runtime loaders must verify it.",
            "The source dpkg database describes the source installation, not an independently package-managed reduced image.",
            "Pristine baseline and declared config/data are retained conservatively; this is not a globally smallest distro.",
            "Every reduced image needs cold launch, Playwright interactions, screenshot and clean shutdown checks."
        ],
        "elf_dependencies": dependencies,
        "retention_reasons": reasons,
    }
    (args.out / "retained-paths.txt").write_text("".join(rel + "\n" for rel in sorted(keep)))
    (args.out / "retention-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps({key: manifest[key] for key in
                      ("engine", "regular_bytes_before", "regular_bytes_retained",
                       "paths_before", "paths_retained", "unresolved")}, indent=2))
    if unresolved:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
