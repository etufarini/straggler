# File and web search limits

[Documentation](../guide.md) · Reference

## Supported files and extraction limits

Chat attachments, project files and bot knowledge accept PDFs up to 250 MiB,
Office, OpenDocument and EPUB up to 100 MiB, and other text up to 50 MiB.
Chat images can be up to 25 MiB. Extracted text is limited to 50 MiB per file
and new imports to 128 MiB of text per chat or project. Temporary chats
also retain at most 100 MiB of originals. Bot knowledge has its own 64 MiB total.
ZIP documents allow 2,048 members, 256 MiB expanded and 64 MiB per XML part.
Excel sheets allow up to one million cells including the bounding rectangle.
[Linked folder tools](../user/tools.md#find-and-read-linked-files) and bot work
items keep their separate limits.

| Format | Content used in requests |
| --- | --- |
| `.txt`, `.md`, `.csv`, `.tsv`, `.json`, `.jsonl`, `.yaml`, `.yml`, `.xml`, `.html`, `.log`, `.toml`, `.ini`, `.sql`, `.py`, `.js`, `.ts`, `.rs`, `.go`, `.java`, `.c`, `.cpp`, `.h`, `.sh` | Text, including BOM-marked UTF-16 and detected legacy encodings |
| .htm, .xhtml, .tsx, .jsx, .css, .mjs, .rb, .swift, .kt, .php, .cs, .vue, .svelte, .scala, .lua, .r, .tex | Source text |
| .odt, .ods | Body text in content.xml, without computing formulas or expanding repeated cells |
| .epub | Local XHTML in reading order. Protected books and external chapter paths are unsupported |
| .rtf | Basic Windows-1252 and Unicode text. Embedded binary payloads are unsupported |
| `.docx` | Document text |
| `.xlsx` | Spreadsheet sheets, excluding uncached formula results |
| `.pptx` | Text in the presentation's declared slide order |
| `.pdf` | Extractable text in page order from an unlocked file |
| `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif` | Chat attachments for models that support vision |

Document extraction omits embedded images and formatting. Scanned PDFs need
a text layer from OCR. Legacy binary Office formats are unsupported.
Separate image attachments are prepared from the first frame and resized to fit
within 2,048 × 2,048 pixels when necessary. See
[local vision setup](../user/models.md#use-image-input-with-a-local-model)
and [cloud models](../user/cloud.md#use-an-optional-cloud-model) for
capability checks.

## Web search limits

The default limit is three searches per message, adjustable from one to five.
The hint below **Searches per message** follows the selected service.
It explains how Direct search counts fallback engines or when Tavily uses credits.
Identical searches can be cached in memory for 15 minutes. Direct searches
with no sources can be retried immediately, subject to engine cooldowns.
An access block or rate limit pauses only the affected engine. Straggler
honors the service's retry interval when provided. Direct search also spaces
HTTP requests to each engine by one second and applies a rolling limit per
minute, including the requests that open a Parallel search session. These local
limits reduce bursts on shared networks. An empty result only affects the
current query.
Direct search can spend up to 20 seconds on network work per message,
including page reads. It counts a query and its provider fallbacks as one
search and skips duplicate queries within a message.
The native page reader
only opens public HTTP(S) pages from search results and applies time and size
limits. It reads one page at a time per origin and pauses an origin after an
access block or rate limit. With Tavily, a model-requested page read can send
the URL to Tavily Extract when the native reader cannot retrieve it. An origin
that blocks or rate limits the reader is skipped, including for extraction.
Extraction may use additional credits.

Tavily Search and Extract share a local request limit and pause together if
Tavily rate limits them or reports that credits are exhausted. Cached results
remain available during the pause. **Refresh usage** has a separate limit and
keeps the previous total if Tavily declines the request. Key verification also
retrieves usage. Straggler counts reported credits locally and attempts an
automatic refresh at most once every two minutes after turns that used credits.

---

← [Conversation and configuration formats](file-formats.md) · [Guide index](../guide.md) · [Storage and migration](storage.md) →
