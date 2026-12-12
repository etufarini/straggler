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

Straggler 1.1.0 packages target these platforms:

| Platform | Download |
| --- | --- |
| macOS 13.5+ · Apple Silicon (ARM64) | [Download for Mac](https://github.com/etufarini/Straggler/releases/download/straggler-v1.1.0/Straggler-1.1.0-macos-arm64.dmg) |
| Linux · Ubuntu 24.04+ · x86-64 (amd64) | [Download for Ubuntu](https://github.com/etufarini/Straggler/releases/download/straggler-v1.1.0/straggler_1.1.0_amd64.deb) |

Use a graphical session. The Ubuntu package depends on glibc 2.39 and the GTK
and WebKitGTK libraries declared by the package. The published packages target
the architectures above. Windows is outside the native app's supported platforms.

Download [SHA256SUMS](https://github.com/etufarini/Straggler/releases/download/straggler-v1.1.0/SHA256SUMS)
and compare the listed digest with your package before installing. Close an
existing Straggler window before replacing the app. GitHub's automatic source
archives and CI candidate artifacts are separate from the desktop installers.

### macOS

From the directory where you saved the disk image, run:

```bash
shasum -a 256 Straggler-1.1.0-macos-arm64.dmg
```

Open the DMG, drag Straggler to Applications, then open it there. The app is ad
hoc signed and has no Apple notarization. Gatekeeper may block opening it. The
signature checks bundle integrity. If you require a notarized Developer ID
publisher, wait for a signed distribution.

### Ubuntu

From the directory where you saved the package, run the checksum command on
the first line. Compare the digest with **SHA256SUMS** before running the
install command on the second line.

```bash
sha256sum straggler_1.1.0_amd64.deb
sudo apt install ./straggler_1.1.0_amd64.deb
```

APT installs the system dependencies declared by the package. Open Straggler
from the application menu.

### CPU and GPU support

The packages include a pinned llama.cpp backend. Both can run on the CPU, and
the macOS Apple Silicon build also includes Metal. For Linux GPU acceleration,
follow [the external CUDA or Vulkan setup](straggler/docs/models-and-backends.md).
GPU drivers are supplied separately.

To chat, use a supported GGUF model and enough memory to load it. You can
review Settings without a model or inference service. The installed app
starts without Bash or the Python, Node.js, or Rust toolchains and performs no
compilation or tool installation.

[Release notes](https://github.com/etufarini/Straggler/releases/tag/straggler-v1.1.0) ·
[Update or remove the app](straggler/docs/server-and-data.md#update-or-remove-the-app)

[<img src="straggler/docs/screenshots/desktop-chat.png" alt="Straggler 1.1.0 chat with the blue Ready orb and a local test backend" width="960">](straggler/docs/screenshots/desktop-chat.png)

*The blue orb shows the Ready state with a local test backend. No inference was run.*

## Your first chat

1. Open **Settings → Model files**. Select **Choose existing folder** for your
   GGUFs or **Create models folder** to start with an empty folder in the app's
   data directory. To get a model, open **Models** and select **Download models…**.
2. In **Model settings**, choose your model and review its settings. Select
   **Apply changes**, then **Back to chat**. Set reply preferences separately
   in **Chat defaults**.
3. Select **Launch server** and wait for **Ready**. Type a message and select
   **Send message**. Select **Stop response** to keep the text received so far
   and end generation, or **Stop server** to shut down llama.cpp.

Open the status badge to read startup errors. See
[Troubleshooting](straggler/docs/troubleshooting.md) for missing models, occupied
ports, and backend failures. First launch moves focus to the composer when
focus is still on the launch control.

See the [user and developer guide](straggler/docs/guide.md) for tasks such as
organizing projects, backing up data, and setting up optional cloud models or
[web search](straggler/docs/cloud-and-web-search.md#web-search).

## Development

Use the [desktop development guide](straggler/desktop/README.md#setup-and-commands)
for the toolchain, setup commands, and tests.
[Architecture](straggler/docs/architecture.md) explains the responsibilities of
the desktop interface, Rust runtime, and llama.cpp backend. Straggler is written
for humans to read, maintain, and improve.
