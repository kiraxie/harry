---
description: Run a read-only code review through the second agent (codex, gemini or claude, by the plugin settings) — reviews the working tree, a branch against its default, or a diff against --base.
argument-hint: '[--base <ref>] [--reasoning <low|medium|high|xhigh>] [--context <text|@file|@->] [--spec <text|@file|@->] [--architecture] [--rereview <text|@file|@->] [--fix-check <text|@file|@->] [focus...]'
allowed-tools: Read, Bash(node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" review:*)
---

Run a code review through the harry runtime.

Raw slash-command arguments:
`$ARGUMENTS`

## What this does

`node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" review` runs the second
agent from the plugin settings, read-only, with a prompt built from the target diff, every file `references/review-rubric.md` declares as its standard, in full,
the acceptance criteria from `--spec` under their own heading, a `## Background` section from
`--context`, and a `## Focus` section from the focus text. Every agent gets the same standard and report form.

When the second agent is not installed, fails, is out of quota, gives no review or runs
past 30 minutes, the third agent does the review. The settings also name each agent's
model; `--reasoning` sets the effort for that one call, and has no effect on gemini,
which stderr then says. codex and gemini run `git diff` themselves; claude has only file
reading and search tools, so its prompt carries the whole diff, and it lists the checks
that need a command as not run.

Each run writes its findings to its own `<agent>-review-<YYYYMMDD-HHMMSS>.md` (the
agent's log goes to the matching `.log`, never to the terminal), and stderr ends with
an `Answered by <agent>` line, `Review written to <path>` and `Log: <path>`; this
command's job is to run it, wait, and hand back the findings verbatim, with the
`Answered by` line after them: after a fallback it also says why the agent before failed.

This command has no fix backend and no dual-lane/full mode — it is read-only,
full stop. Nothing here edits the working tree, stages, or commits.

## Target

- `--base <ref>` → reviews `git diff <ref>...HEAD`.
- No `--base`, dirty working tree (including untracked files) → reviews the
  uncommitted changes.
- No `--base`, clean working tree → reviews the current branch against the
  repository's default branch.

## `--spec`

`--spec <text|@file|@->` carries the acceptance criteria the review judges Spec
compliance against: the unit's tier on its first line, `Tier: <tier>`, then the AC
verbatim, each with its probe line beside it. The prompt
puts them under their own heading, after the review standard and before
`## Background`, and says a probe line is its author's report, to be checked under
Spec compliance (`references/review-rubric.md` **Four dimensions**), not a settled
fact. It goes with the plain review only: with `--architecture`, `--rereview` or
`--fix-check` the run fails before an agent starts, since none of them judges a spec.
It reads its value as `--context` does, and as strictly: an `@file` that cannot be
read, or an `@-` or `@file` with nothing in it, fails the run before an agent starts.
Only one of `--spec` and `--context` can read stdin (`@-`).

## `--architecture`

`--architecture` changes two things. It swaps the embedded standard: the prompt
carries `references/architecture-review.md` and `references/review-rubric.md`
**Engineering judgment** in place of the per-diff standard.
And it scopes findings to the shapes the change adds or alters, rather than to
the diff's lines. Everything else stays the same — target resolution, the
read-only spawn, the output and failure handling. Run it by hand for an
out-of-session architecture review, beside the one finishing dispatches
(`skills/finishing/SKILL.md` **Architecture review**); pass everything that
review's **Reviewer.** paragraph hands its reviewer, except the two reference texts and
the diff file, through `--context @<file>` — this mode embeds the texts and computes the
diff. Pass `--base`: the start of the diff
`skills/finishing/SKILL.md` **Architecture review** hands its reviewer, so the agent reviews
the same diff. The runtime does not require it — without it the target resolves as
above, and a dirty tree would review the working tree, not the branch.

## `--rereview`

`--rereview <text|@file|@->` runs the scoped re-review of executing's fix wave
(`skills/executing/SKILL.md` **One fix wave**), which sets what its file holds. The
prompt says a record line under a finding is its author's report, checked by reading
the files it cites, and asks for each file read to be named by its path in the
finding's line. The prompt carries the per-diff standard plus
`references/fix-check.md` **Three levels**, says it is a re-review, and puts the file
under its own heading, so the reviewer answers in the rubric's re-review form
(`references/review-rubric.md`). It needs `--base`: the head the review it follows
reviewed. It excludes `--architecture` and `--fix-check`.

## `--fix-check`

`--fix-check <text|@file|@->` runs the fix check of executing's fix wave
(`skills/executing/SKILL.md` **One fix wave**) out of session, by hand, before
a finding's fix is built. Its file holds each finding with its proposed fix, and the paths of the
unit's earlier findings files. The prompt carries `references/fix-check.md` in full
and `references/review-rubric.md` **Engineering judgment**, and tells the reviewer to read the whole repo to trace each fix; it judges only the
handed fixes. Pass through `--context @<file>` what `references/fix-check.md`
**What you are handed** lists for level 3, except the earlier findings files: the
`--fix-check` file already names them, and they hold verdicts (**`--context`**,
below). It needs `--base`: the unit's branch point. It
excludes `--architecture` and `--rereview`.

`--rereview` and `--fix-check` both read their value as `--context` does, and as
strictly: an `@file` that cannot be read, or an `@-` or `@file` with nothing in it,
fails the run before an agent starts. `--context` can go with either, but only one of
the two can read stdin (`@-`).

## Execution mode

Estimate the target size first, then decide foreground vs. background — never
ask the user:

- With `--base <ref>`: `git diff --shortstat <ref>...HEAD`.
- Without `--base`: `git status --short --untracked-files=all` plus
  `git diff --shortstat HEAD`.

`allowed-tools` pre-approves no git rule: these plain git reads run without a prompt as
Claude Code's own read-only commands, and a git write flag such as `--output=<file>` asks.

1–2 files → run in the foreground. Everything else, and anything the size
estimate leaves unclear, runs with the harness's background mode
(`run_in_background: true`) and say so.

A run can take several minutes — a five-file branch has taken ~5.5 minutes, a
small one 35–90s. The foreground path is the only one bound by the Bash tool's
timeout (2-minute default, 10-minute ceiling), which is why anything beyond a
1–2 file target goes to the background, where that timeout does not apply.

**Foreground:**
```bash
node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" review --second "${user_config.second_agent}" --second-model "${user_config.second_model}" --third "${user_config.third_agent}" --third-model "${user_config.third_model}" <args>
```
Pass `timeout: 600000` on this call. Read the file named on the
`Review written to <path>` line (with `Read`) and return it verbatim (markdown).
No paraphrase, summary, or commentary inside it (HARRY.md **Talk**). Then give the user
the `Answered by` line.

**Background:**
```typescript
Bash({
  command: `node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" review --second "${user_config.second_agent}" --second-model "${user_config.second_model}" --third "${user_config.third_agent}" --third-model "${user_config.third_model}" <args>`,
  description: "Second-agent review",
  run_in_background: true
})
```
Tell the user it is running. When notified, read the file named on the
`Review written to <path>` line of the captured output (with `Read`), return
it verbatim, then give the user the `Answered by` line.

**Nothing to review:** when the output has no `Review written to` line and prints
a `# Review Summary` saying there are no changes to review, the target is empty —
return that summary as-is. It is not a failure. With `--rereview` or `--fix-check`, an
empty range fails instead: those modes judge committed changes.

