# Straggler user and developer guide

Straggler is a desktop app for chatting with local GGUF models and organizing
conversations and files in projects. Use this guide to find a task, look up a
setting, or work on the app and its packages.

[Get started](#get-started) · [User guide](#use-straggler) · [Reference](#look-up-a-setting-or-fix-a-problem) · [Development](#develop-and-release-straggler)

## Get started

- <a name="getting-started"></a><a name="what-you-need"></a><a name="open-the-app"></a>[Requirements and installation](../../README.md#download)
- <a name="configure-your-first-chat"></a>[Start your first chat](../../README.md#your-first-chat)
- [Find your way around the app](#find-your-way-around)

## Use Straggler

### Conversations

- <a name="chat-and-conversations"></a><a name="start-a-chat-and-set-its-instructions"></a>[Chat and conversations](user/chat.md)
- <a name="format-a-message"></a>[Format a message](user/chat.md#format-a-message) ·
  <a name="formulas-and-code"></a>[Formulas and code](user/chat.md#formulas-and-code) ·
  <a name="use-reasoning-controls"></a>[Use reasoning controls](user/chat.md#use-reasoning-controls)
- <a name="temporary-chats"></a>[Use a temporary chat](user/chat.md#temporary-chats)
- [Choose how much history to send](user/chat.md#choose-how-much-history-to-send)
- <a name="compact-a-long-chat"></a>[Summarize earlier messages](user/chat.md#compact-a-long-chat)
- <a name="edit-or-regenerate-a-response"></a>[Edit or regenerate a response](user/chat.md#edit-or-regenerate-a-response) ·
  <a name="reopen-or-delete-a-conversation"></a>[Manage saved chats](user/chat.md#find-or-organize-a-conversation) ·
  <a name="export-or-import-a-conversation"></a>[Export or import a chat](user/chat.md#export-or-import-a-conversation)
- <a name="system-prompt-presets"></a>[Reuse system prompt presets](user/chat.md#system-prompt-presets)

<a name="working-with-files-and-projects"></a>

### Files, projects and tools

- [Repeat a task across files with Straggler Bot](user/bots.md)
- <a name="read-edit-and-run-code-in-a-linked-folder"></a>[Use tools in a linked folder](user/tools.md#read-edit-and-run-code-in-a-linked-folder)
- <a name="add-documents-to-a-conversation"></a>[Attach files](user/files.md#add-documents-to-a-conversation)
- <a name="searching-chat-attachments"></a>[Search files and review passages](user/file-search.md#search-attachments-and-project-files)
- <a name="create-and-organize-projects"></a><a name="change-archive-or-delete-a-project"></a>[Manage projects](user/projects.md#create-and-organize-projects) ·
  <a name="shared-instructions"></a>[Share instructions](user/projects.md#shared-instructions) ·
  <a name="shared-files-and-context-limits"></a>[Manage the file context budget](user/projects.md#shared-files-and-context-limits)

### Models, search and server controls

- <a name="model-files-and-folders"></a>[Choose a model](user/models.md#choose-a-model) · [Choose a models folder](user/models.md#model-files-and-folders) ·
  <a name="hugging-face"></a>[Download models from Hugging Face](user/models.md#hugging-face)
- <a name="cpu-and-gpu-support"></a><a name="choose-a-linux-gpu-backend"></a><a name="compile-an-external-llamacpp-backend"></a>[CPU and GPU setup](user/models.md#cpu-and-gpu-support) ·
  <a name="select-the-backend-in-straggler"></a>[Switch backends](user/models.md#select-the-backend-in-straggler) ·
  <a name="llamacpp"></a>[Check the backend version](user/models.md#check-the-backend-version-and-release-date)
- <a name="use-an-optional-cloud-model"></a>[Configure optional cloud models](user/cloud.md#use-an-optional-cloud-model)
- <a name="web-search"></a>[Search the web](user/web-search.md#web-search)
- <a name="start-stop-and-inspect-the-server"></a>[Start, stop and inspect the server](user/server.md#start-stop-and-inspect-the-server)
- <a name="apply-save-and-restart"></a>[Save settings and restart](user/server.md#apply-save-and-restart) ·
  <a name="saved-configurations"></a>[Save configurations](user/server.md#saved-configurations)
- <a name="update-or-remove-the-app"></a>[Update or remove the app](user/data-management.md#update-or-remove-the-app) ·
  <a name="data-backups-and-compatibility"></a><a name="back-up-your-data"></a>[Back up or restore data](user/data-management.md#back-up-your-data)

## Look up a setting or fix a problem

- [File search settings](reference/settings.md#file-search) · [Web search limits](reference/limits.md#web-search-limits)
- <a name="settings-reference"></a><a name="model-settings"></a><a name="speed-and-performance-in-model-settings"></a><a name="alternative-engram-table"></a><a name="speculative-decoding"></a><a name="server-in-model-settings"></a>[Model and server settings](reference/settings.md#model-settings) ·
  <a name="chat-defaults"></a>[Reply settings and defaults](reference/settings.md#chat-defaults)
- <a name="supported-files-and-extraction-limits"></a>[Supported files and limits](reference/limits.md#supported-files-and-extraction-limits) ·
  [Glossary](reference/glossary.md)
- <a name="storage-locations"></a><a name="earlier-mircpp-installations"></a>[Data locations and compatibility](reference/storage.md#storage-locations) ·
  <a name="conversation-export-format"></a><a name="profile-compatibility"></a>[Conversation and configuration formats](reference/file-formats.md) ·
  <a name="environment-controls"></a>[Environment controls](reference/settings.md#environment-controls)
- <a name="server-controls-and-troubleshooting"></a><a name="other-common-problems"></a>[Troubleshoot common problems](user/troubleshooting.md#other-common-problems) ·
  <a name="resolve-an-occupied-port"></a>[Free or change a port](user/troubleshooting.md#resolve-an-occupied-port) ·
  <a name="recover-from-storage-errors"></a>[Recover from storage errors](user/troubleshooting.md#recover-from-storage-errors) ·
  <a name="linux-memory-protection"></a><a name="recover-from-a-backend-failure"></a>[Recover from backend or memory errors](user/troubleshooting.md#recover-from-a-backend-failure)

## Develop and release Straggler

- <a name="development-and-architecture"></a><a name="local-development"></a>[Set up development](../desktop/README.md#setup-and-commands) ·
  <a name="run-the-checks"></a>[Run the checks](development/testing.md#test-suites) ·
  <a name="development-disk-usage"></a>[Manage build artifacts](../desktop/README.md#build-artifacts)
- [Browser and backend fixtures](development/fixtures.md) · [Tool fixtures](development/tool-fixtures.md)
- [Performance diagnostics](development/performance.md) · [Visual checks](development/testing.md#optional-visual-diagnostics)
- [File recovery on macOS](development/decisions/macos-file-trash.md)
- <a name="architecture"></a>[Architecture and runtime behavior](development/architecture.md)
- <a name="packaging-and-releases"></a><a name="building-packages"></a><a name="macos"></a><a name="ubuntu"></a><a name="release-candidates-and-approval"></a>[Build packages](development/packaging.md) · [Validate and publish a release](development/releases.md)
- <a name="published-downloads"></a>[Published packages and checksums](../../README.md#download)
- <a name="release-history-and-compatibility"></a>[Changelog and previous release tags](CHANGELOG.md)

## Find your way around

Choose **Appearance** in the top bar to switch between **Light**, **Dark** and **System**.
Straggler starts in Dark until you choose a mode. System follows changes to the operating
system appearance. The desktop app saves the choice with your other interface preferences.
Blue identifies local chats and bots, purple identifies cloud chats, and teal identifies settings.
Temporary chats keep the destination colour and add a dashed top border and a Temporary label.

The top of chat keeps the model selector, server status and server controls
accessible. Open the model selector to search, choose or refresh models; **Use model**
starts the server with that selection. Open the chat badge for model controls or select the
terminal icon for the local server log. Use the sidebar for conversations, projects and Settings.

Open **Chat details** at the right of the top bar. A static colored bar beside
the heading follows the status shown below it, from loading through reasoning
and writing. The panel also shows response speed, tokens, elapsed time, any
reported cost, attachments and sources. A dash means the
backend did not report that value. Close the panel to give that space back to
the conversation.

For local replies in the [development version](CHANGELOG.md#unreleased),
**First token** includes prompt preparation and saving up to
the first text or reasoning received by the app. **Prefill** is the server's
prompt processing rate. **Processed** and **Cached** count newly evaluated
and reused prompt tokens. These server figures describe the latest reported
step when tools require multiple requests. **Speed** measures output generation.

Wide windows remember the sidebar and details preferences separately from
saved configurations and browser preferences. At 1100 px or less, details open
over the conversation. Below 900 px, use **Open navigation** for the sidebar.
Below 600 px, details open from the bottom. Press Escape or select the area
outside a temporary panel to close it. Resizing preserves the desktop layout.

## Which version this guide describes

This guide follows the source tree. See [Unreleased](CHANGELOG.md#unreleased)
for changes since the latest release. For the published packages, use the
[1.4.0 guide](https://github.com/etufarini/Straggler/blob/straggler-v1.4.0/straggler/docs/guide.md).
