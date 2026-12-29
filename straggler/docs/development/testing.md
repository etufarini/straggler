# Desktop tests and continuous integration

[Documentation](../guide.md) · Development · [Desktop setup](../../desktop/README.md)

[Suites](#test-suites) · [CI](#continuous-integration) · [Budgets](#ci-timing-and-runner-budgets) · [Test boundaries](#test-boundaries) · [Visual checks](#optional-visual-diagnostics) · [Screenshots](#capture-native-interface-screenshots)

Run commands from `straggler/desktop` unless a different directory is specified.

## Test suites

Run the test runner from the repository root. To install Playwright WebKit the
first time and then run the default suite:

```bash
cd straggler/desktop
npm exec -- playwright install webkit
cd ../..
bash straggler/tests/run.sh
```

The full suite builds the frontend once and reuses those assets for the native
window via the internal `test:native:prebuilt` script. Standalone `native` and
`npm run test:native` still build the frontend first.

For focused checks, append a suite name:

```bash
bash straggler/tests/run.sh frontend
bash straggler/tests/run.sh runtime
bash straggler/tests/run.sh browser
bash straggler/tests/run.sh packaging
```

| Suite | Checks | Required setup |
| --- | --- | --- |
| `all` (default) | Common, frontend, runtime, browser and native checks | Combined prerequisites below; native checks may be skipped on headless Linux |
| `common` | Runner and CI scope boundaries, Bash syntax/ShellCheck and offline archive fixtures | Bash 3.2+, Git, Python. ShellCheck is optional locally |
| `frontend` | Formatting, lint, types, production assets and unit contracts | Node/npm and `npm ci` |
| `runtime` | Rust formatting, Clippy, runtime tests and macOS sandbox boundaries | Rust with rustfmt/Clippy, Python and the host linker; no npm or native GUI libraries |
| `browser` | Shared renderer interactions with WebKit | Node/npm, `npm ci`, Playwright WebKit and its system dependencies |
| `browser-smoke` | Essential renderer interactions tagged `@smoke`, plus cases matching an optional `STRAGGLER_TEST_EXTRA_BROWSER_GREP` pattern | Same setup as `browser` |
| `browser-platform` | Keyboard, IME and focus regressions tagged `@platform` | Same setup as `browser` |
| `browser-budget` | Verify that WebKit discovers at most 30 baseline smoke cases | Node/npm and `npm ci` |
| `desktop` | Frontend, runtime and browser suites | Combined prerequisites for those three suites |
| `isolation` | Compile the native desktop with only shared and host-platform inputs | Rust, Python and the host Tauri development dependencies |
| `native` | Isolation, desktop Clippy and the actual native window | Native app setup, Python and a display or headless Linux tools |
| `packaging` | Offline archive fixtures and native resource/backend boundaries; sandbox boundaries on macOS | Rust, Python and the host linker; no model or backend download |

On Linux, Playwright may also need system dependencies. The runner does not
install system packages. The runner works with Bash 3.2, including macOS system
Bash. Windows is outside the supported native test targets.

On headless Linux, native checks use Xvfb, a private D-Bus session, and software
rendering when available. An explicitly requested `native` suite fails without
a display or those tools. The default suite reports a skipped native check.

On macOS, the runtime suite exercises the private linked-file recovery store in
temporary directories on the host filesystem. Fixtures cover real same-volume
renames, interrupted archive and journal transitions, recovery after removing a
chat, original-location conflicts, record validation and storage limits. The
cross-filesystem guard is tested with a mismatched
device identifier. See the [recovery design](decisions/macos-file-trash.md)
for the checks that require a signed sandbox and a picker grant.

### macOS Keychain diagnostic

Run this optional check from the repository root with an unlocked macOS login
Keychain:

```bash
cargo test --locked --manifest-path straggler/desktop/src-tauri/Cargo.toml \
  --no-default-features --lib live_login_keychain_round_trip -- --ignored
```

It uses the native non-Store credential functions to save a disposable entry,
look up its status, read it through a fresh handle, and remove it. The account
name is generated for each run. See the [release checks](packaging.md#verify-macos-permissions-on-a-release-candidate)
for the installed app and locked or denied access scenarios.

To exercise the same flows with an existing Chromium installation, run from the
repository root:

```bash
STRAGGLER_TEST_BROWSER=chromium bash straggler/tests/run.sh browser
```

Browser failures retain screenshots, traces and a JSON
report in `test-results/browser/`. Automatic retries are disabled. The Linux
browser job uses two workers and the macOS platform suite uses one. Set
`STRAGGLER_TEST_WORKERS=1` or `2` to choose either locally.

The Linux runtime suite exercises the launch gate and pressure policy without a
systemd user manager. On a Linux host with cgroups v2 and a systemd user manager
with PIDFD support, the following optional test verifies the kernel's actual
limit and systemd's retained OOM result using a disposable 48 MiB scope:

```bash
cargo test --locked --manifest-path straggler/desktop/src-tauri/Cargo.toml \
  --no-default-features --lib real_scope_caps_memory_before_exec_and_reports_oom \
  -- --ignored
```

The multi-selection cases in `tests/e2e/projects.spec.ts` exercise native checkbox
events, filtered selection, focus in the deletion dialog and clickable project
cards. Rust tests cover rollback, stale selections and grouped undo. Browser
tests catch event routing and overlapping hit targets that storage tests cannot
observe. A fourth case verifies that deleting projects keeps the unsent
composer draft when preflight blocked the first message. The cases run with
the changed spec and full suite, leaving the baseline smoke count unchanged.
Together they took 48 seconds (0.8 worker minutes) on one local WebKit worker
while another suite ran. The existing native window test
reuses two saved conversations for a list, group star and undo round trip.
The same fixtures exercise JSON batch reads and creation, independent chat
and project copies, and ZIP export. These local IPC calls verify command registration and serialization that
the browser fixture cannot exercise. They add no build or window launch.
The changed project spec also checks drag targets, transfer confirmation,
copy menus and tag filters. These depend on browser focus, event routing
and state updates. They add no baseline smoke cases. Four local cases take
roughly 15 seconds on one worker, about 0.25 worker minutes. No CI budget changes.

The project layout case checks column alignment with the details panel open and
closed, the narrow single-column view and expansion of clipped instructions.
These depend on WebKit layout and text measurement. It took about 1.4 seconds
on one local worker (0.02 worker minutes) with the changed spec. It adds no
baseline smoke cases or jobs.

The list selection and project file cases exercise filtered selection, keyboard
focus, checkbox ranges, confirmation, write failure and grouped undo in WebKit.
Native tests validate stale snapshots, invalid identifiers and atomic writes.
They cannot check DOM events or focus. The editor cases check missing sections,
literal replacement previews, export scope and the warning before undoing an
active copy. The recovery fixture checks cancellation and conflict feedback.
Eight cases took about nine worker seconds locally. They run with changed specs
and in the full suite, without adding baseline smoke cases or jobs.

The history cases in `compaction.spec.ts` check the Context selector, divider,
live meter, saved defaults and actual fixture requests. Unit tests alone cannot
verify that the controls and composer use the same selection after a reload.
They run with the changed spec and full suite, without a new smoke case, job
or budget change.

### Continuous integration

The `Straggler merge checks` status requires every selected suite to pass on
GitHub's test merge commit. The workflow always checks the shared fixtures and
tracked screenshots. It selects further suites from the diff with the PR base.

| Change | Additional suites |
| --- | --- |
| Documentation, documentation screenshots and the local delegation ignore rule | Shared checks only |
| Renderer, frontend tests or changed browser specs | Frontend and Linux WebKit smoke. Changed specs run in full. Renderer logic and development-only browser fixtures also run Linux `@platform` cases |
| Shared controls, platform-sensitive renderer paths or changed specs tagged `@platform` | Also run the platform cases on macOS and Linux |
| Shared Playwright setup | Frontend, full Linux WebKit and macOS platform cases |
| Isolated Rust logic or Rust tests | Runtime on Linux. Rust test changes also run the macOS runtime suite |
| Linux-only or macOS-only native modules | Runtime and native checks on the affected platform |
| Native fixtures | Both native platforms. Backend fixtures used by Rust tests also run the runtime suites |
| Shared native and IPC paths, dependencies, packaging or unclassified paths | Frontend and smoke, runtime and native on both platforms, and platform browser cases |
| CI workflow and runner changes | Full checks on both platforms |

The [scope selector](../../tests/ci_scope.py) lists the renderer paths covered by
macOS keyboard, focus and IME tests. Update that list when moving those controls.
Keep fixture exceptions limited to modules loaded only by the development server.
Other services, including the desktop IPC bridge, still trigger both native suites.
For mixed changes the checks accumulate. A fixture edit cannot suppress a native check.

The Git fixtures in `test_ci_scope.py` exercise these decisions without launching
a browser or desktop. They prevent browser fixture changes from triggering native
builds and check that mixed changes retain platform coverage. No job or smoke
case is added. The nightly and manual `all` plans still cover both platforms.

The root `.gitignore` exception covers only adding or removing
`/.local-delegation.json` alone or with its standard comment and blank line.
Other ignore edits keep broad coverage. A path filter cannot distinguish these
changes. The common Git fixture tests the diff without adding jobs or changing
the CI budget. Documentation-only PRs avoid the browser and native runners.

Preview the scope of committed changes from the repository root with
`python3 -I straggler/tests/ci_scope.py --base origin/main`. Run the listed
suites locally or use the workflow's manual `all`, `browser`, `native-linux`, or
`native-macos` selection when the change affects more than the diff identifies.
Run packaging and performance diagnostics when the affected boundary requires
them. The full check runs nightly on `main` and populates the default branch's
Rust cache. Use `all` on the release candidate itself before publication.

#### CI timing and runner budgets

CI enforces a maximum of 30 baseline smoke cases. Aim for a median of two
minutes for the baseline Playwright step and three minutes of execution for
frontend-only PRs without extra suites. For the other PR scopes, use the first
ten comparable successful runs to set the baseline for elapsed time and total
runner minutes. Compare the same scope when a change expands a suite and report
runner queues separately. Passing all required checks remains a merge condition
when a run exceeds a timing target.

When adding an end-to-end case, identify the observable failure it catches and
which assertion requires a real browser or native window. Cover data variants
and edge cases in faster tests when they can catch the same failure. Add a case
to the smoke suite only when its impact warrants checking it on every PR. If
the suite is at its limit, move a lower-priority case to the full suite. Require
an uncovered platform or integration risk and measured runner cost before
adding a job or matrix entry.

Keep shared behavior at its cheapest effective level. Composer/top-bar checks use
representative layouts and measured density boundaries instead of multiplying
viewport, feature and chat-state combinations. Functional accessibility, contrast,
reduced motion, overlay protection and focus remain automated. Decorative colors,
spacing and assets belong to explicit visual review.

The details overlay case in `design.spec.ts` measures the docked panel's top
edge before, during and after a configuration notice. Only rendered layout
reveals whether Dismiss shifts the panel. Saving and dismissing took about
one second in a local WebKit sample (0.02 worker minutes). This adds no smoke
case or browser launch and affects wait time only when that case runs.

The two cases in `preferences.spec.ts` exercise keyboard dismissal, layout
controls, search consent after a failed load and a second save failure after
dismissal. Storage tests alone cannot verify the rendered alert or which
controls remain usable. Together they took about six seconds in a local
WebKit sample (0.1 worker minutes) when selected. They add no smoke cases,
browser launches or jobs to the baseline.

## Composer contracts

The rich composer uses MIT-licensed TipTap/ProseMirror 3.34.0, pinned in the npm
lockfile. Editor behavior and serialization are separate: `features/chat/composer`
contains the editor, keyboard policy, link validation and CommonMark/GFM codec.
`tests/composer-markdown.test.ts` checks escapes, nested marks/lists, code fences
and round trips. `tests/e2e/composer-formatting.spec.ts` exercises actual editing,
undo, paste, shortcuts, focus and viewport geometry. The native smoke test fills
the field through the same plain-text paste event handled by the editor.

The codec fixtures were checked against the F001 prototype serializer dated
2026-11-16. Keep them aligned with [CommonMark 0.31.2](https://spec.commonmark.org/0.31.2/),
[GFM](https://github.github.com/gfm/), and the pinned upstream
[TipTap input-rule implementation](https://github.com/ueberdosis/tiptap/blob/v3.34.0/packages/core/src/InputRule.ts).
In particular, typing a single star means bold, whereas importing standard
Markdown parses single-star emphasis as italic. Unknown constructs remain visible
as literal text; unchanged message edits retain their original Markdown string.
No CDN, remote editor service, inference backend or model weights are used.

## Test boundaries

The composer cases compare the height of Options with Attach and Reasoning.
The cloud model case checks that stopping and starting preserves the selected
destination and issues no provider request. These checks need rendered
controls and browser events. They run in changed specs and the full suite
without adding a smoke case, job or budget.

Tests use temporary user directories, tiny generated documents, fake executables
and local HTTP/SSE fixtures. Native defaults in
`src-tauri/src/configuration/defaults.json` are shared with frontend fixtures.
Rust checks cover legacy profiles and migration, literal serialization, process
identity, cancellation, storage recovery and streaming.
A runtime test changes a linked preset between preview and activation. It checks
both JSON files because checking only the returned settings would miss a second
write that could fail after saving the model. It uses the existing desktop
fixture and adds no CI job or window launch. The initial local regression run
took about 0.25 seconds (0.004 runner minutes).

The runtime suite runs Rust tests serially to isolate native socket probes and
process fixtures. Tests of concurrent operations still run their own workers.

The desktop reads [setting definitions](../../desktop/src/domain/settingsRegistry.json)
through [the typed registry](../../desktop/src/domain/settingsRegistry.ts). The runtime checks the model
override allowlist against the registry. The selected path identifies the
record and cannot appear inside its overrides. Preserve the order of the
sampling group because preset values are positional. Flags describe launch
arguments only. Request parameters have empty flag lists.

The runtime test `desktop_registry_matches_native_launch_flags` compares the
registry with native settings and launch flags, including alternative file
flags. A UI test alone cannot detect a change to the Rust argument builder.
The check uses in-memory values in the existing runtime suite and adds no
runner job, backend process or hardware requirement.

The two-model test in `model-options.spec.ts` enables
`straggler-fixture-second-model` to exercise both GGUF selections and reload.
The browser fixture stores launch values under a scenario-specific key.
Only WebKit exercises the picker, autosave and reload together. Rust tests use
temporary directories to verify exclusive creation, legacy files, invalid
overrides and direct launch with a fake backend. The browser case took
6.3 seconds on one local worker (about 0.1 worker minutes). It runs with the
changed spec and full suite. The baseline smoke count and CI budgets stay
unchanged. This local observation does not establish a CI timing trend.

The last-launch test in `desktop.spec.ts` uses the scenario-specific
`straggler-fixture-last-launch-<scenario>` key to check opt-in launch and
the named selection across reloads. Only a browser exercises the controls
and session reset together. One local WebKit run took 3.8 seconds (0.06
worker minutes) in the affected spec, outside baseline smoke. Runtime tests
use the existing loopback fixture to verify readiness, port conflicts,
temporary chat, invalid records and preservation of newer settings across
process sessions. They require no new job, hardware or change to CI budgets.
These local observations do not establish a CI timing trend.

The Direct search case checks the accessible search limit hint before and
after key verification and service selection. This catches UI changes driven
by key presence instead of service selection. The assertions reuse the
existing flow, which took 7 seconds locally (0.12 worker minutes), without
adding a CI job or changing budgets.

The existing validation case edits the port while CPU threads are invalid.
Only the UI exercises blur, the debounce timer and the resulting listener
status together. The restart case now confirms a restart and checks that the
notice disappears. The native smoke case reads back corrected threads over IPC.
The validation and restart flows took 4.1 and 4.9 seconds locally (0.15
worker minutes combined). They replace manual save steps within the same
jobs and budgets.

Settings tests open **Model settings** directly. The first fixture model
advertises PLE, draft support and a projector. The second advertises none.
The library search case filters **Local models** and chooses external Engram,
MTP and DSpark files for the second model. It also checks SSD loading and
disabled embedded MTP. Only the rendered controls show whether discovery
incorrectly blocks the picker. This case took 8.4 seconds locally (0.14
worker minutes) in the changed spec. Direct navigation removes the extra model
selection from the other settings flows. There is no new job or baseline smoke
case. The merge wait and runner budgets stay unchanged.

The memory fixture uses a 4 GiB model with 32 blocks, eight KV heads and
128-wide keys and values. The second model omits KV dimensions. WebKit checks that the
cache estimate follows the edited context and format and disappears when
switching to a model with missing dimensions. Pure tests cover block sizes,
overflow, hybrid layers, header validation and fallback widths without a GGUF download.
These checks reuse existing jobs and keep the smoke count and budgets unchanged.

The WebKit typeahead case also places the pointer inside the list before
keyboard scrolling. A unit test cannot reproduce pointer events generated by
layout changes. It adds one hover and checks the active option in the same
case, with no new job or smoke case. Three local runs took 3.6 to 5.2 seconds
each, under 0.1 worker minutes per run.

The configuration cases in `chat-defaults.spec.ts` exercise saving and updating
from chat, switching parts, restoring the original prompt, and managing cards.
The fixture stores the library in `straggler-fixture-configurations-<scenario>`
and keeps temporary chat edits in memory. Import reads the last fixture export.
Only browser tests exercise the focus, navigation and queued edits together.
The two additional cases took about 12 seconds combined locally (0.2 worker
minutes) in the changed spec and full suite. Existing smoke cases cover the new
selector within the same baseline count.

The native window also saves a setup and checks a temporary edit and restoration
over Tauri IPC. This catches field casing and command registration errors that
the browser fixture and direct Rust calls cannot detect. It reuses the running
window before launch, adding a few local IPC round trips without an extra
process, inference request or CI job. Rust tests use temporary files to check
migration failure, validation and recovery from an unreadable library. These
checks stay within the existing budgets. Local timings are not a CI trend.

The native test copies the GUI away from the source tree and rejects Bash,
Python-helper, curl and OS utility invocations by the app. Python is permitted
only for the fake backend and the loopback Hub development fixture. The test
exercises the actual window, IPC, fatal error recovery, partial response persistence, confirmed Stop/restart and shutdown
cleanup. It also checks temporary chat disposal, one project/file persistence and membership
round trip, and a synthetic Hub download
through real IPC, native filesystem writes and SHA-256 verification; the keychain
provider is replaced by an in-memory store. WebDriver is enabled only by
`native-tests` in debug builds; production compilation rejects it.

Browser WebKit on Linux provides renderer coverage. Native macOS WebView, process
and package behavior still require a macOS runner. Offline packaging tests use
tiny Mach-O and ELF fixtures. Optional real package checks use the pinned upstream
backend without models. The package-window harness substitutes a debug GUI only
when WebDriver is needed; packaged backend libraries and resource paths stay in use.

Project requests take immutable snapshots of current instructions and selected
files. `src/domain/projectContext.ts` owns the 25% reply reserve, 75% warning and
four-characters-per-token fallback. Tests cover unknown capacity without fabricated
limits, own-prompt restoration, archive guards, atomic recovery and current-prompt
exports. Attachment checks use native extraction and generated document fixtures.

### File retrieval checks

Run the optional retrieval diagnostic from `straggler/desktop` before cleaning
native build artifacts.

```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features \
  --lib retrieval_benchmark -- --ignored --nocapture
```

The eight positive synthetic queries cover late matches, a Markdown heading, an identifier,
a filename, a numeric code, stemming, a phrase and a dotted version. The diagnostic also reports mean reciprocal rank and unmatched-query hits. Each gets 96 estimated tokens. Compare
evidence rank, total returned characters, initial index and query times on the
same machine and build profile. The token estimate uses four UTF-8 bytes per
token and groups whole excerpts by whether they contain the expected text. These measure retrieval, not model accuracy.
For peak process memory on Linux, run the printed test binary with
`/usr/bin/time -v` and the same test filter and harness options, excluding Cargo.

The optional `selection` argument on `attachment_search` and `project_search`
contains `fileIds` and `mode` (`lookup`, `compare` or `overview`). IDs only
narrow the eligible files in the requested chat or project. An empty list
selects nothing. Absence preserves the original whole-scope lookup. The file
filter runs before ranking. A change to the derived section format requires
updating the index fingerprint version. Saved citations retain their own text.

The file search fixture advertises a dedicated embedding mode. Its loopback
endpoint checks bearer authentication, device, headless mode and disabled
logging. It returns synthetic two-dimensional vectors and records batch sizes.
The runtime test checks owner filtering, warm reuse, independent shutdown
and restart without real weights. A unit test cannot validate two supervised
processes. The WebKit file search spec exercises the model selector, download
filter and independent controls. It runs with changed specs and the full suite.
No additional CI job or smoke case is required. The fixture adds one local
server launch.

The attachment browser tests cover mixed file labels, highlighted sources and
search feedback. A tight draft checks that **Summarize and send** remains
available when the preview drops optional files. Unit tests of the budget
alone miss mismatches between the React preview, compaction and sent request.
This case took 4.5 seconds on one local WebKit worker (0.075 worker minutes)
and runs with the changed spec and full suite. The native window reuses its
attachment fixture for a filtered IPC request to check argument decoding and
file selection. Neither adds a job or baseline smoke case. Runtime
tests cover ranking and Unicode boundaries without requiring a model or GPU.

## Optional visual diagnostics

Start `npm run dev` in `straggler/desktop`. Run the following commands
from the same directory in another terminal. Captures go to `test-results/design/`.

| Command | Coverage |
| --- | --- |
| `node tests/d006-review.mjs` | Empty and populated chats at 760×620 and 1200×820, compact Temporary chat, long model names and geometry in `d006/` |
| `node --experimental-strip-types tests/design-review.mjs final` | Interface and project scenarios in Chromium and WebKit |
| `node --experimental-strip-types tests/design-review.mjs r001` | Project scenarios at four window sizes in Chromium and WebKit |

The visual checks use local browser fixtures. Inspect the screenshots and
`checks.json` in the selected output directory. The project scenarios also
check horizontal overflow and whether controls are reachable.

### Capture native interface screenshots

For real first-use native screenshots, set `STRAGGLER_CAPTURE_DOCS` to a new
version directory when running the native suite, for example:

```bash
STRAGGLER_CAPTURE_DOCS=review-001 bash straggler/tests/run.sh native
```

Run that command from the repository root. It creates
`straggler/desktop/test-results/docs/review-001/` exclusively and refuses to overwrite
an existing version. It opens the real app without a configured backend or model,
captures chat and settings, then closes the window. Use the first-launch capture
for `desktop-settings.png` in the [settings reference](../reference/settings.md#model-settings).

For the root README and GitHub Pages, capture the same native chat at 2× scale
in both appearances. Use the normal native test window once the local test
backend reports Ready and before the first message. The default Dark capture
is `test-results/native-ready.png`. For Light, choose **Appearance → Light**
in the same window and wait for the palette to settle before capturing.
Review both images at 2400 × 1640 pixels and keep the README display width at
960 pixels. Identify the test backend in the caption.

Store both captures under `straggler/site/assets/` as `desktop-chat.png` (Dark)
and `desktop-chat-light.png` (Light). Keep an identical Dark copy in
`straggler/docs/screenshots/` alongside `desktop-settings.png`. The README
references the site's Light asset directly. Keep temporary captures and
historical design views under ignored test results.

---

← [Architecture and runtime behavior](architecture.md) · [Guide index](../guide.md) · [Browser and backend fixtures](fixtures.md) →
