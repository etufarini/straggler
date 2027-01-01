# Changelog

Review changes by Straggler version, including backend pins, compatibility, and
published targets. **Unreleased** records changes awaiting a desktop release.

## Unreleased

- [Straggler Bot](user/bots.md#run-and-review) follows the chat model and color.
  Cloud providers require separate permissions for manual and automatic work.
  New file results identify the model used for analysis.

## 1.5.0

- [Straggler Bot](user/bots.md) runs a task across files with a local model.
  Choose one of six starters or create a bot, try it on one file and review
  the report in **Overview**. Use **Explore** to filter results by topic
  and check individual documents. Folder runs can be scheduled while the app
  is open and the local model is ready.
- Customize the assistant's name, icon and background color on this device.
  Existing emoji choices appear as line icons.
- The bundled llama.cpp backend remains at `b13710`.

- Search mode can include whole documents alongside excerpts. It prioritizes
  named files and uses recent questions to interpret short follow-ups.
- Chat details shows first-token latency, prefill speed and processed and
  cached token counts for local replies when available.
- Local chats reuse exact prompt counts within a server run. Temporary chats
  bypass this reuse.

## 1.4.0

### Web search

- Web search starts off. Once you enable it, it stays on across messages,
  chats, projects and restarts, including temporary chats. Select **Web search On**
  to turn it off everywhere. Chats with linked files suspend search.
- On first use of Direct search, choose **Use both** to try Keenable first
  and Parallel as a fallback, or choose individual engines in Settings.
  Upgrades preserve existing engine choices and their order.

### Chat and preferences

- Edit a message using the full width of the conversation. Recovered folder
  listings stay in file activity without an extra alert.
- If Straggler cannot read your preferences, it preserves the original file
  and keeps layout changes in memory for the session. Load and save errors
  now have separate notices with technical details.
- Before returning to 1.3.0, back up `ui-preferences.json`. That version
  cannot read the new `webSearchEnabled` field and can overwrite preferences
  if you change them after a load error.

### Bundled runtime

- Updated the bundled llama.cpp build to [`b13710`](https://github.com/ggml-org/llama.cpp/releases/tag/b13710).
  It accounts for the vision projector when sizing the MoE cache with automatic
  fitting disabled and fixes how Muse Glimmer passes nullable tool arguments.
- Refreshed the Alpine Linux packages used by the isolated Bash environment
  on Apple Silicon and Ubuntu x86-64.

## 1.3.0

### Chat and file tools

- Work with linked files in the agent workspace. Review file changes and
  manage multiple files together, including grouped recovery on macOS.
- Enable **Run Bash** for local models to execute commands in an isolated
  Linux guest. This replaces the WebAssembly **Run code** tool. Bash starts
  disabled. Ubuntu amd64 requires KVM access.
- Adjust the local reasoning budget and use the responsive chat layout.

### Configurations and presets

- Relaunch the last successful configuration from the welcome screen or chat.
- Review field changes across multiple configurations or replace literal text
  across prompt presets.

### Models and hardware

- Updated the bundled llama.cpp build to `b13505` for NemoChonk Nano and Flash
  and Muse Glimmer 1.5 30B. macOS packaging targets Apple Silicon only.
- Added per-model SSD offload for bundled and external llama.cpp builds that advertise
  `--moe-cache-fit`. It defaults to off, including for existing configurations.

- The search limit hint follows the selected service. Overview identifies the
  GGUF and shows the configuration name when one is active.

- Model pages estimate model and KV cache memory against available RAM
  and reported free VRAM, identifying incomplete estimates.

- Browse local models, reset individual overrides and see options supported
  by the model and backend. Chat shares the local reasoning effort control.
  Hardware, backend and port settings now share a page.

- Desktop settings now share a registry for controls, validation destinations
  and overview summaries.
- Model, hardware and port settings save automatically after validation.
  The top bar offers one restart action when saved launch values change.
- Straggler remembers context, KV formats, GPU layers and other
  model settings by GGUF path. Device, thread and port settings are shared.
  Upgrades preserve existing launch defaults, chat defaults and profiles.
- Save and update configurations from the top bar. Choose Model, Model
  settings and Chat independently, preview changes and manage configurations
  in Settings. Chat values apply temporarily and leave defaults intact.
- Existing profiles migrate into a separate library with originals preserved.
  Import accepts legacy profiles and versioned JSON exports.

## 1.2.0

### Downloads

- The [1.2.0 release](https://github.com/etufarini/straggler/releases/tag/straggler-v1.2.0)
  includes a macOS Apple Silicon DMG with Metal and three complete Ubuntu
  x86-64 DEBs for CPU, Vulkan or CUDA 12.8. One `SHA256SUMS` covers all four
  packages. GPU inference was not verified.

### Linked folders and file recovery

- Link a folder to a regular chat to search and read files with a tool-capable
  model that advertises at least 65,536 tokens of context. Review live file
  activity and approve folder instructions separately.
- Editing starts off. Review proposed edits, moves and deletions, set per-action
  permissions and undo changes from chat history. Recover deleted items from
  **Settings → File recovery** on macOS or the system Trash on Linux.

### Chats and projects

- Search by custom tags, collapse sidebar sections and keep selected chat
  actions visible. Scrolling during streamed replies is more stable.
- Export a Markdown transcript or bundle selected chats in JSON. Import a
  bundle, several JSON files or an existing single-chat export.
- Duplicate a project with its chats and files, or save an unencrypted ZIP
  for offline use. Keep the archive private. Chat import accepts JSON only.
- Hardened attachment reads and revoked linked-folder access when a chat
  is deleted.

### Models and server startup

- Linux checks available memory before local server startup. See
  [memory protection](development/architecture.md#linux-memory-protection) for details.

- Updated the bundled llama.cpp build to `b12977` (upstream v1.1.1), which adds
  support for Qwen4-35B-A3B.
- Model settings can select a compatible alternative Engram table on backends
  that advertise `--shard` or `--ple`.
- Project chats now combine shared instructions with the chat's custom prompt
  or the applied Settings prompt. Existing saved custom prompts take effect
  inside projects from the next message. The System prompt menu shows a preview
  of the combined instructions.

## 1.1.0

### Chat context and recovery

- Opt-in automatic compaction before sending at 75% of known context capacity,
  plus manual summarization of additional older exchanges. The option is off by
  default and does not start requests when a chat is opened or settings change.
- Adaptive, bounded summaries preserve recent exchanges and original messages.
  A summary is applied only when it saves tokens. The Context popover reports
  usage, available reply space and the latest compaction savings.
- Draft recovery can summarize before sending or allow a shorter reply when
  space is limited. Context rejections preserve drafts and partial responses;
  failed summary saves preserve the previous conversation and received replies.
- Clearer compaction progress, cancellation and context status. Cloud summaries
  respect service consent and require support for a response token limit.

### Models and interface

- DSpark speculative decoding alongside MTP, offered only when the selected
  backend advertises the method. External draft GGUF files are validated before
  launch; existing profiles and native overrides remain supported.
- Bundled llama.cpp updated from `b12248` to `b12774`, source commit
  `171527522610996f5f0acf12334e185156ca8f44`, with verified precompiled archives
  and recorded provenance. Model compatibility remains the backend's responsibility.
- The first local model launch focuses the message field when focus remains on
  its launch control. Context status colors stay on the composer ring.
- Simpler backend capability discovery and model settings, plus composer drag
  feedback and attachment counts.

### Distribution and compatibility

- Release preparation targets macOS 13.5+ Apple Silicon (DMG, CPU/Metal) and Ubuntu
  24.04+ x86-64 (DEB, CPU-only), with the pinned backend included. Models and GPU
  drivers remain separate; existing external backends can still be selected.
- Existing settings, conversations, legacy data roots and version 1 conversation
  exports are preserved. Automatic compaction remains disabled until enabled.
- The macOS distribution uses ad hoc signing, without Developer ID signing or
  notarization. Validation and package provenance are recorded in the release notes.

## 1.0.0 — 2026-11-22

The first Straggler desktop release is available for macOS 13.5+ on Apple Silicon
and Ubuntu 24.04+ on x86-64, with llama.cpp `b12248` included. Both packages support
CPU inference; the macOS backend also includes Metal. Linux GPU acceleration uses
an external compatible backend. Models and GPU drivers are supplied separately.

Download the packages and `SHA256SUMS` from
[Straggler 1.0.0](https://github.com/etufarini/Straggler/releases/tag/straggler-v1.0.0).
The macOS package is ad hoc signed, without Developer ID signing or notarization.
The release tag is `straggler-v1.0.0` at commit
`58329a1f0ce35d388c76e8a87208ba481f27fe4f`. The historical Mir.cpp `v1.0.0` tag
remains at its original commit. See [Mir.cpp compatibility](reference/storage.md#earlier-mircpp-installations)
for existing settings and data.

### Chat, files and projects

- Local GGUF chat with streaming responses, model selection and supervised server
  controls in the desktop app.
- Conversations and projects with shared instructions and documents, attachment
  search and cited passages preserved with responses. Sidebar search includes
  attachment text.
- Manual chat compaction with cancellable bounded summaries, preserved originals,
  editable summary dividers and unchanged conversation exports.
- Temporary chats and Ctrl/⌘+Shift+N, memory-only messages and attachments, explicit
  conversion through **Save chat**, and confirmation before leaving or closing.
  Temporary backends disable RAM prompt caching and logging. Straggler attempts
  slot erasure and stops the private process before normal use resumes.
- Optional cloud Chat Completions services with system-keychain credentials,
  explicit verification and first-send consent, declared capabilities and preserved
  local/temporary workflows. Web search is optional.
- Accessible LaTeX formulas with local fonts, plus copy, syntax highlighting and
  expansion controls for code blocks.
- Reusable system prompt presets with atomic native storage, import previews,
  export and copy-based insertion into chat, default and project instructions.

### Models and settings

- Hugging Face search and repository links, version/file selection, memory
  estimates, optional projector selection, gated access guidance and optional
  system-keychain tokens. Downloads use disk checks, resumable transfers and
  SHA-256 verification across split models.
- Existing root-level GGUF discovery plus two nested publisher/repository levels.
  Model folder creation uses the app data directory; selection uses native
  dialogs or the Flatpak FileChooser portal where applicable.
- Unified local/cloud model selection with search and a Download models view.
  Response destinations are identified in the interface.
- A read-only Settings Overview and eight navigation destinations, grouped by
  all models, this computer, and cloud/web services. Model, memory, speed and
  server settings share one page, with configuration management beside Apply changes.
- Generation defaults sent per message to local and supported cloud services
  without restarting, automatic Chat defaults persistence and confirmation before
  loading defaults from a saved configuration.
- Included backend version, build number and upstream release date recorded in
  package metadata. External builds report version/build/commit through
  `llama-server --version`; an independent GitHub lookup displays a release date
  only when the upstream tag matches the reported commit.

### Interface and reliability

- Consistent typography, controls, dark native surfaces, pointer targets and
  accessible keyboard navigation. Shared comboboxes support typeahead, visible
  focus and popup positioning/dismissal.
- Globular-cluster and starfield assets, translucent surfaces and an animated
  assistant presence, with distinct cloud and temporary-chat appearances.
- Settings headers stay outside the scrolling fields viewport. Controls remain
  visible after status notes resize it, including short WebKit viewports.
- Project/attachment source dialogs restore focus after Escape or Close.
- Shared native credential operations preserve account names, validation and
  service-specific errors. Unused renderer factory/controller paths were removed.
- Real native interface captures document the application without fabricated
  inference or hardware readiness.

### Distribution, compatibility and verification

- Application version 1.0.0 is consistent across npm, Cargo, Tauri and the sidebar.
  Existing profile formats, folder/environment controls and version 1 conversation
  exports are preserved. Legacy mir.cpp roots are reused without merging data.
- Native DMG/DEB packages include required backend libraries, licenses and
  provenance. Versioned downloads, checksums and signing status accompany the release.
- Automated validation uses isolated user directories and synthetic local
  HTTP/backend fixtures without model weights or inference services. The required
  workflow covers frontend/browser checks on Linux and native Linux/macOS
  contracts, windows and process lifecycle. Release notes link the successful
  application and package checks for the published source.
- Live system keychain access, Flatpak portal permissions, distribution
  signing/notarization and real inference remain separate integration checks;
  fixture and CI results do not establish those permissions or hardware support.
