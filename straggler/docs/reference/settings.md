# Settings and environment variables

[Documentation](../guide.md) · Reference

[Model](#model-settings) · [File search](#file-search) · [Chat](#chat-defaults) · [Hardware](#hardware-and-model-performance) · [Server](#server-in-llamacpp-and-hardware) · [Per-model settings](#which-settings-follow-a-model) · [Environment](#environment-controls)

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

See [Save settings and restart](../user/server.md#apply-save-and-restart) for
state labels and [Saved configurations](../user/server.md#saved-configurations)
for configuration actions.

## Model settings

[<img src="../screenshots/desktop-settings.png" alt="Straggler 1.0.0 model settings before choosing a GGUF" width="960">](../screenshots/desktop-settings.png)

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

[File search](../user/file-search.md#enhanced-file-search) defaults to
Standard. Enhanced uses a separate local llama-server on a dynamically
selected loopback port. Its GGUF and device selection are independent of
chat configurations. The embedding server must support authenticated
requests, disabled logging, a disabled web UI and explicit device selection.
Vector storage is limited to 128 MiB per collection. A search can process
up to 32,768 windows and eight million vector components. Reduce the selected
files if the collection exceeds these limits.

## Chat defaults

Open **Chat**. [Default chat history](../user/chat.md#choose-how-much-history-to-send)
applies only to new conversations. Automatic compaction, system prompt,
reasoning, reply style, seven sampling values, seed and longest reply apply to
models on this computer and in the cloud. New chats inherit the default system
prompt. Chats can override system prompt and reasoning from the message box.
Reasoning applies only when the model advertises it. Default reasoning effort
is shared with the selected local model’s **Context & GPU** panel.

Choices save immediately. Text and numeric fields save when they lose focus and
after 600ms without typing. Invalid text stays visible with its validation error
and is not saved. Storage failures keep the edit and provide **Technical details**.
Chat saves leave launch settings and the running server alone. With a [Chat part](../user/server.md#saved-configurations)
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
[choose an external backend](../user/models.md#select-the-backend-in-straggler)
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
identified. See [Resolve an occupied port](../user/troubleshooting.md#resolve-an-occupied-port) before
stopping another program.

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

---

[Guide index](../guide.md) · [Conversation and configuration formats](file-formats.md) →
