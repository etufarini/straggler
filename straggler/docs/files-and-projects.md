# Files and projects

Choose how to give a model access to documents and files in Straggler. Attach
files to keep copies in one chat, add project files to share them across chats,
or link a folder to work with originals under explicit permissions.

[Attach files](#add-documents-to-a-conversation) ·
[Manage projects](#create-and-organize-projects) ·
[Search files for context](#search-attachments-and-project-files) ·
[Use linked-folder tools](#read-edit-and-run-code-in-a-linked-folder)

## Straggler Bot

Choose **New bot** or one of the six starters. Edit the title directly to name
the bot and describe what you want to learn. For example, ask it to identify
each paper’s main finding and compare the conclusions. The supervised local
model analyzes each document independently. Straggler then prepares a report
from the saved results. Ambiguity or missing context marks the individual
result **Needs review** and processing continues.

Previews and runs use the local chat defaults for sampling, supported reasoning
controls and **Longest reply (tokens)**. **Auto** leaves the reply limit to the
server. Use **Reasoning** in the editor to override the mode or effort for
this bot's previews and future runs, including scheduled runs. **Reset** restores
inheritance from local chat defaults. Available controls depend on the loaded model.
A positive value sets a limit, `-1` requests no explicit limit and `0`
evaluates the prompt without generating an answer. The model's context still
applies. Bots use their own task and do not inherit chat history or system prompts.

Choose a specific working folder or attach individual files. Bot attachments
are references to the original files. Keep them available at the selected
locations. The picker uses the linked-folder protections, including restrictions
on home, application storage and credential paths. Folder scans include
subfolders and exclude links, protected paths and the generated **Straggler
notes** directory. Folder scans also exclude `.local-delegation.json`. A scan that hits the traversal limit stops before replacing
previous results. Choose a smaller folder if this happens.

Supported inputs include text, code, PDF, DOCX, PPTX and XLSX. The source and
extracted text limits are 10 MiB each. Scans without readable text need OCR
outside Straggler. **Try on one file** reads a sample without saving results or
writing notes. Check **Sample file** or choose another candidate. Folder
previews skip hidden paths, common dependency and build folders and common
configuration files. Security Review prioritizes code. Attach a file directly
to preview a supported file excluded from the folder sample list.
HTML, HTM and XHTML are read as source text without rendering the page.
**Save bot** is available without a model.

### Run and review

**Launch model** starts the selected local model only on request. The active
context must be at least 64K. Review the memory warning before confirming a
context change and restart. Choose a different model if necessary. A bot has
no access to chat tools, web search or cloud providers.

The sidebar shows the next action under **Straggler Bot**, or the number of
actions when there are several. The collapsed sidebar shows the count. Hover
for bot names and actions. Open **Straggler Bot** to see **Needs attention**
above the other cards. Opening the page does not run a bot.

- **Local model required** groups bots that need the same setup. Choose or
  launch a compatible model, or review the proposed context change. Pending
  scheduled runs start automatically when ready. Future runs show **Next run**
  and do not trigger this prompt. **Waiting for chat** needs no action.
- **Review results** opens the unread results with **Needs review** selected.
  Open an uncertain result to clear its reminder. **Viewed** leaves the finding and
  its status intact. Reading a technical failure does not clear it. Use the
  card's **Retry** action to retry just the failed files.
- **Refresh results** asks for confirmation before reprocessing all files
  after a settings change. **Run again** continues after a stop. **Resume**
  continues a paused job.
- **Choose folder** or **Choose files** opens the native picker for a lost
  source. Check the replacement in the editor before saving. Changing the
  source clears previous results. **View details** opens the bot when the
  problem needs investigation.

Select a saved bot card to open results. The card shows the source,
schedule, latest run, result counts and any issue. Use **Run** for a manual pass. Folders also support an interval of 1–24 hours
or chosen days and local time. Straggler must be open with a ready local model.
One run catches up after missed periods. Chat takes priority. **Pause** keeps
the job open. During an incremental run, **Stop** keeps completed results.
Run again to pick up remaining changes. Stopping a full rebuild restores
the results from before the rebuild. Only one bot runs at a time.

Straggler reads long text in consecutive parts and checks quoted passages
against extracted text. Line numbers refer to that text, which can differ
from a document's printed layout. **Done** means processing finished. Verify
important conclusions yourself. **Needs review** marks doubts, incomplete
analysis or errors. **Skipped** explains why input could not be read.

For a malformed or incomplete finding, the bot requests a correction for the
affected part. For ordinary text, it can then make up to four additional
local requests per file using smaller groups of numbered lines. Each group
needs a matching quotation on the selected line.

**CSV and TSV** use logical records for recovery. A quoted field may contain
delimiters, doubled quotes and line breaks. If the initial answer needs repair,
the bot asks for a row, column and short piece of supporting text. Both
coordinates start at 1. Headers count as records. Straggler ignores blank
lines outside records and counts empty columns.
Straggler verifies that the selected cell contains the text and copies the
original field with its quotes and line breaks. It can retry once if a
reference is invalid or the model server declines the response schema.
Check the cited cell to confirm it supports the interpretation.

TSV uses tabs. CSV checks commas, semicolons, tabs and pipes. If the delimiter
is ambiguous, columns are inconsistent or a record exceeds the size limit,
plain text analysis remains available. When recovery fails, the file details
show the reason. A missing answer can still leave a verified quote and
useful topics. **Incomplete analysis** shows the number of failed files on
**Retry**. Expand **Show details** for the reasons.
Retry checks only affected files still present and leaves the schedule alone.
Use **Review** for uncertain findings. The selected queue stays visible as
you read it. Choose the **Needs review** count to see all flagged files.

Unchanged files keep their results. Open a file result to clear **New** or
**Updated**. Removing a file from a folder removes its result on the next
complete scan. If the folder becomes unavailable, previous results stay.
**Run again on all files** requests confirmation and refreshes everything,
including unchanged files. After a task edit, use **Refresh results**. While a run is
active, the progress bar counts finished files. The current stage shows
the file and, for long inputs, which part the model is analyzing. Elapsed
time includes pauses and waits for chat.

An incremental **Run** keeps earlier results visible. A full rebuild starts
with an empty list and a fresh tag vocabulary. Confirmed tag merges still
apply. Files appear as they finish and the graph becomes available when
two files share a tag. The new results replace the saved set only when
the run finishes. If you stop the rebuild or close the app mid-analysis,
the previous set remains available. Note updates wait until the end of a
full rebuild. The final report counts unchanged files too.

### Read the report

**Overview** opens by default after processing. Straggler remembers an explicit
choice of Overview, Graph or List for each bot. During a run you can follow
the incoming files in Graph or List.

The header distinguishes files with supporting passages from distinct files
cited by the final report. One document can support multiple observations.
Incomplete and skipped counts appear when applicable. Summary, Key findings,
Possible conflicts, Open questions and Suggested actions appear in that order
when present. Repeated text in a section shares a single list of sources.
Copy and Markdown use the same groups and counts.

Expand the source count below a finding to inspect saved passages and locations.
Select a file name to open the result in List. Use the network button beside
a shared topic to explore the group. Topic counts overlap. A shared topic
describes a classification, not proof that two documents refer to the same event.

The local model uses short excerpts from saved answers, passages, tags and
uncertainty notes. It combines related results in batches and can summarize
those batches again. Files outside the connected graph participate. The
coverage count excludes skipped files, technical failures and results without
a supporting passage. A single eligible file uses its saved answer. Sources
for a combined finding include the files cited by its supporting summaries.
Straggler checks references against the inputs. Verify the interpretation
against the original documents, especially for possible conflicts, omissions
and actions. Short excerpts can miss details.

Saved reports remain readable with the server off. Older bots can show
topics immediately. Choose **Build report** with a local model ready to
synthesize saved evidence without scanning files or changing the schedule.
A malformed response gets one correction. If the summary remains incomplete,
counts, sources and individual results stay available. The next **Run** tries
again. Unchanged batches can reuse cached findings. Full rebuilds start fresh.

### Explore the results

Use **List** to compare values, or **Graph** to explore shared groups.
Select a status count or a tag to filter results. **List** always shows **Files**,
**Status**, **Tags** and **Results**. Invoice and contract values appear in a
consistent order inside **Results**. Open a file to see all saved values.
Switching between views keeps the current filters and selection. The table
scrolls independently. Returning to the same graph restores the last manual
zoom and pan, adjusted if needed to reveal the selected file. Use **Copy
relative path** beside the folder name to copy the path shown by the bot.

In **Graph**, each circle represents a tag. A larger cyan dot marks a file
that appears in multiple circles. A line between two circles means they
share at least one file. The overall total includes each file once.
Thicker lines indicate more shared files. Select a line to list those files.
Zoom in to preview file names. Select a circle to see its complete membership.

The coverage counts reflect active filters. A file stays connected when
search hides its neighbours. **Unconnected** collects files with tags but
no visible relationship in the run. **Untagged** collects analyzed files
without topics. Select either dashed circle to list its files or use
**Hide isolated files** to hide both. Skipped files and failed analyses
without usable results stay in **List**. If no files share a tag, the
list opens automatically.

Select a circle to see its files around the tag. Follow a file's line to
another tag at the edge to see what the two groups share. Select a file to
see its connections in the side panel, ordered by shared tag count. In groups
of more than 12 files, dashed lines highlight up to six files that share
an additional tag. Hover or focus another connected file to trace that
relationship. Use **Show all** to expand the list beyond five connections.
In **Graph**, use **×** to hide the panel while keeping the file selected.
Choose **Show details** beside **Fit to view** to reopen it, or select a file
node to show its details. Hiding and reopening the panel preserves manual
zoom and pan. Press **Esc** to step back one level.

Drag the background to pan. With a node focused, use the arrow keys to pan,
**+** and **−** to zoom, and **Enter** or **Space** to select. **Fit to view**
or **Home** shows the whole filtered network without closing the detail.
Dense views show fewer labels. Hover or focus a node to identify it.

The model can reuse up to 20 suggested tags from this bot, ranked by matching
words and frequency. It can still miss a synonym or suggest an unrelated tag.
Classification concerns the document subject even when the task finds
nothing to report. Case, spacing and typographic hyphens are normalized
automatically. After processing files the local model checks batches of up
to 64 labels for synonyms. If the reply has the wrong format, Straggler
requests a correction and can split the batch into smaller groups.
Equivalents across groups can be missed. If a check remains incomplete,
the tags stay available and the next **Run** retries the comparison even
when no files changed. No bot settings need to change.

Under **Possible synonyms**, choose **Review** and expand either label
to compare the files. **Keep separate** hides that pair across future
runs, even if its order changes. Expand **Kept separate** to restore it.
Choose **Keep name** and **Review merge** to check the direction before
confirming. For a manual merge, select a tag in Graph or List and choose
**Merge tag into…**.

Confirmed merges update the topic counts immediately. Further merges within
eight seconds reset the wait. The native scheduler checks every 15 seconds
and refreshes the summary from saved results when a local model is available.
The queue survives a restart. You can continue exploring and merging. A new
merge cancels a summary in progress and queues the updated one. Use **Build
report** if a refresh was stopped or failed. The merge applies to existing
results and future runs for this source.
It cannot be undone. It leaves existing notes alone. Changing the source
clears merges and dismissed suggestions. Privacy Check uses fixed categories.

Search and group selection carry between views. Select a group, then a file.
Press Escape to go back one level. In **Connected to**, follow a shared topic
or use the broken chain icon to hide the connection in both directions.
**Undo** reverses the last hide while that file is open. The files and
their results stay in **List**, even if the last link disappears from Graph.

To recover an older connection, open either file and expand **Hidden
connections**, then choose **Restore**. To clear all hidden links for this
bot, select **Restore all connections** at the right of the results path
and confirm. Narrow windows show a curved arrow there. This includes links
outside the current filters. Only files that still share a tag will appear
connected. Neither action requires a model or another run.

**Open file** shows the extracted text
inside Straggler. **Ask in chat** attaches the result to a new local chat
without sending it. Copied results, saved results and chat attachments are
independent copies and can contain private information.

Use **Copy** for plain text or **Export Markdown** to save a report. In
Overview both include the whole report and numbered sources, regardless
of Graph or List filters. In Graph and List the toolbar includes all rows
matching the current search, status and group, even those outside the visible
area. In the detail panel, both actions apply only to the selected file.
The Graph and List Markdown report
includes a summary, a comparison table and file details with available
source passages and locations. Privacy Check keeps the displayed masking.
Choose a new file name. Existing files are protected from replacement.
Use **Export** on the bot itself to share only the bot definition.

### Starter behavior and sharing

- **Second Brain** can write an index and a Markdown note for each file.
  Enable this once for the selected folder. It only writes inside
  **Straggler notes**. Existing unrecognized or edited notes are preserved.
- **Invoice Reader** totals completed invoices by explicit three-letter currency
  code. Use amounts like `USD 120.50` or `120,50 EUR`. Integers are accepted.
  Symbols alone, grouped digits and ambiguous values are excluded. Check the
  excluded files before relying on totals. Matching supplier, date and amount
  flags a possible duplicate. Both amounts remain in the total.
- **Contract Deadlines** sorts dates written as YYYY-MM-DD and lists other
  formats separately for review. Check original wording and date validity.
- **Paper Digest** compares questions, methods, findings and limitations.
- **Privacy Check** uses category counts instead of sending findings through
  another model pass. It masks passages and the text preview. Detection is
  incomplete. Keep original files and results private.
- **Security Review** flags possible problems in individual files. It may miss
  issues involving several files. No findings does not mean the code is safe.

**Export** saves a JSON definition with the name, task, suggested schedule and
model name. Check the name and task for private details before sharing.
**Import bot** previews these values and always starts with manual runs and no
file access. It never launches the suggested model. **Delete** removes the bot
and its stored results after confirmation. Originals and notes stay in place.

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

Search runs locally using words in the documents. It needs no additional model
or server. With a cloud model, the selected text goes to that provider along
with your message. If a question has no matches, try the exact words used in
the document or include the filename.

- Name a file to give it priority. Technical identifiers and numbers can help
  narrow a search. Short follow-ups such as “What about exclusions?” can also
  use the previous user question from the same chat.
- Ask for a summary to sample different sections. Ask for a comparison to
  spread the available space among files. Straggler recognizes common English
  and Italian requests for these tasks. An answer based on excerpts may miss
  details elsewhere, including exceptions to a general rule.

Chat attachments and project files initially share the passage budget equally.
Either group can use space left by the other. Straggler can shorten excerpts
around matches to fit the request. If messages and instructions alone exceed
the context window, it reports an error.

Responses show how many files and passages supplied excerpts. The latest search
in this session distinguishes no matching passages from insufficient context
space. After reopening the chat, an empty source list shows “No excerpts
included.” Open an attachment citation such as `[A1]` or a project citation such as `[P1]` to see the saved
excerpt. Section numbers refer to extracted text, not PDF pages. Expand
**Full file text** while the file is available to see the passage highlighted
when there is exactly one match. Saved excerpts remain available after removal.

Straggler appends retrieved excerpts to the outgoing user message only. Saved
messages and version 1 JSON exports retain the original text. Attachment indexes
live in memory, and temporary-chat cleanup clears their cache. Sidebar chat
search also checks extracted attachment text. Images follow the selected model's
vision capabilities and are excluded from text search.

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
