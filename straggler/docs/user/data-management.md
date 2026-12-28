# App maintenance and backups

[Documentation](../guide.md) · User guide

## Update or remove the app

Close Straggler before replacing its package. Application updates include backend
updates; you can also select an existing external build in **Settings → llama.cpp and hardware**.
Remove the app through the operating system. Personal settings, conversations,
models and external backends are separate from the application payload. See
[Back up your data](#back-up-your-data) before moving or removing personal files.

## Back up your data

Close Straggler after saving and letting it stop its server. Copy both the active
[configuration and desktop data directories](../reference/storage.md#storage-locations) to
your backup location.
Copy each directory in full so conversations, projects and stored files remain
associated. Back up model files and external builds separately if needed.

Before restoring, close the app and retain a copy of the current directories.
Restore each directory to its corresponding location; there is no automatic merge
between backups and existing history. On another computer, review folder paths
and model selections before launching the server.

A JSON conversation export is useful for moving message text and its effective
prompt. Use a full data backup to preserve attachments and project records.
For older installations, identify the active directories using the [Mir.cpp compatibility rules](../reference/storage.md#earlier-mircpp-installations).

---

← [Local server and configurations](server.md) · [Guide index](../guide.md) · [Troubleshooting](troubleshooting.md) →
