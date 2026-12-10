# Recover deleted linked files in Straggler on macOS

This design record explains the macOS recovery decision, from the original
proposal to the implemented store and its validation. For the user procedure,
see [Undo changes and recover deleted files](files-and-projects.md#undo-changes-and-recover-deleted-files).

## Proposal

Store deleted items in Straggler's private application data on macOS. Move and
restore each item through open directory handles, using the existing file tool
permissions and version checks. Keep the existing Linux Trash integration. Finder's
**Put Back** applies to items in the system Trash. The proposed macOS recovery
action is **Undo** in Straggler.

Start with files and empty folders on the same filesystem as the recovery store.
Reject a cross-filesystem delete with the item intact. This preserves the current
same-filesystem requirement and avoids copying content, metadata or extended
attributes during a move. Do not request Full Disk Access.

## Evidence and options

Before the private store was added, Straggler recorded changes in a per-chat
journal. Its `Trash` adapter used `Folder::transfer_verified` to move from the
verified parent without clobbering the destination and checked the moved item's
version. The macOS adapter opened the system Trash directly.
[Folder operations](../desktop/src-tauri/src/file_tools/folder.rs)
· [Trash adapter](../desktop/src-tauri/src/file_tools/trash.rs)
· [File tool guide](files-and-projects.md#read-edit-and-run-code-in-a-linked-folder)

The closed Foundation draft in PR #94 passes an absolute file URL to
`trashItemAtURL`. The source check runs before Foundation acts on the URL. The
API documents the resulting Trash location but provides no contract for moving
through the verified directory handle or comparing the approved file version.
A reference URL identifies an object across path changes, but the Trash API
does not document using that identity as a condition of the move. The existing
mock tests passed on Linux and exercise the journal and preflight checks. The
draft's Finder and sandbox behavior remain unverified. [PR #94](https://github.com/etufarini/straggler/pull/94)
· [Foundation Trash API](https://developer.apple.com/documentation/foundation/filemanager/trashitem%28at%3Aresultingitemurl%3A%29)
· [Apple file reference URLs](https://developer.apple.com/documentation/foundation/nsurl/filereferenceurl%28%29)

| Option | Effect and cost |
| --- | --- |
| Use the system Trash through open handles | Retains the existing move and containment checks. Trash directory permissions can prevent the operation, and this approach does not provide Finder's original-location metadata. |
| Use Foundation for system Trash | Offers native Trash placement and the possibility of Finder recovery. Requires evidence that the final mutation uses the approved item, including when a path changes, and native validation of Finder and sandbox behavior. |
| Use Straggler's private recovery store | Lets Straggler enforce the same file identity, folder grant and no-clobber rules on delete and restore. Requires durable recovery records, bounded storage and a way to restore after a chat is removed. |

## Storage and recovery

- Keep one authoritative record per deleted item in a native, app-owned store.
  Use the existing operation UUID as the storage key after validation. Record
  the linked root identity, original relative path, parent plan, file version
  and transaction state. The chat journal refers to the UUID. Absolute recovery
  paths and stored file contents stay out of model requests and chat exports.
- Open the private store without following symlinks. Verify its owner, permissions
  and filesystem before moving anything. Keep the current review and automatic
  delete policies at the native grant boundary. Reuse the current version and
  destination checks for both directions. A changed parent, occupied destination,
  or expired grant stops the operation and leaves the recoverable item in place.
- Save the pending record before the move and mark it complete only after checking
  the stored item. Restore uses the same ordering. On restart compare both
  locations against the record to finish or roll back an interrupted transition.
  When neither state can be verified, keep the record and payload and show a
  recovery error. Define durability for the move and record writes on supported
  filesystems before enabling the feature.
- Give users an app-owned recovery view independent of chat history. Disconnecting
  a folder or deleting a chat preserves recoverable items. Restoring requires a
  fresh grant to the matching root and the original location must be free. Keep
  reading existing macOS system Trash records with their current behavior. A
  downgrade must leave the private records and payloads available to a compatible
  build.
- Bound retained item count and total bytes separately from the chat journal's
  metadata limit. When the store is full, refuse new moves and explain how to
  recover or clear items. Require explicit confirmation for permanent removal.
  Journal pruning and recovery must never remove the last copy automatically.
  [Native journal](../desktop/src-tauri/src/file_tools/journal.rs)
  · [Grant and undo entry points](../desktop/src-tauri/src/file_tools/mod.rs)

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

The native store runs on macOS. Each operation has a
private directory keyed by its UUID, with a record and a payload outside the
conversation directory. The store accepts up to 256 operations and 64 MiB of
payloads, using the larger of each payload's logical and allocated sizes
reported by the filesystem. The private records contain version metadata and
relative paths.

The store requests a full storage flush for the staged record and directory
before a move and for both sides of the move before recording completion.
Storage with extended ACLs on the recovery directories or records is refused.
A restore
verifies the record and keeps the payload if the destination is occupied. If a
process stops mid-operation, reopening the store and retrying compares the
stored version with the items at both locations before removing a record.
The host filesystem tests exercise interrupted process transitions. They do
not simulate an abrupt loss of power.

The chat journal keeps its existing format and refers to the recovery operation
by UUID. The recovery store keeps its completed record until the journal no
longer references the operation. Settings requires the user to select the
original root again for a restore and confirms permanent removal per item.
