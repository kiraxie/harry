---
description: Ask the second agent (codex, gemini or claude, by the plugin settings) one read-only prompt and print the answer verbatim.
argument-hint: '"<prompt>" [--reasoning <low|medium|high|xhigh>] [--context <text|@file|@->]'
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" ask:*), Bash(mktemp -d -t harry-prompt.XXXXXX)
---

Ask one agent a single prompt and return its answer.

Raw slash-command arguments:
`$ARGUMENTS`

## What this does

`node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" ask` runs the second agent from the
plugin settings on the prompt. When that agent is not installed, fails, is out of
quota, gives no answer or runs past 30 minutes, the third agent answers instead.
Every agent is held read-only: it may read files, and codex and gemini may run
read-only commands. A fixed preamble on every prompt tells it not to explore the
working directory or run commands unless the prompt asks about files in it. The
settings also name each agent's model; `--reasoning` sets the effort for that one
call, and has no effect on gemini, which stderr then says.

Execute, passing the prompt by file so none of it is parsed as shell:

1. Create a directory and note the path it prints:
   `mktemp -d -t harry-prompt.XXXXXX`
2. Write the prompt, verbatim, to the new file `<D>/prompt.md` with the Write
   tool. A literal `--context <text>` goes the same way: write it to
   `<D>/context.md` and pass `--context @'<D>/context.md'` (the `@<file>` form
   below).
3. Run, with `<D>` pasted as the literal path:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" ask --second "${user_config.second_agent}" --second-model "${user_config.second_model}" --third "${user_config.third_agent}" --third-model "${user_config.third_model}" "$(cat '<D>/prompt.md')" [--reasoning <low|medium|high|xhigh>] [--context @<file>|@-]
   ```

4. Remove the files and the directory, only when its path carries the prefix;
   `rmdir` refuses a directory holding anything else:
   `case '<D>' in */harry-prompt.*) rm -f '<D>/prompt.md' '<D>/context.md' && rmdir '<D>';; esac`

## Success

The answer is printed verbatim to stdout; stderr carries an `Answered by <agent>`
line and ends with `Log: <path>`. Return the stdout content verbatim — no
paraphrase, summary, or commentary inside it (HARRY.md **Talk**) — but only once
you've confirmed the run succeeded (see Failure below). Then give the user the
`Answered by` line: after a fallback it also says why the agent before failed.

## Failure

An argument error (unknown flag, `--context` with no value, a bad `--reasoning` or agent name)
fails before any run: empty stdout, a `Fatal error: <message>` line on stderr,
non-zero exit.

Failure is explicit: stdout's first line is `# Ask Failed`, followed by a
reason line naming the cause: the agent's own last error line when it gave one
(capped at 1000 bytes), otherwise the companion's failure message; when both agents
failed, both reasons. The exit code is non-zero. When an agent ran, stderr carries
only the error lines from the end of its log — lines starting `ERROR:`, `Error:` or
`error:`, each capped at 1000 bytes (or, when there is none, `No error line at the end
of the agent's log.`) — and then `Log: <path>` (a missing CLI, an unreadable or empty
`--context`, or an empty prompt fails before an agent starts, with no log).
Surface the reason line and those error lines — never present a failed run's
stdout as the model's answer, and do not retry silently. Do not open or dump
the whole log to diagnose it — it can hold the agent's session transcript,
including files it read; point the user at the `Log: <path>` path instead, or read a
narrow slice only if the user asks.

## `--context` — facts, never verdicts

`--context <text|@file|@->` carries **facts** the model doesn't already
have — same rule as `/harry:review`: it never carries verdicts, never tells
the model what *not* to say. An unreadable `@file`, or an `@-` or `@file`
with nothing in it, fails the run before an agent starts.
