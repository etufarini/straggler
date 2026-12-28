# Recover deleted linked files in Straggler on macOS

[Documentation](../../guide.md) · Development

For restore and permanent removal, see [Undo changes and recover deleted files](../../user/tools.md#undo-changes-and-recover-deleted-files).

<a name="proposal"></a>
## Decision

On macOS, Straggler moves files and empty folders to a private recovery store
through verified directory handles. The source and store must share a filesystem.
A cross-filesystem move fails with the source intact. Recovery works without
Full Disk Access and remains available after chat deletion. Linux continues
to use system Trash.

## Evidence and options

Before the private store was added, Straggler recorded changes in a per-chat
journal. Its `Trash` adapter used `Folder::transfer_verified` to move from the
verified parent without clobbering the destination and checked the moved item's
version. The macOS adapter opened the system Trash directly.
[Folder operations](../../../desktop/src-tauri/src/file_tools/folder.rs)
· [Trash adapter](../../../desktop/src-tauri/src/file_tools/trash.rs)
· [File tool guide](../../user/tools.md#read-edit-and-run-code-in-a-linked-folder)

[PR #94](https://github.com/etufarini/straggler/pull/94) explored Finder recovery.
The [Foundation Trash API](https://developer.apple.com/documentation/foundation/filemanager/trashitem%28at%3Aresultingitemurl%3A%29)
accepts a URL after the source check. Even with a
[file reference URL](https://developer.apple.com/documentation/foundation/nsurl/filereferenceurl%28%29),
the API provides no documented way to require the approved file version at
the moment of the move. Direct access to system Trash can fail under sandbox
permissions and lacks Finder's original-location metadata.

## Storage and recovery

The [native store](../../../desktop/src-tauri/src/file_tools/recovery.rs) keeps a
record and payload per operation outside the chat directory. The
[journal](../../../desktop/src-tauri/src/file_tools/journal.rs) references the
operation by UUID. Records include the linked root identity, relative path,
version and transaction state. Private recovery paths and payloads stay out
of model requests and chat exports.

The store checks ownership and permissions, rejects symlinks and extended ACLs
on recovery directories and records, and limits storage to 256 operations and
64 MiB. Each payload counts at the larger of its logical and allocated sizes.
A full store blocks new deletions. Journal pruning must never discard the last
copy. Older system Trash records retain their original Undo behavior.

Before moving an item, the store requests a full flush of the staged record
and directory. It flushes both sides of the move before recording completion.
After interruption, retrying checks the stored version against both locations.
If the state is uncertain, the item remains available for investigation.
Completed records remain while the journal references them.

[Restore](../../../desktop/src-tauri/src/file_tools/mod.rs) from Settings requires
a fresh grant for the original root and a free destination. Permanent removal
requires confirmation for the selected item or group.

## Validation before rollout

1. Cover same-filesystem file and empty-folder round trips, restart with the same
   grant, and legacy journal reads. Verify restored bytes and metadata and ensure
   occupied destinations remain intact.
2. Cover changed source and parent, stale permissions, malformed records, invalid
   storage identifiers, cancellation, full storage, cross-filesystem moves and
   partial writes. Check recovery after interruption at each state transition.
   Assert that failed checks preserve the original or the recoverable copy.
3. Check that deleting a chat leaves items available for native recovery and that
   tool results, exports and errors omit private storage paths and contents.
4. Run Linux and macOS native checks. On macOS, validate the ordinary build and a
   signed sandboxed build using disposable files and a picker-granted directory,
   without Full Disk Access. Check explicit restore, conflicts, app restart and
   loss of the folder grant. Keep automated filesystem tests in temporary roots.

## Native store validation

The signed Store Check build in [PR #97](https://github.com/etufarini/straggler/pull/97)
used a native picker grant and disposable files. An archived file survived chat
deletion and restart. Restore rejected a different folder, preserved an occupied
destination, and recovered the original bytes with a fresh picker grant.
Cancelling permanent removal kept the archived item.

Host filesystem tests cover interrupted process transitions. Abrupt power
loss remains untested.

---

← [Release validation and publication](../releases.md) · [Guide index](../../guide.md)
