# Files and projects

Choose how to give a model access to documents and files in Straggler. Attach
files to keep copies in one chat, add project files to share them across chats,
or link a folder to work with originals under explicit permissions.

[Attach files](#add-documents-to-a-conversation) ·
[Manage projects](#create-and-organize-projects) ·
[Search files for context](#search-attachments-and-project-files) ·
[Use linked-folder tools](#read-edit-and-run-bash-in-a-linked-folder)

## Straggler Bot

Use [Straggler Bot](straggler-bot.md) to repeat a task across local files.
The bot reads the originals selected in the native picker and saves its own results.

<a name="run-and-review"></a>[Run and review](straggler-bot.md#run-and-review) ·
<a name="read-the-report"></a>[Read the report](straggler-bot.md#read-the-report) ·
<a name="explore-the-results"></a>[Explore the results](straggler-bot.md#explore-the-results) ·
<a name="starter-behavior-and-sharing"></a>[Starter behavior and sharing](straggler-bot.md#starter-behavior-and-sharing)

## Add documents to a conversation

Select **Attach files** in the message composer, use **Choose files** under
**Attachments** in [Chat details](guide.md#find-your-way-around), or drop files
onto the native app window. The details button shows the number of files.

Choose **Select** in Attachments to remove several chat copies together.
Review the names before confirming. This permanently removes the copies from
the chat, including a temporary chat, and leaves original source files intact.

Straggler extracts text, labels it with the
filename, and keeps attachments in insertion order. The available context
determines whether each file goes in full or as
[searched passages](#search-attachments-and-project-files). Original source
files remain untouched.

Straggler stores a copy of each attachment and its extracted text. **Download**
works even after the source file has moved. **Remove** deletes the stored copy and
text; deleting a conversation removes its attachments too. A failed read remains
visible for removal without becoming a saved attachment.

Dragging files into the window highlights the composer with **Drop to attach**, as
well as the existing right-panel dropzone. The composer remains visible when that
panel is collapsed. **Attach · 2** shows the number of attached files in the chat;
failed or still-reading uploads are not counted as attached. See [supported files and extraction limits](reference.md#supported-files-and-extraction-limits).

## Create and organize projects

Use **Project details** to hide or show the instructions and files beside
the chats. Dropping files or choosing to review files reopens the panel.

Use **Tags…** to add comma-separated tags. Search **All projects** with
`#work` to find projects whose tags contain “work”.

Choose **Export project…** and **Save ZIP** to export an unencrypted archive.
It includes instructions, tags, all stored project text (including excluded
files), chat records with reasoning, and original chat attachments. Straggler
keeps only extracted text for project documents. External originals, linked folders,
permissions and unsaved drafts are excluded. Protect the ZIP as private data.
The ZIP is for offline use. **Import JSON** accepts chat JSON, not project ZIPs.

Use **Duplicate…** in an active project’s menu to create an independent, unstarred
project with its instructions, stored project text (including excluded files),
and all saved chats with their attachments. A missing attachment stops the copy.
Linked folder permissions, drafts and search indexes are not copied.

Projects group conversations around shared instructions and documents. For
example, a project can keep the same reference documents available to several
chats without adding them to each conversation separately.

1. Select **Projects → New** or **All projects → New project**.
2. Give the project a name. Names are required, unique ignoring case and limited
   to 80 characters; an optional description allows 200 characters.
3. Open the project to add instructions and files, then start a chat there.

Star a project to pin it in the sidebar. **All projects** supports search, sorting
and **Active**/**Archived** tabs. Sidebar **New chat** always starts outside projects.

### Shared instructions

Choose **Show more** to read long instructions in the project view and **Show less** to collapse them.

Straggler sends the project's instructions first, followed by either the applied
Settings prompt (**Default**) or the chat's custom prompt (**This chat**). An
empty custom prompt leaves only the shared instructions. With empty project
instructions, the chat uses its own prompt or the Settings default.

Open **System prompt** in a project chat to edit the chat's prompt, preview the
**Effective system prompt**, or open **Project instructions** to edit the shared
text. Moving a chat between projects switches the shared instructions and
included files. Removing a chat from a project leaves it with its own prompt
or the Settings default.

### Shared files and context limits

Choose **Select** under Files to include, exclude or remove several files
together. Review the names and confirm. Use **Undo** promptly after removal to
restore the group in its original order, or **Undo file selection** to revert
an inclusion change before further file edits.

Choose **Add files** in the project view or drop files onto the project. Turn off a file's **Include** switch to leave it
stored without adding it to requests. While the files fit the allowance,
Straggler sends them in full after the effective system prompt, in stable order.
Above the allowance, [Search mode](#search-attachments-and-project-files)
combines complete smaller files and selected passages as user-level references.

The context window is the token budget shared by instructions, files, conversation
and replies. A token is a unit of text counted by the backend. Adding documents
uses part of this budget before the model can answer.

| Indicator | What it measures and what happens at the limit |
| --- | --- |
| Chat context counter | Estimates the next prompt and shows room for a reply as soon as the model is ready, including before the first send. The assembled request is checked again before sending. |
| Project meter | Shows the cost of the shared instructions, Settings prompt and included files for a new chat. It reserves 25% of the context for conversation and replies and warns at 75% of the remaining budget. Above 100%, Straggler searches files if the prompts fit, or blocks sending if they exceed the available space. Existing chats are checked with their own effective prompt. |

The chat counter uses the running server's `n_ctx` or the capacity advertised by
the selected cloud model. It counts the instructions, retained chat history and
summary, included files, and the current draft. Where available, the local backend
applies the chat template and counts the tokens. Approximate counts are marked with
**≈**. Image tokens are estimated. Selected file excerpts and web search results
can add tokens on send. Cloud estimates are calculated locally.

The context ring turns amber at 75% or when little room remains for the planned
reply. Open **Context** for the remaining space and the available actions.
**Will summarize on send** appears when automatic compaction is enabled and the
draft is eligible. A red ring and **Free up space** mean the draft needs an action
before it can be sent. The line above the message box offers **Summarize and send**
when available, or actions such as shortening the draft or reviewing files.

The reply-space suggestion uses one eighth of the active context window, up to
2,048 tokens. A shorter **Longest reply** setting reduces the target. The
suggestion warns when an ordinary send may leave room for a shorter reply.
After compaction on send, Straggler reserves at least 128 tokens, or the reply
target if that is smaller. For local replies, **Longest reply** set to **Auto**
or **-1** lets llama.cpp use the remaining context without a cap based on the
estimate. Reasoning and the visible answer share this space. For cloud replies,
Straggler can request a shorter reply if the full target doesn’t fit.
With the local setting of `0` for prompt-only evaluation, no room for a reply is
required.

If capacity is unknown, the popover still shows the token count and sending
remains possible. The backend can still reject the request. Straggler never
silently truncates content. To make room, exclude or remove files, or apply a
larger supported context and restart the server. A larger context may require more
memory.

### Select several projects

Open **All projects**, choose **Select** and check the cards to change. The
[selection shortcuts](chat.md#select-several-chats) also work here. Changing the
search or switching tabs clears the selection. Under **Active**, add or remove
stars, archive or delete the selection. Under **Archived**, select projects to
restore together. **Undo** applies to the whole change except for deletion.

Review the project names, file and chat counts before deleting. Leave **Also
delete** unchecked to keep all conversations. Checking it permanently removes
the listed projects' chats and their stored attachments too. Original files
on disk are unaffected.

### Change, archive or delete a project

Changes to instructions or included files during generation apply to the next
request. The current request keeps its original snapshot. Moving or removing the
generating chat, or archiving or deleting its project, waits until the response
finishes or stops. You can still manage other chats.

Archived projects are read-only until restored. Moving or removing chats, removing
project files, archiving and restoring offer a brief **Undo** action. Confirmed
project deletion is permanent. The deletion dialog lets you choose whether to
delete chats too; by default, chats remain outside the project with their own
prompts restored.

JSON conversation exports include the effective prompt. To keep an entire project
and its files, use a [data backup](server-and-data.md#back-up-your-data).

## Search attachments and project files

For the released search behavior, see the [1.4.0 file guide](https://github.com/etufarini/Straggler/blob/straggler-v1.4.0/straggler/docs/files-and-projects.md#search-attachments-and-project-files).

When all included text files and instructions fit within 75% of a known context
window, Straggler sends them in full. Above that allowance, **Search mode**
keeps instructions intact if they fit. It uses up to half of the remaining
file allowance for complete documents, considering named files first and
then smaller files. It searches the remaining files for passages.
**In context** and **Searchable** preview how each text attachment will be used.
If the draft fills the context, **Summarize and send** can still be available
when optional full files are left out. Straggler checks the space available
for files against your message and chat history again before sending.

During import, **Cancel import** requests cancellation before saving.
PDF progress tracks physical pages. Reading a complex page or decompressing
a document can delay cancellation. Some PDFs use a secondary text reader
for Unicode fonts. Check the reading order in multi-column files and tables.
Scans still require an OCR text layer. See [file limits](reference.md).

**Standard** is the default. It runs locally without an additional model.
It prioritizes exact phrases, nearby terms, identifiers and version numbers. With a cloud model, the selected text goes to that provider along
with your message. If a question has no matches, try the exact words used in
the document or include the filename.

- Name a file to give it priority. Technical identifiers and numbers can help
  narrow a search. A short lookup for a specific code can return no excerpts
  if only similar codes occur. Try the full identifier, including punctuation.
- For common technical terms such as CPU, GPU and OCR, search also checks
  a small set of equivalent phrases. Put a phrase in double quotes to avoid
  this expansion. For explicit quoted subjects and some translation requests,
  a weak match can trigger one extra local search within the same selection.
  For multiple questions, separate them with question marks
  to give each topic a chance to appear within the excerpt budget.
- Short follow-ups such as “What about exclusions?” can use up to two
  linked user questions still in the chat context. Start a new subject with
  a self-contained question or name a file to avoid carrying over a topic.
- Ask for a summary to sample different sections. Name a topic to prioritize matching passages. Ask for a comparison to
  spread the available space among files. When multiple files match a topic,
  a comparison prioritizes those matches. Say “compare all files” to request
  broader coverage. Straggler recognizes common English
  and Italian requests for these tasks. An answer based on excerpts may miss
  details elsewhere, including exceptions to a general rule.

Chat attachments and project files initially share the passage budget equally.
Either group can use space left by the other. Straggler can shorten excerpts
around matches to fit the request. If messages and instructions alone exceed
the context window, it reports an error.

During lookup, the chat shows a temporary search indicator. If nothing fits,
the latest search in this session distinguishes no matching passages from
insufficient context space. After reopening the chat, an empty source list
shows “No excerpts included.”

Open a superscript number to inspect a saved file excerpt or visit a website.
Numbers follow first use within each answer. The saved message keeps the original
markers such as `[A1]` and `[P1]`. Expand **Sources** to see documents and
websites grouped together, with cited results first and passage counts by file.
**Consulted** means the model did not cite any of the results.
Check that the excerpt supports the answer. Newly imported multi-page PDFs
show physical page numbers, which may differ from printed labels. Older
imports keep their original section numbers until imported again. Expand
**Full file text** while the file is available to see the passage highlighted
when there is exactly one match. Saved excerpts remain available after removal.

Straggler inserts retrieved excerpts just before the question in the outgoing user message only. Saved
messages and version 1 JSON exports retain the original text. Standard attachment indexes
live in memory, and temporary-chat cleanup clears their cache. Sidebar chat
search also checks extracted attachment text. Images follow the selected model's
vision capabilities and are excluded from text search.

### Enhanced file search

1. Open **Settings → Search → File search**. Select **Enhanced** to combine
   word matches with passages that have related meanings.
2. Search the local embedding GGUF list. **Show other models** reveals
   unclassified files. Check compatibility before starting a model. **Download models…** opens the
   [Hugging Face browser](models-and-backends.md#hugging-face) with the
   **Embedding** filter. Return to File search after the download and choose
   the file. Check the languages supported by its publisher.
3. Expand **Advanced settings** to choose CPU or a device reported by llama.cpp. Select **Save file search**,
   then **Start embedding model**. Check **In use**. After restarting Straggler,
   the selection remains saved. Optional **Start embedding model with chat server**
   also requests startup when you launch local chat with Enhanced enabled.
   This option is off by default. Allow memory for both models.
   The **File search** indicator appears beside **Chat** after you save a model.
   Open it to check the model, device and search mode, start or stop embeddings
   separately, or return to **Settings**. The chat status opens the server log.

**Chat details** with attachments and the project files area provide shortcuts.
For selections over 2 MiB of extracted text, Enhanced first searches the
whole selection by keyword. It then uses embeddings on demand to rerank
up to 16 matching windows. Try a word from the file if a paraphrase alone
returns no matches. Bot knowledge uses the same rule. Very large text
previews use approximate counts to avoid transferring every token ID.

For smaller selections with Enhanced selected and the embedding model running, adding files to a
saved chat or project starts local preparation in the background. Temporary
chats prepare on demand in memory. Adding files alone never launches the embedding server. For the latest
search in this session, **Chat details** shows Standard or Enhanced separately
for project files and attachments. The label describes how Straggler searched, not whether the
answer is correct.

Complete files still go directly into context when they fit. Enhanced search
applies to the remaining text. It favors distinct passages and can skip weak
semantic matches, especially for short queries. Try a complete question if a
keyword search misses useful evidence. Check citations
before relying on the answer. During initial indexing a chat can use Standard
immediately. Ask again once indexing finishes to include semantic matches.

Use **Stop embedding model** to change the file or device. Chat continues.
If the backend lacks the required flags, startup fails or a vector request
fails, Standard remains available. Check the message in **File search**.
Choosing Standard leaves existing vectors on disk. Under **Search data**,
review disk usage for chats, projects and bots separately. **Clear and rebuild** removes
that category’s vectors after confirmation and recreates them on demand during
subsequent Enhanced searches. Original files, chats, citations and bot results
are kept.
Temporary chat vectors stay in memory and are discarded when the chat ends.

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

See the [macOS recovery design](macos-file-trash-design.md) for storage and
durability details. The [manual benchmark](../desktop/tests/fixtures/file-tools-benchmark/README.md)
uses synthetic files to exercise the tool controls.
