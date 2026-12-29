"""Select the required developer suites for a Git change."""

import argparse
import json
import os
import re
import subprocess


DESKTOP = "straggler/desktop/"
NATIVE = DESKTOP + "src-tauri/"
E2E = DESKTOP + "tests/e2e/"
LINUX = "ubuntu-24.04"
MACOS = "macos-15"
NATIVE_GUI = {"linux-native", "macos-native"}
NATIVE_AND_RUNTIME = NATIVE_GUI | {"linux-runtime", "macos-runtime"}
PLATFORM_BROWSER = {"linux-platform", "macos-browser"}
SHARED_NATIVE = NATIVE_AND_RUNTIME | PLATFORM_BROWSER | {"frontend"}
FULL = SHARED_NATIVE | {"browser"}
# Only these services are behind the development-only fixture import in desktop.ts.
BROWSER_FIXTURES = {
    "src/services/fixtures.ts",
    "src/services/botFixtures.ts",
    "src/services/cloudFixtures.ts",
    "src/services/huggingFaceFixtures.ts",
    "src/services/projectFixtures.ts",
    "src/services/webSearchFixtures.ts",
}
# Shared controls and the keyboard, focus and IME paths exercised by @platform.
PLATFORM_RENDERER = (
    "src/components/",
    "src/features/chat/composer/",
    "src/features/chat/ChatPanel.tsx",
    "src/features/chat/useComposerDensity.ts",
    "src/features/chat/useMessageScroll.ts",
    "src/features/projects/",
    "src/features/server/ServerPanel.tsx",
    "src/features/settings/",
)


def git(*args):
    return subprocess.check_output(["git", *args])


def commit(ref):
    return git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").decode().strip()


def changed_paths(base, head):
    # Treat a rename as a deletion and an addition so both paths set scope.
    fields = git("diff", "--name-status", "-z", "--no-renames", base, head, "--").split(b"\0")[:-1]
    if len(fields) % 2:
        raise ValueError("Git returned an incomplete change record.")
    entries = iter(fields)
    return [(status.decode(), os.fsdecode(path)) for status, path in zip(entries, entries)]


def has_platform_test(revision, path):
    result = subprocess.run(
        ["git", "--literal-pathspecs", "grep", "-qF", "-e", "@platform", revision, "--", path],
        check=False,
    )
    if result.returncode not in (0, 1):
        result.check_returncode()
    return result.returncode == 0


def checks_for(path):
    if path in ("README.md", "AGENTS.md", DESKTOP + "README.md") or (
        path.startswith("straggler/docs/") and path.endswith(".md")
    ) or path.startswith(("straggler/docs/screenshots/", DESKTOP + "tests/fixtures/file-tools-benchmark/")):
        return set()
    if path == ".github/workflows/check.yml" or path.startswith("straggler/tests/"):
        return FULL
    if path.startswith(NATIVE):
        relative = path.removeprefix(NATIVE)
        if relative == "src/platform/linux.rs" or relative.startswith("src/platform/linux/"):
            return {"linux-runtime", "linux-native"}
        if relative in ("src/platform/macos.rs", "src/model_access/macos.rs") or relative.startswith(
            "src/platform/macos/"
        ):
            return {"macos-runtime", "macos-native"}
        # These runtime tests and modules do not exercise a native window.
        if relative.startswith("tests/") and relative.endswith(".rs"):
            return {"linux-runtime", "macos-runtime"}
        if relative == "src/web_search/rate_limit.rs":
            return {"linux-runtime"}
        if relative == "src/generation.rs":
            return {"linux-runtime", "frontend"}
        return SHARED_NATIVE
    if path == DESKTOP + "playwright.config.ts" or path.startswith(E2E):
        return {"frontend", "browser", "macos-browser"}
    if path.startswith(DESKTOP):
        relative = path.removeprefix(DESKTOP)
        if relative in ("tests/native-smoke.mjs", "tests/native-cloud.mjs", "tests/test_desktop_isolation.py"):
            return NATIVE_GUI
        if relative in ("tests/fixtures/server.py", "tests/fixtures/huggingface.py"):
            return NATIVE_AND_RUNTIME
        if re.fullmatch(r"tests/[^/]+\.test\.ts", relative):
            return {"frontend"}
        if relative.startswith("src/"):
            if relative.startswith("src/services/") and relative not in BROWSER_FIXTURES:
                return SHARED_NATIVE
            if relative.startswith("src/app/") or relative in (
                "src/main.tsx", "src/domain/types.ts", "src/domain/storageQueue.ts"
            ):
                return SHARED_NATIVE
            if relative.endswith((".ts", ".tsx", ".js")):
                if relative.startswith(PLATFORM_RENDERER) or "macos" in relative.lower():
                    return {"frontend"} | PLATFORM_BROWSER
                return {"frontend", "linux-platform"}
            if relative.endswith((".css", ".svg", ".png", ".webp")):
                return {"frontend"}
    # Keep both platforms for unclassified changes. The full browser suite is
    # reserved for changes to verification or shared Playwright inputs.
    return SHARED_NATIVE


