# Performance and retrieval diagnostics

[Documentation](../guide.md) · Development · [Desktop setup](../../desktop/README.md)

Run commands from `straggler/desktop` unless a different directory is specified.

## Measure chat responsiveness

Browser captures show simulated UI states. From the
repository root on Linux or macOS, run the optional streaming measurement with:

```bash
STRAGGLER_MEASURE_ORB=1 bash straggler/tests/run.sh native
```

It records WebView refresh callback intervals through loading, reasoning and a
longer Markdown response, then samples the visible and hidden window.
Linux also measures CPU usage for the
owned GUI process tree. macOS skips that CPU measurement. Refresh callbacks
measure main-thread responsiveness and cannot establish how many frames reached
the display. CPU samples include GUI and fixture overhead. Results are in
`test-results/native-orb-cpu.json`.

For a controlled desktop benchmark, set `STRAGGLER_ORB_MAX_FRAME_P95_MS` to a
positive refresh callback interval limit in milliseconds. The environment
variables and report filename retain their historical names for compatibility.

## Local inference overhead

Run both Cargo diagnostics from `straggler/desktop`. For the parser comparison, use
`cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --lib measure_stream_parsing -- --ignored --nocapture`.
It compares decoding the same synthetic event twice with reusing the parsed
value, in both orders. Compare within one build. This measures CPU work per
event, not model throughput.

To check real inference, verify the server build against
`packaging/llama-runtime.json`. Use the same model, launch arguments and
synthetic messages for direct loopback requests and desktop turns. Compare
fresh runs, a repeated prefix, a long history, returning to a conversation
and an attachment turn. Record the request order and compare the median
of repeated runs with the same cache state. Compare server prompt and
generation rates separately from first streamed text latency. Check the
processed and cached counts before attributing differences to prefill.
Keep timings enabled in both paths and exclude unrelated background work.

For the prompt count diagnostic, run
`cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --test desktop measure_prompt_count_reuse -- --ignored --nocapture`.
It compares 21 pairs of 64 KiB prompts against the synthetic server, including
template rendering on every call. Only the most recent rendered prompt's digest
and count are retained in memory per server run. Temporary chats bypass reuse.

## Optional retrieval quality check

For a private local PDF diagnostic, set STRAGGLER_TEST_PDF to an absolute
PDF path and STRAGGLER_TEST_QUERY to newline-separated questions. Run
`cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --lib local_pdf_lookup -- --ignored --nocapture`.
It reports extraction time, text bytes and the first page containing each
verbatim excerpt for Standard. Repeated text can occur on multiple pages.
With those same PDF variables, the file_search_quality command below tests
a temporary chat instead of the synthetic corpus and reports actual page
labels and whether the embedding pass ran. Unset the PDF variables to return
to the synthetic benchmark. Keep user files out of fixtures and run the compiled test directly to measure
memory without counting compilation. This diagnostic is outside required CI.

Run `cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --test desktop file_search_quality -- --ignored --nocapture` here for Standard. Set STRAGGLER_TEST_BACKEND to an absolute llama.cpp directory and STRAGGLER_TEST_EMBEDDING to an absolute local embedding GGUF to also run Enhanced on CPU. The isolated fixture starts no chat model and downloads nothing. This diagnostic adds no required CI time.

Each retrieval.tsv row contains source text, expected substring and four queries separated by pipes. Keep the final eight documents separate for evaluation. Each half also includes four unanswerable queries. At a 512-token budget compare first place, top three, mean reciprocal rank (missing counts as zero), evidence surviving excerpt clipping, unrelated queries returning any result, and median warm lookup time. These measure retrieval, not generated answers.

Set `STRAGGLER_PAIRS=yes` to use retrieval-pairs.txt instead. Each blank-line separated block begins with two source|evidence lines. Subsequent lines contain three literal, three paraphrased, three translated, two identifier, two follow-up, two comparison and five unanswerable queries. Alternate targets A/B/A within each row. A tilde separates a follow-up from its prior user context as passed to native search. Frontend tests exercise expansion itself. Comparisons require both sources in the first three and both evidence strings for coverage. First rank and reciprocal rank cover only single-target requests. The first five pairs supply 100 development queries. Add `STRAGGLER_FINAL=yes` for the other 100 queries after tuning. Both splits share the same 20 files.

For the optional bot scaling diagnostic run `cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --lib reference_scaling -- --ignored --nocapture`. The same two model variables enable Enhanced. Each size (20, 100, 500, 1,000 and 2,000 short synthetic references) gets its own temporary bot index. The test checks the first source for 20 distinct identifiers and repeated lookups, then changes one reference and checks the updated text. It reports initial preparation including the first query, median and nearest-rank p95 warm times, median cache hit time, one-change rebuild time and vector storage. For peak resident memory, run the resulting test executable directly under a process measurement tool. These measurements exclude generative inference.

---

← [Chat tool fixtures and benchmarks](tool-fixtures.md) · [Guide index](../guide.md) · [Desktop packaging](packaging.md) →
