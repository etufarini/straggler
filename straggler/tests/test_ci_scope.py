"""Verify that the CI plan narrows known changes and widens uncertain ones."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


selector = Path(__file__).with_name("ci_scope.py")
desktop = "straggler/desktop/"
e2e = desktop + "tests/e2e/"
native = desktop + "src-tauri/"
linux = {"os": "ubuntu-24.04", "runtime": True, "native": True, "browser": False}
macos = {"os": "macos-15", "runtime": True, "native": True, "browser": True}
mac_browser = {**macos, "runtime": False, "native": False}
environment = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
environment.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")

with tempfile.TemporaryDirectory(prefix="straggler-ci-scope-") as directory:
    root = Path(directory)

    def run(*command, check=True):
        return subprocess.run(
            command, cwd=root, env=environment, capture_output=True, text=True, check=check, timeout=15
        )

    def git(*args):
        return run("git", *args).stdout.strip()

    def write(path, content):
        file = root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(content, encoding="utf-8")

    def commit():
        git("add", "--all")
        git("commit", "-m", "Fixture change")
        return git("rev-parse", "HEAD")

    def select(*args, check=True):
        result = run(sys.executable, "-I", str(selector), *args, check=check)
        return json.loads(result.stdout) if check else result

    def with_paths(*paths):
        git("reset", "--hard", base)
        for path in paths:
            write(path, "Changed fixture\n")
        return select("--base", base, "--head", commit())

    git("init", "--quiet")
    git("config", "user.name", "CI fixture")
    git("config", "user.email", "ci@example.invalid")
    platform_spec = e2e + "keyboard.spec.ts"
    write("README.md", "Example documentation\n")
    write(platform_spec, 'test("keyboard @platform", () => {});\n')
    write(".gitignore", "target/\n")
    base = commit()

    common = {"frontend": "none", "extra_grep": "", "desktop": []}
    assert with_paths("README.md") == common
    broad = with_paths(".gitignore")
    assert broad["frontend"] == "smoke" and broad["desktop"] == [linux, macos]
    rule = "/.local-delegation.json\n"
    write(".gitignore", "# Local delegation preferences\n" + rule + "\ntarget/\n")
    write("AGENTS.md", "Local delegation\n")
    assert select("--base", base, "--head", commit()) == common
    write(".gitignore", rule + "target/\n")
    assert select("--base", base, "--head", commit()) == common
    write("unknown.txt", "Application input\n")
    assert select("--base", base, "--head", commit()) == broad
    git("rm", "unknown.txt")
    write(".gitignore", rule + "dist/\n")
    assert select("--base", base, "--head", commit()) == broad
    assert with_paths(desktop + "src/style.css") == {
        "frontend": "smoke", "extra_grep": "", "desktop": [],
    }
    assert with_paths(desktop + "src/components/Select.tsx") == {
        "frontend": "smoke", "extra_grep": "@platform", "desktop": [mac_browser],
    }
    renderer = {"frontend": "smoke", "extra_grep": "@platform", "desktop": []}
    assert with_paths(desktop + "src/features/bots/Results.tsx") == renderer
    for path in (
        "chat/composer/commands.ts", "chat/useMessageScroll.ts", "settings/Settings.tsx",
        "projects/ProjectDetail.tsx", "server/ServerPanel.tsx", "example/macOS.ts",
    ):
        assert with_paths(desktop + "src/features/" + path) == {**renderer, "desktop": [mac_browser]}
    services = desktop + "src/services/"
    for name in (
        "fixtures", "botFixtures", "cloudFixtures", "huggingFaceFixtures",
        "projectFixtures", "webSearchFixtures",
    ):
        assert with_paths(services + name + ".ts") == renderer
    bot_fixture = services + "botFixtures.ts"
    assert with_paths(bot_fixture, desktop + "src/features/bots/Results.tsx", e2e + "bots.spec.ts") == {
        **renderer, "extra_grep": r"(^| )bots\.spec\.ts( |$)|@platform",
    }
    assert with_paths(e2e + "changed-test.spec.ts") == {
        "frontend": "smoke", "extra_grep": r"(^| )changed-test\.spec\.ts( |$)", "desktop": [],
    }
    assert with_paths(platform_spec) == {
        "frontend": "smoke", "extra_grep": r"(^| )keyboard\.spec\.ts( |$)|@platform",
        "desktop": [mac_browser],
    }
    assert with_paths(e2e + "fixtures.ts") == {
        "frontend": "full", "extra_grep": "", "desktop": [mac_browser],
    }
    assert with_paths(native + "src/web_search/rate_limit.rs") == {
        "frontend": "none", "extra_grep": "", "desktop": [{**linux, "native": False}],
    }
    assert with_paths(native + "src/platform/linux/memory.rs", "README.md") == {
        "frontend": "none", "extra_grep": "", "desktop": [linux],
    }
    assert with_paths(native + "src/platform/macos.rs") == {
        "frontend": "none", "extra_grep": "", "desktop": [{**macos, "browser": False}],
    }
    shared = {
        "frontend": "smoke", "extra_grep": "@platform", "desktop": [linux, macos],
    }
    assert with_paths(desktop + "src/services/desktop.ts") == shared
    assert with_paths(services + "unknownFixtures.ts") == shared
    assert with_paths(bot_fixture, services + "desktop.ts") == shared
    assert with_paths(bot_fixture, native + "src/preferences.rs") == shared
    assert with_paths(bot_fixture, platform_spec)["desktop"] == [mac_browser]
    assert with_paths(desktop + "package-lock.json") == shared
    assert with_paths("unknown\npath|@smoke") == shared
    assert with_paths(desktop + "tests/fixtures/server.py") == {
        "frontend": "none", "extra_grep": "", "desktop": [linux, {**macos, "browser": False}],
    }
    assert with_paths(desktop + "tests/native-smoke.mjs") == {
        "frontend": "none", "extra_grep": "",
        "desktop": [{**linux, "runtime": False}, {**macos, "runtime": False, "browser": False}],
    }
    full = {"frontend": "full", "extra_grep": "", "desktop": [linux, macos]}
    assert with_paths(".github/workflows/check.yml") == full
    assert select("--suite", "all") == full
    assert select("--suite", "native-linux")["desktop"] == [linux]
    assert select("--suite", "native-macos")["desktop"] == [macos]
    assert select("--suite", "browser") == {"frontend": "full", "extra_grep": "", "desktop": []}

    git("reset", "--hard", base)
    (root / "straggler/docs").mkdir(parents=True)
    git("mv", platform_spec, "straggler/docs/browser.md")
    moved = select("--base", base, "--head", commit())
    assert moved == {"frontend": "smoke", "extra_grep": "@platform", "desktop": [mac_browser]}

    git("reset", "--hard", base)
    write(desktop + "src/style.css", "Candidate change\n")
    head = commit()
    git("reset", "--hard", base)
    write("README.md", "New base documentation\n")
    updated_base = commit()
    git("merge", "--no-ff", "-m", "Test merge", head)
    merge = git("rev-parse", "HEAD")
    assert select("--base", updated_base, "--head", head, "--merge-commit", merge) == {
        "frontend": "smoke", "extra_grep": "", "desktop": [],
    }
    bad_merge = select("--base", base, "--head", head, "--merge-commit", merge, check=False)
    assert bad_merge.returncode != 0 and "does not match the PR base and head" in bad_merge.stderr

print("PASS: CI scope covers docs, changed specs, native boundaries and the verified merge commit")
