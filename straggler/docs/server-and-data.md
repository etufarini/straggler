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
size, check **Model settings → Memory** for the active context and the value
for the next launch.

When no saved configuration is associated, the heading reads **Custom settings**.
The status tooltips explain the next action:

- **Modified:** “Differs from the saved configuration. Save it to keep these values.”
- **Unapplied changes:** “Select Apply changes to use these values.”
- **Restart required:** “Stop and launch the server to use the new values.”

**Apply changes** saves the selected model, its overrides and shared launch
settings across restarts. It leaves named configurations and the running
server untouched.
Saving a configuration also applies the edited server values. Chat defaults save
automatically and apply from the next message, without restarting. Loading a configuration
returns to **Model settings** for review; start the server when you are ready.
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

A saved configuration, also called a profile in the file format, stores the model,
its settings on this computer and your chat defaults. It does not contain folders or conversations.

To save a new configuration:

1. Review your edited settings.
2. In **Model settings**, open **Manage configurations…** and enter a **New configuration name**.
3. Select **Save as new configuration**. If the name already exists, review the
   overwrite confirmation before replacing it.

To reuse a configuration, choose its name from the configuration menu beside **Apply changes**. Confirm replacement when there are unapplied changes. This opens
**Model settings** for review without starting or applying a server. When loading
would change chat defaults, the confirmation says **Also replaces your chat defaults.**
After confirmation, those defaults save immediately; server fields remain in the
draft for **Apply changes**. Use **Save to selected**
to replace a selected configuration after confirmation. **Delete configuration**
also requires confirmation; current settings and conversations remain available.

Names start with an alphanumeric character and accept letters, digits, spaces,
dots, underscores and hyphens, up to 80 characters. Failed writes preserve the
previous file and saved association. See [Profile compatibility](reference.md#profile-compatibility)
for older files and missing-field defaults.

## Update or remove the app

Close Straggler before replacing its package. Application updates include backend
updates; you can also select an existing external build in **Settings → llama.cpp**.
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
