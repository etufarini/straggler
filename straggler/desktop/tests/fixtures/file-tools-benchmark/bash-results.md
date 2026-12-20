# Isolated Bash comparison on Apple Silicon

Straggler and Pi each returned the requested final answer in 15 of 18 trials.
Straggler passed 11 of 18 strict checks and Pi passed 12. The difference is
one trial on three small synthetic tasks. It does not establish a general
advantage for either agent.

## Method

The [benchmark procedure](../../../README.md#isolated-bash-fixtures) used
llama.cpp b13505 on macOS ARM64, Spark X2.6 4B Q8_0 and Qwen 3.5 9B Q4_K_M.
The external b9020 server did not reach readiness with Spark. The results
below use the repository pin for both models. Each task ran three times per
model and agent, with an 8,192-token slot, temperature 0, seed 42, up to 1,024
output tokens per generation and thinking disabled when the backend advertised
a switch. Each pair used the same supervised server, task files, user prompt
and Bash instructions. Straggler ran first. Pi 1.10.0 used its Agent loop and
Bash tool with a VM-backed operations adapter. Neither the Pi CLI nor other
Pi tools were enabled. The function descriptions and result formats differ.

All trials ran automatically, with no user interventions during inference.
No workspace changes were applied to the host in the model benchmark. The
separate integration test verifies application and Undo. Real guest startup
is included, model loading is excluded. Other tests ran concurrently. Times
are exploratory and sensitive to load, cache reuse and order. The guest
gained ripgrep before the second pass and disabled Python bytecode writes
before the third. These are development trials, not identical release builds.

These historical results predate the shared 65,536-token minimum. Both
benchmark drivers now use 65,536 tokens. Run both again before comparing
results at the new context size.

## Results

**Answer** counts exact final responses after trimming whitespace. **Strict**
also requires a completed turn, an executed command, a successful final exit
and task-specific checks. The CSV task permits no file proposals. The repair
task must start with a failed command, change only `mathlib.py` and finish with
the exact successful test output. Compilation requires the expected value
as a complete command result and no proposals. Extra text can fail this
check. The checks cannot prove the semantics of arbitrary generated code.

Calls, input tokens, output tokens and wall seconds are means per trial.
Tokens include all inference requests in the turn, including replayed
history, using the respective clients' usage reports. Calls count executed
commands. No raw commands, project paths or model transcripts are recorded.

| Model | Agent | Task | Strict | Answer | Calls | Tokens in | Tokens out | Seconds |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Spark 4B | Straggler | aggregate | 3/3 | 3/3 | 2.0 | 879 | 91 | 9.9 |
| Spark 4B | Straggler | recover | 2/3 | 3/3 | 3.0 | 1999 | 141 | 12.9 |
| Spark 4B | Straggler | compile | 0/3 | 3/3 | 1.0 | 499 | 44 | 5.8 |
| Spark 4B | Pi | aggregate | 3/3 | 3/3 | 2.0 | 971 | 59 | 7.6 |
| Spark 4B | Pi | recover | 0/3 | 3/3 | 5.0 | 3399 | 181 | 16.3 |
| Spark 4B | Pi | compile | 3/3 | 3/3 | 1.0 | 590 | 28 | 4.9 |
| Qwen 9B | Straggler | aggregate | 0/3 | 0/3 | 1.0 | 868 | 48 | 9.3 |
| Qwen 9B | Straggler | recover | 3/3 | 3/3 | 4.0 | 3027 | 174 | 17.8 |
| Qwen 9B | Straggler | compile | 3/3 | 3/3 | 4.0 | 3225 | 144 | 17.2 |
| Qwen 9B | Pi | aggregate | 0/3 | 0/3 | 1.0 | 987 | 45 | 9.9 |
| Qwen 9B | Pi | recover | 3/3 | 3/3 | 4.0 | 3198 | 180 | 17.9 |
| Qwen 9B | Pi | compile | 3/3 | 3/3 | 1.0 | 983 | 41 | 6.4 |

## What to investigate next

- With Spark, Straggler used fewer commands and fewer tokens on repair.
  Its last two repairs met the strict checks. Pi's initial command did not
  produce the expected failing exit in any of the three runs.
- Spark returned the right C result with Straggler each time, but no
  individual command result matched the expected output exactly. Treat
  those builds as unverified. A separate direct guest check compiled and
  ran the same fixture successfully.
- Qwen missed the CSV result in every trial for both agents. A direct guest
  calculation with awk returned the expected sum of 1147. The source of
  the agents' errors was not isolated.
- The direct Python retest exposed stale bytecode after same-size changes
  sharing a timestamp. The guest now suppresses bytecode writes. A regression
  test forces identical timestamps and verifies both imported values.

Ubuntu hardware, larger projects, additional quantizations and long rollouts
were outside this measurement. Repeat with representative offline projects
before relying on the timings for deployment decisions.
