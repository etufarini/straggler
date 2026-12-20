"""PID 1 in the disposable guest. Never run this program on the host."""
import hashlib
import json
import os
from pathlib import Path
import resource
import signal
import stat
import subprocess
import sys
import time

ROOT = Path("/workspace")
UID = 1000
LIMIT = 1024 * 1024


def digest(data):
    return hashlib.sha256(data).digest()


def install(files, writable):
    originals = {}
    for path, text in files.items():
        relative = Path(path)
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError("Invalid relative path")
        target = ROOT / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        data = text.encode()
        target.write_bytes(data)
        originals[path] = digest(data)
    if writable:
        for path in [ROOT, *ROOT.rglob("*")]:
            os.chown(path, UID, UID)
    return originals


def changes(originals):
    # All unprivileged processes have been reaped before walking the tree.
    missing = set(originals)
    result = {}
    size = 0
    for index, path in enumerate(ROOT.rglob("*")):
        if index >= 4096:
            raise ValueError("Too many workspace entries")
        name = str(path.relative_to(ROOT))
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > LIMIT:
            if name in originals:
                raise ValueError("An original file became inaccessible")
            continue
        missing.discard(name)
        data = path.read_bytes()
        if digest(data) == originals.get(name):
            continue
        try:
            if b"\0" in data:
                raise ValueError("Binary file")
            text = data.decode()
        except ValueError:
            if name in originals:
                raise
            continue
        size += len(data)
        if size > 2 * LIMIT or len(result) >= 20:
            raise ValueError("Reduce the workspace diff before review")
        result[name] = text
    if len(result) + len(missing) > 20:
        raise ValueError("Too many changed files")
    # A replaced parent must not turn its former children into deletions.
    for name in missing:
        parent = ROOT
        for part in Path(name).parts[:-1]:
            parent /= part
            try:
                mode = parent.lstat().st_mode
            except FileNotFoundError:
                break
            if not stat.S_ISDIR(mode):
                raise ValueError("An original directory became inaccessible")
    result.update(dict.fromkeys(sorted(missing)))
    return result


def restrict():
    for kind, limit in [(resource.RLIMIT_NPROC, 64), (resource.RLIMIT_NOFILE, 256),
                        (resource.RLIMIT_CPU, 30), (resource.RLIMIT_CORE, 0),
                        (resource.RLIMIT_FSIZE, 32 * LIMIT), (resource.RLIMIT_AS, 512 * LIMIT)]:
        resource.setrlimit(kind, (limit, limit))
    os.setgroups([])
    os.setgid(UID)
    os.setuid(UID)


def execute(command, index):
    output = Path(f"/logs/{index}")
    start = time.monotonic()
    with output.open("xb") as stream:
        process = subprocess.Popen(
            ["/bin/bash", "--noprofile", "--norc", "-c", command],
            cwd=ROOT, stdin=subprocess.DEVNULL, stdout=stream, stderr=subprocess.STDOUT,
            # A same-size edit and retest can share the one-second pyc timestamp.
            env={"PATH": "/usr/bin:/bin", "HOME": "/tmp", "LANG": "C.UTF-8",
                 "PYTHONDONTWRITEBYTECODE": "1"},
            preexec_fn=restrict, start_new_session=True,
        )
        try:
            code = process.wait(timeout=30)
        except subprocess.TimeoutExpired:
            code = 124
        finally:
            # PID 1 is excluded by Linux. This also reaches double-forked jobs.
            try:
                os.kill(-1, signal.SIGKILL)
            except ProcessLookupError:
                pass
            while True:
                try:
                    os.wait()
                except ChildProcessError:
                    break
    data = output.read_bytes()
    output.chmod(0o444)
    return dict(code=code, elapsed_ms=int((time.monotonic() - start) * 1000),
                output=data[-8192:].decode(errors="replace"), truncated=len(data) > 8192,
                log=str(output))


def send(value):
    print(json.dumps(value, separators=(",", ":")), flush=True)


def workspace_target(name):
    # All command processes have exited. Never follow a guest-created link
    # or replace a file omitted from the validated text view.
    path = Path(name)
    if path.is_absolute() or ".." in path.parts or not path.parts:
        raise ValueError("Invalid path")
    parent = ROOT
    for part in path.parts[:-1]:
        parent /= part
        try:
            parent.mkdir()
        except FileExistsError:
            if not stat.S_ISDIR(parent.lstat().st_mode):
                raise ValueError("Invalid parent")
        else:
            os.chown(parent, UID, UID)
    return ROOT / path


def update_file(update):
    target = workspace_target(update["path"])
    before = update["before"]
    if before is not None:
        info = target.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > LIMIT
                or target.read_bytes() != before.encode()):
            raise ValueError("Stale file")
    if update["text"] is None:
        if before is None:
            raise ValueError("Missing file")
        if update.get("destination") is None:
            target.unlink()
        else:
            destination = workspace_target(update["destination"])
            if os.path.lexists(destination):
                raise ValueError("Destination exists")
            target.rename(destination)
    else:
        data = update["text"].encode()
        if len(data) > LIMIT or b"\0" in data:
            raise ValueError("Invalid text")
        with target.open("xb" if before is None else "wb") as stream:
            stream.write(data)
        os.chown(target, UID, UID)


def temporary_text(name):
    # Command children are gone. Only an unprivileged, single-link text file
    # directly under /tmp can be considered for review.
    if not name or name.startswith(".") or "/" in name:
        return None
    target = Path("/tmp") / name
    try:
        info = target.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != UID
                or info.st_nlink != 1 or not 0 < info.st_size <= LIMIT):
            return None
        text = target.read_bytes().decode()
        return text if "\0" not in text else None
    except (OSError, ValueError):
        return None


def main():
    if os.getpid() != 1 or os.uname().sysname != "Linux":
        raise RuntimeError("Guest init only")
    send({"ready": True})
    request = json.loads(sys.stdin.readline())
    writable = request["writable"]
    originals = install(request["files"], writable)
    send({"ready": True})
    for index, line in enumerate(sys.stdin, 1):
        request = json.loads(line)
        if "recover" in request:
            send({"text": temporary_text(request["recover"]) if writable else None})
            continue
        if "update" in request:
            try:
                if not writable:
                    raise ValueError("Read only")
                update_file(request["update"])
                result = {"updated": True}
            except (ValueError, OSError):
                result = {"updated": False}
        else:
            result = execute(request["command"], index)
        if writable:
            try:
                result["changes"] = changes(originals)
            except (ValueError, OSError):
                result["review_error"] = True
        send(result)


if __name__ == "__main__":
    main()
