# Chat tool fixtures and benchmarks

[Documentation](../guide.md) · Development · [Desktop setup](../../desktop/README.md)

[Permissions](#runtime-flow-and-permissions) · [Web search](#web-search-providers-and-fixtures) · [Linked files](#linked-file-fixtures-and-benchmarks) · [Isolated Bash](#isolated-bash-fixtures)

Run commands from `straggler/desktop` unless a different directory is specified.
For changes to these checks, follow the [CI timing and runner budgets](testing.md#ci-timing-and-runner-budgets).

## Runtime flow and permissions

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
approved API recipients. See the [linked folder guide](../user/tools.md#read-edit-and-run-code-in-a-linked-folder)
for the rules users see.

Successful writes can include `write_progress` in their tool results. It lists
confirmed outcomes by path and remaining paths from the validated write plan.
The runtime compacts older read and search results when it needs space for the
next call. Recovery uses the turn's original permissions and verifies each
target against the remaining plan. A reply truncated by its token limit keeps
proposals staged by completed calls.

## Web search providers and fixtures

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

## Linked-file fixtures and benchmarks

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
runtime job without adding browser cases, jobs or runners.

```bash
cargo test --locked --manifest-path straggler/desktop/src-tauri/Cargo.toml \
  --no-default-features --test desktop file_tool_context_benchmark -- --test-threads=1
```

The [manual file tool benchmark](../../desktop/tests/fixtures/file-tools-benchmark/README.md)
uses a versioned synthetic folder and a fixed prompt sequence. Real models,
weights and GPU hardware are optional and used only for that evaluation.

## Isolated Bash fixtures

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
runner.

The runtime fixture also checks the recovery hint, rejection of a repeated
call and final request without tools. A detector unit test alone cannot check
provider replay. This adds one short loopback conversation to the existing
runtime job, with no new runner or browser case.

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

See the [Apple Silicon comparison](../../desktop/tests/fixtures/file-tools-benchmark/bash-results.md) for measured results.
Each JSON result reports task correctness, elapsed milliseconds, command exit
codes and input/output tokens per inference request. A completed benchmark
can contain incorrect answers. Inspect the records, including the first
failure and successful retest on the repair task. Compare repeated runs
under the same load. The two tool schemas and result encodings differ.

---

← [Browser and backend fixtures](fixtures.md) · [Guide index](../guide.md) · [Performance and retrieval diagnostics](performance.md) →
