# Server controls and data maintenance

Learn how to control the local server, save model settings, and maintain your
installation and data. For startup failures, occupied ports, and failed saves,
see [Troubleshooting](troubleshooting.md).

## Start, stop and inspect the server

From chat, select **Launch server** or choose a model and select **Use model**.
Both start llama.cpp with the selected settings. **Ready** means the server is
available for requests. Open the status badge to read the server log; it retains
the latest 300 lines and can include local file paths, so review it before sharing.

**Stop response** cancels generation while preserving partial text. **Stop server**
shuts down the supervised backend. After changing launch settings, stop and launch
it again to clear **Restart required** and use the new configuration.

Closing the app asks you to confirm cancellation, saving and cleanup of its own
server. If saving fails, keep the window open and follow [storage recovery](troubleshooting.md#recover-from-storage-errors).

## Apply, save and restart

Settings distinguish the values you are editing, the saved configuration and the
configuration used by the running server:

| Label | Meaning | What to do |
| --- | --- | --- |
| Unapplied changes | Edited values differ from the applied settings. | Select **Apply changes** to validate and apply them. |
| Modified | Edited values differ from the associated saved configuration. | Save to that configuration, or save a new one, to keep the changes. |
| Restart required | Server launch settings differ from the running configuration. | Stop and launch the server to use the new values. |

**Overview** summarizes the applied settings. If you have edited the context
size, check **Model settings → Essentials** for the active context and the value
for the next launch. The memory bars follow edits without reserving memory,
saving telemetry or blocking launch. A running model can already occupy some
of the reported capacity.

The top bar shows the active configuration name or the model name. **Modified**
tracks only the parts included in that configuration. For example, changing CPU
threads can leave unapplied changes without marking a configuration as modified.

**Apply changes** saves the selected model, its overrides and shared launch
settings across restarts. It leaves named configurations and the running
server untouched. Saving a configuration captures edited values independently
of Apply. Chat defaults normally save automatically for the next message.
Folders are saved separately after you accept and validate a directory.

### Upgrading existing settings

On first use, Straggler initializes `settings-v2.json` with the existing
launch defaults and no per-model differences. It keeps chat defaults,
folder choices and profiles in their original files. No profile is selected
or converted during this step.

Straggler prepares the new file before publishing it and leaves an existing
file in place. If initialization fails, check the configuration directory
permissions and the reported setting. If another program changed the file
during the session, reopen Straggler before applying further changes.
Include the new file in [configuration backups](reference.md#storage-locations).
It contains local paths.

## Saved configurations

From chat or any settings page, open the top bar configuration selector and
choose **Save as new…**. Enter an unused name and include at least one part.
Review the summary next to each checkbox before saving.

| Part | Included values |
| --- | --- |
| Model | The selected local GGUF path |
| Model settings | Context, GPU layers, KV formats, template, reasoning effort, prompt processing, Engram and speculative decoding |
| Chat | System prompt, reasoning, automatic compaction, reply style, seed and reply limit |

For example, save **Model settings** alone to try a memory setup with different
GGUFs. Save **Chat** alone to reuse instructions across local and cloud models.
Device, CPU threads, multi-device settings, port, folders, conversations and
per-chat overrides stay separate.

Saving activates the new configuration. To load one, choose its name and review
the list of changes. Confirm **Load configuration** to replace only the included
values. Model and model settings remain editable until applied or launched.
Loading never starts a server. Choosing **Model** alone keeps the current
model settings, including any edits.

**Chat** applies temporarily. **General → Chat** links to the active configuration
and lets you edit its temporary values. Select **Update configuration** there,
in chat or in Model settings to save edits to the included parts after
confirmation. You can also use **Update** in the top bar menu.
**No configuration**, deleting the active configuration or switching to one
without Chat restores your defaults. Switching to another Chat part uses its
values over the same defaults. Closing the app ends the temporary selection.
Existing chat-specific prompts and reasoning choices still take precedence.

Open **Manage configurations…** or **Settings → Configurations** to review,
load, rename, duplicate, delete, export or import. Deleting requires confirmation.
Import creates a separate entry without activating it. Names start with an English
letter or digit and accept English letters, digits, spaces, dots, underscores and
hyphens, up to 80 characters. Failed writes preserve the previous library.
Exported JSON can contain full local paths and prompt text in plain text.
Inspect the file before sharing it. See [Profile compatibility](reference.md#profile-compatibility)
for upgrade and import details.

## Update or remove the app

Close Straggler before replacing its package. Application updates include backend
updates; you can also select an existing external build in **Settings → llama.cpp and hardware**.
Remove the app through the operating system. Personal settings, conversations,
models and external backends are separate from the application payload. See
[Back up your data](#back-up-your-data) before moving or removing personal files.

## Back up your data

Close Straggler after saving and letting it stop its server. Copy both the active
[configuration and desktop data directories](reference.md#storage-locations) to
your backup location.
Copy each directory in full so conversations, projects and stored files remain
associated. Back up model files and external builds separately if needed.

Before restoring, close the app and retain a copy of the current directories.
Restore each directory to its corresponding location; there is no automatic merge
between backups and existing history. On another computer, review folder paths
and model selections before launching the server.

A JSON conversation export is useful for moving message text and its effective
prompt. Use a full data backup to preserve attachments and project records.
For older installations, identify the active directories using the [Mir.cpp compatibility rules](reference.md#earlier-mircpp-installations).
