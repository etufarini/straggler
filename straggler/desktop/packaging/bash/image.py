"""Build a Linux initramfs from pinned Alpine packages without running package scripts."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import stat
import struct
import tarfile
import urllib.request
import zlib

HERE = Path(__file__).resolve().parent


def package(cache, arch, name, metadata):
    repository = metadata.get("repository", "main")
    if repository not in {"main", "community"}:
        raise ValueError("Invalid Alpine repository")
    if not re.fullmatch(r"[a-z0-9+._-]+\.apk", name):
        raise ValueError("Invalid package name")
    path = cache / name
    if not path.exists():
        url = f"https://dl-cdn.alpinelinux.org/alpine/v3.23/{repository}/{arch}/{name}"
        with urllib.request.urlopen(url, timeout=90) as response:
            data = response.read(128 << 20)
    else:
        data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != metadata["sha256"]:
        raise ValueError(f"Digest mismatch for {name}")
    if not path.exists():
        path.write_bytes(data)
    return tarfile.open(fileobj=io.BytesIO(data), mode="r:gz", ignore_zeros=True)


def archive(files, output):
    # newc with root ownership, deterministic timestamps and no host metadata.
    with gzip.GzipFile(filename=str(output), mode="wb", mtime=0, compresslevel=2) as stream:
        for index, (name, (mode, content)) in enumerate([*sorted(files.items()), ("TRAILER!!!", (0, b""))]):
            path = name.encode() + b"\0"
            fields = (index, mode, 0, 0, 1, 0, len(content), 0, 0, 0, 0, len(path), 0)
            header = b"070701" + "".join(f"{n:08x}" for n in fields).encode() + path
            stream.write(header + bytes(-len(header) % 4))
            stream.write(content + bytes(-len(content) % 4))


def build(arch, cache, out):
    cache.mkdir(parents=True, exist_ok=True)
    out.mkdir(parents=True, exist_ok=True)
    files = {}
    packages = json.loads((HERE / f"{arch}.json").read_text())
    for name, metadata in packages.items():
        with package(cache, arch, name, metadata) as apk:
            for entry in apk:
                path = entry.name
                if path == "boot/vmlinuz-virt":
                    kernel = apk.extractfile(entry).read()
                    if arch == "aarch64":
                        if kernel[4:8] != b"zimg" or kernel[24:28] != b"gzip":
                            raise ValueError("Expected gzip EFI zboot kernel")
                        offset = struct.unpack_from("<I", kernel, 8)[0]
                        kernel = zlib.decompress(kernel[offset:], 31)
                    (out / "kernel").write_bytes(kernel)
                    break
                if name.startswith("linux-virt-") or not path.startswith(("bin/", "lib/", "usr/")):
                    continue
                if ".." in PurePosixPath(path).parts:
                    raise ValueError("Unsafe package path")
                if entry.isfile():
                    files[path] = (stat.S_IFREG | entry.mode & 0o755, apk.extractfile(entry).read())
                elif entry.issym():
                    files[path] = (stat.S_IFLNK | 0o777, entry.linkname.encode())
                elif entry.islnk():
                    files[path] = files[entry.linkname]
    if not all(name in files for name in ("bin/bash", "bin/busybox", "usr/bin/python3", "usr/bin/rg")):
        raise ValueError("Missing required guest executable")
    for name in ("init", "agent.py"):
        files[name] = (stat.S_IFREG | 0o755, (HERE / name).read_bytes())
    for path in [*files, "dev/null", "proc/1", "tmp/x", "workspace/x", "sbin/x", "usr/sbin/x"]:
        for directory in PurePosixPath(path).parents:
            if str(directory) != ".":
                files.setdefault(str(directory), (stat.S_IFDIR | 0o755, b""))
    archive(files, out / "initrd.gz")
    (out / "packages.json").write_bytes((HERE / f"{arch}.json").read_bytes())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("arch", choices=["aarch64", "x86_64"])
    parser.add_argument("cache", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    build(args.arch, args.cache, args.output)
