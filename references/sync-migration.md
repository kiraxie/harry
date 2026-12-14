# `/sync` — gitignore + legacy migration + item-store migration

The body of harry's `/sync` — Phase 2's description of what the gitignore initializer
does, plus the whole of Phase 3's legacy migration and Phase 4's item-store migration. The command keeps only its shell:
its frontmatter, its invocation surface, and `commands/sync.md` **Phase 1**
(`install.mjs` + the `@`-import + the optional Explore override).

Every `.local/…` path Phase 3 and Phase 4 read or write — `STORE.md`, items, archive and
`INDEX.md` included, and the `.local/` Phase 4 creates when missing — is under the `.local`
the store line of `commands/sync.md` printed, not a `.local/` the current directory or the
target dir holds of its own. Step A's spec-class and plan-class candidates are still found in
the target dir; its misnamed `.local/` files are under the printed `.local`.

---

## Phase 2 — Gitignore

`commands/sync.md` runs harry's gitignore initializer,
`${CLAUDE_PLUGIN_ROOT}/scripts/init.mjs` — see it for the argument form.

What it does:

- Appends plain entries (no marker block, no tool-name comment — `.gitignore` is
  shared with the whole team) to the target project's `.gitignore` listing the
  paths harry keeps out of version control: `.local/` (`items/`, `archive/`,
  `tmp/` scratch, `INDEX.md`/`HISTORY.md`/`STORE.md`), `*worktrees/` (worktree sandboxes, at
  any depth — covers both `.worktrees/` and `.claude/worktrees/`),
  `CLAUDE.local.md` (the user's per-project specialization rules), and the four
  dirs metrics writes in a package dir, at any depth: `**/.metrics/`,
  `**/target/coverage/`, `**/target/mutation-workers/` and
  `**/target/mutator-backup/` (not `target/` itself, which a Rust or Maven project
  may ignore on its own).
- Idempotent per entry — an entry already present anywhere in the file (exact
  line match) is never duplicated.
- `--remove` strips any line matching one of those entries. Trade-off: with
  no marker to distinguish origin, this also removes a line the user typed in by
  hand that happens to match exactly.

Return the command output verbatim. If init exits non-zero — for a bad target it
prints one `harry: <message>` line — say that Phase 2 failed and stop before
Phases 3 and 4, which would scan that same target.

## Phase 3 — Legacy migration (agent-driven)

After the earlier phases, help adopt this repo into harry by migrating pre-existing
design/plan artifacts into harry's format. Phase 2 owns `.gitignore`; this phase
owns nothing deterministically — every move is gated on the user's answers. A stop in
this phase, a failure aside, ends this phase only: Phase 4 runs next.

**Skip conditions:**

- If `$ARGUMENTS` contains `--remove`, STOP here — do not scan or migrate.
  (Uninstalling harry must not migrate anything. `--remove` wins over `--force`.)
- Skip if init failed in Phase 2 (the stop rule there).

**Step A0 — Migrate harry's own pre-convergence layout, if present.** Before
the generic scan below, check for the old per-type `.local/` directories this
project may already have from before the item-store model:
`.local/specs/`, `.local/plans/` (+ `.local/plans/archived/`),
`.local/backlog/`, `.local/research/`, `.local/milestones/` (+
`.local/milestones/archived/`). If none exist, skip to Step A.

For each topic found, using the filename's `<topic>` slug to match across
directories:

1. **Spec + matching plan** (same topic) → merge into one
   `.local/items/<topic>.md`: `## Why / What` = the spec's five numbered sections as
   prose (the item schema in `references/doc-types.md` numbers nothing inside
   that section), and the plan's content kept verbatim under `## Plan`, opening
   with `_(legacy plan — migrated as-is, no acceptance criteria)_` — the heading
   stays literally `## Plan`, which is what later readers key on, and a migration
   never invents `### Acceptance criteria`.
   `status: active` if the plan is in `.local/plans/` (not yet
   archived), `status: done` if the plan is in `.local/plans/archived/` (and
   write straight to `.local/archive/<topic>.md` instead).
2. **Spec alone** (no matching plan) → `.local/items/<topic>.md` with just
   `## Why / What`, `status: active`.
3. **Backlog or research file** (any topic under `.local/backlog/` or
   `.local/research/`) → `.local/items/<topic>.md`, `status: backlog`, its
   content becomes `## Notes` verbatim (research's tracked-milestones list,
   if any, becomes a `## Notes` bullet list of links instead of being
   dropped).
4. **Milestone** (`.local/milestones/` or `.local/milestones/archived/`) →
   `.local/items/<topic>.md`, `type: milestone`, `status: active` (or
   `done` → write to `.local/archive/<topic>.md` instead) — carry the
   existing member list into `## Members` (rewriting each member's old path
   to its new `.local/items/` or `.local/archive/` path), and leave
   `## Delivered` empty unless the source already distinguished completed
   members.

Never fabricate content — a section with nothing to carry over gets
`_(not present in source)_`. Its topic→target rows join Step B's one table
below, and the same Step C questions below — the "which candidates to
migrate", "which existing targets to overwrite" and "keep or delete originals"
decisions — cover this harry-native set together with the generic candidates
from Step A. Step A's archive rule and Step B's distinct-target rule apply to
it too.

**Step A — Scan for candidates.** In the target directory, look for legacy
design/plan artifacts. Default candidate set:

- spec-class: `docs/**/*design*.md`, `SPEC.md`, `DESIGN.md`, `ADR*/`, `RFC*/`, `decisions/`
- plan-class: `PLAN.md`, `TODO.md`, `ROADMAP.md`, `tasks/`, `planning/`
- misnamed `.local/` files: present under `.local/items` or `.local/archive`
  but missing the `id:`/`status:` frontmatter the item schema requires
  (`references/doc-types.md`).

Exclude: already-conformant `.local/` files, `.references/`, `node_modules/`,
`.git/`, vendored dirs, and clearly non-design docs (`README.md`,
`CONTRIBUTING.md`, `CHANGELOG.md`, license/notice files). Use light judgment —
read a candidate's head if its kind is unclear.

**Archived topics:** a candidate whose topic (as Step B derives it) already has a
harry-format item (with `id:`/`status:` frontmatter) in `.local/archive/` is
skipped, `--force` or not, and the report names it as archived — the archive is
read-only (`references/doc-types.md` **Naming & location**). A `.local/archive/` file without that frontmatter is not an
archived item: it is a misnamed candidate like any other.

**Re-run safety:** a candidate that already has a conforming `.local/items/`
counterpart (same topic, already in harry format) is "already migrated" — exclude
it by default. If `$ARGUMENTS` contains `--force`, do NOT exclude these. That is
all `--force` does: it never means overwrite, and an existing target is written
only as Q_C in Step C allows.

**If no candidates remain:** print one line (e.g. "No legacy spec/plan content to
migrate."), naming any candidate skipped as archived, and stop. Do not prompt.

**Step B — Classify & propose.** For each candidate, decide item vs milestone and
propose a target path `.local/items/<topic>.md` (or `.local/archive/<topic>.md`
if already complete). Topic: kebab-case, derived from the filename/content.
Every candidate gets a distinct target, across Step A0's set and Step A's
together. A spec-class and a plan-class candidate with one topic are one item —
spec → `## Why / What`, plan → `## Plan`, as Step A0 case 1 merges them — and
one candidate from here on. Any other candidates that share a topic get
distinct topics (from their filenames, with their directory when the filenames
match too). Present the full candidate list as one table, one row per target
(source(s) → proposed kind → target path).

**Step C — Ask what's needed to migrate, one question at a time:**

- Q_A — Which candidates to migrate? (multiselect; offer "all" and "skip".)
- **If nothing was selected** (empty, or "skip"): close with the report and stop —
  nothing was chosen to rewrite, so there is nothing to ask about disposing of.
- **Q_C — asked when any selected candidate's target already exists**, `--force`
  or not (a misnamed `.local/` file's target is the file itself): which existing
  targets to overwrite? List each with its state: its `status` (or "no
  frontmatter"), whether it has `### Acceptance criteria`, and its `## Progress`
  line count. Default keep — `.local/` is gitignored, so an overwritten target is
  gone for good. One target: options "keep (Recommended)" and "overwrite". Two to
  four: multiSelect, one option per target; a target not picked is kept. More than
  four: the list goes in the question text, options "keep all (Recommended)" and
  "overwrite all", and the user names a subset through Other. A candidate whose
  target is kept is not written.
- **If no selected candidate is left to write** after Q_C: close with the report
  and stop, without asking Q_B — every original stays.
- **If no candidate left to write has its original at another path than its
  target** (each is a misnamed `.local/` file rewritten in place): skip Q_B and
  go on to Step D.
- **Otherwise ask Q_B** — After rewriting, keep the originals in place or delete
  them? It covers only originals at another path than their target. (Deleting is
  destructive — this answer IS the confirmation. Default to keep.)

How to ask each one:

`AskUserQuestion`, one call per question. When Q_C cannot be asked (no interactive
answer, e.g. a headless run), every existing target is kept and named in the
report.

**Step D — Execute.** Before the first write under `.local/items/` in this step, write
`.local/STORE.md` with frontmatter `shape: 0` (`references/doc-types.md`), so Phase 4 scans
the whole store, this run's new items included, and every later run does too until an
answer records the shape. A run that writes nothing under `.local/items/` leaves the
marker as it is. Then, for each candidate left to write after Q_C:

1. Rewrite its content into harry's item format, faithfully — never fabricate
   decisions or content. spec-class → the item's `## Why / What` (Context (SCQA)
   / Approaches Considered / Design / Scope & Non-Goals / Constraints
   subsections). plan-class → `## Plan` (that literal heading), opening with
   `_(legacy plan — migrated as-is, no acceptance criteria)_` and carrying the
   source's steps as they stand; harry no longer writes plans, and a migration
   never invents `### Acceptance criteria` — a legacy `## Plan` is read as-is
   (`references/doc-types.md`). A merged spec and plan are one write, holding
   both. Where
   the source lacks a section, write `_(not present in source)_` rather than
   invent.
2. Write the new file at its target path (create `.local/items` /
   `.local/archive` as needed). An existing target is overwritten only when Q_C
   picked it; any other existing target is left as is, its candidate is not
   written, and its original is kept whatever Q_B said.
3. Per Q_B: keep the original untouched, or delete it ONLY after its new file is
   successfully written. An original whose target is its own path (a misnamed
   `.local/` file rewritten in place) is never deleted, whatever Q_B says.

**The report.** After Step D, or at a Step C stop that says so, close with a
report: each target written, each existing target kept, and each candidate
skipped as archived.

This phase is best-effort and must never undo the earlier phases: if a scan or
rewrite fails, report it and stop the command, leaving originals intact — Phase 4 would
scan the items this phase was writing.

## Phase 4 — Item-store migration (agent-driven)

Items written before the item model gained its `blocked-by`, `waiting` and milestone rules
(`references/doc-types.md` **The item model** and `references/doc-types.md`
**Milestone items**) carry waits in prose and containers that hold work, which `/next` no
longer reads. This phase brings the store to the current shape: it asks once, then
records the shape in `.local/STORE.md` (`references/doc-types.md`) so the store is not
asked again. Every write waits on the user's answer, but for the marker of a store with
nothing to scan.

**Skip conditions:**

- If `$ARGUMENTS` contains `--remove`, skip this phase. (Uninstalling harry must not
  migrate anything. `--remove` wins over `--force`.)
- Skip it if init failed in Phase 2, or if a scan or rewrite failed in Phase 3 (their stop
  rules).

1. **Scan.** Run the `item-rows` line of `commands/sync.md`; a non-zero exit stops this
   phase, its output reported and nothing written. No output: `.local/STORE.md` records
   the current shape, and this phase ends. Otherwise — a store with no marker, `shape: 0`
   or no `.local/` at all — its first line, `current-shape: <n>`, is the shape step 3 or
   step 4 records, and each `scanned: <slug>` line names a scanned item: a
   `.local/items/<slug>.md` with `id:` and `status:` frontmatter, milestones included.
   The command's `membership:` and `nested:` lines are this phase's Membership-disagrees
   and Nested-milestone rows, all of them. Nothing under `.local/archive/` is opened or
   written. An item's **unit state** is everything under its `## Why / What` (its
   acceptance criteria included), a legacy `## Plan`, `## Progress` and `## Follow-ups`: no row changes it,
   and no line of it counts as context or a task below.
2. **Propose** every change that applies to each scanned item, one row per change. The
   Membership-disagrees and Nested-milestone rows are the `item-rows` lines, each proposed
   as it reads; the Wait-in-prose and Container-holding-work rows come from reading each
   scanned item. No row is dropped or merged because another row names the same item or
   would make it moot: the user may decline that other row, and any answer records the
   shape, so a dropped row is never asked again. Step 4's write order settles overlaps.
   - **Membership disagrees** — one row per `membership: <slug> · <branch> · key: … ·
     links: …` line. The branch counts the open milestones (a `.local/items/<slug>.md`
     with `type: milestone`) that the item's `milestone:` key and the `## Members` or
     `## Delivered` links name; a key naming none is marked dangling, with a note when the
     archive holds a file of that name. The row, by branch:
     - `none`: drops the key, or points it at an open milestone the user names and adds
       its link;
     - `one: <m>`: sets the key to `<m>` and adds its link when missing;
     - `many: <m>, …`: the user picks one; the row sets the key to it, adds its link when
       missing, and removes the item's link from every other open milestone's
       `## Members`.
   - **Wait in prose** — its `## Notes` says it waits on something its `blocked-by` and
     `waiting` keys do not already record. The row adds `blocked-by: [<slug>]` for a wait
     on another item and `waiting: <one line>` for any other wait; the prose stays.
   - **Container holding work** — a work item whose `## Notes` holds both container
     context (a deadline, a decision, a commitment, a caution) and tasks, or a
     `type: milestone` item whose `## Notes` holds a task. The context goes in a
     milestone's `## Notes`. A work item:
     - with unit state, or named in another open item's `blocked-by`, is not converted:
       its context goes to the open milestone its `milestone:` key names, or else to a
       new milestone the row opens, of which the item becomes a member (key and link),
       its link leaving every other open milestone's `## Members`. Its tasks stay where
       they are, and the row says so: no task moves and no member item opens;
     - otherwise converts in place, before its tasks land: its frontmatter becomes
       `id`, `type: milestone` and `status` alone; its `milestone:` key goes, and its
       link leaves every open milestone's `## Members`; its `priority`, `blocked-by` and
       `waiting` are copied to each member item the row opens.

     In a converted item and in a `type: milestone` item, each task is recorded on that
     milestone by `references/doc-types.md` **Milestone items**, each new slug as
     `references/doc-types.md` **Naming & location** sets, its line then leaving the
     milestone. A member item the row opens is `status: backlog`, and its `## Notes` entry
     is that line, in the form `references/doc-types.md` **The item model** sets for a
     writer's entry: the line `From <container slug>'s Notes (<YYYY-MM-DD>):`, then the
     task line as a `>` blockquote.

     The row names the milestone, the context it takes, where each task lands, where
     each removed key goes, and each link it removes.
   - **Nested milestone** — one row per `nested: <outer> → <inner>` line. The row removes
     `<inner>`'s link from `<outer>`'s `## Members`; `<inner>` stays its own container,
     and no `milestone:` key changes.

   An item with no `priority` key gets no row: it reads as `medium`.
3. **Ask** one question, taking the first case that applies:
   - No item scanned: no question; write `.local/STORE.md` with frontmatter
     `shape: <n>`, the number step 1 read, creating `.local/` when missing, and nothing
     else.
   - Items scanned and no row: list them and ask whether to record the store as at the
     current shape, so they are not asked again. A no writes nothing; the next run asks
     again.
   - Rows: one table, numbered rows (item → change kind → the change) — first one row per
     `membership:` and `nested:` line, in the command's order, then the Wait-in-prose and
     Container-holding-work rows — and one question
     — accept all, accept some rows (named by number), or decline — saying that any
     answer, a decline included, records the store as at the current shape, so no row is
     asked again.

   Nothing is written before the answer; with no answer, nothing is written.
4. **Write** the accepted rows, an item's Container row last, on the keys the other
   accepted rows left it. A declined row writes nothing, and an item no accepted row
   writes into is left byte-identical. Add a `.local/INDEX.md` item line for each new
   item, and update the line of each item whose summary, status or path changed. Then,
   last, write `.local/STORE.md` with frontmatter `shape: <n>`, the number step 1 read.
   A write that fails stops the phase: what was written stays, it is reported, and
   `.local/STORE.md` is not written, so the next run scans again and asks every row
   again, declined ones included.
5. **Report** each row written, each row declined, and the shape recorded.
