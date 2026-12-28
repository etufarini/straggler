# Linked folder tools

[Documentation](../guide.md) · User guide

[Review changes](#review-and-apply-file-changes) · [Recover files](#undo-changes-and-recover-deleted-files) · [Run Bash](#run-bash) · [Find files](#find-and-read-linked-files) · [Privacy](#linked-folder-sharing-and-privacy)

<a name="read-edit-and-run-code-in-a-linked-folder"></a>

## Read, edit and run Bash in a linked folder

All linked-folder tools, including [Run Bash](#run-bash), require a regular
chat, a model that advertises tool support and at least 65,536 tokens of
context. For local models this is the running llama.cpp slot size. For API
models it is the provider’s declared context. Bash also requires a local
model and an available VM.
Open **Tools** in the message bar
and select **Link folder…**. **Read files** enables listing, finding, searching
and reading. The folder and its permissions are remembered for this chat.
Turn off **Read files** to pause access, or select **Unlink folder** to forget
the folder and discard pending changes. If the folder moved or its system
permission expired, use **Change folder…** to link it again.

Below this minimum, or when the context is unknown, the folder
stays linked and messages are sent without file tools or folder instructions.
For local models, increase the active context in **Model settings**. For API
models, refresh the provider's model list or choose a model with a larger
declared context. You can also attach the file directly.
A `q8_0` K/V cache is recommended for file-tool work.

### Review and apply file changes

**Edit files** starts off in a new chat. Choose **Ask first** to review changes
before applying them. **Automatic** immediately applies editing and moving
inside the linked folder and still asks before deleting. Set a policy for each
action under **Edit permissions**. The heading shows **Custom** when the
combination differs from both presets. Actions set to **Off** are hidden
from the model. Changes to ordinary hidden files and directories always
require approval. Save settings using the controls in **Tools**.

When editing or Run Bash is enabled, Straggler asks the active model to
identify file writes requested in your latest message. In Bash mode the plan
can also flag a new file without a specified name. Planning uses an additional
request to the active model. After each confirmed write, Straggler sends an update
when context allows. The update reports applied changes, proposals awaiting review
and outstanding paths from the plan. If the answer ends early or reaches its token
limit, Straggler can make one recovery attempt for remaining targets when there is
room in context. Each tool call uses the selected edit permissions.

If the model reaches its response token limit, you can still review proposals it
already completed. Straggler lists outstanding paths and available errors in the
chat. Expand **File activity** for available rejection and conflict details and
to see which limit ended the tool work.

To edit, send a request such as “Find `pippo` in `notes.txt` and replace it with
`pluto`.” Say “every occurrence” for repeated text, or provide surrounding text
to identify one occurrence. For a single target, Straggler first tries an
exact match. If that fails it checks for a unique match allowing differences
in line endings, then typographic quotes, dashes and nonbreaking spaces.
Such a match always requires review, even in Automatic. Check the original
passage and proposed change before applying. Replacing all occurrences
requires an exact match.

Each message allows one file change per path.
Include all replacements for the same file in that message so the model can
group them into one edit. The model can still read the file to verify an
applied change. Edits that require approval must fit a 24 KiB preview, counting
before-and-after text together. For large changes, review smaller parts
across multiple messages. Select **Apply** or **Discard** before sending
another message, which expires pending changes. If a review cannot start, the
preview stays open so you can resolve the error and retry. If the file changed
after the proposal was prepared, request a fresh edit. **Apply all** follows
the proposal order and stops at the first error. The preview
includes folders Straggler will create. Move and rename never overwrite the
destination. Deletion moves a file or empty folder to Straggler’s private
recovery store on macOS and the system Trash on Linux. The item and its recovery
location must be on the same filesystem. If an external edit prevents safe recovery during
**Apply**, Straggler shows the sibling path that retains the displaced version.

### Read file activity

**File activity** in the assistant reply shows the current action and its
relative path when available. Expand it to see the sequence of calls, the
line ranges returned by reads, and each outcome. When a later listing of the
same folder completes without a partial result, the earlier failed listing
stays in the details and drops out of the **Needs attention** count.
A proposed change appears as
**Awaiting approval** when its preview is ready. Select **Review** to jump to
that preview. After **Stop**, a write whose result has yet to be verified shows
**Outcome unconfirmed** until the file change history confirms publication.
The activity list stays in memory for the chat's most recent reply.

### Review folder instructions

When the root of the linked folder contains an `AGENTS.md`, **Use AGENTS.md**
lets you review and approve its instructions. Straggler includes up to the
first 8 KiB and asks for fresh approval if the file changes. These instructions
cannot change app permissions and remain subject to Straggler’s rules.

### Undo changes and recover deleted files

Use **Undo** on an applied change, **Undo all** for one response, or
**Restore files to before this message** to also undo later messages in reverse
order. Straggler checks the affected paths before restoring them and reports
conflicts caused by external changes. Undo history is stored with the chat and
requires access to the same linked folder after restart. Straggler retains up
to 16 MiB of recent file change history per chat. Deleting the chat removes
its snapshots.

On macOS, **Settings → File recovery** lists items independently of the chat.
Choose **Restore** and select the original folder. Straggler keeps the item if
the original location is occupied or the folder has changed. **Delete
permanently** asks for confirmation for that item.

Use **Select** to restore or permanently delete a group. Review the list in
the native dialog. For restoration, choose each original folder when prompted.
Cancelling before the transfer leaves all items in place. Straggler checks
each destination before starting. If a transfer fails after work begins,
completed changes remain in place. Review the refreshed list before retrying.
Permanent deletion cannot be undone.

The store holds up to 256
items and 64 MiB of payloads. If it fills up, restore or clear items before
deleting more. Older macOS deletions recorded in system Trash still use the
original Undo behavior when macOS allows access.

### Run Bash

With a **local** model that meets the file tool requirements, choose
**Tools → Link folder…** and enable
**Run Bash**. It starts off, including after an upgrade. Bash, listing,
finding, searching, reading and editing share one offline workspace for
the reply. Calls run in order. A command can test an edit immediately,
and a file read sees the latest validated command changes. Turn Bash off
for direct file access, document extraction or image reading.

Start with a small project containing only material you want the model to
read. Straggler copies eligible UTF-8 files into a temporary Linux VM when
the first workspace tool runs. It skips ignored paths, links, special files,
documents, protected names and files over 1 MiB. The folder walk is bounded
at 2,048 entries, 12 levels and 16 MiB of text. Ordinary files can contain
secrets, even when their names look safe. Remove sensitive content first.
Project instructions and scripts can also influence the model.

- **Read only** keeps the project copy read-only. Scripts can use `/tmp`.
- **Read and write** requires **Edit files → Edit and create**. The model
  can change its copy and test edits before you review them. Deletions require
  the separate Delete permission. A rename appears as a deletion and creation.
  The move tool needs both Move and Delete permissions. Use read_file again
  before overwriting a file that has changed.
- **Ask first** prompts before each command. Declining ends command execution
  for the turn. **Automatic** lets the model run commands independently.
  Neither setting applies edits to the original folder without your review.

Try “Run the tests, fix the failing function, run the tests again and explain
the change.” Expand each Bash result in chat to see its command, exit code,
elapsed time and bounded output. The guest includes Bash, BusyBox utilities,
Python 3, ripgrep, jq, make and GCC. It has no network, host mounts or package downloads.
Dependencies must already be present. Builds target Linux and the guest CPU.
Keep requested files under `/workspace`. Use `/tmp` only for disposable build
intermediates. A successful command alone cannot confirm file delivery.

Straggler checks planned file writes against the final review. When a new
file is missing and the answer identifies a single matching text file directly
under `/tmp`, Straggler can recover it for review before the VM closes.
This requires write permission and an unused destination. Links, protected
names, binary files and files over 1 MiB are ineligible. Review limits still
apply. Otherwise Straggler can ask the model to finish missing writes with
structured file tools. Only one recovery attempt is allowed. A failed or
incomplete plan can prevent recovery. Check the review before closing the
chat. Temporary paths are never links to files on your computer.

Each update replaces the pending diff. A reverted edit disappears from
review. If the diff is invalid, file tools pause until a command restores a
reviewable state. The status shows whether a later command exited successfully
without changing the diff. Check the command and output to see what it tested.
Check the proposed paths and diffs before using **Apply** or **Apply all**.
The existing conflict checks, history and Undo rules apply.

Each command starts in `/workspace` in a fresh shell. Files persist across
calls in this reply. Stop response cancels the VM. The temporary filesystem
disappears on teardown, including on failure. Approved changes and their Undo
records remain. A turn permits 30 Bash attempts, up to 30 seconds per command and
300 seconds of guest communication and execution. The guest has two virtual
CPUs, 1 GiB of RAM and separate limits on processes, file sizes and storage.
If isolated execution is unavailable, commands cannot run on the host.

### Repeated tool calls

For all linked-folder tools, Straggler looks for repeated sequences of one
to three calls with the same arguments and results. After two matching
sequences the model is prompted to change strategy. Starting the same
cycle again stops tool use and requests a summary of incomplete work.
A changed diff or a confirmed file action resets the comparison. The
existing 50-round and context limits still apply.

### Find and read linked files

File tools skip links, special files and protected paths such as `.git`, `.env`,
credential folders and private keys. The standard SSH key names `id_rsa`,
`id_dsa`, `id_ecdsa`, `id_ed25519`, `id_ecdsa_sk` and `id_ed25519_sk` are
protected with or without the `.pub` suffix. Ordinary hidden files such as
`.github/workflows/ci.yml` can be read. Reading supports text files up to 1 MiB,
including detected legacy encodings and UTF-16 with a byte order mark. Editing
and overwriting require UTF-8 text.

PDF, Word (`.docx`) and Excel (`.xlsx`) sources up to 10 MiB can be read as
extracted text. Scanned PDFs need OCR first. Converted text is read-only and
its line numbers refer to the extraction. Extraction limits include 10 MiB of
text, 64 MiB of expanded Office archive data and one million cells per Excel
sheet. Straggler reuses extracted text for up to four recently read documents
per turn, with a combined 16 MiB limit. It extracts the text again if the file
changes. Listing and finding can locate these documents. Text search works
line by line on UTF-8 files and skips converted documents.

A local model that advertises vision can inspect one linked PNG, JPEG, GIF
or WebP per response with **Read files** enabled. Images up to 10 MiB are
decoded locally and sent to the running model at up to 768 pixels on the
longer side. Only the first frame is used. The tool is unavailable for API
models. A reply can still describe the image in chat history.

File results are bounded by the available context. Each read reports which
lines it returned, whether any were shortened and where to continue. The
model can resume a long line at the next Unicode character. Under context
pressure the model may receive a summary of earlier listings, searches and
file matches with sample paths and a continuation offset. Reaching
the end of a requested range may leave other parts of the file unread. If the
response reaches the tool limit before the whole file is read, chat reports
the coverage. When a list, find or search result includes `next_offset`, the model
can request another page with the same filters. Each page uses the current
folder contents, so changes between pages can shift results. If a result is
truncated without a continuation, narrow the folder or query, or request
fewer surrounding lines. Straggler accesses linked files on demand and
manages its own copies of attachments.

The model can find files using root-relative globs with `*`, `**`, `?`,
character classes and alternatives such as `src/**/test[0-9].{js,ts}`.
Text search is literal and case-sensitive by default. You can ask the model
to ignore case, use a Rust regular expression, restrict matches to a file
pattern such as `**/*.rs`, or include up to ten nearby lines on each side.
For example, ask “Find function declarations in Rust files under src and
show one line of context.” Search returns one result per matching line.

Listing, finding and searching skip common generated directories such as
`node_modules` and `build`. They apply nested `.gitignore` rules from the
linked folder, including escapes, character classes and negations. A rule
cannot reopen a file inside an excluded parent. Rules are cached per turn.
Global Git settings are never loaded. Very large rule sets can limit discovery.
A scan visits up to 8,192 entries and 12 levels. Text search stops opening
files once it has scanned 8 MiB. Narrow the folder to search larger projects.
Files excluded from discovery can still be read by exact path when they pass
the file access rules.

### Linked folder sharing and privacy

Before sharing linked file contents with an API provider, Straggler shows a
notice for that provider. Earlier replies can also contain excerpts from the
folder. A different provider or service address requires separate approval.
Web search is unavailable in chats that use linked files. JSON exports and
imports retain the linked-file marker and the provider IDs associated with it.
Folder links, approval, and undo snapshots stay in local app storage. Link a
folder separately when using an imported chat or a branch.

See the [macOS recovery design](../development/decisions/macos-file-trash.md) for storage and
durability details. The [manual benchmark](../../desktop/tests/fixtures/file-tools-benchmark/README.md)
uses synthetic files to exercise the tool controls.

---

← [Projects](projects.md) · [Guide index](../guide.md) · [Straggler Bot](bots.md) →
