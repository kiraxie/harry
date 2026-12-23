---
description: Consolidate the reviews you ran on one change into one deduplicated table — each finding ruled real or not, rated, given a disposition and a structural fix — with every ruling and fix second-checked by the referee.
argument-hint: '[PR number] [review file...]'
disable-model-invocation: true
allowed-tools: Read, Glob, Grep, Agent, Bash(gh pr view:*), Bash(node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" store)
---

Consolidate several reviews of one change into one ruled table. `references/…` paths below
are under `${CLAUDE_PLUGIN_ROOT}`. Nothing is written — no file, item, `.local/` line, git
state, PR comment or outside system such as a tracker or a knowledge base: the table is the
reply, and acting on it is the user's.

## 1. Collect

The reviews are every review result in this session's conversation — `/harry:review`, an
analyst's report, a review pasted from a bot or a colleague — plus what `$ARGUMENTS`
names: for a PR number, its reviews and comments (`gh pr view <n> --comments`) and its
inline review comments (`gh api --paginate repos/{owner}/{repo}/pulls/<n>/comments`, a
GET); for a file, the file read whole. A source the arguments name that cannot be read is
named in the reply with its error. A review still running in the background is waited for
until it returns, never summarized before. No review found → say so and stop.

For a PR number, check the checkout first, with `gh pr view <n> --json
headRefName,headRefOid`: when `git rev-parse HEAD` is not its `headRefOid`, or
`git status --porcelain` shows a tracked file modified, name the difference (the two
commits, or the files), ask the user to check out the PR head, and stop before reading
any code.

The `gh api` call is left out of `allowed-tools` on purpose: its prefix would pre-approve
writes through the same command, so it asks once. No git rule with a wildcard is
pre-approved either: a plain git read runs without a prompt as Claude Code's own read-only
command, and a git write flag such as `--output=<file>` asks.

The change is the one the reviews cover: a PR's diff, a range, or the working tree. Its
scope is its item's `## Why / What` and acceptance criteria when `.local/INDEX.md`
`## In flight` names an item for the change's branch — a PR's `headRefName`, else
`git branch --show-current`. Before any look at `.local/`, open
`references/doc-types.md` with the Read tool and resolve the store as the
"A slash command reaches the store through file tools" bullet of
`references/doc-types.md` **Naming & location** says, with this store line:
`node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" store`.
With no item, the scope is what the user stated the change is for, in this
session or the PR's description. Unclear which change or which scope → ask before going
on.

The rulings already made on the change are read with its scope: with an item, the
**leave as is** and user-ruling lines of its `## Progress` and the ruled-backlog lines of
its `## Follow-ups`; with no item, the rulings the user gave in this session.

## 2. Dedupe

One row per cause at one site: findings from different reviews that name the same cause at
the same code are one row, listing every source. Two causes at one site are two rows.

## 3. Verify

A finding a ruling already made covers is not a row: it is listed under the table with its
sources and that ruling. Check each row against the code: read the site, its callers and
the data flow it sits on.
Every finding here is a suggestion, as the "Automated findings are suggestions" bullet of
`references/review-rubric.md` **Engineering judgment** says; a finding dismissed carries
its reason.

## 4. Rule

Rule each row by the "Scope grows only on the user's say" bullet of
`references/review-rubric.md` **Engineering judgment** and `references/review-rubric.md`
**Severity**: real or not, how severe, and a disposition. A ruling of not real names the
caller or the loss searched for in its reason, and every other reason is that rule's
evidence line. The four disposition names map that rule's recommendations:

- **fix** — **fix now**;
- **ask** — **ask**: the user chooses how to go on, and the reason names what the fix would
  change;
- **record as limitation** — **limitation**;
- **not worth fixing** — **leave as is**.

A finding the rule sends to the user is marked `user's call`, with the disposition its
recommendation maps to.

## 5. Fix

Each real row carries its structural fix, as the "Findings carry their structural fix"
bullet of `references/review-rubric.md` **Engineering judgment** says; a simple one is one
line. A row ruled not real carries none.

## 6. Referee

Dispatch ONE `harry:referee` over the whole table, handed what `references/fix-check.md`
**What you are handed** lists — the scope **Collect** sets standing in for the item's when there
is none, and the rulings already made as its rulings so far — plus each row's number,
site, finding, ruling and fix as its rulings to check, the last row number, and
`references/review-rubric.md` in full. It checks each fix by `references/fix-check.md`
**Three levels** and each ruling by `references/fix-check.md` **Rulings**. A report
missing a line for a handed fix or ruling is sent back, and so is a line that turns a
ruling from not real to real without the fix that holds.

A finding it raises under `### New issues` becomes a row under its number, its source
`referee`, and is verified, ruled and given its fix as any row is. Then ONE more
`harry:referee` runs over those rows only, handed as the first was but with no last
number, so it raises none of its own, and handed the original rows with the first report's
lines on them as an earlier findings file; the first report's `### New issues` is not
handed. Its lines fill those rows' referee column. A dispatch that fails → the referee
column of each row it held reads `not checked: <the error>`.

## 7. Reply

One table, rows ordered by severity, every cell on one line: a `|` in a cell is written
`\|` and a line break `<br>`.

```text
| # | sources | site | finding | severity | real? (reason) | disposition | fix | referee |
```

The referee column holds `holds`, or `⚠ ` followed by its line where it disagrees on a
ruling or a fix. A **record as limitation** or **ask** row reads `holds` when its ruling line
holds and its fix line stops only because every fix spreads. Under the table, the findings a ruling already made covers, each with
its sources and that ruling. Then each **record as limitation** row gets a draft of
the `DEBT:` note that rule sets and the line it goes on. Where no note can sit, the draft
comes with a suggested destination instead: a tracker or knowledge base the project's
steering (`CLAUDE.md`, `CLAUDE.local.md`) names, or a tool this session has connected, else
`none found`. Then one question: which rulings the user changes,
the `⚠` rows first — or, when the referee column reads `not checked`, whether to dispatch
the referee again before ruling.
