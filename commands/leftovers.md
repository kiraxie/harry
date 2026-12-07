---
description: List what this session left undone — leftovers with no outcome and the git state it leaves behind — before you close it.
disable-model-invocation: true
allowed-tools: Read, Glob, Grep, Edit, Write, Bash(git symbolic-ref --short refs/remotes/origin/HEAD), Bash(node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" store), Bash(git log --oneline HEAD --not --remotes)
---

List what this session left undone, at any point, so nothing is lost when it closes.
`references/…` paths below are under `${CLAUDE_PLUGIN_ROOT}`. The only writes are the
rulings the user gives on the leftovers; git is read, never changed.

## 1. The unit

Before any look at `.local/`, open `references/doc-types.md` with the Read tool and resolve
the store as the "A slash command reaches the store through file tools" bullet of
`references/doc-types.md` **Naming & location** says, with this store line:
`node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" store`.
The unit's item is the one its `.local/INDEX.md` `## In flight` line names
for the current branch (`git branch --show-current`); no line, several, or no `.local/`
in the resolved store → ask the user which item, if any, before reading on. The base is
where the branch left the default branch: `git merge-base HEAD <default>`, the default
read from
`git symbolic-ref --short refs/remotes/origin/HEAD`; with no remote default, ask. Each git
read is a Bash call of its own, the base pasted in from the earlier output, never chained
or wrapped in `$(…)`.

## 2. Leftovers

Run the leftover check (`references/leftover-check.md`) with every source, at stage
`built` when finishing's merge menu was already answered with merge or PR for this unit —
step 1's `## In flight` line carries the PR tail `references/doc-types.md`
**`## In flight`** sets, or that answer was given earlier in this session — otherwise at
stage `in progress`. Its item is step 1's. Its change is the branch's diff against the base
plus the working tree: `git diff <base>` for tracked files, and each untracked file
`git ls-files -o --exclude-standard` lists, read whole. Its conversation is the whole
session as it sits in context; when earlier turns were compacted, the summary is all there
is of them, and the reply names that gap.

## 3. Git state

Read, in the current checkout:

- **Uncommitted changes** — `git status --porcelain`.
- **Unpushed commits** — the branch's commits no remote-tracking ref holds:
  `git log --oneline HEAD --not --remotes`, run exactly as written, since only that form is
  pre-approved: any change to it asks for permission. In a repo with no remote it prints
  the whole history: say that nothing is pushed instead of listing it.
- **Other worktrees** — `git worktree list --porcelain`, every entry but the current
  checkout, each with its branch and whether `git -C <path> status --porcelain` prints
  anything; an entry marked `prunable` has no directory left, so it is named as such and
  not read. That status read asks for permission once per worktree; a refused one is
  reported as that worktree not checked, and no other read is tried in its place.

Each is reported as found, as clean, or as not checked. Git state takes no ruling and
nothing is recorded for it; acting on it is the user's.

## 4. Reply

One message: the leftover list, then the git state, then one question asking the user to
keep or drop each leftover the list puts to a ruling. Record the answers as
`references/leftover-check.md` **Record** says.
