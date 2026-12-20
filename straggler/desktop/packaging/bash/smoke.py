"""Opt-in real VM checks. Only synthetic files are sent to the guest."""
import json
import subprocess
import signal
import sys
from pathlib import Path


def check(directory, writable):
    command = [directory / "runner", directory / "kernel", directory / "initrd.gz"]
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as vm:
        try:
            def exchange(request=None):
                if request is not None:
                    vm.stdin.write(json.dumps(request).encode() + b"\n")
                    vm.stdin.flush()
                return json.loads(vm.stdout.readline(2 << 20))

            def run(command):
                return exchange({"command": command})

            assert exchange()["ready"]
            assert exchange({"files": {"a": "test\n" * 30000, "sub/file": "original"}, "writable": writable})["ready"]
            assert run("wc -c < a")["output"].strip() == "150000"
            assert run("rg -c test a")["output"] == "30000\n"
            assert run("id -u")["output"] == "1000\n"
            assert run("echo abc > /tmp/test; sleep 40 &")["code"] == 0
            assert run("cat /tmp/test; ! pgrep -x sleep")["output"] == "abc\n"
            assert run("pgrep -x sleep")["code"] == 1
            assert exchange({"recover": "test"})["text"] == ("abc\n" if writable else None)
            assert run("ln -s /etc/passwd /tmp/link; printf '\\0' >/tmp/binary")["code"] == 0
            for name in ("../etc/passwd", "/etc/passwd", "link", "binary", ".hidden", "missing"):
                assert exchange({"recover": name})["text"] is None
            assert run("python3 -c 'print(1/0)'")["code"] != 0
            assert run("python3 -c 'print(4/2)'")["output"] == "2.0\n"
            assert run("echo 'int main(){return 3;}' >/tmp/t.c; gcc /tmp/t.c -o /tmp/t && /tmp/t")["code"] == 3
            large = run("yes line | head -5000")
            assert large["truncated"] and len(large["output"]) <= 8192
            assert run("wc -l < " + large["log"])["output"].strip() == "5000"
            assert run("ulimit -u; ulimit -n")["output"] == "64\n256\n"
            assert run('test -z "$SSH_AUTH_SOCK$AWS_ACCESS_KEY_ID" && test "$HOME" = /tmp')["code"] == 0
            assert run("test ! -w /bin/bash && test ! -r /proc/1/environ")["code"] == 0
            assert run("python3 -c 'import socket; socket.create_connection((\"127.0.0.1\", 80), 1)'")["code"] != 0
            assert run("test ! -e /Users && test ! -e /home && test ! -e /run/docker.sock")["code"] == 0
            assert run("python3 -c 'import socket; print(socket.if_nameindex())'")["output"] == "[(1, 'lo')]\n"
            def update(path, before, text):
                return exchange({"update": {"path": path, "before": before, "text": text}})

            assert not update("../outside", None, "escape")["updated"]
            assert not update("a", "stale", "bad")["updated"]
            assert update("nested/new", None, "literal $USER")["updated"] == writable
            if writable:
                assert run("cat nested/new")["output"] == "literal $USER"
                assert not update("nested/new", None, "overwrite")["updated"]
                move = {"path": "nested/new", "before": "literal $USER", "text": None}
                assert not exchange({"update": dict(move, destination="a")})["updated"]
                assert exchange({"update": dict(move, destination="moved")})["changes"] == {
                    "moved": "literal $USER"
                }
                assert update("moved", "literal $USER", None)["changes"] == {}
                assert run("ln -s /tmp link")["code"] == 0
                assert not update("link/new", None, "escape")["updated"]
                assert run("rm link")["code"] == 0
            result = run("echo changed > a")
            if writable:
                # Match timestamp and byte count so a stale Python import is observable.
                assert run("echo 'x = 1' > m.py; touch -t 202501010000 m.py; "
                           "python3 -c 'import m; print(m.x)'")["output"] == "1\n"
                assert run("echo 'x = 2' > m.py; touch -t 202501010000 m.py; "
                           "python3 -c 'import m; print(m.x)'")["output"] == "2\n"
                assert run("rm m.py")["code"] == 0
                assert run("sleep 60 & wait")["code"] == 124
                assert run("pgrep -x sleep")["code"] == 1
                assert result["changes"] == {"a": "changed\n"}
                assert run("mv sub tmpdir; ln -s /tmp sub")["review_error"]
                assert run("rm sub; mv tmpdir sub")["changes"] == {"a": "changed\n"}
                assert run("rm a; ln -s /etc/passwd b")["changes"] == {"a": None}
            else:
                assert result["code"] != 0 and "changes" not in result
        finally:
            vm.kill()


if __name__ == "__main__":
    for mode in (False, True):
        signal.alarm(90)
        check(Path(sys.argv[1]).resolve(), mode)