## Failure

Failure is explicit: a non-zero exit, or a zero exit that writes no review,
prints only the error lines from the end of the agent's log (lines starting
`ERROR:`, `Error:` or `error:`, each capped at 1000 bytes) — or, when there is
none, the line `No error line at the end of the agent's log.` — then `Log: <path>`.
When both agents fail, that comes once for each. The last line, `Fatal error: …`, says
what failed: with claude or gemini it holds the agent's own reason even when no error
line was printed, and after two failures it holds both reasons.
Never present a failure as an empty review. Surface those error lines and the
`Fatal error:` line verbatim and name the cause; do not retry silently and do not
fabricate a result. Do not open or dump the whole log to diagnose it — it can hold the
agent's session transcript, including the output of commands it ran and any files it read;
point the user at the `Log: <path>` path instead, or read a narrow slice only
if the user asks.

## `--context` — facts, never verdicts

`--context <text|@file|@->` carries **facts** the reviewer doesn't already
have: constraints, decisions already taken, a prior round's ruling and its
reasoning. It never carries verdicts — never tell the reviewer what *not* to
flag ("this is deliberate, skip it"). Focus text says where to look; context
says what is true. A re-review's open findings go in `--rereview`, not
`--context`: they are a prior reviewer's verdicts. In a plain review, the acceptance
criteria and their probe lines go in `--spec`, not `--context`: a probe line is its author's report, to
be checked, not a fact. Forward whatever `--context`
the caller gives as-is — the
rule binds the caller, not this command; it is not this command's job to
rewrite or filter it before forwarding.

An `@file` that cannot be read, or an `@-` or `@file` with nothing in it, fails
the run before an agent starts — the review never runs without the context it was
given.

## Findings are suggestions

Per `references/review-rubric.md` **Engineering judgment**, automated review findings are suggestions to verify against
this codebase, not orders — judge them, don't rubber-stamp them.
