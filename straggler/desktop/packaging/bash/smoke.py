"""Opt-in real VM checks. Only synthetic files are sent to the guest."""
import json
import subprocess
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
            assert exchange({"files": {"a": "test\n" * 30000}, "writable": writable})["ready"]
            assert run("wc -c < a")["output"].strip() == "150000"
            assert run("id -u")["output"] == "1000\n"
            assert run("echo abc > /tmp/test; sleep 40 &")["code"] == 0
            assert run("cat /tmp/test; ! pgrep -x sleep")["output"] == "abc\n"
            assert run("pgrep -x sleep")["code"] == 1
            assert run("python3 -c 'print(1/0)'")["code"] != 0
            assert run("python3 -c 'print(4/2)'")["output"] == "2.0\n"
            assert run("echo 'int main(){return 3;}' >/tmp/t.c; gcc /tmp/t.c -o /tmp/t && /tmp/t")["code"] == 3
            assert run("yes line | head -5000")["truncated"]
            assert run("test ! -e /Users && test ! -e /home && test ! -e /run/docker.sock")["code"] == 0
            assert run("python3 -c 'import socket; print(socket.if_nameindex())'")["output"] == "[(1, 'lo')]\n"
            result = run("echo changed > a")
            if writable:
                assert result["changes"] == {"a": "changed\n"}
                assert run("rm a; ln -s /etc/passwd b")["changes"] == {"a": None}
            else:
                assert result["code"] != 0 and "changes" not in result
        finally:
            vm.kill()


if __name__ == "__main__":
    for mode in (False, True):
        check(Path(sys.argv[1]).resolve(), mode)
