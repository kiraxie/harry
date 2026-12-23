# Leftover check

Find the work a session raised and left with no outcome, list it for the user to keep or
drop, and record each ruling. finishing runs it at merge and before a pull request opens
(`skills/finishing/SKILL.md` **Execute the choice**); `commands/leftovers.md` runs it at any
point. The check records rulings only: it commits, pushes and archives nothing, and moves
no `## Follow-ups` line into a backlog item.

## Inputs

The caller sets each one:

- **Item** — the unit's item, or none.
- **Stage** — `built` when the unit's work is built and the merge menu answered, as at
  finishing; `in progress` while the unit is still being built.
- **Change** — the diff the `DEBT:` source reads.
- **Conversation** — the turns the conversation source reads: the whole session, the
  turns since an earlier run, or none.
- **Sources** — all four, or the conversation source alone.

Every `.local/…` path below means the main checkout's store, resolved by the rule in
`references/doc-types.md` **Naming & location**.

## Sources

- each AC of the item not passed;
- each `## Progress` line that defers something;
- each `DEBT:` line the change adds that names no ceiling or no upgrade path (one with
  both is a recorded decision);
- what was raised in the conversation and never closed — a question left unanswered, a
  request or promise dropped as the talk moved on. Read the conversation itself, never
  guess it.

A unit with no item has no AC or `## Progress`, so only the `DEBT:` and conversation
sources apply. Skip anything already recorded, by the "Already recorded" bullet of
`references/doc-types.md` **Lifecycle rules**.

## List

List every leftover once, each with where it came up (the turn, or `file:line`), one line
of the original words, the missing outcome (not answered, not done, not recorded), and the
session's recommendation, mapped from the one the "Scope grows only on the user's say"
bullet of `references/review-rubric.md` **Engineering judgment** gives it, with that
bullet's evidence line. **fix now** is closed in this check, AC or no AC:

- **fix now** or **ask** there → **backlog** when it is related, as the "Pull related
  changes into the same PR" bullet of `references/review-rubric.md` **Engineering
  judgment** defines it, otherwise **leave as is**;
- **limitation** there → **leave as is**, its reason `limitation, no note`, since this
  check commits nothing;
- **leave as is** there → **leave as is**.

At stage `in progress` two kinds differ, since the
unit is still building its AC:

- each AC not passed and each `## Progress` line that defers something is listed apart,
  as the unit's open work: no recommendation, no ruling, nothing written;
- a leftover from the conversation or `DEBT:` source whose fix stays inside the item's AC
  is recommended **keep in the unit**.

A leftover from the conversation or `DEBT:` source that a deferring `## Progress` line
already names is that line's open work and is not listed a second time.

A **backlog** one names its target by the "Similar backlog items" bullet of
`references/doc-types.md` **Lifecycle rules**. The user keeps or drops each. No leftover:
say once that the check ran and found none, and name any source it could not read.

## Record

Nothing is written without the user's say.

- **With an item.** A kept **keep in the unit** one is appended to the item's
  `## Follow-ups` with no marker, so finishing's Follow-ups triage puts it to the user
  before the merge menu, while **fix now** is still open (`skills/finishing/SKILL.md`
  **Ask: merge or PR?**), and a later check finds it already recorded. When the unit does
  that work, the session takes the line out of `## Follow-ups`. Any other kept
  leftover is appended to the item's
  `## Follow-ups`, marked as the "Ruled-backlog marker" bullet of `references/doc-types.md`
  **Lifecycle rules** says, its marker carrying the target the list named by the "Similar
  backlog items" bullet of `references/doc-types.md` **Lifecycle rules**. A dropped one gets
  the **leave as is** `## Progress` line the "Scope grows only on the user's say" bullet of
  `references/review-rubric.md` **Engineering judgment** sets.
- **With no item.** The list and each dropped one stay in the reply, so a drop is not kept
  across sessions: a check in a later session asks it again. A kept one lands at once in a
  `status: backlog` item, never only in the reply: a new one with one `.local/INDEX.md`
  line, or the line merged into a similar one, by the "Similar backlog items" bullet of
  `references/doc-types.md` **Lifecycle rules**, its `## Notes` entry as
  `references/doc-types.md` **The item model** sets.
