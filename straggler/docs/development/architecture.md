# Architecture and runtime behavior

[Documentation](../guide.md) · Development

[Desktop layers](#desktop-layers-and-module-ownership) · [File search](#local-file-search) · [Bots](#straggler-bot) · [Context](#conversation-context-and-compaction) · [Memory](#linux-memory-protection)

This page explains how the desktop interface, Rust runtime, and llama.cpp backend
work together. Use it when changing a component or investigating a behavior
that crosses the frontend, native app, and backend.

## Desktop layers and module ownership

The visible repository root is limited to `README.md`, `AGENTS.md`, `LICENSE`
and `straggler/`. Desktop code lives in `straggler/desktop/`, the development test
runner in `straggler/tests/run.sh`, and documentation in `straggler/docs/`.
Hidden repository and development configuration remains at the root where needed.

```text
React features → typed desktop service → Tauri commands → Rust configuration and storage
                                                       → native OS services
                                                       → supervised llama-server and HTTP/SSE
```

Rust owns configuration, profile compatibility, GGUF metadata discovery, ports,
process identity, shutdown, chat streaming, history and project storage. Linux
uses procfs/pidfd; macOS uses libproc. The app does not invoke shell/Python helpers
or system inspection commands. Bundled resources are resolved relative to the
native executable or resource directory, independently of the working directory.
Keep Linux builds independent of macOS files and Homebrew.

Model discovery reads bounded GGUF headers and pairs image projectors within
each directory. Launch checks the selected files again. The native
`LLAMA_ARG_SHARD` override governs both launch and the Engram control shown in
Settings for file selection. The separate `LLAMA_ARG_LAZY_MODE` override
governs Engram loading. Profiles store the selected path and loading preference.

Frontend modules separate app composition, features, shared controls and domain
logic. All Tauri IPC passes through `src/services/desktop.ts`. Native defaults in
`src-tauri/src/configuration/defaults.json` are also imported by development fixtures.
`useChatPanels` keeps transient navigation and details overlays separate from
the saved desktop layout. `AssistantPresence` shows the generation state and
metrics supplied by the backend.

| Responsibility | Owning modules and flow |
| --- | --- |
| UI and edited state | `src/app/useWorkspace.ts` composes feature hooks; `src/domain/` owns pure rules. Edited settings, saved settings and active server settings remain separate. |
| Native interface | `src/services/desktop.ts` owns IPC commands, channels, dialogs and development fixture dispatch; `src-tauri/src/main.rs` registers commands and delegates to the runtime. Fixture modules are excluded from production transport. |
| Configuration and server | Rust `configuration/` validates and serializes profiles, environment controls and backend capabilities; `workspace.rs` coordinates settings; `server.rs` supervises loopback processes through `platform/`. |
| Requests and persistence | `chat.rs`, `stream.rs` and `tokens.rs` handle requests, cancellation and SSE. `history.rs`, `projects.rs`, `temporary.rs` and frontend storage queues preserve save ordering, recovery and partial responses. |
| Linked folder activity | `chat/file_tools.rs` emits display metadata from `file_tools/activity.rs` through the chat channel. The runtime derives previews from its review queue when generation settles. The final Tauri response carries an authoritative operation snapshot. `useFileTools.ts` keeps the latest reply's previews and timeline in memory. An interrupted write without a change ID can match its target in the native journal when no other operation already owns that entry. |
| Optional remote services | Rust `cloud/`, `web_search/` and `huggingface/` own provider requests. `credentials.rs` owns native keychain access and shared password operations; each service retains its account names, validation and error messages. |
| Development and distribution | `straggler/tests/run.sh` selects checks; `tests/` and `src-tauri/tests/` supply isolated fixtures. `packaging/` prepares the pinned backend and native packages; these utilities are not application runtime dependencies. |

The renderer keeps a single selection in memory, scoped to one list. The typed
`project_batch` command sends IDs and timestamps. Under the shared writer lock,
`projects/batch.rs` validates the selection and checks confirmed membership
before deleting projects. It stages original records and removed directories
before committing the group. Recovery accepts earlier single-project journals.
Reversible operations use a session-local undo token for the changed fields.
Single and batch project deletion revoke live folder grants only for chats
that the transaction deleted.

Under that same lock, `projects/creation.rs` stages JSON imports and project
duplicates using fresh identifiers. Recovery removes unfinished staging before
the creation marker exists. Once the marker is present, recovery finishes
publishing the new records with exclusive renames. It never replaces existing
records. This requires project and conversation storage on the same filesystem.
`projects/export.rs` reads a saved snapshot and uses the platform atomic writer
for ZIP output. It names entries with UUIDs and validated file extensions.
Downloads, saved image requests, copies and ZIP exports use the same stored
attachment reader in `history.rs`. It rejects symbolic links and reads at most
one byte beyond the recorded size to detect a changed length.
Search tags are optional metadata on both saved record types.

React and TipTap/ProseMirror own rendering and editing; the Markdown/math/highlighting
packages own message presentation. Tauri supplies the native bridge. Rust delegates
HTTP to reqwest, asynchronous work to Tokio, search indexing to Tantivy, document
and image extraction to format libraries, and credentials to platform keychain stores.
These dependencies have active callers; optional features, dynamic CSS classes,
legacy readers and explicit diagnostics must not be removed solely because they
are absent from a static application import graph.

## Local file search

The typed desktop service sends file search actions to the native runtime.
The saved choice of method, GGUF and device is independent of chat launch
settings. The embedding supervisor reuses process-group shutdown and Linux
memory protection. It uses a separate loopback port and per-launch bearer
credential. It checks listener ownership before requests, discards raw server
logs and verifies pooled vectors before reporting readiness. See the
[llama.cpp server interface](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)
for backend options and the embeddings endpoint.

Standard search uses Tantivy and the original source text. For Enhanced
search, the native layer collects only selected, eligible text, releases
storage locks and makes bounded local embedding requests. Interactive lookups
wait up to 650 ms for the vector task. Cold indexing can continue in the
background. The second pass reads current permissions and checks the corpus
fingerprint before combining lexical and cosine ranks. Short semantic
windows use heading, declaration, record, paragraph and page-break hints
where available in extracted text. Consistent delimited tables can contribute
a short header to the embedding input and its digest. The best child anchors
a verbatim excerpt at the original byte offsets. Index version changes rebuild
derived project passages on demand. The ranker protects precise identifiers
and quoted phrases, estimates background similarity across child windows
and can discard a flat semantic result. Short queries require stronger
separation. Each parent contributes at most one semantic match. A bounded
maximal marginal relevance pass penalizes close neighbors among up to
24 semantic candidates. Focused lookups also discard weak results and
repeated long excerpts before allocating the available budget. Focused excerpts are limited to 1,024 characters. Lookup
caps are 1, 2, 3, 4, 6 and 8 excerpts for budgets up to 128, 256, 512, 1,024,
2,048 and above respectively, with room for explicitly named files. Comparison
and broad overview use separate coverage rules.

Each saved owner has a separate cache of normalized vectors keyed by
chunk digest. Model and executable file identities and change times define
compatibility together with the embedding profile. Recognized E5, English
BGE, Nomic Embed Text and Qwen3 Embedding models use family-specific
prefixes based on GGUF name or filename. Unknown models use plain text.
One small saved chat or project index can stay in RAM. An invalidation during indexing prevents late writes. Temporary
vectors stay in memory. Treat saved vectors as sensitive derived data even
though the vector cache contains no document text.

## Straggler Bot

The [bot guide](../user/bots.md) covers operation. In `src/features/bots`,
`useBots.ts` serializes snapshot reads for the sidebar and page. The editor
owns preview selection. Results keeps selection and scroll memory across
views. `network.ts` identifies tags consistently for Explore, the table and
file details. Connection coverage uses the whole run before applying filters.
`topicSummary.ts` computes topic intersections and coverage from filtered results.
The unified Explore workspace reads both legacy `List` and `Graph` preferences
and saves `Graph` through the existing desktop `graph` flag. No migration is needed.

Native code lives in `src-tauri/src/file_tools/bots`. The action dispatcher
validates requests against saved state and picker grants. The runner publishes
full rebuilds through a temporary preview. The store commits results atomically.
The adapter checks local server identity or pins the active cloud selection
at job admission. Cloud requests reuse chat credentials and provider parameters.
The native dispatcher checks bot permissions against the provider ID and base
URL before consuming scheduled work. The adapter rechecks permissions before
requests. Automatic work requires a separate grant. Both destinations support
pause and cancellation. Inference validates
evidence against extracted text. Numbered lines and logical table cells have
separate recovery paths because a quoted cell can span physical lines.

A draft selects knowledge through pending picker keys or reference IDs
already saved on that bot. `online.rs` validates explicit pages and queries
and binds searches to the approved provider and engines. It shares rate
limits with chat while saving excerpts only in the bot’s atomic record.
`knowledge.rs` combines these excerpts with local references and builds a
run-scoped Tantivy index in memory on first lookup. Each part uses its own
bounded prompt. An immutable bot corpus prepares semantic vectors once per run.
The last 32 successful sample lookups are held in memory with the run index,
keyed by bot, scope, session generation and query digest. Standard fallback
after a failed vector request is excluded from that cache. Preview vectors
use a temporary scope. Each row tracks the
original file digest, reference collection fingerprint and selected context
digest separately. This preserves source verification and partial checkpoints
when the reference collection changes. The model receives untrusted excerpts
without network tools. The list response omits reference bodies and paths.

Overview facts come from the Rust rows. The optional saved report contains
findings with source UUIDs and a private cache keyed by model, bot reasoning
settings, prompt and ordered input data. The renderer receives only the final
findings, coverage and pending state. The `summarize` action consumes existing
evidence. The `overview` action saves the view. The `suggestion` action moves
an existing pair between suggested and dismissed lists.

The native list response includes each bot's next run in milliseconds and
an optional issue classification. It returns due IDs even when the revision
is unchanged. Opening an uncertain result saves `reviewSeen` through the
existing seen action. The typed `readReviews` action takes a bot ID and a
nonempty array of file IDs. It validates the complete set against that bot's
current reviewable rows before one atomic save. Duplicate, missing and failed
files, stale results and active runs are rejected. The stored status and
evidence remain unchanged. Legacy records without the flag start unread.

The bot prompt separates document evidence, untrusted references and
the model's assessment. Supported results and clear negative findings still
require a source quote. Ambiguity and cross-file dependencies trigger review.
Older replies can supply a free-text reason. Only complete, recognized
expressions of no uncertainty are ignored. Missing quotes, field conflicts
and task-specific checks take precedence over a positive model assessment.

## Temporary backend lifecycle

If a server is running, starting a temporary session restarts it with the
advertised `--slots --cache-ram 0 --log-disable` options. Straggler refuses the
mode with external builds that lack these capabilities. Temporary requests use
`cache_prompt: false` and an explicitly discovered slot.

On exit, Straggler attempts to erase that slot and stops the owned process,
releasing its RAM. The process stop clears the cache even when the backend
does not confirm slot erasure. The normal server restarts unless the app is
closing. Straggler keeps raw private backend output and HTTP error bodies out
of its logs. For the pinned backend, `cache_prompt: false` alone leaves the
global RAM prompt cache active. Disabling cache RAM and ending the process
clear that additional storage.

## Conversation context and compaction

The chat default `chat_history` and per-chat `options.history` accept `full`,
`auto` or a decimal count of previous messages. Older records default to
`full`. Limited modes select a suffix before file lookup and prompt assembly.
The preview and send paths test complete exchanges against the input budget,
reserving estimated image and reply tokens. Local counts use the backend when
available. Cloud estimates use the local approximation. File excerpts and web
results can change the final cost. The stored transcript remains intact.

With full history, the active local or cloud model summarizes older turns in bounded blocks. Recent
exchanges usually have roughly 25% of known capacity reserved for them. With
unknown capacity, the latest four messages are normally kept. If that reserve
would keep every message after the current summary, **Summarize more messages**
can include older turns while keeping the latest answered exchange and any
messages after it in full. Each update includes the previous summary. Original
messages, files and project instructions stay saved. Files retain their own
context/search settings. Reasoning is not summarized. No web search or tools run during compaction.
Local compaction turns off reasoning when the server supports the control. If a
local request reaches a generation or context limit, Straggler can retry up to
twice with a smaller block and, where space allows, a larger output budget. Only
completed blocks contribute to the saved summary.

See [Compact a long chat](../user/chat.md#compact-a-long-chat) for the controls and
behavior when a draft or summary reaches the available capacity.

## Linux memory protection

Straggler checks current memory headroom before launching the local server. On a
system with a compatible systemd user manager and cgroups v2, it places the
server in its own scope within the same systemd slice and verifies its memory
and swap limits before loading the model. If the original unit has its own
memory controls, the server stays in that unit and inherits them. Straggler
checks the selected port again immediately before releasing the process to load
the model. The memory ceiling leaves headroom for the desktop and applies for
the lifetime of that server. A launch is deferred when the available memory
falls below the amount needed to keep that headroom.

The **Memory** panel shows the verified kernel limit and whether Straggler can
monitor system pressure. Where a verified kernel limit is unavailable, the
local server can still launch with pressure monitoring if the OS reports memory
headroom. Under sustained system pressure, Straggler asks its own server to
stop to free memory and keeps any partial reply under the usual chat rules.
The app reports a scope limit failure when Linux confirms it with local memory
events. A retained systemd OOM result also covers kills outside the scope's own
limit, including actions by systemd-oomd.
The remaining headroom is shared with other applications. A sudden surge in
another process can exhaust it before Straggler can react. The limit covers
memory charged to the cgroup, with separate accounting for dedicated GPU memory.

---

[Guide index](../guide.md) · [Desktop tests and continuous integration](testing.md) →
