# Browser and backend fixtures

[Documentation](../guide.md) · Development · [Desktop setup](../../desktop/README.md)

[Browser](#browser-fixtures) · [Backend](#upstream-fixture-contracts) · [Straggler Bot](#straggler-bot-fixtures)

Run commands from `straggler/desktop` unless a different directory is specified.
For changes to these checks, follow the [CI timing and runner budgets](testing.md#ci-timing-and-runner-budgets).

## Browser fixtures

For browser-only UI work, start Vite with `npm run dev`.
With Vite running, open a URL such as
`http://127.0.0.1:1420/?scenario=empty`. Every scenario is labelled as a simulation;
fixture services are excluded from production transport. A plain preview
without a scenario reports that native services are unavailable.

| Area | Scenario values |
| --- | --- |
| Setup and devices | `normal`, `empty`, `cpu`, `multiple`, `unknown-memory`, `occupied` |
| Storage and backend errors | `save-error`, `history-error`, `model-error`, `backend-error` |
| Generation and recovery | `interrupted`, `cancel`, `oom`, `oom-startup`, `oom-and-save-error`, `compute-error`, `linux-memory-protection` |
| Web search | `web-normal`, `web-no-key`, `web-low`, `web-usage-limited`, `web-exhausted`, `web-offline`, `web-invalid`, `web-no-tools`, `web-direct`, `web-direct-error`, `web-direct-blocked`, `web-direct-engines` |
| Chat file tools | `file-tools`, `file-recovery`, `cloud-deepseek-tools` |
| Cloud chat | `cloud-ready`, `cloud-unknown`, `cloud-error`, `cloud-cancel` |
| Reasoning and context | `no-metrics`, `no-reasoning`, `effort-levels`, `cloud-always-on`, `cloud-mistral-off-only`, `context-high`, `context-full`, `burst-stream`, `reasoning-stream` |

After launch, `linux-memory-protection` shows a simulated 3,072 MiB kernel limit
and active pressure monitoring. Set `straggler-fixture-linux-memory-oom` to
`true` in browser local storage before launching to show the recovery notice
for a confirmed kernel limit failure.

The `effort-levels` case in `design.spec.ts` checks that changing effort
needs no restart and that saving or clearing the model's reasoning budget
updates the restart control. This depends on field blur, saved model overrides
and the rendered server status. These interactions reuse the same page
and server launch and add no baseline smoke cases. A focused WebKit run
of the whole case took about 12 seconds (0.2 worker minutes) during a local
Rust build.

The `reasoning-stream` fixture can be stepped by setting
`straggler-fixture-reasoning-step` in browser local storage to `0` before sending.
Advance it from `1` through `4` to append reasoning, start the answer, append
answer text, and stream the final block before finishing. With the key absent,
the fixture advances on its own.

Model picker tests can hold the initial cloud status by setting
`straggler-fixture-defer-cloud-status` before loading the page. Remove the key
and dispatch `straggler-fixture-cloud-status-ready` on `window` to release it.

## Upstream fixture contracts

The backend pin is `packaging/llama-runtime.json`. Review these contracts when
changing the pin or fake server; keep fixtures aligned with native services:

- [HTTP errors, tokenization and chat API](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/tools/server/README.md)
- [Template capabilities](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/common/jinja/caps.cpp)
- [Stream serialization](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/tools/server/server-task.cpp)
- [Context limits and request rejection](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/tools/server/server-context.cpp)
- [Fatal Metal diagnostic](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/ggml/src/ggml-metal/ggml-metal-context.m)
- [Select-only combobox keyboard contract](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-select-only/)
- [Hub repository API and tree/LFS metadata](https://huggingface.co/docs/hub/api)
- [FileChooser portal](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.FileChooser.html)
- [Tauri native dialogs](https://v2.tauri.app/plugin/dialog/)
- [GitHub releases by tag](https://docs.github.com/en/rest/releases/releases#get-a-release-by-tag-name)
  and [Git references](https://docs.github.com/en/rest/git/refs#get-a-reference)
  define external backend date fixtures. `published_at` supplies the date; resolve
  the tag (including annotated tags) to verify the reported commit rather than
  treating `target_commitish` or the build number as proof of a matching release.

Temporary backend fixtures advertise `--slots`, `--cache-ram` and `--log-disable`,
provide an idle slot with an arbitrary ID, and implement slot erase. The bundled
server requires `--slot-save-path` for slot actions. Straggler leaves it disabled
and clears the slot and RAM caches by stopping its temporary chat server.
`cache_prompt: false` alone does not disable the global RAM cache. Tests need no
model or real inference.

The fake server also advertises `--moe-cache-fit` from the bundled
[MoE cache contract](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/docs/moe-cache.md#picking-the-arguments).
`TEST_NO_MOE_CACHE_FIT=1` simulates a backend without the flag, such as
`b12977`. The launch record checks the flag and native override.
Existing configuration tests cover saving and restoring the switch and its
disabled states. Browser checks exercise the accessible control and profile
dialog together, which the native argument tests cannot cover. They reuse
existing launches and add no smoke cases or runner jobs.

Model-option fixtures advertise `--jinja`, `--chat-template-file`, `--shard`, `--lazy-mode`,
`--spec-type none,draft-mtp,draft-dspark` and `--spec-draft-model FNAME`. The contracts are
pinned to [`common/arg.cpp`](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/common/arg.cpp)
and [`docs/speculative.md`](https://github.com/ggml-org/llama.cpp/blob/5090ef2882aa8c665218b633b840ef48afd186c0/docs/speculative.md).
Discovery reads methods within the advertised `--spec-type` help block,
including wrapped lists and methods that follow `--spec-type=` directly.
Tests verify explicit template selection, sidecar suggestions without automatic
loading, native override precedence (including empty values), MTP and DSpark modes, file
errors, profile compatibility and supervised-child arguments. The Engram test
uses GGUF headers to exercise selection, missing-shard discovery with a large
tokenizer array and CSV path encoding with the `--ple` alias. Browser fixtures
return the same nullable path as the native picker: cancel changes no settings.
Native window checks exercise applied options against local files and the fake
server. The fake server repeats a reasoning effort after another level to verify
that native discovery returns each advertised level once, in first-seen order.
The fixture advertises `--reasoning-budget` unless `TEST_NO_REASONING_BUDGET`
is set. Existing server runs verify numeric launch arguments, including zero,
and omission for Auto, environment overrides and unsupported backends.
The budget stays out of chat requests.
It also renders distinct on, off and default prompts without inference. The
runtime tests cover a default that matches either explicit mode, an unmatched
render, a malformed response and a template where both switches render alike.
llama.cpp remains responsible for rendering Jinja and determining model
compatibility. The fixture runs without weights, a GPU or an inference service.

`src-tauri/src/huggingface/tests.rs` and `tests/fixtures/huggingface.py` serve Hub-shaped
search, immutable repository/tree metadata with LFS SHA-256, Range responses and
synthetic file bytes on loopback. Tests cover interruption, ignored/invalid Range,
checksum mismatch, parts, cancellation, storage errors and explicit resume after
restart. `STRAGGLER_TEST_HF_ENDPOINT` exists only in debug `native-tests` builds,
accepts IPv4 loopback HTTP and uses a memory token store. It is absent in production.
The browser Hub fixture uses explicit test controls documented by
`tests/e2e/hugging-face.spec.ts`, including gated access and low-disk/interruption
flags; these are development controls, not production preferences.
Live OS keychain, Flatpak portal grants and signed macOS sandbox bookmark/child access
remain platform integration checks; mocks do not establish those permissions.

## Straggler Bot fixtures

The profile test sets `straggler-fixture-pause-next-preferences-save` in local storage.
The fixture removes the key when the write starts and waits for the
`straggler-fixture-resume-preferences-save` window event before persisting the profile.

Run `npm run test:e2e -- bots.spec.ts` for the WebKit editor, context gate
and result navigation checks. Development scenarios use `botFixtures.ts`
with in-memory rows and no access to the filesystem or inference. Full reruns
simulate 900 ms snapshots to exercise the 700 ms polling interval and ensure
slow progress updates reach the UI. The existing navigation case checks
the empty preview, first result and first shared tag before completion.
The Paper Digest case checks a multiword topic in the collapsible panel,
horizontal overflow on narrow windows and table scroll restoration. More
than ten topics expose both search boxes so WebKit can verify that Escape
clears only the focused search before removing a topic. Second Brain checks
navigation positions across views and disables copy and export for empty
results. These checks exercise browser event propagation and button state
within existing cases, adding no jobs or launches. Batch review
checks that the final file remains visible after three topic selections and
that removing a middle filter preserves the other two. Only the rendered
workspace exposes layout shifts or stale results across these interactions. Repeated,
rare and long values check that extra details stay out of the four fixed columns. The
existing navigation case checks both the table and page widths because a
nested scrollbar can hide overflow from the page measurement. The native
preview fixture includes an empty candidate and HTML with encoded text.

The runtime suite (`src-tauri/tests/desktop/bots.rs`) exercises the native picker
grant boundary, note protection,
chat priority and scheduled recovery with isolated files. The supervised test
server in `tests/fixtures/server.py` returns a deterministic JSON response for
non-streaming JSON-object requests. Its fixed quote is intentionally absent
from some files to exercise evidence rejection. These tests do not measure
real model quality. The existing retry case uses `tag-recovery-example`
and a temporary `request.json.invalid` marker to reject the schema and then return malformed pairs.
It checks subdivision, bounded request counts and recovery without rereading
file content into the model. The pause case checks rollback. These assertions
reuse existing server launches and browser polling intervals, adding a few
loopback requests without new CI jobs or budget changes.

The Second Brain preview and run count recorded requests to catch an extra
task classification that could block a valid job. The custom task fixture
uses `comparison-example` and `ambiguous-example` to check that uncertainty
stays with the affected file and the next file runs. A parser test alone
cannot observe the request count or batch continuation. These cases use
the existing runtime suite and local test server with no additional CI jobs.
The extra fixture startup adds a small runtime cost.

The in-memory `straggler-fixture-bot-actions` case includes two overdue bots,
one future run and a result awaiting review. The sidebar, collapsed badge and
card actions must agree. A second case retries a failed file from its card.
These cases exercise focus, navigation and filter state across components,
which the status unit tests cannot verify. They run with the changed spec and
full suite without a new smoke case, job or budget change.

The existing custom-task fixture uses `request.json.bad-report` to return an
invalid source index. It checks recovery with the source directory offline,
hierarchical references and cache reuse through recorded loopback requests.
The merge fixture checks persistent dismissal across a full run. It also
advances the saved report deadline after two merges, reopens the bot with
its folder offline and checks for one synthesis request. The synthetic CSV
fixture verifies a legacy citation on line three. For multiline cells,
`request.json.bad-cell` forces an out-of-range column. Removing it exercises
schema rejection and JSON recovery on Retry. The test checks the original
field, logical coordinates, stable file IDs and unchanged neighboring rows.
Unit tests alone cannot verify server request counts, disk state or source
navigation.

The existing WebKit cases exercise navigation and reversible tag review.
These additions reuse the same jobs and server launches. They add local
fixture requests and UI interactions with no budget increase.

The synthetic repair and persistent failure cases verify one corrective
request and targeted retry without touching unrelated results. The Security
Review browser fixture includes isolated files, a skipped input and one
retryable failure. It exercises the coverage counts, keyboard access to
isolates, merge cancellation and retry controls. The Paper Digest fixture
provides 48 synthetic files to check topic intersections, file connections and
scroll position when switching views. Its in-memory save event lets the
browser test inspect the filtered Markdown payload without writing to disk.
The hidden connection case checks keyboard undo, restoring from the other
endpoint and canceling or confirming a bot-wide restore after all links are
hidden. The runtime fixture reopens saved results without a model to
verify that restoring connections preserves every row.
The bot browser cases also check focus, selection across views, responsive
overflow and context confirmation in the rendered controls. They run with the
changed spec and full suite, outside the baseline smoke set. The native smoke
window also round-trips one fileless definition through three IPC calls before
launch. This catches a missing command registration or argument mismatch that
direct Rust tests and browser fixtures cannot observe. It reuses the existing
window, adds no launch or inference and introduces no job, matrix entry or
budget change.

The [bot runtime](architecture.md#straggler-bot) owns the citation and
report contracts. The citation shape test checks task fields for text and cells
without a model. The network test compares tag counts and connection order
across case variants and hidden pairs without a browser. These checks reuse
the unit suites with no added jobs or server launches.

### Bot knowledge fixtures

The knowledge case in `tests/e2e/bots.spec.ts` checks that adding and removing
references preserves the analysis folder and its schedule controls after
editing. Only a mounted editor can expose a picker replacing the wrong
selection or a missing control on reopen. The case runs in the changed spec
and full suite, outside baseline smoke. A local WebKit pass took about six
seconds (0.10 worker minutes). The existing Rust desktop suite uses the
loopback model fixture, `CountingSearch` and `MockProvider` to verify private
grants, prompt contents, original-file verification, request counts, cache
reuse and provider changes. These paths cross native persistence and IPC.
No external site, key or model is required. The cases add no job or budget
change. Local measurements do not establish a CI median or queue time.

---

← [Desktop tests and continuous integration](testing.md) · [Guide index](../guide.md) · [Chat tool fixtures and benchmarks](tool-fixtures.md) →
