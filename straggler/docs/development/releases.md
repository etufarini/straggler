# Release validation and publication

[Documentation](../guide.md) · Development

## Release candidates and approval

The optional packaging workflow builds macOS GUI packages and sandbox
diagnostics, exercises a signed sandboxed Store GUI, and builds Ubuntu DEBs.
It uses native ARM64 and x64 runners and retains packages and test evidence as
Actions artifacts. To trigger it, replace `YOUR_BRANCH` with the branch name.

```bash
gh workflow run backend-packaging.yml --ref YOUR_BRANCH
```

The [development checks](testing.md#continuous-integration) use test
fixtures. Before release, run the full checks on the candidate and verify
installation and replacement, native dialogs, permissions, dependency notices,
and signing/notarization on each supported platform. Candidate artifacts are for
review and publication requires separate approval. No GPU workload or hardware
inventory is a release gate.

Use semantic versions. The exact version, full candidate SHA and release notes
require explicit approval before tagging or publishing. Record the source commit,
successful check and packaging runs, backend pin, published targets, signing status
and unverified boundaries in the release notes. Never replace a published binary
with different bytes under the same filename, move a published tag or delete a
remote branch without approval.
Keep successful and failed check runs under normal GitHub retention.

### Release layout and publication checklist

Use the [published downloads](../../../README.md#download) as the template. Replace `VERSION` with the Straggler version without a leading
`v` and `CUDA_VERSION` with the validated CUDA major and minor version.

| Platform | Hardware | Complete package |
| --- | --- | --- |
| macOS Apple Silicon | CPU and Metal | `Straggler-VERSION-macos-arm64.dmg` |
| Ubuntu amd64 | CPU | `straggler_VERSION_amd64.deb` |
| Ubuntu amd64 | Vulkan-compatible GPU | `straggler_VERSION_vulkan_amd64.deb` |
| Ubuntu amd64 | Compatible NVIDIA GPU | `straggler_VERSION_cuda-CUDA_VERSION_amd64.deb` |

1. Stage the four verified installers in a clean directory. Generate a single
   `SHA256SUMS` with one SHA-256 digest and bare filename per installer. Check
   all four entries before upload. Omit standalone backend archives, separate
   GPU checksum files and CI diagnostics from the release assets.
2. Put a **Downloads** table near the top of the release notes, before the
   changelog. Use the rows above with supported OS versions and direct links
   under `releases/download/straggler-vVERSION/`. Link `SHA256SUMS` immediately
   below it. Explain how to choose one package, verify it and switch Ubuntu
   variants. Match the [README downloads](../../../README.md#download), backend
   requirements and changelog to the approved release.
3. After approval, publish the four packages and `SHA256SUMS`. GitHub adds
   two source archives automatically, for seven visible assets. Verify the
   published tag commit, download links, filenames and GitHub asset digests
   against the local candidates. Download the published `SHA256SUMS` and
   verify it against all four packages again.

See the [changelog](../CHANGELOG.md) for release history and
[Mir.cpp compatibility](../reference/storage.md#earlier-mircpp-installations) for existing data.

---

← [Desktop packaging](packaging.md) · [Guide index](../guide.md) · [Recover deleted linked files in Straggler on macOS](decisions/macos-file-trash.md) →
