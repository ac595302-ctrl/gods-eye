#!/usr/bin/env python3
"""Lossless content-deduplicated archive for explicit generated desktop roots.

Never installs, launches, prunes or deletes originals. Restore into a NEW path,
verify every content hash/mode/symlink and run the host signature check separately.
"""
import argparse
import base64
import ctypes
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import stat
import sys
import tarfile


def file_hash(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def xattrs(path):
    if hasattr(os, "listxattr"):
        return {key: base64.b64encode(os.getxattr(path, key, follow_symlinks=False)).decode()
                for key in os.listxattr(path, follow_symlinks=False)}
    # Apple's bundled Python omits os.*xattr. Use the documented Darwin ABI;
    # XATTR_NOFOLLOW=1 preserves link attributes rather than following targets.
    if sys.platform != "darwin":
        raise RuntimeError("Extended-attribute API unavailable")
    libc = ctypes.CDLL(None, use_errno=True)
    libc.listxattr.restype = libc.getxattr.restype = ctypes.c_ssize_t
    encoded = os.fsencode(path)
    size = libc.listxattr(encoded, None, 0, 1)
    if size < 0:
        raise OSError(ctypes.get_errno(), "listxattr")
    names = ctypes.create_string_buffer(size)
    if libc.listxattr(encoded, names, size, 1) != size:
        raise OSError(ctypes.get_errno(), "listxattr changed")
    result = {}
    for key in filter(None, names.raw.split(b"\0")):
        length = libc.getxattr(encoded, key, None, 0, 0, 1)
        if length < 0 or length > 1024 * 1024:
            raise OSError(ctypes.get_errno(), "getxattr unavailable or oversized")
        value = ctypes.create_string_buffer(length)
        if libc.getxattr(encoded, key, value, length, 0, 1) != length:
            raise OSError(ctypes.get_errno(), "getxattr changed")
        result[os.fsdecode(key)] = base64.b64encode(value.raw).decode()
    return result


def set_xattr(path, name, value):
    if hasattr(os, "setxattr"):
        os.setxattr(path, name, value, follow_symlinks=False)
    elif sys.platform == "darwin":
        libc = ctypes.CDLL(None, use_errno=True)
        if libc.setxattr(os.fsencode(path), os.fsencode(name), value, len(value), 0, 1):
            raise OSError(ctypes.get_errno(), "setxattr")
    else:
        raise RuntimeError("Extended-attribute API unavailable")


def safe_relative(name):
    path = PurePosixPath(name)
    if not name or path.is_absolute() or ".." in path.parts:
        raise ValueError("Unsafe archive path")
    return path


def inventory(root):
    if root.is_symlink() or root.resolve() != root or not root.is_dir():
        raise ValueError("Build root must be a real absolute directory")
    receipt_path = root / ".gods-eye-generated.json"
    receipt = json.loads(receipt_path.read_text())
    if receipt.get("owner") != "gods-eye-generated-desktop-v1":
        raise ValueError("Missing generated build ownership")
    entries = []
    for parent, dirs, files in os.walk(root, followlinks=False):
        for name in sorted(dirs + files):
            path = Path(parent) / name
            info = path.lstat()
            row = {"path": path.relative_to(root).as_posix(), "mode": stat.S_IMODE(info.st_mode),
                   "mtime_ns": info.st_mtime_ns, "xattrs": xattrs(path)}
            if path.is_symlink():
                target = os.readlink(path)
                if os.path.isabs(target) or not path.resolve().is_relative_to(root):
                    raise ValueError("Build symlink escapes root: " + row["path"])
                row.update(type="symlink", target=target)
            elif path.is_file():
                row.update(type="file", bytes=info.st_size, sha256=file_hash(path))
            elif path.is_dir():
                row.update(type="directory")
            else:
                raise ValueError("Unsupported build member")
            entries.append(row)
    return {"build_id": root.name, "original_root": str(root), "receipt": receipt,
            "source_commit": receipt.get("sourceCommit"),
            "source_association": "generated receipt; not inferred from timestamp" if receipt.get("sourceCommit") else "unverified",
            "entries": entries}


def pack(roots, output, manifest_path):
    if output.exists() or manifest_path.exists():
        raise FileExistsError("Archive outputs must be new")
    builds = [inventory(root) for root in roots]
    blobs = {}
    for build in builds:
        for entry in build["entries"]:
            if entry["type"] == "file":
                blobs.setdefault(entry["sha256"], Path(build["original_root"]) / entry["path"])
    with tarfile.open(output, "w:gz", compresslevel=6) as archive:
        for sha, path in sorted(blobs.items()):
            archive.add(path, arcname="blobs/" + sha, recursive=False)
    manifest = {"schema": "godseye-build-archive/1", "format": "content-addressed tar.gz",
                "builds": builds, "archive": {"name": output.name, "bytes": output.stat().st_size, "sha256": file_hash(output)},
                "unique_file_blobs": len(blobs), "logical_file_bytes": sum(e.get("bytes", 0) for b in builds for e in b["entries"]),
                "unique_file_bytes": sum(p.stat().st_size for p in blobs.values())}
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")
    for path in (output, manifest_path):
        path.chmod(0o600)
    return {key: value for key, value in manifest.items() if key != "builds"}


def restore(archive_path, manifest_path, build_id, destination):
    manifest = json.loads(manifest_path.read_text())
    if manifest.get("schema") != "godseye-build-archive/1" or file_hash(archive_path) != manifest["archive"]["sha256"]:
        raise ValueError("Archive integrity check failed")
    build = next(b for b in manifest["builds"] if b["build_id"] == build_id)
    destination.mkdir(mode=0o700, parents=True, exist_ok=False)
    needed = {}
    for row in build["entries"]:
        rel = safe_relative(row["path"])
        path = destination.joinpath(*rel.parts)
        if row["type"] == "directory":
            path.mkdir(parents=True, exist_ok=True)
        elif row["type"] == "file":
            needed.setdefault(row["sha256"], []).append((path, row))
        elif row["type"] != "symlink":
            raise ValueError("Unknown member type")
    expected = {e["sha256"] for b in manifest["builds"] for e in b["entries"] if e["type"] == "file"}
    seen = set()
    with tarfile.open(archive_path, "r|gz") as archive:
        for member in archive:
            if not member.isfile() or not member.name.startswith("blobs/"):
                raise ValueError("Unexpected archive member")
            sha = member.name.removeprefix("blobs/")
            if sha not in expected or sha in seen:
                raise ValueError("Unknown or duplicate blob")
            seen.add(sha)
            stream, h = archive.extractfile(member), hashlib.sha256()
            targets = needed.get(sha, [])
            first = None
            if targets:
                targets[0][0].parent.mkdir(parents=True, exist_ok=True)
                first = targets[0][0].open("xb")
            try:
                for block in iter(lambda: stream.read(1024 * 1024), b""):
                    h.update(block)
                    if first:
                        first.write(block)
            finally:
                if first:
                    first.close()
            if h.hexdigest() != sha:
                raise ValueError("Blob hash mismatch")
            for path, row in targets[1:]:
                path.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(targets[0][0], path)
    if seen != expected:
        raise ValueError("Archive missing blobs")
    for row in build["entries"]:
        path = destination / row["path"]
        if row["type"] == "symlink":
            target = row["target"]
            if os.path.isabs(target) or not (path.parent / target).resolve().is_relative_to(destination.resolve()):
                raise ValueError("Unsafe symlink target")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.symlink_to(target)
        else:
            path.chmod(row["mode"])
        for name, value in row["xattrs"].items():
            set_xattr(path, name, base64.b64decode(value))
    # Creating children/links changes directory mtime; restore it last.
    for row in sorted(build["entries"], key=lambda item: len(PurePosixPath(item["path"]).parts), reverse=True):
        path = destination / row["path"]
        os.utime(path, ns=(row["mtime_ns"], row["mtime_ns"]), follow_symlinks=False)
    for row in build["entries"]:
        path = destination / row["path"]
        if row["type"] == "file" and (path.stat().st_size != row["bytes"] or file_hash(path) != row["sha256"]):
            raise ValueError("Restored file differs")
        if row["type"] == "symlink" and os.readlink(path) != row["target"]:
            raise ValueError("Restored symlink differs")
        if row["type"] != "symlink" and stat.S_IMODE(path.stat().st_mode) != row["mode"]:
            raise ValueError("Restored mode differs")
        if xattrs(path) != row["xattrs"]:
            raise ValueError("Restored attributes differ")
        if path.lstat().st_mtime_ns != row["mtime_ns"]:
            raise ValueError("Restored modification time differs")
    return {"build_id": build_id, "verified_entries": len(build["entries"]), "verified_archive_blobs": len(seen), "source_commit": build["source_commit"]}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="command", required=True)
    a = sub.add_parser("pack")
    a.add_argument("--root", type=Path, action="append", required=True)
    a.add_argument("--output", type=Path, required=True)
    a.add_argument("--manifest", type=Path, required=True)
    b = sub.add_parser("restore")
    b.add_argument("--archive", type=Path, required=True)
    b.add_argument("--manifest", type=Path, required=True)
    b.add_argument("--build-id", required=True)
    b.add_argument("--destination", type=Path, required=True)
    args = p.parse_args()
    result = pack(args.root, args.output, args.manifest) if args.command == "pack" else restore(args.archive, args.manifest, args.build_id, args.destination)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
