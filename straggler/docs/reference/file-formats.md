# Conversation and configuration formats

[Documentation](../guide.md) · Reference

## Conversation export format

JSON exports use UTF-8 `mir.cpp/conversation` version 1, with optional reasoning.
The name is retained for compatibility with earlier exports. Import also accepts
a plain array of `{role, content}` messages and recognizes `reasoning` as an alias
for `reasoning_content`. Invalid imports leave stored history unchanged.
When present, `localFiles` and `localFileProviders` carry the linked-file marker
and IDs of providers that may have received those contents. Import does not
grant a provider permission to receive files.

Optional `tags` contains up to 20 distinct labels of 1–40 characters. A
`straggler/chats` version 1 bundle holds a nonempty `conversations` array of
individual exports. See [chat transfer](../user/chat.md#export-or-import-a-conversation).

## Profile compatibility

On first access, Straggler validates the legacy profiles and publishes a new
library atomically. Each profile becomes a configuration with all three parts.
Machine settings and the port remain outside the library. Existing libraries
are never merged with legacy files. A failed migration leaves the originals in
place and publishes no partial library. Correct the reported problem before
reopening the library. A missing GGUF can still be migrated, but loading it
requires the model to be available.

The library maps names to setups. A JSON export has `version` 1, `name` and
`setup`. Only checked parts appear in `setup`. The `model` value is an absolute
GGUF path. The `modelSettings` and `chat` objects contain complete sets of
string values for their respective scopes. At least one part is required.
Import accepts a regular JSON file or a legacy `.conf` up to 1 MiB.

Legacy profiles are literal `key=value` data and are never executed. Only the model field
is required on load. Missing fields use independent defaults rather than values
from the current session: port 9931, `q4_0` caches, an empty system prompt, no
custom template, speculative decoding Off, and Auto for other controls. Auto
sampling corresponds to the Default preset.

Unknown or removed keys are ignored. Invalid recognized fields, duplicate
recognized keys or malformed lines reject the entire load, leaving the current
settings available.
Legacy prompts use JSON encoding on one line to preserve multiline Unicode text.
Import, rename and deletion leave the original profile files untouched.

---

← [Settings and environment variables](settings.md) · [Guide index](../guide.md) · [File and web search limits](limits.md) →
