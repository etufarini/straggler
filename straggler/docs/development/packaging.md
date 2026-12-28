# Desktop packaging

[Documentation](../guide.md) · Development

Prepare native packages with the validated llama.cpp build and check a release
candidate before publication. For published packages and user installation, see
[Download](../../../README.md#download).

## Building packages

Run the commands below from `straggler/desktop`, after `npm ci` and the host
platform setup. Build on the matching target operating system and architecture.
Plain `npm run bundle` builds the Tauri app without preparing the pinned backend;
use the packaging tools to produce a package containing that backend.

Use llama.cpp's semantic releases as candidates when a new model or a relevant
fix warrants a backend update. Use a later numbered build when it contains a
needed fix ahead of the next semantic release. Verify the `llama-server` flags and
HTTP contracts that Straggler uses on each update, and ship the validated pin with
the next Straggler package.

[`packaging/llama-runtime.json`](../../desktop/packaging/llama-runtime.json) pins the precompiled
[llama.cpp b13710](https://github.com/ggml-org/llama.cpp/releases/tag/b13710)
for fixes to [multimodal MoE cache sizing](https://github.com/ggml-org/llama.cpp/pull/35356)
and [Muse tool arguments](https://github.com/ggml-org/llama.cpp/pull/35590).
The manifest records the exact source commit,
each archive's SHA-256 digest, the version reported by `llama-server --version`, the
build number and the GitHub `published_at` of the pinned `bNNNN` release. To refresh
metadata while deliberately updating a pin, run
`python3 packaging/backend.py --refresh-release-metadata --version VERSION`
from the desktop directory with the selected version in place of `VERSION`.
Review the changed JSON. Preparation verifies
archives, copies only required executables/libraries, and includes both licenses
and provenance. It rejects unsafe archive paths and unknown external dependencies.
A failed preparation preserves the previous result. `prepare` and `bundle` accept
`--archive /path/to/archive.tar.gz` for an existing official archive, still verified
against the pinned digest. Without `--archive`, preparation downloads the pinned
upstream archive. Model weights are never bundled or downloaded by these commands.

### Isolated Bash resources

Standard Apple Silicon and Ubuntu amd64 bundles build the matching Linux
guest from `desktop/packaging/bash/`. Package filenames, licenses and SHA-256
digests are recorded per architecture. Cache verified packages under
`packaging/generated/bash/<architecture>`. Review upstream security fixes,
licenses, corresponding source availability and redistribution notices
before distribution. Updating a pin requires rebuilding the guest and
running the [guest checks](tool-fixtures.md#isolated-bash-fixtures).
The guest resources include the kernel, compressed initramfs and a
`packages.json` inventory of package versions, licenses and SHA-256 digests.

The macOS build signs a dedicated helper with the virtualization entitlement.
Store and diagnostic variants omit it. The amd64 DEB depends on
`qemu-system-x86` and requires user access to `/dev/kvm` for Bash. Never
elevate the app or change device permissions during launch. Test an installed
package with and without virtualization and verify that normal chat still
works when Bash is unavailable.

### macOS

Build on Apple Silicon with Xcode command line tools.

```bash
python3 packaging/macos.py bundle --target aarch64-apple-darwin
```

The packager creates the GUI and a DMG with an Applications shortcut.
Output is under
`packaging/generated/build/<target>/release/bundle/macos/`. Libraries, helper and
app are signed and checked; the DMG copies the signed app without rebuilding it.
Use the default ad hoc signature for local checks. For Developer ID distribution, use
`--signing-identity "Developer ID Application: YOUR IDENTITY"`, then notarize and
staple the candidate using Apple's tooling before publishing. The packager does
not notarize, upload or publish. See
[Tauri signing guidance](https://v2.tauri.app/distribute/sign/macos/).

#### Run macOS package diagnostics

`prepare` verifies and stages the backend without compiling. To stage only the
backend, replace `bundle` with `prepare` in the platform's command. With `bundle`,
`--probe` builds a separate sandbox diagnostic under `generated/build-probe/`,
with no chat window. It checks backend version/help and writes an isolated report.
Its `--select-model` runtime option performs an optional CPU loading check through
the native picker; no model is downloaded. Loading diagnostics are separate from
normal development and do not establish inference performance. Sandboxed variants
are development diagnostics, separate from the published desktop packages.

The package workflow also builds the Store GUI with `--app-store`,
`--store-check`, and `--debug` on the matching runner. The Store variant
supports persistent model-folder permissions. The automated test exercises
the signed GUI, bundled backend discovery, isolated storage, and attachment
persistence through `tests/package-smoke.mjs` without model weights. A check
of live picker grants requires a signed build and manual interaction. See the
[workflow](../../../.github/workflows/backend-packaging.yml) for the commands and
evidence.

Store Check builds are validation
artifacts. A Mac App Store release requires its own signed package and approval.

#### Verify macOS permissions on a release candidate

For each Apple Silicon DMG candidate, one Apple Silicon Mac running a
supported macOS version is sufficient.

1. In an isolated account, test both a clean install from the DMG and an
   upgrade from the previous release. Check that the installed app's
   `Info.plist` declares
   `LSMinimumSystemVersion` as `13.5`. Use `vtool -show-build` on the app
   executable, backend helper and every bundled dynamic library. Each macOS
   `minos` value must be 13.5 or earlier.
2. Open the app, check the interface and native dialogs, and confirm that the
   app can read its bundled backend metadata. Save a disposable credential,
   reopen the app, verify access and remove the credential. Check the behavior
   when the account's Keychain is locked or access is denied.

Record the build, variant, macOS version tested and binary checks separately.
Running the app on macOS 13.5 itself, including in a VM, is optional. If you
skip it, record that gap in the release notes and mark the optional test
as skipped. A confirmed
incompatibility on any supported version blocks release.

The [desktop development guide](testing.md#macos-keychain-diagnostic)
also describes an optional login Keychain check that runs without a package.

#### Verify Store permissions

These manual checks apply to the sandboxed Store variant and do not gate the
desktop DMG. Record the build and macOS version with the Store Check results.

- In a signed Store Check build, choose a disposable external model folder
  through the native picker. Quit and reopen the same test session, and confirm
  that the folder is still readable. An empty folder is sufficient.
- In that build, archive a disposable linked file, unlink the folder, and quit
  and reopen. Cancel the restore picker and confirm the item remains available.
  Select the original folder with **Restore** and confirm the original bytes.
  See the [recovery design](decisions/macos-file-trash.md#validation-before-rollout)
  for collision and failure cases.

### Ubuntu

Build on Ubuntu 24.04+ with the matching architecture, Tauri prerequisites,
`patchelf` and `dpkg-deb`:

```bash
python3 packaging/ubuntu.py bundle --target x86_64-unknown-linux-gnu
```

The packager also accepts `aarch64-unknown-linux-gnu` on ARM64. Packages are under
`packaging/generated/build-ubuntu/<target>/release/bundle/deb/`. From that
directory, substitute the name of the built DEB in
`sudo apt install ./<package>.deb` and open Straggler from the application menu.
The native executable is `/usr/bin/straggler-desktop`; private backend files live
under `/usr/lib/straggler/backend/`, and licenses/provenance under
`/usr/share/doc/straggler/`. There is no public launcher command or direct-model CLI.

The packager patches backend library lookup to `$ORIGIN`, extracts the actual
DEB into temporary storage, compares its backend/resources, verifies dynamic
loaders and checks the GUI's embedded assets and backend version/help. No model
is loaded. Runtime dependencies include glibc 2.39+, WebKitGTK 4.1, GTK 3,
libstdc++, OpenMP and OpenSSL 3; older distributions are not claimed compatible.

### Ubuntu GPU variants

The optional packaging workflow runs the following command after the amd64
CPU build, with the verified CUDA libraries and driver in a temporary directory.
Use the same command on Ubuntu with the CPU DEB and runtime paths substituted.

```bash
python3 packaging/ubuntu_gpu.py CPU.deb --cuda-runtime /path/to/runtime
```

The script verifies the pinned Vulkan and CUDA archives, replaces the private
backend and its provenance and license, and updates Debian metadata and
checksums. It extracts both DEBs, compares the desktop executable and Bash
guest with the CPU package, and repeats the resource, loader and version/help
checks. The CUDA libraries and driver are only used during verification.
When updating llama.cpp, review the matching CUDA runtime archive and SHA-256
in the workflow alongside the backend manifest.

Check installation and replacement between
variants and record which checks were simulated or skipped.

---

← [Performance and retrieval diagnostics](performance.md) · [Guide index](../guide.md) · [Release validation and publication](releases.md) →
