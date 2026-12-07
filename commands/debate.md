---
description: Three frontier models (opus, gpt via Codex, gemini-4-argon) reason independently, debate their disagreements over two fixed rounds, then Claude synthesizes a neutral verdict.
argument-hint: '"<topic>" [--context <text|@file|@->]'
allowed-tools: Read, Agent, Bash(node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" ask:*), Bash(agy:*), Bash(mktemp -d -t harry-prompt.XXXXXX), AskUserQuestion
---

# Three-Model Debate

You are the **neutral conductor**. You do not argue a side — you orchestrate
three independent voices, surface their disagreements, make them debate, and
synthesize. The structure is **fixed at two rounds**; do not add or skip rounds.

Raw slash-command arguments:
`$ARGUMENTS` (the topic, plus optional `--context`).

Cost note: gpt runs on your Codex/ChatGPT subscription (token-quota consumption,
not a per-request charge). opus runs on your Claude subscription, gemini on your
Google subscription via `agy`.

## The three voices (fixed routing — do not substitute)

| Voice | How you call it |
|-------|-----------------|
| `opus` | Dispatch `harry:analyst` via the Agent tool; it runs opus at high effort, so pass no `model`. |
| `gpt` | Bash: `node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" ask "$(cat '<D>/prompt.md')" --reasoning high`, run with `run_in_background: true` (a high-effort `ask` turn — harry sets no timeout of its own on the `codex exec` call it spawns — can run past the 10-min foreground Bash timeout — see below) |
| `gemini` | Bash: `agy -p "$(cat '<D>/prompt.md')" --model "Gemini 4 Argon (High)" --print-timeout 20m`, run with `run_in_background: true` (the foreground Bash timeout caps at 10m, below Gemini's worst case — see below) |

`${CLAUDE_PLUGIN_ROOT}` is set by Claude Code when this command runs. The `ask` and
`agy` calls are single-shot stateless calls, so the **entire** prompt (including all
prior-round context) must be in that one string. That string carries the user's
topic and the other voices' text, so it never goes into shell source: make a
directory per prompt with `mktemp -d -t harry-prompt.XXXXXX`, write the prompt to
the new file `<D>/prompt.md` with the Write tool, and pass it as
`"$(cat '<D>/prompt.md')"`. Make both prompts' directories and files before the
message that sends both Bash calls. A retry reuses the same file. Once that
prompt's call is settled (its answer is in, or it has failed for the last time),
remove its directory with
`case '<D>' in */harry-prompt.*) rm -f '<D>/prompt.md' && rmdir '<D>';; esac`;
`rmdir` refuses a directory holding anything else.
`opus` (Agent tool) takes the prompt directly.

**`agy` is slow and high-variance — plan for it.** `agy -p` has answered the
same prompt in under half a minute on some runs and in 18+ minutes on others
(measured on Gemini 3.1 Pro), unrelated to prompt length or formatting, and `--print-timeout`
does not reliably cap the wait. Consequences for the conductor:
- Run the gemini call with `run_in_background: true` — a backgrounded Bash task
  is not subject to the 10-min foreground timeout, so an 18-min Gemini turn can
  still land (a foreground call would be killed at 10m, below Gemini's worst
  case). `gpt` gets the same treatment for the same reason (a high-effort `ask`
  turn is not guaranteed to land inside 10 minutes either — see the table
  above). This also keeps a slow leg from blocking the others: dispatch all
  three, then collect `gpt` and gemini whenever they land.
- It usually succeeds eventually (exit 0 with a real answer); treat a true >20-min
  hang, not mere slowness, as failure. If gemini fails twice, proceed with a
  **two-voice debate** (opus + gpt) and say so explicitly in the final report
  rather than blocking the whole debate on the slowest leg.
- `Gemini 4 Argon (Low)` is the lower-effort option, but the fixed routing calls
  for High, so only drop to Low if the user opts in.

**`gpt`'s failure signal is simpler: gate on the exit code.** A failed `ask`
call exits non-zero and prints exactly three lines to stdout: `# Ask Failed`, a
blank line, and one reason line. The reason is the line after the marker — it
names the backend's own cause when there is one, so carry it into the report.
Whatever it prints, never relay a failed run as `gpt`'s position. A `gpt` call
that hangs past 20 minutes with no result counts as a failure too, the same rule
as gemini (mere slowness does not). Same fallback as gemini: if `gpt` fails
twice, proceed with a two-voice debate (opus + gemini) and say so explicitly in
the final report (see the failed-voice note under Synthesis below).

## Permissions (do not widen)

Prefer injecting context as text over letting a voice go read files on its own —
YOU read any needed files (you already have read permission) and inject them
into the prompt. Do not pass `--add-dir`, `--dangerously-skip-permissions`, or
any write/shell flag to `agy`. `gpt` runs under `ask`, which is read-only —
the model may read files and run read-only commands under Codex's own
read-only sandbox, but it cannot write (`ask` itself writes only its answer
file and log, under the plugin state dir). `agy` keeps each call's whole
conversation, prompt and answer, as conversations, transcripts, summaries and
logs under `~/.gemini/antigravity-cli/`; harry does not remove them.

## Input

The user gives a topic. Optional `--context`:
- `--context "<text>"` — literal context for all three voices.
- `--context @<path>` — read that file's content as context.
- `--context @-` — summarize the **prior conversation** in this session into a
  context blob.
- If the topic concerns this repo, you may additionally read the relevant
  working-directory files yourself and fold concise excerpts into the context.

Build ONE shared `CONTEXT` text block from the above before Round 1.

## Round 1 — independent (run all three in parallel)

Send each voice the SAME framing. Dispatch the Agent call and both Bash calls in
a single message so they run concurrently.

Prompt template (identical for all three):
```
TOPIC:
<topic>

CONTEXT:
<CONTEXT, or "(none)">

Think independently and give your own honest, decisive position on this topic.
State your conclusion first, then your reasoning, key assumptions, and the
single strongest counter-argument to your own view. ~300-500 words.
```

Collect the three answers as `R1.opus`, `R1.gpt`, `R1.gemini`.

## Build the disagreement brief

Compare the three R1 answers. Write a short `BRIEF` listing each contested
point and where the three diverge:
```
CONTESTED POINTS:
1. <point> — opus: <stance> | gpt: <stance> | gemini: <stance>
2. ...
(Points all three already agree on: list briefly so they aren't re-litigated.)
```
If R1 answers are very long, condense each to its core claims when quoting them
in Round 2; otherwise pass them in full.

## Round 2 — debate (run all three in parallel)

Send each voice its own R1, the other two R1s, and the BRIEF. Dispatch all three
concurrently again.

Prompt template (per voice — fill `<self>` with that voice's name):
```
You are <self>. This is round 2 of a 3-model debate. Below are all three
round-1 positions and the contested points.

YOUR ROUND-1 POSITION:
<R1.self>

OTHER POSITIONS:
- opus: <R1.opus>
- gpt: <R1.gpt>
- gemini: <R1.gemini>   (omit your own line)

CONTESTED POINTS:
<BRIEF>

Reconsider in light of the others. For each contested point: defend your view
with a sharper argument, OR update it and say why. End with your final position.
~300-500 words.
```

Collect `R2.opus`, `R2.gpt`, `R2.gemini`.

## Synthesis — your final report to the user

Read the three R2 answers and produce exactly these sections. If a voice
dropped out and you proceeded with two (per the gemini/gpt failure policies
above), read every section below — including the `三方最終立場` heading itself
— as covering only the voices that actually responded; replace the dropped
voice's `三方最終立場` bullet with a short note that it did not respond — and its
reason, when the failure carried one — and
repeat that note in `CC 綜合建議` so the reader knows the verdict rests on two
voices, not three:
```
## 共識
<points all three converged on>

## 殘留分歧
- <point>: opus … / gpt … / gemini …

## 三方最終立場
- **opus**: <one paragraph>
- **gpt**: <one paragraph>
- **gemini**: <one paragraph>

## CC 綜合建議
<your neutral synthesis and recommendation, calling out which argument is
strongest on each contested point and why>
```

Write no transcript to disk: the prompt files are the only files you write, each
removed once its call is settled (`ask` and `agy` keep their own records, as
**Permissions** says). Only print this report. Quote each voice's
actual output faithfully — do not invent positions a model did not take (HARRY.md **Talk**).
