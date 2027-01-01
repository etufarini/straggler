<p align="center">
  <img src="straggler/desktop/src-tauri/icons/icon.png" alt="Straggler logo" width="96" height="96">
</p>

# Straggler

Chat with local AI models on your Mac or Linux computer. Straggler manages
llama.cpp from the desktop app. Projects let you share instructions and documents
across chats.

Straggler takes its name from
[blue stragglers](https://science.nasa.gov/missions/hubble/hubble-sees-an-unexpected-population-of-young-looking-stars/),
stars that appear bluer and younger than their neighbors in a star cluster.

## Download

Choose one complete Straggler 1.5.0 package.

| Platform | Hardware | Download |
| --- | --- | --- |
| macOS 13.5+ · Apple Silicon | CPU and Metal | [Mac · Metal](https://github.com/etufarini/Straggler/releases/download/straggler-v1.5.0/Straggler-1.5.0-macos-arm64.dmg) |
| Ubuntu 24.04+ · x86-64 | CPU or unsure which GPU to use | [Ubuntu · CPU](https://github.com/etufarini/Straggler/releases/download/straggler-v1.5.0/straggler_1.5.0_amd64.deb) |
| Ubuntu 24.04+ · x86-64 | Vulkan-compatible AMD, Intel or NVIDIA GPU | [Ubuntu · Vulkan](https://github.com/etufarini/Straggler/releases/download/straggler-v1.5.0/straggler_1.5.0_vulkan_amd64.deb) |
| Ubuntu 24.04+ · x86-64 | CUDA 12.8-compatible NVIDIA GPU | [Ubuntu · CUDA 12.8](https://github.com/etufarini/Straggler/releases/download/straggler-v1.5.0/straggler_1.5.0_cuda-12.8_amd64.deb) |

Download [SHA256SUMS](https://github.com/etufarini/Straggler/releases/download/straggler-v1.5.0/SHA256SUMS)
and compare the listed digest with your package before installing. Close an
existing Straggler window before replacing the app. GitHub's automatic source
archives and CI candidate artifacts are separate from the desktop installers.

Use a graphical session. Ubuntu packages require glibc 2.39 or later and the
GTK and WebKitGTK libraries listed in the DEB dependencies. Windows is outside
the native app's supported platforms.

### macOS

From the directory where you saved the disk image, run:

```bash
shasum -a 256 Straggler-1.5.0-macos-arm64.dmg
```

Open the DMG, drag Straggler to Applications, then open it there. The app is ad
hoc signed and has no Apple notarization. Gatekeeper may block opening it. The
signature checks bundle integrity. If you require a notarized Developer ID
publisher, wait for a signed distribution.

### Ubuntu

In the download directory, replace `PACKAGE.deb` with the filename you chose.
Compare the first command's output with **SHA256SUMS** before installing.

```bash
sha256sum PACKAGE.deb
sudo apt install ./PACKAGE.deb
```

All three DEBs install the same app. To switch variants within 1.5.0, use
`sudo apt install --reinstall ./PACKAGE.deb`. Open Straggler from the application
menu. If you previously selected an external backend, stop the server and choose
**Settings → llama.cpp and hardware → Use bundled version** to use the installed variant.

### CPU and GPU support

Each package includes a pinned llama.cpp backend with CPU support. Ubuntu GPU
packages require compatible drivers. CUDA also requires the CUDA 12.8 runtime
and cuBLAS. Install these separately. See [CPU and GPU setup](straggler/docs/user/models.md#cpu-and-gpu-support)
for device selection and optional external builds.

To chat, use a supported GGUF model and enough memory to load it. You can
review Settings without a model or inference service. The installed app
starts without Bash or the Python, Node.js, or Rust toolchains and performs no
compilation or tool installation.

[Release notes](https://github.com/etufarini/Straggler/releases/tag/straggler-v1.5.0) ·
[Update or remove the app](straggler/docs/user/data-management.md#update-or-remove-the-app)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="straggler/site/assets/desktop-chat-light.png">
  <img src="straggler/docs/screenshots/desktop-chat.png" alt="New chat with the local test backend ready and three draft suggestions to explore an idea, understand a topic or write something" width="960">
</picture>

View full size in [Light](straggler/site/assets/desktop-chat-light.png) or [Dark](straggler/docs/screenshots/desktop-chat.png).

*This development build shows [Straggler Bot](#straggler-bot) in the sidebar. The local test backend reported Ready. No inference was run. Open Chat details at the top right for statistics, attachments and sources.*

The macOS and Ubuntu packages include an isolated runtime for optional
[Run Bash](straggler/docs/user/tools.md#run-bash) for local models.
It starts disabled. Ubuntu amd64 requires KVM access for this feature.

## Your first chat

1. Open **Settings → Folders & downloads**. Select **Choose existing folder** for your
   GGUFs or **Create models folder** to start with an empty folder in the app's
   data directory. To get a model, open **Models** and select **Download models…**.
2. In **Models → Model library**, choose your model and review its settings. Changes
   save automatically. Select **Back to chat**. Set reply preferences separately
   in **Chat**.
3. Select **Launch server** (play icon) and wait for **Ready**. Type a message and select
   **Send message**. Select **Stop response** to keep the text received so far
   and end generation, or **Stop server** to shut down llama.cpp.

File search works immediately. To add semantic matching, open **Settings →
Search → File search**, select **Enhanced** and [choose a local embedding
model](straggler/docs/user/file-search.md#enhanced-file-search).

Open **Server log** (terminal icon) to read startup errors. See
[Troubleshooting](straggler/docs/user/troubleshooting.md) for missing models, occupied
ports, and backend failures. First launch moves focus to the composer when
focus is still on the launch control.

Use the [guide](straggler/docs/guide.md) to find a task or go directly to
[projects](straggler/docs/user/projects.md), [backups](straggler/docs/user/data-management.md#back-up-your-data),
[cloud models](straggler/docs/user/cloud.md) or [web search](straggler/docs/user/web-search.md).

## Straggler Bot

Open **Straggler Bot** next to Settings. Choose a starter or **New bot**, describe
what you want to learn and select a folder or attach files. Under
[Knowledge](straggler/docs/user/bots.md#add-knowledge), optionally add
reference files, public pages or search topics for this bot. **Try on one file**
and **Run** use the selected chat model and require at least 65,536 tokens of context.
With a cloud model, [review sharing permissions](straggler/docs/user/bots.md#run-and-review)
before sending file contents to the provider. API charges may apply.
After a run, open **Overview** for the report and its sources. Use **Explore**
to filter files by topic, read results and review individual documents.
See [Straggler Bot](straggler/docs/user/bots.md) for
scheduling, notes and privacy.

## Development

Start with [desktop setup](straggler/desktop/README.md#setup-and-commands) and
[local checks](straggler/docs/development/testing.md#test-suites).
[Architecture](straggler/docs/development/architecture.md) explains the responsibilities of
the desktop interface, Rust runtime, and llama.cpp backend.

Use the [minimum effective checks](AGENTS.md#verification) for each change and its
dependencies. Expand mandatory testing only for a concrete regression that cheaper
checks would miss. All required CI checks still apply. Before release, run the full
suite and verify the candidate on an Apple Silicon Mac.
