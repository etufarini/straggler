"""Repackage the verified amd64 CPU DEB with pinned GPU backends."""

import argparse
import hashlib
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import ubuntu


TARGET = "x86_64-unknown-linux-gnu"


def update_metadata(root, gpu):
    control = root / "DEBIAN/control"
    metadata = control.read_text()
    files = sorted(path for path in (root / "usr").rglob("*") if path.is_file())
    size = sum((path.stat().st_size + 1023) // 1024 for path in files)
    metadata, count = re.subn(r"^Installed-Size: .+$", f"Installed-Size: {size}", metadata, flags=re.MULTILINE)
    if count != 1:
        raise ValueError("Expected one Installed-Size field")
    if gpu == "vulkan":
        metadata, count = re.subn(r"^Depends: (.+)$", r"Depends: \1, libvulkan1", metadata, flags=re.MULTILINE)
        if count != 1:
            raise ValueError("Expected one Depends field")
    else:
        # Keep CPU fallback installable without NVIDIA's optional package repository.
        metadata = metadata.rstrip() + "\nSuggests: cuda-cudart-12-8, libcublas-12-8\n"
    control.write_text(metadata)
    # Debian's internal file list uses MD5. Release assets use SHA-256.
    with (root / "DEBIAN/md5sums").open("w") as sums:
        for path in files:
            if not path.is_symlink():
                digest = hashlib.md5(path.read_bytes(), usedforsecurity=False).hexdigest()
                sums.write(f"{digest}  {path.relative_to(root)}\n")


def build(cpu, gpu, runtime):
    def field(name):
        return subprocess.check_output(["dpkg-deb", "-f", cpu, name], text=True).strip()

    version = field("Version")
    if (field("Architecture") != "amd64" or not re.fullmatch(r"\d+\.\d+\.\d+", version)
            or field("Package") != "straggler"):
        raise ValueError("Expected the Straggler amd64 release package")
    prepared = ubuntu.prepare(TARGET, gpu=gpu)
    ubuntu.patch_loaders(prepared)
    with tempfile.TemporaryDirectory(prefix="straggler-gpu-") as temporary:
        root = Path(temporary) / "package"
        subprocess.run(["dpkg-deb", "--raw-extract", cpu, root], check=True)
        backend = root / ubuntu.INSTALL_BACKEND
        shutil.rmtree(backend)
        shutil.copytree(prepared / "backend", backend)
        for name, installed in ubuntu.DOCUMENTS.items():
            shutil.copyfile(prepared / name, root / "usr/share/doc/straggler" / installed)
        update_metadata(root, gpu)
        package = cpu.with_name(f"straggler_{version}_{gpu}_amd64.deb")
        subprocess.run(["dpkg-deb", "--root-owner-group", "--build", root, package], check=True)
        original = Path(temporary) / "original"
        subprocess.run(["dpkg-deb", "--extract", cpu, original], check=True)
        ubuntu.verify_package(package, prepared, TARGET, cpu_root=original, cuda_runtime=runtime)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cpu", type=Path)
    parser.add_argument("--cuda-runtime", required=True, type=Path)
    args = parser.parse_args()
    build(args.cpu, "vulkan", None)
    build(args.cpu, "cuda-12.8", args.cuda_runtime.resolve(strict=True))
