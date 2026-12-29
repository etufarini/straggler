# Chat and conversations

[Documentation](../guide.md) · User guide

[Write a message](#format-a-message) · [Reasoning](#use-reasoning-controls) · [Temporary chats](#temporary-chats) · [History](#choose-how-much-history-to-send) · [Manage chats](#manage-messages-and-conversations) · [Prompts](#system-prompt-presets)

Use this page to start, format, summarize, and manage conversations in Straggler.
See [Chat attachments](files.md) for individual documents and [Projects](projects.md) for shared instructions and files.

## Start a chat and set its instructions

Select **New chat** in the sidebar for a conversation outside any project. To
start a chat with shared instructions and files, open a
[project](projects.md#create-and-organize-projects) instead. Send with Enter or **Send
message**; use Shift + Enter for a new line.

Select **Options** (sliders) beside **Attach** and **Reasoning** to expand
or collapse formatting, system prompt, web search and file tools.
Active web search, linked files, custom or project prompts and the toggle
for a visible formatting toolbar remain accessible when collapsed.

1. To set instructions for this chat, open **System prompt** beside the message box.
2. Choose **Default** to inherit the applied Settings prompt, or **This chat** to
   enter your own instructions.
3. Select **Apply to this chat**. The change applies from the next message,
   without restarting the server.

An explicitly empty custom prompt leaves out the chat's own instructions. In a
project chat, [shared instructions](projects.md#shared-instructions) still apply.

## Format a message

The message field shows formatting as you type, in chats, temporary chats,
project starts and user-message edits. The **Aa** control shows or hides its
formatting toolbar; this desktop preference also applies when editing messages.
The field becomes editable after a model is loaded.

Use the toolbar for bold, italic, strikethrough, links, numbered or bulleted lists,
quotes, inline code and code blocks. Typing `*bold*` or `**bold**`, `_italic_`,
`~struck~` or `~~struck~~`, or backtick-delimited code converts the text on the
closing symbol. At the start of a line, `1. `, `- ` or `* `, `> ` and three
backticks start their corresponding block. Undo immediately restores the symbols.
Code and symbols inside words remain literal.

Pasting inserts plain text. Press Ctrl/⌘+Shift+F to apply standard Markdown
formatting explicitly. Links accept HTTP and HTTPS; a domain without a scheme
gets `https://`. Email addresses and other protocols show a validation error.
Pasting a URL over selected text adds a link. Links open outside the application
only after the message has been sent.

Enter sends, and Ctrl/⌘+Enter sends from any block. Shift+Enter adds a line, or a
new list item; on an empty list item or quote line it exits that block. Tab and
Shift+Tab indent and outdent lists; elsewhere Tab moves focus. Inside code blocks,
Enter adds a line and exits on an empty last line. Arrow Down at the end of the
last code block creates a paragraph below it. Backspace at the start of a quote
or code block returns it to ordinary text.

Toolbar tooltips include shortcuts. Ctrl/⌘+B and I toggle bold and italic;
Ctrl/⌘+Shift+X, U, 7, 8, 9 and C select strikethrough, link, numbered list,
bulleted list, quote and inline code. Add Alt to the code shortcut for a code block.
Underline is not supported. In user-message edits Enter still adds a line;
use **Save and regenerate** or Ctrl/⌘+Enter to save, and Escape to cancel.
Assistant-response edits remain a Markdown textarea.

Messages are sent and saved as standard Markdown in the existing conversation
format. User messages preserve single line breaks; assistant rendering is unchanged.

## Formulas and code

Chat messages support inline LaTeX with `\(…\)` and display formulas with `$$…$$` or `\[…\]`. Single dollar signs stay plain text, so prices are unchanged. Display formulas align left and scroll horizontally when needed. Copy LaTeX copies their source. Invalid formulas show their source and an explanation; unfinished formulas remain muted source while the response streams. Formulas inside inline code or fenced code blocks stay literal.

Code blocks show their declared language and a Copy action. Blocks longer than about 24 lines offer Show more and Show less. Highlighting supports JavaScript, TypeScript, Python, Rust, Bash, JSON, CSS, HTML/XML and SQL; other languages remain readable plain code. Formulas, fonts and highlighting work offline. Editing responses and exporting chats preserve the original Markdown.

## Use reasoning controls

The **Reasoning** control beside the message box shows the state for the next
message. **On · Default** and **Off · Default** follow the reported model or
server default. **Default · Status unknown** means the backend's default still
applies and Straggler could not determine its state. **Always on** means the
model requires reasoning. Its supported effort levels remain available.
**Off · Unverified** appears when a saved **Off** choice meets a model whose
off mode Straggler could not verify. Compact layouts show a shorter state
beside the reasoning icon.

Under **Effort**, **Auto** uses the template or service default. Choosing a
specific effort turns reasoning on. **Reset** clears this chat's reasoning
and effort overrides. The [reasoning budget](../reference/settings.md#reasoning-budget)
is a separate local model setting. Changing chats or resetting the menu leaves
it unchanged. Older per-chat budgets are ignored.

If a local template does not
advertise the saved effort, Straggler uses the template's default effort for
that request. The saved choice applies again on a compatible model.
An explicit **Off** overrides
a saved effort on models that offer an off mode. Some services use minimal
reasoning even in their off mode. The local server's default is checked by rendering the
template without generating a response, using the same reasoning fields as a
chat request. Cloud defaults come from catalog metadata or the provider's
documentation for the selected model. A Mistral catalog that advertises only
`none` can honor a saved **Off** choice without offering an **On** control.

Expand **Reasoning** above the reply to read it.

## Follow a streaming reply

Messages, replies, reasoning, and the composer use the same column width. Wide
code blocks, tables, and display formulas scroll within their blocks. The
conversation surface uses a solid fill when reduced transparency is requested
or backdrop blur is unavailable.

Open [Chat details](../guide.md#find-your-way-around) to check response speed,
tokens and sources. The conversation follows the latest text while you stay at
the bottom, even if you resize the window. Opening live reasoning or scrolling
up pauses automatic scrolling so you can keep reading as more text arrives.
With focus on the conversation messages, press **Home** to go to the start.
Closing the reasoning block resumes following if opening it was the only reason
for the pause. Scroll to the bottom or select **Jump to latest** to resume after
scrolling up.

## Temporary chats

On an empty chat outside a project, choose **Temporary** or press Ctrl/⌘+Shift+N.
A plum background and the **Temporary** label mark the session, even with a cloud model. Messages and attachment originals
stay in memory: no conversation history, search entries, project association or
draft is written. Exports and attachment downloads are available after saving.
**Save chat** creates a normal conversation, including its attachment originals.
If saving fails, the temporary session remains available for retry.

New chat, another conversation, Settings and native window close ask before
leaving. Choose to stay, **Save chat**, or erase the temporary conversation.
Closing the application also confirms server shutdown and pauses downloads.

A purple background, mask and highlighted message box indicate temporary mode.
If a local model is running, **Preparing** means Straggler restarts it with backend
logging and the RAM prompt cache disabled. Straggler stops that process when
the temporary session ends and normally restarts the previous model. See
[temporary backend behavior](../development/architecture.md#temporary-backend-lifecycle)
for the flags and cleanup sequence. A [temporary cloud chat](cloud.md#use-an-optional-cloud-model)
still sends its messages to the selected service.

## Choose how much history to send

Open **Context → Chat history** beside the message box. The counter previews
the next request. Changing the selection keeps every message in the chat and
in exports. It does not start a generation.

| Choice | What the next request includes |
| --- | --- |
| **Full history** (default) | The usual conversation, including any saved summary in place of the messages it covers. |
| **Auto** | The most recent exchanges that fit with room for a reply. |
| **Last 2**, **6**, **10** or **20 messages** | Up to that many previous messages. Choose **Custom…** to enter another maximum. |
| **Current message only** | Your new message without previous exchanges. A custom count of zero selects this mode. |

The limit counts your messages and assistant replies separately. Your new
question is always included outside the limit. Straggler starts with a user
message, so **Last 2 messages** usually includes one question and answer.
A limit of three can also include just that pair. Select **Earlier messages
not sent** in the transcript to change the limit.

Instructions and enabled files still apply. In limited modes, the app leaves
saved summaries out and pauses automatic summarization. Choose **Full history**
to resume using them. Changing the selection cannot recall data already sent
to a provider.

When capacity is known, Auto and numeric limits drop older exchanges as the
draft grows. With unknown capacity, Auto keeps all eligible messages and a
numeric limit still applies. Estimates can change when files, images or web
results are included. If the current question and included resources alone
exceed capacity, shorten the draft or remove resources.

To choose a starting mode for future chats, open **Settings → Chat →
Default chat history**. Existing chats keep their own choice.

## Compact a long chat

Turn on **Summarize long chats automatically** under **Settings → Chat**.
The option is off by default. When you send at 75% of estimated context capacity
or above, Straggler can summarize earlier turns before sending. This also applies
to chats already above the threshold when you enable it. Capacity must be known.
Choosing the setting or opening a chat never starts a request.

Choose **Summarize earlier messages** from the open chat’s menu or the **Context**
popover. After the first summary, choose **Summarize more messages** when other
turns are old enough to summarize, even below the automatic threshold. **Context**
shows **No older messages to summarize yet.** when only recent messages remain.
You can still read the saved summary there.
While the model works, the status above the message box shows **Summarizing
earlier messages…** or **Summarizing more messages…**. Use the square stop button
to cancel.
For a draft with little room for a reply,
**Summarize and send** appears when the draft, instructions, included files, recent
turns and a bounded summary are estimated to fit. With automatic compaction
available for that draft, use **Send**.

When the draft leaves too little room for the target reply, Straggler checks
whether summarizing more exchanges would help. It keeps the latest answered
exchange and any messages after it. If the target still cannot fit, it looks
for room for a shorter reply.

Straggler checks the assembled request before saving the summary and can use
the space available for a shorter reply. If the draft changes during compaction
or the request still needs room, Straggler keeps the draft and the previous
summary and offers ways to free space. A response that started streaming before
a context rejection stays visible with its original message. Future prompts and
summaries skip that exchange, so you can send a shorter draft.

The active local or cloud model produces the summary. Cloud compaction uses the
same first-send acknowledgement and sends the earlier message text to that
service. Choose a different model for compaction if the selected cloud model
cannot set a response token limit. Ordinary sends remain available. See
[how compaction builds a request](../development/architecture.md#conversation-context-and-compaction)
for the handling of older turns, reasoning, and retries.

Once the summary is saved, choose **View summary** above the message box or
in **Context** to read what the model will use alongside recent messages. In
each new prompt, Straggler quotes the summary as historical context at the
start of the first retained user message. The expandable **Earlier messages
summarized** row stays in the chat after reopening.
**Context** shows the token difference for the latest compaction when available,
using the same draft and files for both counts.
An update moves the row after the last message it covers once the new summary
is saved. Straggler applies a new or updated summary only when the comparison
finds a token saving. Otherwise, it reports **No tokens saved. Summary skipped.**
and uses the previous context.

**Stop summarizing** cancels the summary and keeps the chat and draft. Completed
summaries are committed through normal atomic storage. Storage errors keep the
previous chat. The summary menu offers
**Edit summary** in raw Markdown and **Remove summary** to use original messages again.
Editing or regenerating a covered message removes the summary and announces why.
A branch strictly after the divider copies the summary; a branch before it does not.
Exports include the original messages and omit the summary. Temporary-chat
summaries remain in memory until explicit **Save chat**.

Compaction is unavailable during another chat operation, in archived projects or
with fewer than four messages. Open the chat before compacting it from its menu.
When capacity is unknown, more than four messages are needed to leave older text
to summarize. Messages themselves or project instructions can still exceed capacity;
compaction does not silently discard them.

## Manage messages and conversations

### Edit or regenerate a response

Use the actions beside a message to copy or edit its text. A user message also
provides **Regenerate response**. Editing a user message and choosing **Save and
regenerate**, or regenerating an earlier turn, removes the later turns. The editor
or confirmation explains this before the change is saved.

Assistant responses can be edited as Markdown and saved with **Save response**.
Reasoning stays read-only. If saving fails, the editor and the previously saved
response remain available so you can retry.

**Stop response** ends the current generation and preserves partial text. An
interrupted response also keeps the text received so far. Request errors stay
with the response; open **Technical details** for the original diagnostic.

### Find or organize a conversation

Use the **Projects** and **Chats** headings to collapse or expand each list.
Both lists start expanded when you launch the app. Starred chats appear first,
above a divider when other chats are present.

Select **Search chats** under **New chat** or press Ctrl/⌘+K to search by chat title
or message text. Search also includes extracted attachment text. Searching opens
the chat list. Press Esc in the search field to return to the full history.
The selected chat shows its options. For other chats, hover over the row or
focus it with the keyboard to reveal the options. Open the
menu to **Rename**, **Star**, or **Unstar** it.

Use **Branch in new chat** beside a reply to continue from that exchange in a
separate chat. The branch copies messages through that reply, the chat's own
instructions, and attachments. A branch from a project chat stays in the same
project. Use **Open original** at the branch marker to return to the source
exchange. Branching requires working chat storage and is available for saved
chats outside projects or in active projects. Finish or stop the current chat
operation before branching.

See [linked-folder permissions](tools.md#linked-folder-sharing-and-privacy)
and [compaction](#compact-a-long-chat) for what carries over.

### Select several chats

Open **Chat actions** (the three dots beside **Chats**) and choose **Select chats**.
You can also choose **Select** from a chat menu
or **Select** above a project's chat list. Click rows to toggle them without
opening them. You can also Ctrl-click (⌘-click on macOS) to start with one
item. Shift-click extends the selection through the displayed order.

With focus in the list, Space toggles a checkbox, Ctrl/⌘+A selects all results,
Delete opens a confirmation, and Esc exits selection or closes the open dialog.
The count checkbox includes matches below the fold. It shows a partial mark
when only some items are checked. Wait for message search to finish before
selecting all. Changing the search clears the selection. Sorting keeps it.

Use the action bar to star, remove stars, move to one active project, remove
from projects, or delete. A move changes the instructions and included files
used for future messages. Chats already at the destination stay there.
**Undo** briefly reverses the group's changes except for deletion. If an item
is busy or read-only, wait, restore its project or choose the available subset.
Review the titles and count before confirming permanent deletion.

Drag a chat or a checked row onto a pinned project, or open **All projects**
and drag from the sidebar onto an active project card. Review the destination
before confirming. Esc cancels the drag. **Move to project** also works with
the keyboard and when pinned projects are hidden.

### Reopen or delete a conversation

Select a conversation in the sidebar to reopen it. To delete it, open its menu,
choose **Delete**, then review the **Delete chat** confirmation. This
permanently removes the conversation and its stored attachments from this device;
original source files remain untouched. Export or back up anything you want to keep
before confirming.

Choose **Tags…** to edit up to 20 comma-separated tags per chat or project.
Search by tag in the sidebar, a project’s chat list or **All projects**. Type
`#work` to search only tags. Clear the field and save to remove all tags.

Choose **Duplicate** in a saved chat’s menu to create an unstarred copy in the
same project, including messages, reasoning, summary and independent attachments.
The original stays open. Folder permissions are session-specific and are not copied.

### Export or import a conversation

Open a conversation's menu in the sidebar or a project, choose **Export**, then
select a format. The native Save panel suggests a filename based on the chat title.
Save temporary chats before exporting them.

- **JSON…** and **JSON with reasoning…** save reimportable `.json` files with
  the effective system prompt at export time, including shared project
  instructions. JSON import accepts up to 65,536 UTF-8 bytes of instructions.
  If the combined prompt is larger, shorten it or use Markdown for a transcript.
  The second JSON option also includes reasoning and is available when the chat
  contains reasoning. JSON omits attachment data, project files and metadata,
  statistics, and other request options.
- **Markdown transcript…** saves a UTF-8 `.md` file for reading or sharing.
  It contains the chat title and the original Markdown of each message in order,
  under **User** and **Assistant** headings. An unfinished code block is closed
  before the next heading so later messages stay readable. The transcript omits
  the system prompt, reasoning and attachments.

Use a [full data backup](data-management.md#back-up-your-data) to preserve stored files and records.

For all saved chats, clear sidebar search, choose **Select chats**, check
**Select all**, then **Export selected chats**. The single JSON bundle uses
`straggler/chats` version 1 with a `conversations` array of standard JSON exports
without reasoning, attachments or project membership. A search limits the selection.
**Import JSON** accepts a bundle or several files at once (64 MiB total).
Review the count before adding multiple chats. Invalid input cancels the group.

To import a chat, open **Chat actions** in the sidebar, select **Import JSON**,
and choose the exported `.json` file. Each import creates a new conversation
outside projects and preserves existing history. The effective prompt from the
export becomes the imported chat's custom prompt. If you move it back into the
same project, review the custom prompt for any shared instructions already in it.
See [Conversation export format](../reference/file-formats.md#conversation-export-format) for accepted JSON
formats.

## System prompt presets

Open **Settings → System prompts** to save reusable instructions with a unique
name and an optional description. Straggler saves changes automatically in
`system-prompts.json` beside the desktop chat storage. Straggler preserves an
unreadable preset file and reports the error. Reload after resolving it.

Choose a preset under **This chat** in the **System prompt** menu, or select
**Insert preset** in **Chat** or **Project instructions**. These
actions copy the text so chats and projects keep their own instructions.
To follow future edits, open **Settings → Configurations**, expand a configuration
and choose a preset under **System prompt**. Confirm **Save prompt**.
**Save as preset** uses the text currently shown in the chat prompt editor.

Export one preset or all presets as version 1 `straggler.system-prompts` JSON.
Import supports that format, UTF-8 `.md` and `.txt` files, and LM Studio JSON
containing an explicit `llm.prediction.systemPrompt` entry in `operation.fields`.
Review the preview and choose **Keep both** or **Replace** for each conflicting
name. Imports write preset records only. Chat settings and sampling parameters
stay in their current configuration.

---

[Guide index](../guide.md) · [Models and llama.cpp backends](models.md) →
