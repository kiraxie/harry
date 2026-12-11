---
description: Use when the user asks what to work on next or what is left to pick up, to pick the next item or unit, or to start, kick off or check whether a named item is ready or blocked. Not for re-judging deferred work or the backlog's freshness (that is /harry:debt), nor for the status of a PR, branch or CI run.
argument-hint: '[item slug]'
allowed-tools: Read, Glob, Grep, ListAgents, Bash(node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" store)
---

Pick the next work unit from this repo's item store, or brief the one the user named:
`$ARGUMENTS`

This command writes nothing at any step: no item, no `.local/INDEX.md` line, no branch.
Starting the unit is the pipeline's job once the user chooses. `references/…` paths below
are under `${CLAUDE_PLUGIN_ROOT}`.

## Gather

1. **Store.** Run `git worktree list`: a line marked `(bare)` means a bare-repo hub, where
   `references/doc-types.md` **Naming & location** has you confirm the store with the
   user — ask before reading anything. Otherwise open that file with the Read tool and resolve
   the store as the "A slash command reaches the store through file tools" bullet of
   `references/doc-types.md` **Naming & location** says, with this store line:
   `node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" store`, before any look at `.local/`.
   No `.local/` in the resolved store → say the repo has no item store yet: the first
   item's brainstorming creates it, once `/harry:sync` has added harry's `.gitignore`
   block; stop. `.local/` in the resolved store but no `.local/INDEX.md`
   → say nothing is indexed yet, name any `.local/items/` files as unindexed, and stop.
2. **Tracker supplement.** When the project rules in context (`CLAUDE.local.md`, a
   `CLAUDE.md`) hold a line `/harry:next supplement: <path>`, read that file before
   step 3. An absolute path is used as is, `~` is the home directory (expand it before
   reading), and any other path is relative to the file holding the line. It may change
   the candidate source; the base order, which grouping and dependency order in the pick
   below then arrange (a line is the supplement's own rule for dependency order only when
   it speaks to the dependencies the pick below orders by, so an order line
   alone, however strict, sets only the base order); each table's row unit and columns;
   filter or mark candidates; map a tracker key to an item or brief a key that has no item
   file; and add live status, slug-mode situations, briefing fields and reminder lines.
   Within those extension points its rules take precedence; every other rule in this file
   stands. Four invariants it never changes: an in-flight unit is never recommended;
   nothing is written, tracker writes included; one question per message (HARRY.md
   **Talk**); a briefing ends with the tier. A supplement line outside the extension
   points or breaking an invariant is not followed, and an unreadable supplement leaves
   the defaults in place; the output names each once, in its notices.
3. **Index.** Read the whole of `.local/INDEX.md`. Its lines are told apart by shape,
   under any heading or none: an item line has the shape `references/doc-types.md`
   **Global index `.local/INDEX.md`** sets; an in-flight line has the shape
   `references/doc-types.md` **`## In flight`** sets, and is never a candidate. Also read
   `## Roadmap` when it exists.
4. **In-flight evidence.** A unit is in flight when any of these names it: an in-flight
   line; a worktree or checked-out branch in `git worktree list`; a peer
   Claude Code session in `ListAgents` working on it. ListAgents unavailable → skip that
   source and say so in the in-flight line of the output.

## No argument — pick

By default, candidates are every item line with status `backlog`; every item line with
status `active` whose file has no `type:` frontmatter key and holds
`### Acceptance criteria` or a legacy `## Plan` (a milestone itself and a state note are
not candidates); and each open member of an open milestone (an item whose frontmatter has
`type: milestone`): a work item linked under its `## Members` that is not done, done as
`references/doc-types.md` **The item model** defines it for a `blocked-by` slug. A
`## Members` link naming a milestone is not a member, is never counted, and is a notice.
Remove every unit in flight; list each candidate once. Their base order is `## Roadmap` first,
then index file order.
Read each candidate's item file and its `priority`, `blocked-by` and `waiting` keys, as
`references/doc-types.md` **The item model** defines them. A candidate is 🔒 when a
`blocked-by` slug is not cleared or it has `waiting`; its cell names each such slug, or the
wait. These keys are the only source of 🔒, a mark a supplement adds aside: a wait
written in `## Notes` leaves the candidate movable. A `blocked-by` slug with no item
file, one naming a milestone and one in a cycle are each a notice.

**Groups and order.** Each open milestone with a candidate under its `## Members` is a
group of those candidates, named by the milestone's `# <title>` heading and
`<done>/<total>`: total is its links under `## Members` and `## Delivered` that name work
items, and done is those whose work item is done, as `references/doc-types.md`
**The item model** defines done for a `blocked-by` slug; its reason is the milestone's
`## Goal / Why` in a few words. From the item files, group the other candidates that touch
the same files, share a topic, or name one another; two of them where one names the other
in `blocked-by` are always in one group. Each such group gets a short name and a one-line
reason it holds together; the candidates in no group form one last group, `Other`. Within
a group, a candidate goes after every candidate in that group its `blocked-by` names; then
`high` goes before `medium` before `low`, a candidate with no `priority` counting as
`medium`; then the base order. Candidates in one `blocked-by` cycle keep that same order
among themselves. Groups follow the base position of their earliest member; `Other` is
always last. A group whose members are worth doing one after another (the same files
read, or one change setting up the next) gets one line `#a → #b` with its reason: a
suggestion only, since each member is still its own unit, started on its own. With a
supplement, grouping runs on the rows and the base order it sets, and its rules keep their
precedence: `blocked-by` still orders rows within a group and adds the order column,
unless the supplement has its own rule for dependency order or that column. A row with no
item file is grouped by what the supplement gives for it, or falls to `Other`.

Output, these parts in this order and nothing else:

1. Notices: each supplement reminder line, then each supplement line not followed or an
   unreadable supplement, then each `blocked-by` slug with no item file, naming a
   milestone or in a cycle, with the candidate that names it, then each milestone listed
   under another milestone's `## Members`, with the milestone that lists it — none of
   these → nothing.
2. One line naming what is in flight now, each unit with its branch, marked as running —
   never offered as a pick. None → `In flight: none`.
3. The candidates, one table per group in group order: each table under one line naming
   its group and the reason, and the group's `#a → #b` line, when it has one, after the
   table. Rows are numbered continuously across groups. When no milestone group exists and
   no group holds two or more candidates, one table with no group lines. By default one
   row per candidate: `#`, slug, one-line summary from its index line, its priority, `▶`
   (movable), `▶ approved` (an `active` item: its acceptance criteria are approved, ready
   to execute) or `🔒 <blocking slugs or wait>`, and, when grouped, the order:
   `after #<n>` for each candidate its `blocked-by` names, in any group, `cycle` in place
   of that for a candidate it shares a `blocked-by` cycle with, or `—`; plus a live-status
   column when a supplement gives one. No candidate → say the backlog is empty instead.
4. One line recommending a number to start and why — the `▶` or `▶ approved` row with the
   highest priority; among rows of equal priority, the first in the printed order,
   counting each `Other` row at its own base position rather than last (an ungrouped
   movable Roadmap item ahead of every group's earliest member is the one named, by its
   printed number); a 🔒 row only when no row is movable, naming what blocks it —
   then one question: which number to start, or a slug to brief. A number the user picks
   is briefed as the slug mode below does before anything starts.

## With a slug — brief

Open with the same notices as the pick output, on every path below, NOT FOUND included.

Find the item: the supplement's key mapping first, when it has one, then
`.local/items/<slug>.md`, else `.local/archive/<slug>.md`. A key the supplement briefs
without an item file is briefed with `Item file: none`. Nothing found → **NOT FOUND**:
list the nearest item-line slugs, ask which one was meant, and stop with no briefing.
Otherwise check every situation below and list each one that matches, not only the
first:

- **ALREADY IN FLIGHT** — an in-flight source names it. Say which source, and send the
  user back to that session or branch; for a peer session ListAgents found, offer to
  message it, and send only on the user's yes. Never start a second one.
- **MILESTONE** — it is `type: milestone`. List its open members, as the pick above
  defines them; the pick is a member, never the milestone, and the ask is which open member
  to brief, briefed as this mode does. With none, say there is nothing under it to start,
  and there is no ask.
- **BLOCKED** — a `blocked-by` slug is not cleared, or it has `waiting` (`references/doc-types.md`
  **The item model**). Name each such slug with its state — open, no item file, a
  milestone, in a cycle — or quote the wait; the ask is whether to start anyway.
- **DONE** — it is in `.local/archive/`; the ask is whether the slug is the one meant.
- **CLEAR TO START** — none of the above matched; the ask is whether to start it.

List the matched situations before the briefing. Then, when the session talks to the user
in a language other than English (a language instruction the session is under counts),
two or three plain lines in that language: one for what the unit is, one for why it exists
and, when it is blocked, one for what blocks it. Then the situations' asks folded into
one question. Then the briefing, these fields in this order, each one line or a short
list, `none` when empty:

```text
Status:            <situations matched; the live status when a supplement gives one>
Situation:         <what the item is and why it exists, from its title and Notes or Why / What>
Blocked by:        <each blocking slug with its state, the wait, or none>
Prior decisions:   <from the item's Notes and Why / What, and from memory that names it>
Item file:         <absolute path>
Other CC session:  <a peer session on it, none, or not checked without ListAgents>
<each supplement briefing field>
Tier:              <tier by HARRY.md **Tiers**, with its trigger; none for a milestone, never a unit>
```

End on the tier. When the user starts a CLEAR TO START unit, hand it to the brainstorming
skill; an item that already holds approved acceptance criteria goes to the executing
skill instead.
