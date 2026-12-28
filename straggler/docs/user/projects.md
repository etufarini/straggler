# Projects

[Documentation](../guide.md) · User guide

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
Above the allowance, [Search mode](file-search.md#search-attachments-and-project-files)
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
and its files, use a [data backup](data-management.md#back-up-your-data).

---

← [Local file search](file-search.md) · [Guide index](../guide.md) · [Linked folder tools](tools.md) →
