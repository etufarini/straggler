# Straggler Bot

[Documentation](../guide.md) · User guide

[Add knowledge](#add-knowledge) ·
[Run and review](#run-and-review) ·
[Read the report](#read-the-report) ·
[Explore the results](#explore-the-results) ·
[Starter behavior and sharing](#starter-behavior-and-sharing) ·
[Troubleshooting](troubleshooting.md#resolve-bot-issues)

Select the assistant’s avatar to edit the name and choose from 30 monochrome icons
and 16 background colors. Saved emoji choices now display as line icons.
Preview changes before choosing **Save profile**. **Reset to default** restores the
original appearance when saved. The profile stays on this device and does not change
individual bots or their exports.

Filter saved bots by **Scheduled** or expand **Templates** to see six starters.
Choose **New bot** or a starter. For a custom bot, select the icon beside its name
to choose a local icon. This does not change its behavior or exported template. In **Overview**, select the files and preview a
sample. Use **Knowledge** for references and **Schedule** for folder runs.
Switching tabs keeps your draft. **Save bot** applies all tabs together.
The bot detail shows the last run and the next planned run when available.

Edit the title directly to name
the bot and describe what you want to learn. For example, ask it to identify
each paper’s main finding and compare the conclusions. The selected
model analyzes each document independently. Straggler then prepares a report
from the saved results. Ambiguity or missing context marks the individual
result **Needs review** and processing continues. Standard and Enhanced
both finish without asking you to approve individual results.

Previews and runs use chat defaults for supported sampling and reasoning
controls and **Longest reply (tokens)**. **Auto** leaves the reply limit to the
server. Use **Advanced → Reasoning** in the editor to override the mode or effort for
this bot's previews and future runs, including scheduled runs. **Reset** restores
inheritance from chat defaults. Available controls depend on the loaded model.
For local models, a positive value sets a limit, `-1` requests no explicit limit and `0`
evaluates the prompt without generating an answer. The model's context still
applies. Bots use their own task and do not inherit chat history or system prompts.

Choose a specific working folder or attach individual files. Bot attachments
are references to the original files. Keep them available at the selected
locations. The picker uses the linked-folder protections, including restrictions
on home, application storage and credential paths. Folder scans include
subfolders and exclude links, protected paths and the generated **Straggler
notes** directory. Folder scans also exclude `.local-delegation.json`.
A scan that hits the traversal limit stops before replacing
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

## Add knowledge

Use **Files** for the material you want to review and **Knowledge** for the
references that help the bot interpret it. For example, choose a folder of
drafts under **Files** and add your editorial guide under **Knowledge**.
Keep the guide outside the folder of drafts if you want to exclude it from the
report. Each bot has its own references, web source permissions and saved web excerpts.

Under **Knowledge**, keep **Use global setting** or choose **Standard** or
**Enhanced** for this bot. Bots can share a running [embedding model](file-search.md#enhanced-file-search).
Their references and saved vectors remain separate. The bot searches once for
the task per run and looks up samples of multipart documents and individual
parts. Recent identical samples can reuse results within that run. Reuse
does not cross bot or run boundaries. Different files can produce the same
sample, so check the supporting passages when details matter.
Up to three distinct passages per part provide untrusted background.
Verifiable quotations must still come from the input itself. This local step makes no additional web requests.
Check the method shown with the run’s knowledge details. If the embedding
model is unavailable, manual and scheduled runs can continue with Standard.
A schedule never starts the embedding model.

- **Add files** and **Add folder** use the same local file protections and
  formats as the inputs. Keep the originals available. You can make up to
  64 selections. [Document import limits](../reference/limits.md#supported-files-and-extraction-limits) apply per reference.
  The combined library supports 2,048 documents and 64 MiB
  of extracted text, including online excerpts.
- **Add URL** lets Straggler read up to ten public HTTPS pages directly.
  Use the final page address without credentials, custom ports, query
  parameters or fragments. Redirects must stay on the same origin. Straggler
  keeps up to 8,192 characters of readable text per page.
- **Web search** starts off for every bot. Choose a service in
  [Settings → Web search](web-search.md#web-search), then enable it
  here and enter up to five public topics, one per line. Each topic is a
  search query of up to 512 bytes. Searches collect up to five result
  snippets per topic. Use **Add URL** for a longer excerpt from a specific page.

Search providers receive the topics you type. They may retain queries or
charge credits. Websites receive requests for the pages you add. Keep private
data out of both fields. Straggler never builds search queries from your task,
files or model replies. The chat search toggle is independent. After changing
search services or engines, review the recipients in **Edit** and approve
the new selection before the bot can send queries there.

### Refresh knowledge

A manual **Run** updates missing or expired online sources once before file
analysis, with 30 seconds for the whole network phase. Duplicate topics are
combined. Results last a day and empty searches last 30 minutes. On failure,
Straggler shows a warning and keeps available excerpts. **Update options**
lets you restrict updates to **Refresh knowledge** or explicitly permit
automatic online updates during scheduled runs. Previews and retries use
local files and previously saved online excerpts without refreshing those sources.

Under **Update options**, set **Searches per update** to 1–5. The bot tries
missing topics first, followed by the oldest saved searches. Enter up to
32 exact host names under **Allowed search results** to restrict snippets
locally. For example, `docs.example.org` excludes `example.org` and other
subdomains. The provider can still search the wider web. This filter does
not apply to pages added by URL.

**Refresh knowledge** updates saved online sources without starting inference.
Run the bot to apply the updated references. Straggler rereads local references
and searches for words from the task and document. It supplies up to five
matching passages per file. Different wording can miss a match. **Knowledge
used** and **Reference passages** list the context supplied to the model.
Check the original sources before relying on its interpretation. Quotes in
results still come from the file being analyzed.

Remove a reference in **Edit** and save to drop its grant or cached web
content. Previous results, including reference labels, remain until the next
analysis. Deleting the bot removes its stored knowledge. Original documents
and existing notes remain.

## Run and review

Bots use the same model as chat. Blue indicates local inference and purple
indicates a cloud provider. Each run needs a verified context of at least
64K. Bots never switch to a different destination on failure or use chat tools.

- **Local** — Choose **Launch model** to start the server. Review the memory
  warning before increasing the context and restarting. Finish or stop an active
  local bot before switching to cloud, since that switch shuts down the server.
- **Cloud** — Choose a [cloud model](cloud.md) that advertises enough context.
  No local inference server is needed. **Allow manual runs** covers previews,
  manual analyses, retries and requested reports for all bots at that provider
  and service address. Chat permissions are separate.
- **Allow automatic runs** also permits scheduled analyses and queued report
  updates. Pending work may start immediately, including files added since the
  last run. Without permission, due analyses wait under **Needs attention**.

Cloud requests can include instructions, document contents, Knowledge excerpts
and previous results. Each part, correction or report can incur API charges.
Choose a local model for files that must stay on this computer. Knowledge
updates have separate permissions. Switching the selection during a cloud run
leaves that run with its original provider. Stop the job to cancel it.
Permissions persist across restarts. On the main bot page, choose **Revoke bot access**
to clear both bot permissions for the selected provider after active work finishes.
Changing models does not reprocess unchanged files. Open a file result to see
the model used for that analysis when recorded.

The sidebar shows the next action under **Straggler Bot**, or the number of
actions when there are several. The collapsed sidebar shows the count. Hover
for bot names and actions. Open **Straggler Bot** to see **Needs attention**
above the other cards. Opening the page does not run a bot.

- **Local model required** groups bots that need the same setup. Choose or
  launch a compatible model, or review the proposed context change. Pending
  scheduled runs start automatically when ready. Future runs show **Next run**
  and do not trigger this prompt. **Waiting for chat** needs no action.
- **Review results** opens the unread results with **Needs review** selected.
  Open a result to clear its reminder, or check individual files and choose
  **Mark … as read**. **Select all unread** applies only to the current
  filtered list. **Viewed** keeps the finding, its reason and review status.
  You can leave the list at any time without blocking another run.
- **Failed** appears in results when a file could not be fully analyzed.
  Choose **Retry** to process just those files. Reading a file cannot clear
  an analysis failure.
- **Refresh results** asks for confirmation before reprocessing all files
  after a settings change. **Run again** continues after a stop. **Resume**
  continues a paused job.
- **Choose folder** or **Choose files** opens the native picker for a lost
  source. Check the replacement in the editor before saving. Changing the
  source clears previous results. **View details** opens the bot when the
  problem needs investigation.

Select a saved bot card to open results. The card shows the source,
schedule, latest run, result counts and any issue. Use **Run** for a manual pass.
For folders, choose an interval of 1–24 hours or specific days and a local time.
Straggler must be open with a ready, authorized model.
One run catches up after missed periods. Chat takes priority. **Pause** keeps
the job open. During an incremental run, **Stop** keeps completed results.
Run again to pick up remaining changes. Only one bot runs at a time.

Straggler reads long text in consecutive parts and checks quoted passages
against extracted text. Line numbers refer to that text, which can differ
from a document's printed layout. **Done** means processing finished. Verify
important conclusions yourself. A clear negative finding with supporting
source text can finish normally. **Needs review** identifies unresolved
questions such as contradictory values. **Failed** includes missing or
unverifiable citations after recovery. **Skipped** explains why input could
not be read. The results list separates failures from uncertain findings
even when an older saved result or export groups them under **Needs review**.

### Verify a source passage

For a malformed or incomplete finding, the bot requests a correction for the
affected part. For ordinary text, it can then make up to four additional
model requests per file using smaller groups of numbered lines. Each group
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
you read it. Choose the **Needs review** count to include previously viewed findings.

### Correct a result

Open a file in **Explore**. Choose **Mark as reviewed** to accept
the result, or **Edit result** to correct the answer, tags and available
fields. In **Explore**, the pencil beside a file opens the editor directly.
Type over a tag to rename it, then choose **Save changes**. A saved edit defaults to **Reviewed**. Choose **Needs review** to
keep it open. The source passage and location stay read-only. **Original
model result** shows the saved analysis. **Restore original** asks for
confirmation before discarding your changes.

**Exclude** keeps the row in the table and matching exports, and
omits it from topic counts and the report. **Reinclude** sends it back to review.
Privacy Check keeps masked text and fixed categories read-only. Failed and
skipped results keep their technical state.

In **Explore**, check files to show the selection bar. Use **Reviewed** or
**Exclude** directly. **More selection actions** lets you move files back to
review, restore originals or clear the selection. Under **Tags**, add or
remove a tag. For **Rename in selection**, choose
the existing tag, type the new name and choose **Apply**. Only selected files
with that tag change. This does not create a merge rule for future runs.
Changes apply together. Tags
are limited to 12 per result and 100 UTF-8 bytes each. A report refresh
can run when an authorized model is available. Editing does not rewrite files
or previously generated notes.

Unchanged files keep their corrections on an incremental run. When a file
is analyzed again, compare **Previous review** with the new result. Choose
**Edit result** and **Use previous review** to bring the earlier values
into the editor, then check them against the new passage before saving.
Changing the source or removing files still removes the affected results.

### Update results

Unchanged files keep their results when their selected reference passages also
stay the same. Open a file result to clear **New** or
**Updated**. Removing a file from a folder removes its result on the next
complete scan. If the folder becomes unavailable, previous results stay.
**Run again on all files** requests confirmation and refreshes everything,
including unchanged files. After a task edit, use **Refresh results**. While a run is
active, the progress bar counts finished files. The current stage shows
the file and, for long inputs, which part the model is analyzing. Elapsed
time includes pauses and waits for chat.

An incremental **Run** keeps earlier results visible. A full rebuild starts
with an empty list and a fresh tag vocabulary. Confirmed tag merges still
apply. Files appear as they finish. Explore works from the first result.
The new results replace the saved set only when
the run finishes. If you stop the rebuild or close the app mid-analysis,
the previous set remains available. Note updates wait until the end of a
full rebuild. The final report counts unchanged files too.

## Read the report

**Overview** opens by default after processing. Straggler remembers an explicit
choice of Overview or Explore for each bot. During a run you can follow
incoming files in Explore. Older Graph and List preferences both open Explore.

The header distinguishes files with supporting passages from distinct files
cited by the final report. One document can support multiple observations.
Incomplete and skipped counts appear when applicable. Summary, Key findings,
Possible conflicts, Open questions and Suggested actions appear in that order
when present. Repeated text in a section shares a single list of sources.
Copy and Markdown use the same groups and counts.

Expand the source count below a finding to inspect saved passages and locations.
Select a file name to open the result in Explore. Use the Explore button beside
a shared topic to open that group. Topic counts overlap. A shared topic
describes a classification, not proof that two documents refer to the same event.

The selected model uses short excerpts from saved answers, passages, tags and
uncertainty notes. It combines related results in batches and can summarize
those batches again. Files without connections participate. The
coverage count excludes skipped files, technical failures and results without
a supporting passage. A single eligible file uses its saved answer. Sources
for a combined finding include the files cited by its supporting summaries.
Straggler checks references against the inputs. Verify the interpretation
against the original documents, especially for possible conflicts, omissions
and actions. Short excerpts can miss details.

Saved reports remain readable with the server off. Older bots can show
topics immediately. Choose **Build report** with an authorized model ready to
synthesize saved evidence without scanning files or changing the schedule.
A malformed response gets one correction. If the summary remains incomplete,
counts, sources and individual results stay available. The next **Run** tries
again. Unchanged batches can reuse cached findings. Full rebuilds start fresh.

## Explore the results

**Explore** shows files and their results alongside topic filters. Search
file names and results or choose a status to narrow the table. Choosing a
status clears topic and coverage filters. Use **All files** and clear the
search to see every result, including skipped, failed and excluded files.

Select a topic in the side panel or a tag in the table. The table immediately
shows files with that topic. Add more topics to find files that have all of
them. For example, selecting Design, Maintenance and SVG leaves only files
with all three tags. Even when a single file remains, its name opens the
result directly. Use **×** to remove any topic or **Clear topics** to remove
all topic and coverage filters while keeping the search and status.

Topic counts and bars show how many analyzed files in the current selection
have each tag. Tags with no matching analyzed files stay visible but are
disabled in the table. A file can appear under several topics. The order stays fixed
while you add or remove topics. With more than ten topics, **Find a topic**
searches the panel without filtering files. **Topics** hides or restores
the panel. On narrow windows, open it to select a topic and return to the files.

Expand **Topic coverage** to filter by the number of topics assigned to
each file. **Analyzed** includes untagged results and omits skipped and
excluded files and failures without usable results. **Unconnected** finds
tagged files without visible links to other files in the run. Searching for
one file does not remove links to files outside the search. Hiding a link
changes connectivity without changing topic membership.

Open a file to read its details. In either search box, **Esc** clears the
search text first. Otherwise, **Esc** closes the detail, clears a coverage
filter or removes the last topic, one step at a time. Switch to **Overview**
and back to resume browsing with the same filters and selected file.

**Files**, **Status**, **Tags** and **Results** stay in a consistent order. Invoice and contract
values appear in **Results**. Open a file to see all saved values. A dash in
**Select all** or **Select all unread** means that some of the eligible files
are selected. The table scrolls independently. Use **Copy relative path**
beside the folder name to copy the path shown by the bot.

### Rename a group

In **Explore**, open **…** beside the topic and choose **Rename group**. The dialog
counts every file with that tag in this bot, including excluded and filtered
files. Confirm to update the group and reuse its new name in future runs for
this source. The report refreshes as it does after a merge. Existing notes
stay unchanged. To combine two existing groups, use **Merge tag into…**.
Privacy Check categories are fixed.

### Compare and merge tags

The model can reuse up to 20 suggested tags from this bot, ranked by matching
words and frequency. It can still miss a synonym or suggest an unrelated tag.
Classification concerns the document subject even when the task finds
nothing to report. Case, spacing and typographic hyphens are normalized
automatically. After processing files the selected model checks batches of up
to 64 labels for synonyms. If the reply has the wrong format, Straggler
requests a correction and can split the batch into smaller groups.
Equivalents across groups can be missed. If a check remains incomplete,
the tags stay available and the next **Run** retries the comparison even
when no files changed. No bot settings need to change.

Under **Possible synonyms**, choose **Review** and expand either label
to compare the files. **Keep separate** hides that pair across future
runs, even if its order changes. Expand **Kept separate** to restore it.
Choose **Keep name** and **Review merge** to check the direction before
confirming. For a manual merge, open **…** beside the topic in Explore and choose
**Merge tag into…**.

Confirmed merges update the topic counts immediately. Further merges within
eight seconds reset the wait. The native scheduler checks every 15 seconds
and refreshes the summary from saved results when an authorized model is available.
The queue survives a restart. You can continue exploring and merging. A new
merge cancels a summary in progress and queues the updated one. Use **Build
report** if a refresh was stopped or failed. The merge applies to existing
results and future runs for this source.
It cannot be undone. It leaves existing notes alone. Changing the source
clears group renames, merges and dismissed suggestions. Privacy Check uses fixed categories.

### Hide or restore connections

Open a file in **Explore**. **Connected to** orders related files by the
number of shared tags. Choose **Show all** to see more than five matches.
Open a related file or use the broken chain icon to hide the connection in
both directions.
**Undo** reverses the last hide while that file is open. The files and
their results stay in **Explore**, even if the last link is hidden.

To recover an older connection, open either file and expand **Hidden
connections**, then choose **Restore**. To clear all hidden links for this
bot, select **Restore all connections** beside the topic filters
and confirm. Narrow windows show a curved arrow there. This includes links
outside the current filters. Only files that still share a tag will appear
connected. Neither action requires a model or another run.

### Open a result

**Open file** shows the extracted text inside Straggler. **Ask in chat** attaches the result to a new local chat
without sending it. Copied results, saved results and chat attachments are
independent copies and can contain private information.

### Copy and export results

Use **Copy** for plain text or **Export Markdown** to save a report. In
Overview both include the whole report and numbered sources, regardless
of Explore filters. In Explore the toolbar exports the
full set of filtered results, including matches outside the visible area.
In the detail panel, both actions apply only to the selected file.
The Explore Markdown report
includes a summary, a comparison table and file details with available
source passages and locations. Privacy Check keeps the displayed masking.
Choose a new file name. Existing files are protected from replacement.
Use **Export** on the bot itself to share only the bot definition.

## Starter behavior and sharing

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
file access, knowledge or online permissions. It never launches the suggested
model. **Delete** removes the bot
and its stored results after confirmation. Originals and notes stay in place.

---

← [Linked folder tools](tools.md) · [Guide index](../guide.md) · [Local server and configurations](server.md) →
