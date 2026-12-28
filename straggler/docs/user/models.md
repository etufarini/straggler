# Models and llama.cpp backends

[Documentation](../guide.md) · User guide

[Model folders](#model-files-and-folders) · [Hugging Face](#hugging-face) · [CPU and GPU](#cpu-and-gpu-support) · [External builds](#compile-an-external-llamacpp-backend) · [Switch backends](#select-the-backend-in-straggler)

Use this page to find a GGUF, select a backend, or set up GPU acceleration.
Straggler discovers the devices and options advertised by the selected llama.cpp
build. See [settings and accepted values](../reference/settings.md#model-settings) for
templates, context size, memory, Engram tables, and draft models.

## Choose a model

In the top bar, use the destination button under the configuration selector to
open **Models**. The selector above it shows the active configuration name
or the model name. Use it to load a [saved configuration](server.md#saved-configurations).
Its **Model** part identifies a local GGUF. The optional **Model settings**
part can also be loaded on its own for the currently selected model.
Review compatibility with the chosen GGUF and backend before launching.

The **Models** panel has one searchable list, grouped by destination. Choose **Local** or **Cloud** to narrow the list, or **All** to search both. Search filters
only models and services already loaded. Both here and in **Model settings**,
local files show their relative folder below the filename. Search for words in
any order, such as `q4 v1.3`, to match both the filename and folders.
The current model says **In use**. Local files show their size when known.
**Download models…** opens Hugging Face in a secondary view; **Back to models**
returns focus to that action. Find a model, choose the files and review the download size and available space before confirming. Downloads remain visible in either view. Opening
Models focuses **Search models**, and Escape closes the panel.

### Reuse settings for a GGUF

Open **Models → Model settings** for the selected GGUF, or search for another
one in **Models → Model library**. Set its context, cache formats and GPU layers.
These save automatically. Both the model picker and Model settings
restore saved values when you return. The [scope table](../reference/settings.md#which-settings-follow-a-model)
lists the shared settings.

**Context & GPU** shows the model file size and, when supported, the
[estimated KV cache](../reference/settings.md#memory-estimate). For hybrid models such
as Swift Qwen4-35B-A3B, only the file size appears.

Straggler identifies each GGUF by its normalized absolute path. Two models
with the same filename in different folders can have different settings.
Moving or renaming a file gives it a new identity. Replacing a file at the
same path reuses its settings, so review them before launching.

## Model files and folders

In **Folders & downloads**, the models folder precedes the optional Hugging Face token. **Create models folder** creates `models/` beneath Tauri’s app data
directory for bundle identifier `io.github.etufarini.straggler`. The UI shows the
resolved path before creation. This is separate from conversation storage. The
Linux path is `${XDG_DATA_HOME:-$HOME/.local/share}/io.github.etufarini.straggler/models`;
on macOS it is `~/Library/Application Support/io.github.etufarini.straggler/models`.
**Choose existing folder** uses the system
picker on macOS and Linux. Use the picker's hidden-file control or path entry to
find hidden folders. Cancellation preserves the current folder. Flatpak uses
FileChooser over D-Bus without an external helper fallback. A missing portal
produces an error.

Discovery searches the selected folder and its subfolders at any depth.
It skips directory symlinks inside the tree. If a subfolder cannot be read,
the **Models** panel warns you and keeps results from accessible folders.
Each scan checks up to 100,000 directory entries and opens up to 4,096 GGUF
candidates. If a limit is reached, choose a narrower folder and use **Refresh models**.

The list omits standalone GGUFs with no tensors, such as tokenizer vocabularies,
and identified projectors, adapters, Engram tables and dedicated draft models
(`gemma4-assistant` and `dflash`). Models with integrated MTP remain available.
Unrecognized metadata alone does not hide a file. The backend checks compatibility
when loading the model.

Split models appear once, using the first part. Use the same extension spelling
for every part, such as `.gguf` or `.GGUF`. Local discovery and the Hugging Face
catalog preserve that spelling when looking up the remaining parts.
A model with per-layer embedding metadata and one missing numbered part is
marked in the list so you can select an [alternative Engram table](../reference/settings.md#alternative-engram-table)
if that part held only the table. Empty folders are valid.

## Hugging Face

**All**, **Chat** and **Embedding** narrow the results. Repository tags and
names suggest candidates. Local models use GGUF metadata. Use **All** when
a repository is missing from filtered results. File search also permits
unverified local GGUFs and checks for a pooled vector at startup. Engram
tables serve a different purpose and cannot be selected as embedding files.

Check download size and free disk space here. Running two models needs
additional memory. Sizes alone cannot predict whether both will fit.
Downloading a candidate does not start it. Use [File search](file-search.md#enhanced-file-search)
to start and stop the second model independently.


A token is optional. In **Settings → Folders & downloads**, save or remove a read token
in the operating system keychain: Secret Service on Linux, Keychain on macOS.
It is never saved in settings, browser storage or the download journal. If the
keychain is unavailable or locked, public access remains available and the UI
reports the problem. Flatpak must permit access to its system Secret Service.

Open **Models**, then select **Download models…** and explicitly search for GGUF repositories, paste
`publisher/repository`, or paste an HTTPS Hugging Face repository/file link. Open
a result, choose a file version and optionally an mmproj file documented by its
publisher. **Filter GGUF files** searches the open revision locally. Filtering
keeps the selected file even when it falls outside the results. Check the
selection before downloading. Downloading a projector makes the file available locally. Image
input still requires a compatible model and a backend that reports vision.
**Repository revision** allows a branch, tag or commit; downloads pin the resolved
commit. File sizes indicate download size. Actual memory use depends on context,
cache and device placement.

Review the publisher’s model card and license. Gated repositories may require
license acceptance or approval in your browser plus an authorized read token.
Use **Copy repository link**, complete access there, then retry. Straggler does
not accept licenses or create an account on your behalf.

Files go to `models-folder/publisher/repository/file.gguf`. Space is checked before
transfer. **Pause** keeps `.gguf.part` and its identity sidecar; **Resume** uses
HTTP Range, or restarts safely if the server ignores Range. Restarting Straggler
restores paused downloads without contacting the Hub. Resume is explicit.
**Cancel** removes only matching partial files. Existing unrelated files remain.
SHA-256 must be reported by the Hub and match every part before final files are
published. Split models download and verify as a group, then appear under
**On this computer**. Closing the app pauses active transfers. Failed writes,
interrupted transfers and checksum failures are reported with retry controls.

Opening settings, switching tabs, startup and local model discovery do not
contact Hugging Face. Search, opening/retrying a repository, download and resume
are the network actions. No inference service is contacted by these controls.

### Use image input with a local model

Use a GGUF and compatible image projector, often called an `mmproj` file, whose
pairing is documented by the model publisher. Straggler looks for the projector
beside the model. A compatible build that advertises `--mmproj` can receive the
discovered path at launch when you have granted access to the file. Explicit
`LLAMA_ARG_MMPROJ`, `LLAMA_ARG_MMPROJ_URL`, or `LLAMA_ARG_MMPROJ_AUTO` settings take
precedence over Straggler's automatic pairing.

A model with an associated projector can show **Vision · restart to enable**.
Launch or restart the local server and look for **Vision** by the model. Then
[attach an image](files.md#add-documents-to-a-conversation).

## CPU and GPU support

Straggler manages the backend process; llama.cpp discovers devices and performs
inference. The 1.4.0 packages include llama.cpp `b13710`, source commit
`5090ef2882aa8c665218b633b840ef48afd186c0`. For builds from source, see the
[current backend pin](../development/packaging.md#building-packages).

| Package | Included backend | GPU setup |
| --- | --- | --- |
| macOS Apple Silicon | CPU and Metal | Metal support is included; select from the devices advertised by the backend. |
| Ubuntu x86-64 · CPU | CPU only | Choose this package if you are unsure about GPU compatibility. |
| Ubuntu x86-64 · Vulkan | CPU and Vulkan | Install a compatible Vulkan driver for your GPU. |
| Ubuntu x86-64 · CUDA 12.8 | CPU and CUDA | Install a compatible NVIDIA driver, CUDA 12.8 runtime and cuBLAS. |

In **llama.cpp and hardware**, **CPU only** disables GPU layers.
**Auto** lets llama.cpp choose from its available devices. Device availability,
model compatibility and performance depend on the selected backend, model and
hardware. Automated application and packaging checks verify contracts, resources
and backend identity without model weights; they do not establish real inference
or GPU performance on every computer.

## Choose a Linux GPU backend

For a bundled GPU backend, [install the matching Ubuntu package](../../../README.md#download).
You can also select an external build with any Ubuntu variant. If you want to
compile your own backend, check these prerequisites first.

- **CUDA:** use a supported NVIDIA GPU, compatible NVIDIA driver and CUDA Toolkit,
  and a host compiler supported by that Toolkit. Follow the
  [NVIDIA Linux installation guide](https://docs.nvidia.com/cuda/cuda-installation-guide-linux/)
  and [llama.cpp CUDA instructions](https://github.com/ggml-org/llama.cpp/blob/b13710/docs/build.md#cuda).
  Choose versions that support your GPU; the newest Toolkit is not necessarily
  appropriate for older hardware.
- **Vulkan:** use a GPU and driver supported by llama.cpp's Vulkan backend. Follow
  the [llama.cpp Vulkan instructions](https://github.com/ggml-org/llama.cpp/blob/b13710/docs/build.md#vulkan)
  for the SDK or system development packages. On Ubuntu these include
  `libvulkan-dev`, `glslc` and `spirv-headers`. Install `vulkan-tools` for
  `vulkaninfo` and check that it reports the intended GPU before compiling.
  A software Vulkan device does not provide GPU acceleration.

These are optional backend development steps. They do not require rebuilding
Straggler. The installed app does not install drivers, SDKs or compilers.

## Compile an external llama.cpp backend

Install Git, CMake and a C/C++ build toolchain, plus the prerequisites for the
chosen backend. The [upstream build guide](https://github.com/ggml-org/llama.cpp/blob/b13710/docs/build.md)
covers platform dependencies. Choose one example below to build the same
llama.cpp tag as the [bundled backend](../../desktop/packaging/llama-runtime.json).

For CUDA, after installing a compatible driver, Toolkit and compiler:

```bash
git clone --branch b13710 --depth 1 https://github.com/ggml-org/llama.cpp.git llama.cpp-cuda
cmake -S llama.cpp-cuda -B llama.cpp-cuda/build -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=ON
cmake --build llama.cpp-cuda/build --config Release --target llama-server
```

For Vulkan, after installing its build dependencies and verifying `vulkaninfo`:

```bash
git clone --branch b13710 --depth 1 https://github.com/ggml-org/llama.cpp.git llama.cpp-vulkan
cmake -S llama.cpp-vulkan -B llama.cpp-vulkan/build -DCMAKE_BUILD_TYPE=Release -DGGML_VULKAN=ON
cmake --build llama.cpp-vulkan/build --config Release --target llama-server
```

Keep the build directory and its libraries together. Do not copy only
`llama-server` into another directory. You can inspect the resulting backend
without a model by running, for the chosen build:

```bash
./llama.cpp-cuda/build/bin/llama-server --version
./llama.cpp-cuda/build/bin/llama-server --list-devices
```

Replace `llama.cpp-cuda` with `llama.cpp-vulkan` for the Vulkan example. These
commands inspect llama.cpp; start and stop chat servers from Straggler.

Later llama.cpp releases can be selected as external builds. Follow the build
instructions for that release and review its advertised capabilities; this
example does not establish compatibility with every later version or model.

## Select the backend in Straggler

1. Stop the current server, then open **Settings → llama.cpp and hardware**.
2. Select **Choose external build** and browse to `llama.cpp-cuda` or
   `llama.cpp-vulkan`, then accept with **Use this folder**. Choose the root
   folder containing `build/bin/llama-server`, rather than the executable itself.
   A packaged external build containing `bin/llama-server` is also accepted.
3. Review the backend details. In **llama.cpp and hardware**, choose from its advertised
   devices and options. Changes save automatically.
4. Return to chat and select **Launch server**. Read the server log if startup
   fails or the expected device is unavailable.

Choose only a trusted build. On Linux, if the external `llama-server` has
`libllama-server-impl.so` beside it, Straggler prepends that directory to
`LD_LIBRARY_PATH` for backend checks and server launch only. It skips directories
writable by everyone and paths containing loader separators or dynamic tokens.
If backend checks fail, review **llama.cpp and hardware** before changing model options.

After a backend change, an existing device or cache format can remain visible
even when the new build does not advertise it. Check the available choices
before launch. Straggler validates the selection against the new backend.

To use CPU inference with the selected backend, choose **CPU only** in
**llama.cpp and hardware** and wait for validation. To restore the package's original backend, stop
the server and select **Use bundled version** in **Settings → llama.cpp and hardware**, confirm
with **Use bundled version**, then review Model settings before restarting. On
Ubuntu this restores the backend included in the installed DEB.

Choose the backend folder without saving until you select **Use this folder**.
**Cancel** keeps the previous path. You can show hidden folders or enter a path
in the browser. The folder must contain an executable `build/bin/llama-server`
or `bin/llama-server`. When both are present, the source build takes precedence.

## Check the backend version and release date

Open **Settings → llama.cpp and hardware** to identify the selected backend. The included
backend shows its version, build number, and release date from packaged metadata.
Its updates arrive with the app.
External version/build/commit come from `llama-server --version`, including its
stderr output. Opening **Settings → llama.cpp and hardware** checks the public GitHub API for
the corresponding upstream release. Its publication date is shown only when the
release tag resolves to the commit reported by the binary, including abbreviated
commit hashes and annotated tags. Build-number tags are checked first; stable
semantic versions also check their version tag. This is the upstream release
date, not the date a local binary was compiled.

Release lookups run separately from configuration and server controls, with an
eight-second deadline. Results are cached in memory for five minutes for each
version/build/commit. The lookup sends only candidate upstream tags; no local
paths, models or conversations are sent. It never downloads or changes a backend.
Builds without a usable commit, missing releases and commit mismatches show why
the date cannot be verified. Network errors and API rate limits show a **Retry
lookup** action. Backend startup and chat remain available without this lookup.

External builds can advertise different devices and options. Straggler discovers
those capabilities rather than assuming that every build supports the same
settings.

---

← [Chat and conversations](chat.md) · [Guide index](../guide.md) · [Cloud models](cloud.md) →
