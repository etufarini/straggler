# Desktop development

Set up the desktop app and choose a local check. The [guide](../docs/guide.md) covers app behavior and
[Architecture](../docs/development/architecture.md) explains code ownership and IPC.

## Development guides

- <a name="capture-native-interface-screenshots"></a><a name="optional-visual-diagnostics"></a><a name="review-the-d003-and-r008r009-layouts"></a><a name="file-retrieval-checks"></a><a name="test-boundaries"></a><a name="composer-contracts"></a><a name="continuous-integration"></a><a name="macos-keychain-diagnostic"></a><a name="test-suites"></a>[Test suites and CI](../docs/development/testing.md) · [Visual diagnostics](../docs/development/testing.md#optional-visual-diagnostics)
- <a name="upstream-fixture-contracts"></a><a name="browser-fixtures"></a><a name="bot-knowledge-fixtures"></a><a name="straggler-bot-fixtures"></a>[Browser and backend fixtures](../docs/development/fixtures.md) · [Bot fixtures](../docs/development/fixtures.md#straggler-bot-fixtures)
- <a name="isolated-bash-fixtures"></a><a name="linked-file-fixtures-and-benchmarks"></a><a name="web-search-providers-and-fixtures"></a><a name="runtime-flow-and-permissions"></a><a name="chat-tools"></a>[Chat tools and Bash benchmarks](../docs/development/tool-fixtures.md)
- <a name="optional-retrieval-quality-check"></a><a name="local-inference-overhead"></a><a name="measure-chat-responsiveness"></a><a name="performance-diagnostics"></a>[Performance and retrieval diagnostics](../docs/development/performance.md)
- [Package builds](../docs/development/packaging.md) · [Release checklist](../docs/development/releases.md)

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
[choose an existing external build](../docs/user/models.md#select-the-backend-in-straggler)
or use a prepared backend. Opening the app and running the required checks
need no GPU, model weights, or inference service.

Run the commands in this table from `straggler/desktop`. Prefer the
[test runner](../docs/development/testing.md#test-suites) for complete checks; direct npm commands are useful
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
and the list of published platforms, see the [packaging guide](../docs/development/packaging.md).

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
