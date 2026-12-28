# Server controls and data maintenance

Learn how to control the local server, save model settings, and maintain your
installation and data. For startup failures, occupied ports, and failed saves,
see [Troubleshooting](troubleshooting.md).

## Start, stop and inspect the server

From chat, select **Launch server** or choose a model and select **Use model**.
Both start llama.cpp with the selected settings. **Ready** means the server is
available for requests. Open the chat status badge for **Start model**,
**Stop model** and model settings. The play and square icons give quick
access to the same local actions. Select the terminal icon to read the
server log. It retains
the latest 300 lines and can include local file paths, so review it before sharing.

**Stop response** cancels generation while preserving partial text. **Stop server**
shuts down the supervised backend. When launch settings change, select **Settings changed · Restart**
in the top bar and confirm to restart with the saved settings.

Closing the app asks you to confirm cancellation, saving and cleanup of its own
server. If saving fails, keep the window open and follow [storage recovery](troubleshooting.md#recover-from-storage-errors).

### Launch the last configuration

After a local server reaches **Ready** outside temporary chat, the next
empty local chat offers **Start model** when the server is off. Check the
model, context and device on the card. Hover over the model name for its
full filename. **Configurations** lets you review and load a saved configuration.
In an existing chat, open the top bar configuration selector and choose
**Launch last configuration**. Reopening Straggler alone never starts a model.

If a stopped cloud model is selected, **Start model** reactivates that
destination. Check the provider before sending. Once a local or cloud model
is ready, choosing a suggestion fills the draft so you can edit it before sending.

The local shortcut uses the model, context, device, port and other launch values
from that run. **Launch server** still uses your latest saved settings. If
these differ, **Settings changed · Restart** offers to switch to them.
A failed launch leaves the previous successful run available.

When a named configuration matched the run, the shortcut also restores its
selection and saved Chat section for this session. Unsaved Chat edits and
conversation overrides are never copied into the launch record. If the run
had no matching configuration, your current Chat selection stays in effect.

Straggler checks the selected backend folder, model access, launch options,
port and any linked configuration and preset again. If the configuration
changed or a resource is unavailable, review the current settings and use
**Launch server**. Files and backend binaries are referenced by location,
so replacing their contents can change results. To clear a damaged record,
close Straggler and move [last-launch-v1.json](reference.md#storage-locations)
to a private backup location.

<a name="apply-save-and-restart"></a>
## Save settings and restart

Model, computer and port choices save immediately. Text and numeric inputs
save when they lose focus or after 600 ms without typing. Straggler validates
each edit against the latest saved settings. If a save fails, correct the
field, select **Retry save** or use **Discard edit**. Other fields can still save. Launching,
restarting and closing wait for pending edits.

**Modified** compares the current values with the included parts of a named
configuration. Use **Update configuration** to replace those parts.
**Settings changed · Restart** compares saved launch values with the running
server. For example, changing CPU threads requires a restart but leaves the
named configuration unchanged. Chat defaults take effect on the next message.

**Overview** summarizes the saved settings. If you have edited the context
size, check **Model settings → Context & GPU** for the active context and the value
for the next launch. The optional [KV cache estimate](reference.md#memory-estimate)
follows edits without reserving memory or blocking launch.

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

Saving activates the new configuration. Its name appears in the top bar and
alongside the GGUF in **Overview → Current setup**, even when the configuration
only includes Chat. To load one, choose its name and review
the list of changes. Confirm **Load configuration** to replace only the included
values. Included model and model settings save on confirmation.
Loading never starts a server. Choosing **Model** alone keeps the current
model settings.

**Chat** applies temporarily. **Chat** links to the active configuration
and lets you edit its temporary values. When included values change, **Update configuration** appears
beside the configuration name in the Settings header. It stays visible as you
scroll. Select it there or in chat and confirm to replace the saved values. You can also use **Update** in the top bar menu.
**No configuration**, deleting the active configuration or switching to one
without Chat restores your defaults. Switching to another Chat part uses its
values over the same defaults. Closing the app ends the temporary selection.
Existing chat-specific prompts and reasoning choices still take precedence.

Open **Manage configurations…** or **Settings → Configurations** to review,
load, rename, duplicate, delete, export or import. Expand a configuration to see
its details. Opening one closes the previous one. The active entry opens by
default. Use **Load** to apply it or the **…** menu to rename, duplicate,
export or delete it. Deleting requires confirmation.

Under **System prompt**, select a saved preset and confirm **Save prompt**.
If the configuration has no Chat part, this adds Chat with your defaults.
Changing this selection does not load an inactive configuration. Use **Edit preset**
to update every linked configuration. Temporary edits to a different prompt
remain in place until you reload or update the configuration.
Opening the configuration list refreshes the saved prompt copies. If the
selected preset changes or disappears after preview, review the configuration
again before loading it. Loading a model leaves other saved configurations
untouched.

**Use custom text** creates an independent copy after confirmation. You can
also select **No system prompt**. Saving changed prompt text with **Update
configuration** replaces a link with custom text. Deleting a preset keeps the
last saved text. Configuration exports include the text without the local
preset identifier. Imported copies can be linked again.

Import creates a separate entry without activating it. Names start with an English
letter or digit and accept English letters, digits, spaces, dots, underscores and
hyphens, up to 80 characters. Failed writes preserve the previous library.
Exported JSON can contain full local paths and prompt text in plain text.
Inspect the file before sharing it. See [Profile compatibility](reference.md#profile-compatibility)
for upgrade and import details.

### Select several saved items

In **Configurations** or **System prompts**, search by name, then choose
**Select**. Click rows to toggle them or use Shift-click for a range.
Command-click (Ctrl-click on Linux) starts selection. With focus in the list,
Command/Ctrl+A selects the visible results, Escape cancels and Delete opens
a review. Changing the search clears the selection.

Choose **Duplicate**, **Export** or **Delete** and review the names. Configuration
exports are ZIP archives with one importable JSON per entry. Prompt exports use
the existing presets JSON format. Keep exports private.

In Configurations, **Edit…** lets you check individual model and chat fields.
**Mixed values** indicates differing saved values. For missing sections,
choose to skip those entries or add the section using defaults. Review each
configuration before saving. To apply a saved change to your current settings,
reload the configuration. The running server stays unchanged.

In System prompts, **Replace text…** matches literal, case-sensitive text.
Expand each match to compare the original and revised prompt. An empty
replacement removes matches. Check the linked configurations before confirming.

**Undo** on the current page reverses the last saved group change if the
affected data still matches. Restoring deleted configurations does not activate
them. Restoring deleted presets leaves detached configuration copies independent.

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
