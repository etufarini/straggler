# Storage and migration

[Documentation](../guide.md) · Reference

## Storage locations

Settings and conversations use separate directories. The published desktop
packages use these paths on Linux and macOS:

| Data | Location |
| --- | --- |
| Saved folders | `${XDG_CONFIG_HOME:-$HOME/.config}/straggler/paths.conf` |
| Saved launch settings and model overrides | `${XDG_CONFIG_HOME:-$HOME/.config}/straggler/settings-v2.json` |
| Last successful local launch (includes paths) | `${XDG_CONFIG_HOME:-$HOME/.config}/straggler/last-launch-v1.json` |
| Chat defaults | `${XDG_CONFIG_HOME:-$HOME/.config}/straggler/chat-defaults.conf` |
| Saved configurations | `${XDG_CONFIG_HOME:-$HOME/.config}/straggler/configurations-v1.json` |
| Preserved legacy profiles | `${XDG_CONFIG_HOME:-$HOME/.config}/straggler/profiles/*.conf` |
| File search preferences and private derived vectors | `${XDG_DATA_HOME:-$HOME/.local/share}/straggler/desktop/file-search.json` and `search-vectors/` |
| Hub download journal (no token; restores paused) | `${XDG_DATA_HOME:-$HOME/.local/share}/straggler/desktop/huggingface/downloads.json` |
| Conversations, attachments, projects, preferences and session lock | `${XDG_DATA_HOME:-$HOME/.local/share}/straggler/desktop/` |

The path notation means: use `XDG_CONFIG_HOME` or `XDG_DATA_HOME` when set to a
nonempty value; otherwise use `.config` or `.local/share` under your home folder.
Model files and external backends stay in the folders you selected. Desktop
storage is separate from browser conversations and preferences.

Conversation attachment originals live under `conversations/<UUID>/attachments/`.
Project records live under `projects/<UUID>/project.json`, with extracted text in
`files/<UUID>.txt`. Identifiers are validated, writes are atomic and saves are
serialized.

## Earlier Mir.cpp installations

Straggler was previously named Mir.cpp. For each configuration/data root, an
existing `mir.cpp/` directory is reused when `straggler/` is absent. Its data and
session lock stay in place. If both directories exist, `straggler/` takes
precedence; nothing is copied, merged or deleted. Apply this rule independently
to configuration and data when locating a backup.

External backend metadata accepts `straggler-build.conf` or the legacy
`mir-build.conf`; the new filename takes precedence. Old `llama-launcher` settings
migrate atomically only when Straggler configuration is absent, with originals
preserved. Previous shell installations are not upgraded automatically, and the
old v1.0.0 terminal installer does not install the desktop app. Back up shared
settings and data before removing an old installation.

---

← [File and web search limits](limits.md) · [Guide index](../guide.md) · [Glossary](glossary.md) →