def delegation_only(before, after):
    rule = b"/.local-delegation.json\n"
    block = b"# Local delegation preferences\n" + rule + b"\n"
    # Accept only an insertion or deletion. Moving a rule can change precedence.
    shorter, longer = sorted((before, after), key=len)
    for addition in (block, rule):
        prefix, found, suffix = longer.partition(addition)
        if found and (not prefix or prefix.endswith(b"\n")) and prefix + suffix == shorter:
            return True
    return False


def scope_for(base, head):
    checks = set()
    specs = set()
    for status, path in changed_paths(base, head):
        if status not in ("A", "M", "D"):
            checks.update(SHARED_NATIVE | checks_for(path))
            continue
        if path == ".gitignore" and status == "M" and delegation_only(
            git("show", base + ":.gitignore"), git("show", head + ":.gitignore")
        ):
            continue
        spec = re.fullmatch(re.escape(E2E) + r"([a-zA-Z0-9_-]+)\.spec\.ts", path)
        if spec:
            checks.add("frontend")
            if status != "D":
                specs.add(spec[1])
            if (status != "A" and has_platform_test(base, path)) or (
                status != "D" and has_platform_test(head, path)
            ):
                checks.update(PLATFORM_BROWSER)
        else:
            checks.update(checks_for(path))
    return checks, specs


def plan_for(checks, specs):
    frontend = "none"
    extra_grep = ""
    if "browser" in checks:
        frontend = "full"
    elif "frontend" in checks:
        frontend = "smoke"
        patterns = [f"(^| ){name}\\.spec\\.ts( |$)" for name in sorted(specs)]
        if "linux-platform" in checks:
            patterns.append("@platform")
        extra_grep = "|".join(patterns)
    desktop = []
    for platform, os_name in (("linux", LINUX), ("macos", MACOS)):
        runtime = f"{platform}-runtime" in checks
        native = f"{platform}-native" in checks
        browser = platform == "macos" and "macos-browser" in checks
        if runtime or native or browser:
            desktop.append({"os": os_name, "runtime": runtime, "native": native, "browser": browser})
    return {"frontend": frontend, "extra_grep": extra_grep, "desktop": desktop}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base")
    parser.add_argument("--head", default="HEAD")
    parser.add_argument("--merge-commit", help="Verify and inspect GitHub's PR test merge commit.")
    parser.add_argument("--suite", choices=["all", "browser", "native-linux", "native-macos"])
    args = parser.parse_args()
    if args.suite:
        if args.base or args.merge_commit:
            parser.error("--suite cannot be combined with --base or --merge-commit")
        checks = {
            "all": FULL,
            "browser": {"frontend", "browser"},
            "native-linux": {"linux-runtime", "linux-native"},
            "native-macos": {"macos-runtime", "macos-native", "macos-browser"},
        }[args.suite]
        plan = plan_for(checks, set())
    else:
        if not args.base:
            parser.error("--base is required when selecting suites by changes")
        base, head = commit(args.base), commit(args.head)
        if args.merge_commit:
            merge = commit(args.merge_commit)
            parents = git("show", "-s", "--format=%P", merge).decode().split()
            if merge != commit("HEAD") or parents != [base, head]:
                parser.error("The checked out test merge commit does not match the PR base and head.")
            head = merge
        else:
            base = git("merge-base", base, head).decode().strip()
        plan = plan_for(*scope_for(base, head))
    print(json.dumps(plan))


if __name__ == "__main__":
    main()
