# Desktop development

Use this page to set up Straggler, run local checks, and maintain the test
fixtures. The [user guide](../docs/guide.md) covers app behavior and
[Architecture](../docs/architecture.md) explains code ownership and IPC.

[Setup](#setup-and-commands) · [Test suites](#test-suites) ·
[Browser fixtures](#browser-fixtures) · [Backend contracts](#upstream-fixture-contracts) ·
[Visual diagnostics](#optional-visual-diagnostics) · [Performance](#performance-diagnostics) · [Packaging](#packaging-commands)

## Setup and commands

Install Node.js 22.13+ in the 22 series, Node.js 24, or Node.js 26 or later.
Native development also needs Rust 1.92+ with rustfmt and Clippy and the
platform's [Tauri development prerequisites](https://v2.tauri.app/start/prerequisites/).
Python 3.9+ supports test fixtures and packaging. Install dependencies through
your platform tools. Straggler has no separate toolchain bootstrap.

Run these commands from the repository root:

```bash
npm --prefix straggler/desktop ci
npm --prefix straggler/desktop run desktop
```

The second command opens the native Tauri window. Source sessions have a
bundled backend only if it has been prepared. To chat with a real model,
[choose an existing external build](../docs/models-and-backends.md#select-the-backend-in-straggler)
or use a prepared backend. Opening the app and running the required checks
need no GPU, model weights, or inference service.

Run the commands in this table from `straggler/desktop`. Prefer the
[test runner](#test-suites) for complete checks; direct npm commands are useful
for a specific task.

| Command | Purpose |
| --- | --- |
| `npm run desktop` | Start Vite and the native development window |
| `npm run dev` | Serve the browser preview on 127.0.0.1:1420 |
| `npm run build` | Check TypeScript and build production frontend assets |
| `npm run clean` | Remove local Rust build artifacts from `src-tauri/target` |
| `npm run format` | Format frontend and JavaScript test/configuration files |
| `npm run format:check` | Check formatting without writing files |
| `npm run lint` | Check frontend and TypeScript tests with ESLint |
| `npm run typecheck` | Check TypeScript without building assets |
| `npm test` | Run frontend/domain unit tests |
| `npm run test:runtime` | Run Rust unit/integration tests without the desktop feature, serially by default |
| `npm run test:e2e` | Run browser flows with WebKit by default |
| `npm run test:native` | Build and exercise the actual Tauri window with a fake backend |

## Straggler Bot fixtures

Run `npm run test:e2e -- bots.spec.ts` for the WebKit editor, context gate
and result navigation checks. Development scenarios use `botFixtures.ts`
with in-memory rows and no access to the filesystem or inference. Full reruns
simulate 900 ms snapshots to exercise the 700 ms polling interval and ensure
slow progress updates reach the UI. The existing navigation case checks
the empty preview, first result and first shared tag before completion.
The dense Paper Digest case checks a multiword tag at real SVG text widths.
Only the rendered view can reveal stale graph state during polling. The test also follows a shared file
from the tag overview to the radial detail and verifies card actions. Repeated,
rare and long values check that extra details stay out of the four fixed columns. The
existing navigation case checks both the table and page widths because a
nested scrollbar can hide overflow from the page measurement. The native
preview fixture includes an empty candidate and HTML with encoded text.

The runtime suite (`src-tauri/tests/desktop/bots.rs`) exercises the native picker
grant boundary, note protection,
chat priority and scheduled recovery with isolated files. The supervised test
server in `tests/fixtures/server.py` returns a deterministic JSON response for
non-streaming JSON-object requests. Its fixed quote is intentionally absent
from some files to exercise evidence rejection. These tests do not measure
real model quality. The existing retry case uses `tag-recovery-example`
and a temporary `request.json.invalid` marker to reject the schema and then return malformed pairs.
It checks subdivision, bounded request counts and recovery without rereading
file content into the model. The pause case checks rollback. These assertions
reuse existing server launches and browser polling intervals, adding a few
loopback requests without new CI jobs or budget changes.

The Second Brain preview and run count recorded requests to catch an extra
task classification that could block a valid job. The custom task fixture
uses `comparison-example` and `ambiguous-example` to check that uncertainty
stays with the affected file and the next file runs. A parser test alone
cannot observe the request count or batch continuation. These cases use
the existing runtime suite and local test server with no additional CI jobs.
The extra fixture startup adds a small runtime cost.

The in-memory `straggler-fixture-bot-actions` case includes two overdue bots,
one future run and a result awaiting review. The sidebar, collapsed badge and
card actions must agree. A second case retries a failed file from its card.
These cases exercise focus, navigation and filter state across components,
which the status unit tests cannot verify. They run with the changed spec and
full suite without a new smoke case, job or budget change.

The existing custom-task fixture uses `request.json.bad-report` to return an
invalid source index. It checks recovery with the source directory offline,
hierarchical references and cache reuse through recorded loopback requests.
The merge fixture checks persistent dismissal across a full run. It also
advances the saved report deadline after two merges, reopens the bot with
its folder offline and checks for one synthesis request. The synthetic CSV
fixture verifies a legacy citation on line three. For multiline cells,
`request.json.bad-cell` forces an out-of-range column. Removing it exercises
schema rejection and JSON recovery on Retry. The test checks the original
field, logical coordinates, stable file IDs and unchanged neighboring rows.
Unit tests alone cannot verify server request counts, disk state or source
navigation.

The existing WebKit cases exercise navigation and reversible tag review.
These additions reuse the same jobs and server launches. They add local
fixture requests and UI interactions with no budget increase.

The synthetic repair and persistent failure cases verify one corrective
request and targeted retry without touching unrelated results. The Security
Review browser fixture includes isolated files, a skipped input and one
retryable failure. It exercises the coverage counts, keyboard access to
isolates, merge cancellation and retry controls. The Paper Digest fixture
provides 48 synthetic files to check label density, link prioritization and
scroll position when switching views. Its in-memory save event lets the
browser test inspect the filtered Markdown payload without writing to disk.
The hidden connection case checks keyboard undo, restoring from the other
endpoint and canceling or confirming a bot-wide restore after Graph becomes
unavailable. The runtime fixture reopens saved results without a model to
verify that restoring connections preserves every row.
The bot browser cases also check focus, selection across views, responsive
overflow and context confirmation in the rendered controls. They run with the
changed spec and full suite, outside the baseline smoke set. The native smoke
window also round-trips one fileless definition through three IPC calls before
launch. This catches a missing command registration or argument mismatch that
direct Rust tests and browser fixtures cannot observe. It reuses the existing
window, adds no launch or inference and introduces no job, matrix entry or
budget change.

The [bot runtime](../docs/architecture.md#straggler-bot) owns the citation and
report contracts. The citation shape test checks task fields for text and cells
without a model. The network test compares tag counts and connection order
across case variants and hidden pairs without a browser. These checks reuse
the unit suites with no added jobs or server launches. Compare merge wait and
runner minutes over ten comparable successful runs and track queue time separately.

### Bot knowledge fixtures

The knowledge case in `tests/e2e/bots.spec.ts` checks that adding and removing
references preserves the analysis folder and its schedule controls after
editing. Only a mounted editor can expose a picker replacing the wrong
selection or a missing control on reopen. The case runs in the changed spec
and full suite, outside baseline smoke. A local WebKit pass took about six
seconds (0.10 worker minutes). The existing Rust desktop suite uses the
loopback model fixture, `CountingSearch` and `MockProvider` to verify private
grants, prompt contents, original-file verification, request counts, cache
reuse and provider changes. These paths cross native persistence and IPC.
No external site, key or model is required. The cases add no job or budget
change. Local measurements do not establish a CI median or queue time.

## Build artifacts

After final native validation, close development sessions and run from the
repository root:

```bash
npm --prefix straggler/desktop run clean
```

The command removes `src-tauri/target`, including binaries and packages in
that directory, regardless of `CARGO_TARGET_DIR`. It preserves application data,
models, dependencies, test evidence, and `packaging/generated`. The next native
build recompiles dependencies. Inspect separate packaging build directories
before manual cleanup so that candidates under review remain available. CI
keeps artifacts between checks that reuse compilation results.

Native development and tests use limited debug information without incremental
compilation. Backtraces retain source locations. Inspecting variable types and
values in a debugger is more limited, and recompilation can take longer. Release
builds keep their existing profile. See the
[Cargo profile reference](https://doc.rust-lang.org/cargo/reference/profiles.html).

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
device identifier. See the [recovery design](../docs/macos-file-trash-design.md)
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
name is generated for each run. See the [release checks](../docs/packaging-and-releases.md#verify-macos-permissions-on-a-release-candidate)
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
while another suite ran. This is a local observation. CI timing and
queue comparisons require ten comparable runs. The existing native window test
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
baseline smoke cases or jobs. CI wait impact needs ten comparable runs.

The list selection and project file cases exercise filtered selection, keyboard
focus, checkbox ranges, confirmation, write failure and grouped undo in WebKit.
Native tests validate stale snapshots, invalid identifiers and atomic writes.
They cannot check DOM events or focus. The editor cases check missing sections,
literal replacement previews, export scope and the warning before undoing an
active copy. The recovery fixture checks cancellation and conflict feedback.
Eight cases took about nine worker seconds locally. They run with changed specs
and in the full suite, without adding baseline smoke cases or jobs. Compare ten
CI runs before estimating merge wait, recording queue time separately.

The history cases in `compaction.spec.ts` check the Context selector, divider,
live meter, saved defaults and actual fixture requests. Unit tests alone cannot
verify that the controls and composer use the same selection after a reload.
They run with the changed spec and full suite, without a new smoke case, job
or budget change. Compare timings and queue time over ten comparable runs
before estimating merge wait and runner minutes.

### Continuous integration

The `Straggler merge checks` status requires every selected suite to pass on
GitHub's test merge commit. The workflow always checks the shared fixtures and
tracked screenshots. It selects further suites from the diff with the PR base.

| Change | Additional suites |
| --- | --- |
| Documentation, documentation screenshots and the local delegation ignore rule | Shared checks only |
| Renderer, frontend tests or changed browser specs | Frontend and Linux WebKit smoke. Changed browser specs also run in full. Renderer logic and changed specs tagged `@platform` also run the platform cases on Linux and macOS |
| Shared Playwright setup | Frontend, full Linux WebKit and macOS platform cases |
| Isolated Rust logic or Rust tests | Runtime on Linux. Rust test changes also run the macOS runtime suite |
| Linux-only or macOS-only native modules | Runtime and native checks on the affected platform |
| Native fixtures | Both native platforms. Backend fixtures used by Rust tests also run the runtime suites |
| Shared native and IPC paths, dependencies, packaging or unclassified paths | Frontend and smoke, runtime and native on both platforms, and platform browser cases |
| CI workflow and runner changes | Full checks on both platforms |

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
without adding a smoke case, job or budget. Track queue time separately
and compare ten comparable runs before estimating CI impact.

Tests use temporary user directories, tiny generated documents, fake executables
and local HTTP/SSE fixtures. Native defaults in
`src-tauri/src/configuration/defaults.json` are shared with frontend fixtures.
Rust checks cover legacy profiles and migration, literal serialization, process
identity, cancellation, storage recovery and streaming.
A runtime test changes a linked preset between preview and activation. It checks
both JSON files because checking only the returned settings would miss a second
write that could fail after saving the model. It uses the existing desktop
fixture and adds no CI job or window launch. The initial local regression run
took about 0.25 seconds (0.004 runner minutes). CI timing and queue comparisons
require ten comparable successful runs.
The runtime suite runs Rust tests serially to isolate native socket probes and
process fixtures. Tests of concurrent operations still run their own workers.

The desktop reads [setting definitions](src/domain/settingsRegistry.json)
through [the typed registry](src/domain/settingsRegistry.ts). The runtime checks the model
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
case. The merge wait and runner budgets stay unchanged. CI timing trends require
ten comparable runs with queue time measured separately.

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
server launch. Compare ten comparable runs and queue times separately before
estimating merge wait or runner-minute changes.

The attachment browser tests cover mixed file labels, highlighted sources and
search feedback. A tight draft checks that **Summarize and send** remains
available when the preview drops optional files. Unit tests of the budget
alone miss mismatches between the React preview, compaction and sent request.
This case took 4.5 seconds on one local WebKit worker (0.075 worker minutes)
and runs with the changed spec and full suite. The native window reuses its
attachment fixture for a filtered IPC request to check argument decoding and
file selection. Neither adds a job or baseline smoke case. Runtime
tests cover ranking and Unicode boundaries without requiring a model or GPU.
CI wait and runner-minute comparisons require ten comparable runs, with queue
time tracked separately.

## Browser fixtures

For browser-only UI work, start Vite with `npm --prefix straggler/desktop run dev`.
With Vite running, open a URL such as
`http://127.0.0.1:1420/?scenario=empty`. Every scenario is labelled as a simulation;
fixture services are excluded from production transport. A plain preview
without a scenario reports that native services are unavailable.

| Area | Scenario values |
| --- | --- |
| Setup and devices | `normal`, `empty`, `cpu`, `multiple`, `unknown-memory`, `occupied` |
| Storage and backend errors | `save-error`, `history-error`, `model-error`, `backend-error` |
| Generation and recovery | `interrupted`, `cancel`, `oom`, `oom-startup`, `oom-and-save-error`, `compute-error`, `linux-memory-protection` |
| Web search | `web-normal`, `web-no-key`, `web-low`, `web-usage-limited`, `web-exhausted`, `web-offline`, `web-invalid`, `web-no-tools`, `web-direct`, `web-direct-error`, `web-direct-blocked`, `web-direct-engines` |
| Chat file tools | `file-tools`, `file-recovery`, `cloud-deepseek-tools` |
| Cloud chat | `cloud-ready`, `cloud-unknown`, `cloud-error`, `cloud-cancel` |
| Reasoning and context | `no-metrics`, `no-reasoning`, `effort-levels`, `cloud-always-on`, `cloud-mistral-off-only`, `context-high`, `context-full`, `burst-stream`, `reasoning-stream` |

After launch, `linux-memory-protection` shows a simulated 3,072 MiB kernel limit
and active pressure monitoring. Set `straggler-fixture-linux-memory-oom` to
`true` in browser local storage before launching to show the recovery notice
for a confirmed kernel limit failure.

The `effort-levels` case in `design.spec.ts` checks that changing effort
needs no restart and that saving or clearing the model's reasoning budget
updates the restart control. This depends on field blur, saved model overrides
and the rendered server status. These interactions reuse the same page
and server launch and add no baseline smoke cases. A focused WebKit run
of the whole case took about 12 seconds (0.2 worker minutes) during a local
Rust build. CI wait and runner deltas require ten comparable runs.

The `reasoning-stream` fixture can be stepped by setting
`straggler-fixture-reasoning-step` in browser local storage to `0` before sending.
Advance it from `1` through `4` to append reasoning, start the answer, append
answer text, and stream the final block before finishing. With the key absent,
the fixture advances on its own.

Model picker tests can hold the initial cloud status by setting
`straggler-fixture-defer-cloud-status` before loading the page. Remove the key
and dispatch `straggler-fixture-cloud-status-ready` on `window` to release it.

## Upstream fixture contracts

The backend pin is `packaging/llama-runtime.json`. Review these contracts when
changing the pin or fake server; keep fixtures aligned with native services:

- [HTTP errors, tokenization and chat API](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/tools/server/README.md)
- [Template capabilities](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/common/jinja/caps.cpp)
- [Stream serialization](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/tools/server/server-task.cpp)
- [Context limits and request rejection](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/tools/server/server-context.cpp)
- [Fatal Metal diagnostic](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/ggml/src/ggml-metal/ggml-metal-context.m)
- [Select-only combobox keyboard contract](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-select-only/)
- [Hub repository API and tree/LFS metadata](https://huggingface.co/docs/hub/api)
- [FileChooser portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.FileChooser.html)
- [Tauri native dialogs](https://v2.tauri.app/plugin/dialog/)
- [GitHub releases by tag](https://docs.github.com/en/rest/releases/releases#get-a-release-by-tag-name)
  and [Git references](https://docs.github.com/en/rest/git/refs#get-a-reference)
  define external backend date fixtures. `published_at` supplies the date; resolve
  the tag (including annotated tags) to verify the reported commit rather than
  treating `target_commitish` or the build number as proof of a matching release.

Temporary backend fixtures advertise `--slots`, `--cache-ram` and `--log-disable`,
provide an idle slot with an arbitrary ID, and implement slot erase. The bundled
server requires `--slot-save-path` for slot actions. Straggler leaves it disabled
and clears the slot and RAM caches by stopping its temporary chat server.
`cache_prompt: false` alone does not disable the global RAM cache. Tests need no
model or real inference.

The fake server also advertises `--moe-cache-fit` from the bundled
[MoE cache contract](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/docs/moe-cache.md#picking-the-arguments).
`TEST_NO_MOE_CACHE_FIT=1` simulates a backend without the flag, such as
`b12977`. The launch record checks the flag and native override.
Existing configuration tests cover saving and restoring the switch and its
disabled states. Browser checks exercise the accessible control and profile
dialog together, which the native argument tests cannot cover. They reuse
existing launches and add no smoke cases or runner jobs.

Model-option fixtures advertise `--jinja`, `--chat-template-file`, `--shard`, `--lazy-mode`,
`--spec-type none,draft-mtp,draft-dspark` and `--spec-draft-model FNAME`. The contracts are
pinned to [`common/arg.cpp`](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/common/arg.cpp)
and [`docs/speculative.md`](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/docs/speculative.md).
Discovery reads methods within the advertised `--spec-type` help block,
including wrapped lists and methods that follow `--spec-type=` directly.
Tests verify explicit template selection, sidecar suggestions without automatic
loading, native override precedence (including empty values), MTP and DSpark modes, file
errors, profile compatibility and supervised-child arguments. The Engram test
uses GGUF headers to exercise selection, missing-shard discovery with a large
tokenizer array and CSV path encoding with the `--ple` alias. Browser fixtures
return the same nullable path as the native picker: cancel changes no settings.
Native window checks exercise applied options against local files and the fake
server. The fake server repeats a reasoning effort after another level to verify
that native discovery returns each advertised level once, in first-seen order.
The fixture advertises `--reasoning-budget` unless `TEST_NO_REASONING_BUDGET`
is set. Existing server runs verify numeric launch arguments, including zero,
and omission for Auto, environment overrides and unsupported backends.
The budget stays out of chat requests.
It also renders distinct on, off and default prompts without inference. The
runtime tests cover a default that matches either explicit mode, an unmatched
render, a malformed response and a template where both switches render alike.
llama.cpp remains responsible for rendering Jinja and determining model
compatibility. The fixture runs without weights, a GPU or an inference service.

`src-tauri/src/huggingface/tests.rs` and `tests/fixtures/huggingface.py` serve Hub-shaped
search, immutable repository/tree metadata with LFS SHA-256, Range responses and
synthetic file bytes on loopback. Tests cover interruption, ignored/invalid Range,
checksum mismatch, parts, cancellation, storage errors and explicit resume after
restart. `STRAGGLER_TEST_HF_ENDPOINT` exists only in debug `native-tests` builds,
accepts IPv4 loopback HTTP and uses a memory token store. It is absent in production.
The browser Hub fixture uses explicit test controls documented by
`tests/e2e/hugging-face.spec.ts`, including gated access and low-disk/interruption
flags; these are development controls, not production preferences.
Live OS keychain, Flatpak portal grants and signed macOS sandbox bookmark/child access
remain platform integration checks; mocks do not establish those permissions.

### Chat tools

#### Runtime flow and permissions

The Tools controls send permissions and review requests through `fileToolService`
in `src/services/desktop.ts`. The chat request carries a grant ID and requested
actions. In Rust, `chat.rs` selects the tool flow from the active model's advertised
capabilities. `chat/file_tools.rs` replays calls and results, budgets context and
tracks read coverage. `file_tools/mod.rs` intersects the request with saved
permissions and dispatches operations. `folder.rs` owns paths and file identity,
`journal.rs` owns change history, and `documents.rs` uses the attachment
converters for document and legacy text reads. `file_tools/bash/` owns guest sessions and turns guest diffs into pending journal operations.

Web search uses the same chat stream with its own schemas, result budget and
citation state. `chat.rs` checks the stream’s finish reason, validates calls against
the tools offered in that request and correlates results by call ID for both flows.
Web tool calls from an interrupted step cannot reach the search provider. Its fetch
and provider code live in `src-tauri/src/web_search/`.
The native chat request enforces the linked-file restrictions and records
approved API recipients. See the [linked folder guide](../docs/files-and-projects.md#read-edit-and-run-code-in-a-linked-folder)
for the rules users see.

Successful writes can include `write_progress` in their tool results. It lists
confirmed outcomes by path and remaining paths from the validated write plan.
The runtime compacts older read and search results when it needs space for the
next call. Recovery uses the turn's original permissions and verifies each
target against the remaining plan. A reply truncated by its token limit keeps
proposals staged by completed calls.

#### Web search providers and fixtures

Web search fixtures follow the provider-neutral types in `src-tauri/src/web_search/`.
`providers/direct.rs` owns the native engine catalog. Direct search reads the
user's saved opt-ins and tries those engines in saved order. An empty selection
sends no queries. [Keenable](https://docs.keenable.ai/guides/keyless-access)
uses its public REST endpoint. [Parallel](https://docs.parallel.ai/integrations/mcp/quickstart)
uses the Streamable HTTP MCP transport in `providers/mcp_http.rs`. Adapters use
fixed endpoints and tool names, with size and time limits. Access blocks,
cooldowns, no matches and unexpected replies have separate activity states.
Saved conversations keep retired engine IDs for attribution.
The Direct HTTP adapters share the same request spacing policy with independent
rolling windows for Keenable (10 HTTP requests per minute) and Parallel (24).
These are local limits. A Parallel lookup needs room for its three POSTs before
it starts, and each dispatched POST counts against the window. Waiting for
request spacing is cancellable and spends the engine's existing deadline.
Direct search and Tavily share the native public-page reader and turn-level
citation budget. The page reader holds one request per origin through the
response body, checks each redirect's origin independently, and skips Extract
fallback for blocked or rate-limited origins. The native search turn adds the
local calendar date to the model request.

The Direct turn budgets search and page-reading time together. It reads a
bounded set of public pages concurrently and can query the next enabled general
engine if the first pages fail or have weak term overlap. The
overlap check triggers retrieval and leaves the assessment of individual
claims and dates to the model. Tests simulate blocked engines, unreadable
and unrelated pages, cooldown, an exhausted deadline and a rate-limited
fallback. Browser fixtures check first-use consent, explicit empty selections,
saved ordering and one-time retries. The existing smoke case checks consecutive
sends and chat switches. The changed spec also checks restart, failed saves
and the linked-file restriction. These cases need the live composer, persisted
preferences and the outgoing request to agree. They use mock providers and
add no baseline smoke cases or CI jobs.

The optional live benchmark sends the same public Italian and English queries
through Keenable, Parallel, and Keenable with Parallel as fallback. It records
the number of pages read, whether a page contains the two expected query terms,
elapsed time and the engines' actual outcomes. It requires internet access and
runs only when explicitly selected.

```bash
cargo test --locked --manifest-path straggler/desktop/src-tauri/Cargo.toml \
  --no-default-features --lib live_direct_search_benchmark -- --ignored --nocapture
```

`providers/tavily.rs` owns the Tavily API, billing details and country mapping:
[Tavily Search](https://docs.tavily.com/documentation/api-reference/endpoint/search),
[Extract](https://docs.tavily.com/documentation/api-reference/endpoint/extract),
[Usage](https://docs.tavily.com/documentation/api-reference/endpoint/usage) and
[rate limits](https://docs.tavily.com/documentation/rate-limits).
Search requests pin `search_depth: basic`, `auto_parameters: false` and opt out of
provider-generated answers and raw pages. Usage and favicon metadata require
explicit opt-in. Usage reports account plan totals and does not document a renewal
date. Search units are normalized before leaving the adapter.
The native service counts up to 30 Tavily Search and Extract requests per
rolling minute and pauses both endpoints on a provider rate limit or for five
minutes after a quota-exhausted response. The Usage window is separate and
includes key verification. Automatic Usage reads are spaced by at least two
minutes and have a two-second deadline. Cached searches and locally counted
credits remain available during pauses.

`tests/fixtures/server.py` advertises `--jinja`. With `TEST_TOOLS`, it exposes both
`supports_tools` and `supports_tool_calls` and streams fragmented OpenAI tool calls;
otherwise it exercises the one-search fallback. Rust integration tests inject
counted providers, and debug `native-tests` builds always use a memory search key
store and the mock provider. They never access a real search key or remote service.
`TEST_WEB_FINAL_ROUND` makes the loopback backend request a search after the tool
schemas are removed. The runtime regression checks that this extra call cannot
reach the provider. `TEST_TOOL_ACTIONS` scripts web calls to cover incomplete
steps, malformed arguments and duplicate call IDs with the same provider mock.
Browser web scenarios emit development events without network calls. The
`web-direct` and `web-direct-error` fixtures also cover keyless activation,
engine and page attribution, and an explicit per-response retry with Tavily. The new end-to-end checks run as part
of the existing WebKit suite; Chromium can also be used for supplemental local
checks where WebKit runtime dependencies are unavailable.

#### Linked-file fixtures and benchmarks

File tool runtime tests pass `TEST_FILE_TOOLS` to the same loopback server
fixture. It advertises tool support and streams each configured function name
and JSON argument object in fragments. The fixture sequence specifies each
function, arguments and finish reason. Tests use temporary folders for path
isolation, proposal review, stale originals and interrupted tool calls. The
Bash tests cover malformed calls, saved permissions and review boundaries.
The optional guest test drives a real VM through the simulated chat server. Runtime tests verify activity arrives before publication
and carries bounded metadata, including for rejected calls. They check that calls
rejected after the execution limit still appear in the activity stream. File tool
regressions check multi-file recovery, compaction before a write, and review of
mixed proposals after a truncated final answer. The activity stream includes
reasons for rejected calls and known safe native errors.

The browser fixture simulates a picker, review and execution activity in memory. Set
`straggler-fixture-file-operation-paused` in browser local storage to pause an
in-flight read and remove the key to resume. **Stop response** also releases the
fixture so the interrupted activity can be checked. A request containing “both
files” produces two proposals when edit review is enabled. The browser regression
checks **Apply all** and history order. The runtime regression checks that
applying a batch stops on the first version conflict. The browser fixture uses
no host files.

For `list_files`, `find_files` and `search_files`, pass a positive `limit`
and a zero-based `offset` to page through visible results. Both are optional.
Use the returned `next_offset` with the same filters. The default and maximum
page sizes are 2,048 for listing and 100 for finding files. Search defaults
to 20 matching lines and accepts up to 100. Context and traversal limits
can shorten any page. Pagination repeats the scan within the same limits.

For example, this `search_files` fixture finds Rust declarations regardless
of case and requests at most five matching lines.

```json
{"query":"^ *(pub )?fn ","regex":true,"ignore_case":true,"glob":"**/*.rs","limit":5}
```

For long lines, resume `read_file` with `start_line` set to the returned
`end_line` and `start_column` set to `next_column` when supplied. Columns
count Unicode scalar values starting at one. A gap in a split line keeps the
coverage incomplete. The linked-image fixture restarts the server to change
its advertised vision capability. It checks the outgoing multipart message,
including rejection of unauthorized reads, without performing inference.

Run the deterministic file tool page and context benchmark from the repository root.
It uses the loopback fixture's `TEST_CONTEXT` setting and temporary synthetic files.
At 8K, 16K and 32K, all linked-folder tools must stay disabled and the
request must omit folder content. At 64K and 128K, the model must receive a
usable page after tool schemas and history consume context. These tests
exercise request construction and replay, which the budget arithmetic
alone cannot verify. The image and smaller context tests reuse the existing
runtime job without adding browser cases, jobs or runners. Track their
effect on runtime and runner minutes using the ten-run comparison above.

```bash
cargo test --locked --manifest-path straggler/desktop/src-tauri/Cargo.toml \
  --no-default-features --test desktop file_tool_context_benchmark -- --test-threads=1
```

The [manual file tool benchmark](tests/fixtures/file-tools-benchmark/README.md)
uses a versioned synthetic folder and a fixed prompt sequence. Real models,
weights and GPU hardware are optional and used only for that evaluation.

#### Isolated Bash fixtures

Run these commands from `straggler/desktop`. The image builder reads pinned
Alpine 3.23 packages, verifies SHA-256 before use and copies regular files and
links into a deterministic initramfs. No package scripts run on the host.
Only image preparation needs downloads on a cold cache. The Apple helper
needs the virtualization entitlement even for development.

```bash
python3 packaging/bash/image.py aarch64 packaging/generated/bash/aarch64 packaging/generated/bash
swiftc packaging/bash/Runner.swift -o packaging/generated/bash/runner
codesign -s - -f --entitlements packaging/bash/runner.plist packaging/generated/bash/runner
python3 packaging/bash/smoke.py packaging/generated/bash
```

On Ubuntu amd64 use the image command with both occurrences of `aarch64`
changed to `x86_64`. The Rust guest tests require access to KVM and the
packaged QEMU system emulator there. Run the following on either platform.

```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features bash_real_guest -- --ignored --test-threads=1
```

The standard suite needs no guest. It checks permissions, malformed arguments,
migration, call budgets and hostile diffs. The browser simulates command
results and checks that automatic file actions still require review in Bash.
Rebuild the guest whenever `agent.py` or `init` changes, including after
switching branches. Cargo does not rebuild the image. Real VM checks exercise
file-first and command-first turns, move and delete, stale reads, rejected
links, cancellation, review and Undo without inference. The guest accepts
structured file updates separately from command execution. A synthetic
HTML fixture writes about 9 KiB to `/tmp` across commands and verifies that
recovered bytes reach the linked folder only after Apply.

For Bash planning, the loopback fixture supports `unnamed_file: true`
alongside `plan` and `actions`. Two short runtime conversations cover the
read-only response and the single repair request without a VM. These check
stream replacement and tool availability across requests, which a path
parser unit test cannot exercise. They reuse the runtime job with no new
runner. Track the cost using the ten-run comparison above.

The runtime fixture also checks the recovery hint, rejection of a repeated
call and final request without tools. A detector unit test alone cannot check
provider replay. This adds one short loopback conversation to the existing
runtime job, with no new runner or browser case. Track the impact on merge
time and runner minutes using the ten-run comparison above.

For the optional real-model comparison set `BENCH_LLAMA_DIR` to an external
backend directory with `bin/llama-server` or `build/bin/llama-server` and
`BENCH_MODEL` to the absolute path of a local GGUF. The test starts the
normal supervisor on a reserved loopback port and uses only synthetic tasks.
On Apple Silicon the optional Pi comparison uses the Pi agent loop and
Bash tool with a custom guest executor. It never gives Pi the host shell.
Omit the npm command and `BENCH_PI=1` to run Straggler alone.

```bash
mkdir -p packaging/generated/pi
npm install --prefix packaging/generated/pi --ignore-scripts --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0
BENCH_PI=1 cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --test desktop bash_model_benchmark -- --ignored --nocapture
```

See the [Apple Silicon comparison](tests/fixtures/file-tools-benchmark/bash-results.md) for measured results.
Each JSON result reports task correctness, elapsed milliseconds, command exit
codes and input/output tokens per inference request. A completed benchmark
can contain incorrect answers. Inspect the records, including the first
failure and successful retest on the repair task. Compare repeated runs
under the same load. The two tool schemas and result encodings differ.

## Optional visual diagnostics

Start `npm run dev` in `straggler/desktop`. Run the following commands
from the same directory in another terminal. Captures go to `test-results/design/`.

| Command | Coverage |
| --- | --- |
| `node tests/d006-review.mjs` | Empty and populated chats at 760×620 and 1200×820, compact Temporary chat, long model names and geometry in `d006/` |
| `node tests/design-review.mjs final` | Interface and project scenarios in Chromium and WebKit |
| `node tests/design-review.mjs r001` | Project scenarios at four window sizes in Chromium and WebKit |
| `node tests/r001-copy-review.mjs [path/to/ui-design.html]` | D004/D005 comparisons at 1200×820 and 760×620, including the expanded compact overlay |
| `node --experimental-strip-types tests/d003-review.mjs [path/to/ui-design.html]` | D003 captures, comparisons and JSON in `d003/` |

Both `design-review.mjs` commands require the local
`straggler/docs/new-design/mir-ui-design.html` dossier.

### Review the D003 and R008/R009 layouts

D003 and D004/D005 default to `straggler/docs/design/to-be-implemented/ui-design.html`.
The dossiers are excluded from Git. Omit the bracketed argument to use the
default or supply the HTML path. For D003, keep `web-search-prototype.html`
beside it. D004/D005 writes screenshots, `comparison.html` and `checks.json`
to `test-results/design/r001-copy/`. Set `STRAGGLER_REVIEW_URL` to override
its fixture server (`http://127.0.0.1:1420`).

The [R008/R009 evidence](../docs/ui-design-dossier/review/r008/README.md) and its
[advisory layout audit](../docs/ui-design-dossier/scripts/README.md) are available
in the checkout.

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
for `desktop-settings.png` in the [settings reference](../docs/reference.md#model-settings).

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
historical design views under ignored test results. Keep the original dossier
baseline immutable.

## Performance diagnostics

### Measure chat responsiveness

Browser captures show simulated UI states. From the
repository root on Linux or macOS, run the optional streaming measurement with:

```bash
STRAGGLER_MEASURE_ORB=1 bash straggler/tests/run.sh native
```

It records WebView refresh callback intervals through loading, reasoning and a
longer Markdown response, then samples the visible and hidden window.
Linux also measures CPU usage for the
owned GUI process tree. macOS skips that CPU measurement. Refresh callbacks
measure main-thread responsiveness and cannot establish how many frames reached
the display. CPU samples include GUI and fixture overhead. Results are in
`test-results/native-orb-cpu.json`.

For a controlled desktop benchmark, set `STRAGGLER_ORB_MAX_FRAME_P95_MS` to a
positive refresh callback interval limit in milliseconds. The environment
variables and report filename retain their historical names for compatibility.

### Local inference overhead

Run both Cargo diagnostics from `straggler/desktop`. For the parser comparison, use
`cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --lib measure_stream_parsing -- --ignored --nocapture`.
It compares decoding the same synthetic event twice with reusing the parsed
value, in both orders. Compare within one build. This measures CPU work per
event, not model throughput.

To check real inference, verify the server build against
`packaging/llama-runtime.json`. Use the same model, launch arguments and
synthetic messages for direct loopback requests and desktop turns. Compare
fresh runs, a repeated prefix, a long history, returning to a conversation
and an attachment turn. Record the request order and compare the median
of repeated runs with the same cache state. Compare server prompt and
generation rates separately from first streamed text latency. Check the
processed and cached counts before attributing differences to prefill.
Keep timings enabled in both paths and exclude unrelated background work.

For the prompt count diagnostic, run
`cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --test desktop measure_prompt_count_reuse -- --ignored --nocapture`.
It compares 21 pairs of 64 KiB prompts against the synthetic server, including
template rendering on every call. Only the most recent rendered prompt's digest
and count are retained in memory per server run. Temporary chats bypass reuse.

## Dependency maintenance

Use `npm ci` for reproducible setup. After dependency updates, run these commands
from `straggler/desktop`, then run the full test runner from the repository root:

```bash
npm audit
npm outdated
npm ls --all
```

Review changed install scripts before updating version-pinned `allowScripts`
entries. Keep lockfile packages for other platforms so Linux/macOS installs remain
portable. Optional packages for other platforms or unused integrations reported
by `npm ls --all` do not all need to be installed.

`rehype-katex@7.0.1` and `micromark-extension-math@3.1.0` declare KaTeX 0.16 ranges.
Their scoped overrides use the app's KaTeX version for both rendering and its
bundled styles, including the
[KaTeX trust fix](https://github.com/advisories/GHSA-238p-pmpm-9mq7).
Review each override when its parent changes and remove it once the parent
supports the patched KaTeX range. Verify rendered math, copy behavior and error
fallbacks with `tests/e2e/markdown-math.spec.ts` when updating KaTeX.

ESLint and TypeScript ESLint now declare support for Minimatch 11. When updating
the lint toolchain, verify file selection and diagnostics along with the audit.

Review major upgrades against the build pipeline, icon changes and TypeScript
ESLint's supported TypeScript range. Node types follow the Node 24 CI environment.

## Packaging commands

Plain `npm run bundle` builds the Tauri app. Python, Node and Rust are build/test
dependencies only. For packages that include the pinned backend, signing steps,
and the list of published platforms, see the [packaging guide](../docs/packaging-and-releases.md).

## Branding assets

The Straggler mark uses two overlapping stars with a cyan center. The sidebar
and assistant message avatars share `src/assets/brand-mark.svg`. Native icon sources
are `src-tauri/icons/icon.svg` and `icon-small.svg`; both use the same symbol.
The small source uses a 24 px symbol
inside a 32 px frame, matching the supplied artwork. The README reuses the native
icon.

To regenerate the checked-in PNGs from this directory:

```bash
npm exec -- tauri icon src-tauri/icons/icon.svg --output packaging/generated/icons
npm exec -- tauri icon src-tauri/icons/icon-small.svg --output packaging/generated/icons-small --png 32
cp packaging/generated/icons/icon.png packaging/generated/icons/128x128.png packaging/generated/icons/128x128@2x.png src-tauri/icons/
cp packaging/generated/icons-small/32x32.png src-tauri/icons/
```

macOS packaging generates the complete ICNS from `icon.svg`, including its
1024 px representation. The app loads bundled SVG/PNG assets without external
fonts, artwork scripts or network requests.

### Optional retrieval quality check

For a private local PDF diagnostic, set STRAGGLER_TEST_PDF to an absolute
PDF path and STRAGGLER_TEST_QUERY to newline-separated questions. Run
`cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --lib local_pdf_lookup -- --ignored --nocapture`.
It reports extraction time, text bytes and the first page containing each
verbatim excerpt for Standard. Repeated text can occur on multiple pages.
With those same PDF variables, the file_search_quality command below tests
a temporary chat instead of the synthetic corpus and reports actual page
labels and whether the embedding pass ran. Unset the PDF variables to return
to the synthetic benchmark. Keep user files out of fixtures and run the compiled test directly to measure
memory without counting compilation. This diagnostic is outside required CI.

Run `cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --test desktop file_search_quality -- --ignored --nocapture` here for Standard. Set STRAGGLER_TEST_BACKEND to an absolute llama.cpp directory and STRAGGLER_TEST_EMBEDDING to an absolute local embedding GGUF to also run Enhanced on CPU. The isolated fixture starts no chat model and downloads nothing. This diagnostic adds no required CI time.

Each retrieval.tsv row contains source text, expected substring and four queries separated by pipes. Keep the final eight documents separate for evaluation. Each half also includes four unanswerable queries. At a 512-token budget compare first place, top three, mean reciprocal rank (missing counts as zero), evidence surviving excerpt clipping, unrelated queries returning any result, and median warm lookup time. These measure retrieval, not generated answers.

Set `STRAGGLER_PAIRS=yes` to use retrieval-pairs.txt instead. Each blank-line separated block begins with two source|evidence lines. Subsequent lines contain three literal, three paraphrased, three translated, two identifier, two follow-up, two comparison and five unanswerable queries. Alternate targets A/B/A within each row. A tilde separates a follow-up from its prior user context as passed to native search. Frontend tests exercise expansion itself. Comparisons require both sources in the first three and both evidence strings for coverage. First rank and reciprocal rank cover only single-target requests. The first five pairs supply 100 development queries. Add `STRAGGLER_FINAL=yes` for the other 100 queries after tuning. Both splits share the same 20 files.

For the optional bot scaling diagnostic run `cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --lib reference_scaling -- --ignored --nocapture`. The same two model variables enable Enhanced. Each size (20, 100, 500, 1,000 and 2,000 short synthetic references) gets its own temporary bot index. The test checks the first source for 20 distinct identifiers and repeated lookups, then changes one reference and checks the updated text. It reports initial preparation including the first query, median and nearest-rank p95 warm times, median cache hit time, one-change rebuild time and vector storage. For peak resident memory, run the resulting test executable directly under a process measurement tool. These measurements exclude generative inference.
