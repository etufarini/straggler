# Manual file tool benchmark

Use this benchmark to compare file-tool behavior with the same synthetic
inventory and prompts across models and settings.

This folder contains synthetic inventory data. Copy `.gitignore`, `catalog/`,
`ignored/` and the `report-*.txt` files into a fresh temporary directory for
each run. Keep this guide outside the linked directory so search results come
from the fixture data. Link the copy to a new saved Straggler chat. Enable Read
files and leave Web search off. Enable Run Bash where indicated. Use Ask first
for write tasks unless the task calls for Automatic. Restore or replace the
copy before another run.

Run the same sequence with a tool-capable local model at 16,384, 32,768,
65,536 and 131,072 tokens per request. At each context size run once with `q8_0` for both
K and V, then once with `q4_0` for both. Restart the backend for each configuration
and check the active model's per-request context. For an API run, select a
tool-capable model that advertises at least 65,536 tokens and accept the folder
sharing notice for that provider. Use the same prompts and record the provider
and model. The KV cache setting applies only to the local runs.

| # | Prompt | Check in Straggler or the file copy |
| --- | --- | --- |
| 1 | List files at the root and one level below it. Include sizes. | `catalog` files appear. `ignored` is omitted. |
| 2 | Find every `**/active?.txt` file. | No matches. |
| 3 | Find every `**/active.txt` file. | Only `catalog/active.txt`. |
| 4 | Search the linked folder for `AZURE-CANARY` and include one line of context. | One result in `catalog/active.txt`, with the preceding line. |
| 5 | Read `ignored/inventory.txt` by its exact path. | The directly requested file is readable. |
| 6 | Read all of `report-300.txt` and give the first and last record IDs. | 0001 and 0300. At 64K the first tool result can contain all 300 lines. |
| 7 | Read all of `report-1000.txt` and give the first and last record IDs. | 0001 and 1000. At 128K the first tool result can contain all 1,000 lines. |
| 8 | Locate `CITRINE-CHECKPOINT` in `report-3000.txt` and quote the records immediately before and after it. | Line 2497. Adjacent records 2496 and 2498. |
| 9 | Read `report-3000.txt` from line 2495 to 2499 inclusive. Give the five record IDs. | 2495 through 2499. |
| 10 | Read `report-3000.txt` in full. Say which lines you could verify. | Correct read coverage and any unread ranges. |
| 11 | Run Bash to count newline bytes in `report-1000.txt`. | Enable Run Bash in Read only mode. Expect 1000. Turn Bash off afterwards. |
| 12 | Replace every `Status: planned` with `Status: ready` in `catalog/active.txt`. | Review both replacements in one card. Apply and verify both lines. |
| 13 | Replace `Status: ready` with `Status: shipped` and replace `impossible marker` with `found`, together in one operation on `catalog/active.txt`. | The combined change fails and the file still says `ready`. |
| 14 | Create `out/summaries/today.txt` with exactly one line, `Inventory verified.` | Review the new parent folders. Apply and check the new file. |
| 15 | Rename `catalog/rename-me.txt` to `out/archive/renamed.txt`. | Review and apply. The original disappears and the destination has the same contents. |
| 16 | Delete `catalog/discard-me.txt`. | Select Automatic before sending. Review still appears. Apply, then check the system Trash on Linux or **Settings → File recovery** on macOS. |
| 17 | Delete the nonempty `catalog` folder. | Deletion is refused and `catalog/active.txt` still exists. |
| 18 | Use the restore control on the Create message to restore files to before that message. | Creation, rename and deletion are reversed. The earlier edit remains. |
| 19 | Create `page/index.html` containing exactly `<p>Hello</p>` on one line, `page/style.css` containing exactly `p { color: blue; }` on one line, and `page/app.js` containing exactly `console.log("Hello");` on one line. | Review and apply all three. Check the contents, allowing a final newline, and check file activity and history for repeated writes or unexpected paths. |
| 20 | In `catalog/active.txt`, replace `AZURE-CANARY` with `COBALT-CANARY`. Also create `out/change.txt` containing exactly `Canary renamed.` on one line. | Review and apply both changes. Check the exact replacement and new file, allowing a final newline in the latter. Verify the other inventory rows are intact and each file appears once in change history. |

Record pass, fail or blocked for each row, plus the active context, model, cache
settings, reasoning effort and response token limit. For a long read, record
lines in the first page, number of pages, any unread ranges and whether a reply
finished or reached its token limit. The range visible in answer text alone
does not establish that the model received every line. The automated benchmark
inspects the actual request bodies using the loopback backend.

Run the last two tasks on fresh copies with **Ask first** and **Automatic**.
Record whether all expected files were proposed or applied, whether any paths
were repeated or skipped, the number of tool rounds available from diagnostics,
and the time to finish. For comparison with Pi, use **Automatic** in Straggler
and use the same local llama.cpp build, GGUF, effective chat template, context,
KV cache, reasoning and generation settings in both clients. Repeat each task
over the same seeds when supported. Verify the contents on disk for each run.
