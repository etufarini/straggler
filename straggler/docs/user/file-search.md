# Local file search

[Documentation](../guide.md) · User guide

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
Scans still require an OCR text layer. See [file limits](../reference/limits.md#supported-files-and-extraction-limits).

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
   [Hugging Face browser](models.md#hugging-face) with the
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

---

← [Chat attachments](files.md) · [Guide index](../guide.md) · [Projects](projects.md) →
