---
description: Recap what the current unit built or fixed and where its work stands — after a break, in the same session or a new one.
disable-model-invocation: true
allowed-tools: Read, Glob, Grep, Bash(git symbolic-ref --short refs/remotes/origin/HEAD), Bash(node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" store)
---

Tell the user, in one reply, what the current unit built or fixed and where its work stands.
`references/…` paths below are under `${CLAUDE_PLUGIN_ROOT}`. The run is read-only: it
writes no file, no item line and no git state, and records nothing. The full sweep of
undone work is the leftovers command (`commands/leftovers.md`); this one only reports.

## 1. Sources

- **Conversation.** The session as it sits in context. When earlier turns were compacted,
  the summary is all there is of them: name that stretch as summary-only and recap only
  what the summary states. With no earlier turns in context (a new session), say there is
  no conversation to read and recap from the item and git alone.
- **Item.** Before any look at `.local/`, open `references/doc-types.md` with the Read
  tool and resolve the store as the
  "A slash command reaches the store through file tools" bullet of
  `references/doc-types.md` **Naming & location** says, with this store line:
  `node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" store`.
  The item is the one its `.local/INDEX.md` `## In flight` line names for
  the current branch (`git branch --show-current`); no line, several, or no `.local/`
  in the resolved store → ask the user which item, if any, before reading on. Read its
  `### Acceptance criteria` and `## Progress`.
- **Git.** The base is where the branch left the default branch:
  `git merge-base HEAD <default>`, the default read from
  `git symbolic-ref --short refs/remotes/origin/HEAD`; with no remote default, ask. Read
  `git log --oneline <base>..HEAD` and `git status --porcelain`. Each git read is a Bash
  call of its own, the base pasted in from the earlier output, never chained or wrapped in
  `$(…)`.

## 2. Reply

Outcome first, in plain language and the session's chat language, these four parts in
this order:

1. **Built or fixed** — one line per change on the unit's branch or in its working
   tree, naming its source: a commit (`<sha7>`), or `uncommitted`. Add the turn only
   when a turn in context made that change. Any other line carries its source alone,
   with no word on which session made it: the branch can hold work from earlier
   sessions, and nothing in context says which.
2. **Where it stands** — the pipeline stage, read from `## Progress` in line order:
   design while the item has neither `### Acceptance criteria` nor a legacy `## Plan`;
   finish once a `## Progress` line opens with `review clean`,
   `review clean after small fixes` or `review adjudicated`, and no line after the last
   of them opens with `fix check at`; build otherwise. A `fix check at` line after the
   last of them marks a **fix now** that finishing sends back to executing
   (`skills/finishing/SKILL.md` **Architecture review**), so the stage is build until
   the next of those three lines. With no item, the stage is read from git
   and the conversation, or named unknown. Then each AC: one a later AC supersedes
   (`references/doc-types.md` **The item model**) as `superseded by AC-<m>`, any other by
   whether a `complete` line names it. Then any uncommitted changes.
3. **Waiting on you** — each decision the user has not made yet, or `none`.
4. **Next step** — one line.
