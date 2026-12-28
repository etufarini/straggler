# Settings, formats, and limits

Look up settings, accepted values, and data formats for this checkout. For
application steps, see the [task index](guide.md).

[Model settings](#model-settings) · [Chat defaults](#chat-defaults) ·
[Supported files](#supported-files-and-extraction-limits) ·
[Web search limits](#web-search-limits) · [Storage locations](#storage-locations) ·
[Environment controls](#environment-controls) · [Glossary](#glossary)

## Settings reference

Settings opens **Overview** the first time and reopens the last section
used during the session. Overview displays the saved setup from known app
state. Its rows open the corresponding sections. **Needs attention**
identifies a missing local model or backend. The view makes no network requests.

The **Chat** row shows whether a system prompt is set without
displaying the prompt. **Current setup** shows the GGUF filename, context
and GPU layers. It includes the configuration name only when one is active. With **CPU only**, the summary shows that choice even if a
layer count is saved.

After Overview, Settings has five groups.

- **Conversations** includes Chat and System prompts.
- **Models** includes Model library, Model settings, Configurations and Folders & downloads.
- **Search** includes File search and Web search.
- **Connections** includes Cloud providers.
- **System** includes llama.cpp and hardware, Server and File recovery where available.

See [Save settings and restart](server-and-data.md#apply-save-and-restart) for
state labels and [Saved configurations](server-and-data.md#saved-configurations)
for configuration actions.

## Model settings

[<img src="screenshots/desktop-settings.png" alt="Straggler 1.0.0 model settings before choosing a GGUF" width="960">](screenshots/desktop-settings.png)

Open **Models → Model settings** to edit the selected GGUF directly.
To switch models, use **Model library**. Search by filename or relative folder.
The selected model appears first when it matches the filter. Rows show detected
features and any missing GGUF part. Filtering leaves the selection unchanged.

Under **Context and performance**, **Context & GPU** shows context, GPU layers and [SSD offload](#ssd-offload). Default effort appears here
and in **Chat** when the running server reports levels for that model.
Both controls edit the same model value. Expand **Memory & KV cache**,
**Speculative decoding**, **Engram**, **Prompt processing** or **Chat template**
to review each setting. A paired vision projector appears near the model selector.

Straggler checks the selected backend’s `--help` output. If several controls
are unavailable at once, check for a server inspection warning and review the
build under **llama.cpp and hardware**. The panels explain missing support and
environment overrides. Choosing an external file does not establish compatibility.
An incompatible draft or table may prevent startup.

**Inherited** means the field matches the shared launch default. **Reset to
inherited** removes the override immediately. **Changed · was ‹value›**
compares the field with the active configuration. Choices save immediately.
Typing saves on blur or after 600 ms of inactivity. The same rules cover
device, threads and multi-device options under **System → llama.cpp and hardware**
and the port under **System → Server**.

Open **Model** or start typing with the control focused to filter local GGUFs.
Each word must occur somewhere in the filename or relative folder path, in any
order and regardless of case. For example, `q4 coder` matches `Coder/Model-Q4_K_M.gguf`.
Use the arrow keys to highlight a result and Enter to choose it. Escape closes
the list without changing the selection. Closing the list clears the filter.

The same search is available for saved configurations, system prompt presets
and vision projectors when there are at least eight selectable entries.

**Chat template** defaults to the template embedded in the GGUF. Select
**Custom file…** to choose a local Jinja template with any filename. Selecting
it enables the override; choose **Default** to stop using it. A
`chat_template.jinja` beside the selected GGUF is offered as **Use this file**,
but is never loaded automatically. The selected filename is shown; expand it
to inspect the full path.

The custom template must be readable, nonempty UTF-8 text without NUL characters,
up to 2 MiB. The selected backend must advertise `--jinja` and
`--chat-template-file`. Straggler passes the selected file without editing it or
the GGUF; llama.cpp owns Jinja parsing and model compatibility. A missing or
invalid selected file stops launch instead of silently using another template.
Reasoning, effort and tool controls still use the loaded template's
backend-reported capabilities.

The **Model settings** part includes template, Engram and speculative decoding
selections. Changes to these values can require a restart. Selecting a different
model in the model picker restores its saved values. A saved configuration
can load the model and its settings independently for review. Select **Settings changed · Restart** to
use the new launch values. Editing a file's contents outside Straggler also requires a
restart; content changes are not tracked by these indicators. Saved configurations
reference external files rather than copying or embedding their contents.

Native `LLAMA_ARG_CHAT_TEMPLATE` or `LLAMA_ARG_CHAT_TEMPLATE_FILE` overrides retain
precedence, including explicit empty values. The control identifies the override
variables and is disabled while they are present. Straggler passes the native
environment through unchanged.

| Control | Meaning and default |
| --- | --- |
| Context size | **Auto** lets llama.cpp choose. **Model maximum** stores `0` and requests full model context, which may need more memory. A positive token count requests an explicit size. The active server’s capacity and any change for the next launch appear separately. |
| Keys format / Values format | K/V cache formats default to `q4_0`. Choices come from the selected server's help. Quantized V may require Flash Attention; llama.cpp reports model/backend restrictions. |
| Default effort for this model | Levels come from the loaded model’s chat template. The default is **Template default**. This local default saves automatically without restarting. A chat can override it from the message box. Cloud effort is chosen per chat. |

### Reasoning budget

Open **Model settings → Advanced → Reasoning budget**. Leave the
field empty for **Auto**, or enter a whole number from 0 to 2147483647.
For example, enter `64` to request up to 64 thinking tokens. Restart the
server to apply a change. The setting follows the selected GGUF and is
included in the **Model settings** part of saved configurations. Older
configurations default to Auto.

Straggler passes `--reasoning-budget` at launch only for an explicit value
and a backend that advertises the flag. Auto omits the flag. A native
`LLAMA_ARG_THINK_BUDGET` override takes precedence. If the backend lacks the
flag, a previously saved value stays visible but inactive. Cloud requests
never use this setting.

The backend must recognize the template's reasoning delimiters to enforce the
limit. Some templates ignore it. Zero requests immediate closure of the
reasoning block and can leave thinking in the answer. The total output limit
still covers both reasoning and the answer.

## File search

[File search](files-and-projects.md#enhanced-file-search) defaults to
Standard. Enhanced uses a separate local llama-server on a dynamically
selected loopback port. Its GGUF and device selection are independent of
chat configurations. The embedding server must support authenticated
requests, disabled logging, a disabled web UI and explicit device selection.
Vector storage is limited to 128 MiB per collection. A search can process
up to 32,768 windows and eight million vector components. Reduce the selected
files if the collection exceeds these limits.

## Chat defaults

Open **Chat**. [Default chat history](chat.md#choose-how-much-history-to-send)
applies only to new conversations. Automatic compaction, system prompt,
reasoning, reply style, seven sampling values, seed and longest reply apply to
models on this computer and in the cloud. New chats inherit the default system
prompt. Chats can override system prompt and reasoning from the message box.
Reasoning applies only when the model advertises it. Default reasoning effort
is shared with the selected local model’s **Context & GPU** panel.

Choices save immediately. Text and numeric fields save when they lose focus and
after 600ms without typing. Invalid text stays visible with its validation error
and is not saved. Storage failures keep the edit and provide **Technical details**.
Chat saves leave launch settings and the running server alone. With a [Chat part](server-and-data.md#saved-configurations)
active, these edits stay in memory until you update the configuration or save
a new one. The chat defaults file remains unchanged.

**Reply style** selects a preset; **Fine-tune reply style** exposes individual
values in one column. **Seed** accepts Auto, -1 (random where supported), or an
unsigned 32-bit integer. A fixed seed does not guarantee identical output across
devices or services. **Longest reply** accepts Auto, -1 (no explicit limit), 0
(local prompt evaluation only), or a positive token count. Cloud requests omit
nonpositive token limits so the service can choose its default.

Straggler sends non-Auto numeric generation values with every request. They are
not llama-server launch arguments and do not require restart. A compaction request’s
output limit takes precedence over the default. Unsupported fields are omitted:

| Parameter | Local llama.cpp | OpenRouter | DeepSeek | Mistral | Custom service |
| --- | --- | --- | --- | --- | --- |
| temperature, top_p, presence_penalty, frequency_penalty | Yes | Yes | Yes | Yes | Yes |
| top_k | Yes | Yes | No | Yes | No |
| min_p | Yes | Yes | No | No | No |
| repeat_penalty | Yes | repetition_penalty | No | No | No |
| seed | Yes | Yes | No | random_seed | Yes |
| max_tokens | Yes | Yes | Yes | Yes | Yes |

For OpenRouter, an advertised `supported_parameters` list further restricts the
request; without a list, the service table applies. Missing or unknown telemetry
does not imply support. DeepSeek ignores temperature and penalties while thinking;
its current endpoint documentation also deprecates penalties. Services may impose
additional value ranges. Custom-service support follows the OpenAI-compatible
contract and must be verified with the selected service.

The contract follows the pinned llama.cpp API and request task source,
[Mistral Chat Completion](https://docs.mistral.ai/api/endpoint/chat)
(including `top_k`), [OpenRouter parameters](https://openrouter.ai/docs/api/reference/parameters)
and [DeepSeek thinking mode](https://api-docs.deepseek.com/guides/thinking_mode/).
No inference service is contacted by automated checks.

A field shows an exception note only when a configured service does not accept it:
**This computer only**, **Not sent to ‹service›**, or the shorter supported-service
list. No configured services means no exception notes. OpenRouter counts as
supported here; its per-model filter is applied when sending.

The sampling presets are starting points, not guarantees about a model's responses:

| Sampling preset | Temperature | Top-P | Top-K | Min-P |
| --- | --- | --- | --- | --- |
| Default | Native | Native | Native | Native |
| Focused | 0.6 | 0.95 | 20 | 0 |
| Exploratory | 1 | 0.95 | 20 | 0 |
| Min-P | 1 | 1 | 0 | 0.05 |

Here, **Native** means no explicit override is sent. Explicit presets use repeat
penalty 1 and presence/frequency penalties 0. Changing presets preserves seed,
output length, context, cache and performance settings.

Use **Fine-tune reply style** to adjust individual sampling controls. **Auto** or
an empty field uses the model’s default. These controls influence how the next
token is selected:

| Control | Effect | Accepted explicit values |
| --- | --- | --- |
| Temperature | Higher values allow more varied choices; lower values favor likely tokens. | Nonnegative decimal |
| Top-P | Keeps the most likely tokens whose combined probability reaches this share. | 0 to 1 |
| Top-K | Keeps at most this many likely tokens; `0` disables this filter. | Nonnegative integer |
| Min-P | Removes tokens unlikely relative to the most likely token. | 0 to 1 |
| Repeat penalty | Discourages recent repetition; `1` is neutral. | Positive decimal |
| Presence penalty | Positive values discourage tokens that have already appeared. | Signed decimal; `0` is neutral |
| Frequency penalty | Positive values penalize tokens more as they recur. | Signed decimal; `0` is neutral |

## Hardware and model performance

**Auto** omits the corresponding launch override so llama.cpp can choose. Flash
Attention is automatic. Device names come from `llama-server --list-devices`;
available cache types and split modes come from its help.

| Control | Behavior |
| --- | --- |
| Device | **Auto** lets llama.cpp choose. **CPU only** uses `--device none --gpu-layers 0`. Explicit device names use the selected backend's advertised identifiers. |
| CPU threads | **Auto** or an explicit count. More threads are not always faster. |
| Model on the GPU | GPU layers: **Auto**, **All**, or a count. **CPU only** disables GPU layers regardless of this value. |
| Reading your message | Prompt processing preset; **Default** uses native batch settings. |

| Prompt processing | Batch size | Microbatch size |
| --- | --- | --- |
| Default | Native | Native |
| Low memory | 512 | 128 |
| Large batch | 2048 | 1024 |

Larger batches use more memory and do not guarantee better performance.

When multiple usable devices are available, **Advanced: several devices** exposes
ordered device names, supported split modes, relative device proportions and
fitting margins in MiB. For example, proportions `2,1` request twice the share on
the first device; these are relative weights, not memory sizes. Use nonnegative
proportions with at least one positive value. Margins accept nonnegative integer
MiB values. Values follow device order. Tensor mode is experimental;
margins are fitting targets, not allocation limits. CPU-only startup omits GPU
distribution settings.

### SSD offload

For a large Mixture of Experts (MoE) model, keep the GGUF and all its parts
on a fast SSD, preferably NVMe. The bundled backend advertises
`--moe-cache-fit`. If your selected build lacks this flag,
[choose an external backend](models-and-backends.md#select-the-backend-in-straggler)
that advertises this option.
Select the model, enable **Model settings → Context & GPU → SSD offload**,
then launch or restart the server. Leave GPU layers on **Auto** to start.

The switch asks llama.cpp to size a GPU cache for frequently used experts.
The backend can read other experts from the GGUF as needed. It decides how
much to cache at startup and may skip the cache if the model fits on the GPU
or has no experts. Straggler never moves the file or reserves disk space.
A model can still exceed available memory, and disk reads may slow replies.
Check the server log for the backend's decisions.

The setting defaults to off and follows the selected GGUF. CPU only, zero GPU
layers and tensor split mode prevent enabling it. An existing
`LLAMA_ARG_MOE_CACHE_FIT` takes precedence. If you switch to a backend without
the flag, turn off the saved option or use **Clear unavailable options** before
launching. [Engram loading](#engram-loading) remains independent.

### Memory estimate

**Context & GPU** shows the selected GGUF's file size when known. A separate
**Estimated KV cache** value follows edits to context size and cache formats.
Neither value predicts total memory use or GPU placement.

The KV estimate multiplies context tokens by the block count and the combined
bytes for one row of keys and values. Each row uses the KV head count and its
own head width. The reader can derive a missing width from embedding size
divided by attention head count. The [GGML block layouts](https://github.com/ggml-org/llama.cpp/blob/master/ggml/src/ggml-common.h)
include quantization overhead. For example, 32 values in `q4_0` take 18 bytes.

**Model maximum** uses the GGUF context length. **Auto** uses the active
context only when the same model was launched on Auto. Unknown context, missing
or inconsistent dimensions, per-layer arrays, hybrid or compressed
attention and unrecognized cache formats suppress the cache estimate. An
unknown file size hides the whole summary. Extra files, runtime buffers, layer placement and architecture-specific
cache behavior can change actual use. llama.cpp decides fit at launch.

Memory measurements are optional and approximate. **Unavailable** means a reading
is missing, not that capacity is zero. Missing measurements never block server
controls. Device support depends on the backend and drivers; a backend label does
not establish hardware identity or guarantee a model will fit.

### Alternative Engram table

For a model with a per-layer embedding table, such as Qwen4-35B-A3B, open
**Model settings → Engram → Engram table** and choose **Use alternative file…**.
If the backend supports it, you can select a table even when the model scan
did not detect Engram. Select a compatible `.gguf` or `.gguf_file` that contains only the Engram table.
Choose **Use model’s table** to return to the table distributed with the model.
Canceling the picker keeps the current choice. The Engram table and speculative
decoding can be set independently in the same configuration.

The selector uses the backend’s advertised `--shard` or `--ple` option. An
existing `LLAMA_ARG_SHARD` value takes precedence. If the selected model is
missing a GGUF part and the backend supports selecting a replacement in Settings,
**Review Engram table** next to the model opens the selector. A compatible Engram
table can replace the missing part if it held only that table. llama.cpp checks
that the remaining parts and the table match the model.

### Engram loading

In **Model settings → Engram**, choose how the backend reads the original or
alternative table. This setting does not move files. To use an SSD, keep the
GGUF containing the table on that drive.

| Engram loading | Effect |
| --- | --- |
| Auto (recommended) | Leave the backend default unchanged. The bundled build considers eligible tensors larger than 4 GiB for on-demand reading when supported. |
| On demand (SSD) | Request `--lazy-mode on` to read rows as needed. A fast SSD helps reduce delays. The operating system can cache rows in RAM. |
| Keep in memory | Request `--lazy-mode off` to disable on-demand reading. This can increase memory use. |

The option applies to all tensors the backend marks for lazy reading. It does
not change the model's general loading mode. After restarting the server, look
for `lazy read enabled` beside `per_layer_token_embd.weight` in the server log
to confirm on-demand reading for the table.

The backend must advertise `--lazy-mode` independently of the file selector.
If a saved configuration requests an unsupported mode, use **Clear unavailable options** or
switch backends before launching. Older configurations use **Auto**.
An existing `LLAMA_ARG_LAZY_MODE` overrides only the loading control.

### Speculative decoding

**Model settings → Speculative decoding** offers these choices.

| Choice | Behavior |
| --- | --- |
| **Off** (default) | Disables speculative decoding when the backend advertises `--spec-type`. |
| **Use model's MTP** | Enables `--spec-type draft-mtp` using multi-token prediction components included in the selected model. |
| **Use external MTP file…** | Enables `--spec-type draft-mtp` with the selected MTP GGUF. |
| **DSpark draft file…** | Enables `--spec-type draft-dspark` with the selected DSpark GGUF. Choose a draft trained for the selected model and supported by your backend build. |

File-based modes use the native file picker and pass the selected GGUF using the
advertised `--spec-draft-model` or `--model-draft` option. Canceling preserves the
previous selection. The filename and expandable path remain visible and the
change-file button replaces the draft. Changes apply when the server restarts.

Speculative decoding can improve generation speed and can use additional memory.
Each mode requires backend support. A positive GGUF `nextn_predict_layers`
count suggests embedded MTP. You can also try **Use model's MTP** when
metadata is inconclusive. A model without the required components can fail to
start. Straggler recognizes these models and Gemma 4
targets as potential external MTP matches. DSpark discovery looks for a dedicated DFlash or DSpark
draft header in an adjacent `Target-DSpark*.gguf` file matching the target
stem or its hyphen-delimited prefix. Other naming schemes may go undetected.
When the backend supports the corresponding mode and draft flag, you can
choose an external MTP or DSpark GGUF manually even without a match.
The draft still requires explicit selection. llama.cpp
validates the model and draft pair and determines device placement and other
defaults. If a draft fails to initialize, check the server log for the backend's
diagnostic.

Native speculative type or draft-model overrides, including
`LLAMA_ARG_SPEC_TYPE` and `LLAMA_ARG_SPEC_DRAFT_MODEL` (and legacy draft-model
aliases), take precedence even when empty. The speculative decoding control names
these variables and is disabled while they are present. Custom draft tuning
variables continue through to llama.cpp unchanged. Draft files are selected
explicitly.

## Server in llama.cpp and hardware

The default port is **9931**; valid ports range from 1 to 65535. Supervised servers
listen on `127.0.0.1`, so connections stay on this computer, and starting a server
does not open a browser.

Saving a port checks availability. Select **Check again** to refresh listener details. If the server is running, restart it to use the new
port. Any occupied port blocks startup, even when its listener cannot be
identified. See [Resolve an occupied port](troubleshooting.md#resolve-an-occupied-port) before
stopping another program.

## Supported files and extraction limits

Chat attachments, project files and bot knowledge accept PDFs up to 250 MiB,
Office, OpenDocument and EPUB up to 100 MiB, and other text up to 50 MiB.
Chat images can be up to 25 MiB. Extracted text is limited to 50 MiB per file
and new imports to 128 MiB of text per chat or project. Temporary chats
also retain at most 100 MiB of originals. Bot knowledge has its own 64 MiB total.
ZIP documents allow 2,048 members, 256 MiB expanded and 64 MiB per XML part.
Excel sheets allow up to one million cells including the bounding rectangle.
[Linked folder tools](files-and-projects.md#find-and-read-linked-files) and bot work
items keep their separate limits.

| Format | Content used in requests |
| --- | --- |
| `.txt`, `.md`, `.csv`, `.tsv`, `.json`, `.jsonl`, `.yaml`, `.yml`, `.xml`, `.html`, `.log`, `.toml`, `.ini`, `.sql`, `.py`, `.js`, `.ts`, `.rs`, `.go`, `.java`, `.c`, `.cpp`, `.h`, `.sh` | Text, including BOM-marked UTF-16 and detected legacy encodings |
| .htm, .xhtml, .tsx, .jsx, .css, .mjs, .rb, .swift, .kt, .php, .cs, .vue, .svelte, .scala, .lua, .r, .tex | Source text |
| .odt, .ods | Body text in content.xml, without computing formulas or expanding repeated cells |
| .epub | Local XHTML in reading order. Protected books and external chapter paths are unsupported |
| .rtf | Basic Windows-1252 and Unicode text. Embedded binary payloads are unsupported |
| `.docx` | Document text |
| `.xlsx` | Spreadsheet sheets, excluding uncached formula results |
| `.pptx` | Text in the presentation's declared slide order |
| `.pdf` | Extractable text in page order from an unlocked file |
| `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif` | Chat attachments for models that support vision |

Document extraction omits embedded images and formatting. Scanned PDFs need
a text layer from OCR. Legacy binary Office formats are unsupported.
Separate image attachments are prepared from the first frame and resized to fit
within 2,048 × 2,048 pixels when necessary. See
[local vision setup](models-and-backends.md#use-image-input-with-a-local-model)
and [cloud models](cloud-and-web-search.md#use-an-optional-cloud-model) for
capability checks.

## Web search limits

The default limit is three searches per message, adjustable from one to five.
The hint below **Searches per message** follows the selected service.
It explains how Direct search counts fallback engines or when Tavily uses credits.
Identical searches can be cached in memory for 15 minutes. Direct searches
with no sources can be retried immediately, subject to engine cooldowns.
An access block or rate limit pauses only the affected engine. Straggler
honors the service's retry interval when provided. Direct search also spaces
HTTP requests to each engine by one second and applies a rolling limit per
minute, including the requests that open a Parallel search session. These local
limits reduce bursts on shared networks. An empty result only affects the
current query.
Direct search can spend up to 20 seconds on network work per message,
including page reads. It counts a query and its provider fallbacks as one
search and skips duplicate queries within a message.
The native page reader
only opens public HTTP(S) pages from search results and applies time and size
limits. It reads one page at a time per origin and pauses an origin after an
access block or rate limit. With Tavily, a model-requested page read can send
the URL to Tavily Extract when the native reader cannot retrieve it. An origin
that blocks or rate limits the reader is skipped, including for extraction.
Extraction may use additional credits.

Tavily Search and Extract share a local request limit and pause together if
Tavily rate limits them or reports that credits are exhausted. Cached results
remain available during the pause. **Refresh usage** has a separate limit and
keeps the previous total if Tavily declines the request. Key verification also
retrieves usage. Straggler counts reported credits locally and attempts an
automatic refresh at most once every two minutes after turns that used credits.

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
individual exports. See [chat transfer](chat.md#export-or-import-a-conversation).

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

## Which settings follow a model?

Straggler starts with built-in defaults, applies global values, then applies
the differences saved for the selected GGUF. A field that matches its global
value inherits future changes to that value.

| Scope | Values |
| --- | --- |
| Chat defaults | System prompt, reasoning, automatic compaction, reply style, seed and maximum reply length |
| Selected GGUF | Template, default reasoning effort, reasoning budget, context, both KV formats, GPU layers, SSD offload, prompt processing, Engram table and loading mode, speculative decoding mode and draft file |
| This computer | Device, threads, split mode, device proportions and memory margins |
| Application | Server port |

Chat defaults remain shared across local and cloud models. A provider can
omit unsupported generation parameters.

## Environment controls

Environment controls initialize the global values for a session, before per-model differences apply. An explicitly set `STRAGGLER_*` value
wins over the corresponding `MIR_*` value, then the legacy fallback below.
Explicit empty values at either application prefix still take precedence; invalid
values are reported rather than replaced. The supervised server stays on loopback.

| Control | Legacy fallback / default |
| --- | --- |
| `STRAGGLER_LLAMA_CPP_DIR` | `LLAMA_CPP_DIR` / saved external path or bundled backend |
| `STRAGGLER_MODELS_DIR` | `LLAMA_MODELS_DIR` / saved path |
| `STRAGGLER_CHAT_TEMPLATE_FILE` | `LLAMA_CHAT_TEMPLATE_FILE` / empty (model template) |
| `STRAGGLER_MTP` | `LLAMA_MTP` / `off`. Use `model` for embedded MTP, `file` for external MTP or `dspark` for a DSpark draft. |
| `STRAGGLER_MTP_FILE` | `LLAMA_MTP_FILE` / empty. Absolute GGUF path for `file` or `dspark`. |
| `STRAGGLER_CTX_SIZE` | `LLAMA_CTX_SIZE` / auto |
| `STRAGGLER_PORT` | `LLAMA_PORT` / 9931 |
| `STRAGGLER_DEVICE`, `STRAGGLER_THREADS`, `STRAGGLER_GPU_LAYERS` | Corresponding `LLAMA_*` / auto |
| `STRAGGLER_PROMPT_PROCESSING` | `LLAMA_PROMPT_PROCESSING` / auto |
| `STRAGGLER_GENERATION_PRESET` | `LLAMA_GENERATION_PRESET` / default |
| `STRAGGLER_CACHE_TYPE_K`, `STRAGGLER_CACHE_TYPE_V` | Corresponding `LLAMA_ARG_*` / q4_0 |
| `STRAGGLER_SPLIT_MODE`, `STRAGGLER_TENSOR_SPLIT`, `STRAGGLER_FIT_TARGET` | Explicit values, otherwise native `LLAMA_ARG_*` behavior |

Individual sampling controls use `STRAGGLER_TEMPERATURE`, `STRAGGLER_TOP_P`,
`STRAGGLER_TOP_K`, `STRAGGLER_MIN_P`, `STRAGGLER_REPEAT_PENALTY`,
`STRAGGLER_PRESENCE_PENALTY`, `STRAGGLER_FREQUENCY_PENALTY`, `STRAGGLER_SEED` and
`STRAGGLER_MAX_TOKENS`, with corresponding legacy `LLAMA_*` aliases.

Native `LLAMA_ARG_*` variables pass through unchanged. Template, Engram, SSD offload and
speculative decoding overrides disable their GUI controls as described above. Other explicit GUI
launch arguments take precedence according to llama.cpp's parser. Requests can
override server sampling defaults without changing another client's stored preferences.
Explicit STRAGGLER_*, MIR_* and legacy LLAMA_* generation controls retain their
precedence at startup over the durable chat defaults, including explicit empty values.

## Glossary

| Term | Meaning |
| --- | --- |
| Backend | The selected llama.cpp build that discovers devices and performs inference. |
| Server | The running llama.cpp process supervised by Straggler. |
| Saved configuration | A named selection of Model, Model settings and Chat. A profile is the legacy format. |
| Context window | The token budget shared by instructions, files, conversation, and the reply. A local model's per-request context is the running llama.cpp slot capacity. |
| Token | A unit of text counted by the model backend. |
| Summary | A saved account of older exchanges used to reduce the next request's context. |
| Attachment | A file copied into a conversation's storage, or held in memory during a temporary chat. |
| Project file | A stored document shared across a project's chats when included. |
| Linked-folder file | An original accessed under a folder grant, with permissions controlled by Tools. |
| Projector | A companion model file used by a compatible vision model to process images. |
