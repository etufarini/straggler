# Troubleshooting

[Documentation](../guide.md) · User guide

Find the steps to recover from a local server, storage, or setup problem. Start
with the symptom shown in the app and use **Technical details** or the server
log when a fallback or restart needs more context.

## Resolve bot issues

| Symptom | What to check |
| --- | --- |
| **Incomplete analysis** | Expand **Show details** and use **Retry** for failed files. If a citation still fails, inspect the [source passage and table format](bots.md#verify-a-source-passage). Keep the original file available. |
| A result still needs review | Read the quoted passage. A missing date convention or conflicting sources may require your judgment even after successful processing. |
| Tag comparison did not finish | Existing tags are safe. The next **Run** retries [comparison](bots.md#compare-and-merge-tags) without a settings change. |
| A merged tag appears before the report changes | Allow the [queued update](bots.md#compare-and-merge-tags) to finish with an authorized model ready. |
| The summary is missing | Select **Overview**. Check [report coverage](bots.md#read-the-report) and use **Build report** if available. |

## Resolve an occupied port

1. Open **Settings → llama.cpp and hardware → Server** and inspect the available listener details.
2. Prefer another available port if the existing program needs to keep running.
   Enter the new port and select **Check again**.
3. If you intend to stop the unrelated program, select **Close programs using it**
   and review the confirmation. This requests normal shutdown with SIGTERM.
4. If it remains after that attempt, **Force quit…** requires a separate
   confirmation before sending SIGKILL.

Straggler rechecks process identity before signaling and never elevates
process-control permissions. A listener it cannot identify still blocks launch.

## Recover from storage errors

Saving errors appear beside the composer. Keep the window open, check free space
and write permissions for the [data directory](../reference/storage.md#storage-locations), then select
**Retry saving** to write the current conversation. New chats and conversation
switching wait while text is unsaved; Settings, logs and server controls remain
accessible.

If history could not be loaded, fix the storage problem and select **Retry
loading**. Failed response edits keep the editor open and preserve the previously
saved response.

### Desktop preferences

**Couldn’t load preferences** means Straggler kept the original
`ui-preferences.json` in the [data directory](../reference/storage.md#storage-locations).
Layout changes work for this session. New cloud and search permissions require
a successful save. Check **Technical details** before dismissing the notice.
For an unknown field, reopen the file with a compatible version of Straggler.
For example, 1.3.0 cannot read `webSearchEnabled` saved by a newer build.
Avoid changing preferences in 1.3.0 after this error because that version can
replace the file with defaults. For a damaged file, close the app and preserve
the original before restoring a known good backup. Restart after recovery.

**Couldn’t save preferences** means the change was rolled back. Check free
space and write access, then try the change again. Dismissing either notice
only closes that notice. A new failure will appear again.

## Recover from a backend failure

An explicit fatal backend failure sets **Needs restart**. Confirmed memory
exhaustion shows **Not enough memory**. To recover:

1. Read **Technical details** and the server log.
2. Stop the server.
3. Review context size, choose **Low memory** prompt processing, or select a
   smaller supported model as appropriate to the error.
4. Apply the settings and launch the server again.

Straggler does not change settings automatically. A healthy HTTP endpoint does
not clear a fatal failure; a new server run does. Generic compute errors are not
labelled memory exhaustion without supporting evidence, and recoverable allocation
warnings alone do not block chat.

## Other common problems

| Symptom | What to check |
| --- | --- |
| No GGUF models found | Select a readable models folder containing supported GGUF files, then refresh models. Subfolders are searched; an empty folder is valid but offers no model to load. |
| Backend unavailable | In source development, select an existing external build. For a package missing its included backend, reinstall the package or choose an external build. |
| Unsupported option or device | Read the server log and review explicit settings against the selected backend's advertised capabilities. Different builds may support different options. |
| Reasoning unavailable | Check the running template's advertised capabilities. Separate reasoning is shown only if the server returns it. |
| Context full | Open **Context** to [free up space](projects.md#shared-files-and-context-limits). [Summarize earlier messages](chat.md#compact-a-long-chat), exclude files or increase the supported context and restart. |
| Native services unavailable | Open the native app. A plain browser preview cannot access the desktop services or run local chat. |
| Source build fails | Check Node/Rust versions, Tauri prerequisites, dependency downloads and free disk space. Follow [Local development](../../desktop/README.md#setup-and-commands) for setup. |

## Linux startup waits for memory headroom

Free memory used by other applications or choose a model and settings that
need less memory. Check the **Memory** panel for the kernel limit and pressure
monitoring status. If the server stops under sustained pressure, any partial
reply remains available under the usual chat rules. See
[Linux memory protection](../development/architecture.md#linux-memory-protection) for how
the launch check, kernel limit, and pressure monitor interact.

---

← [App maintenance and backups](data-management.md) · [Guide index](../guide.md)
