---
description: Use when the user wants picked refactors carried out without changing behavior — /audit findings or named items that remove, merge or replace a layer. Not for finding what to refactor (that is /harry:audit), nor for a single cleanup that removes no layer, such as a rename.
argument-hint: '<audit findings | items to refactor>'
---

Refactor what the user named:
`$ARGUMENTS`

A refactor proves "behavior unchanged" by tests that pin behavior, never by tests
that pin the old shape: a test kept passing by a new wrapper recreates the layer the
refactor removes. Run the four steps in order; each one finishes before the next
starts. They decide, and edit no code and no test. Everything after the handoff —
the guard tests, the hand mutants, the refactor itself — is built by executing from
the item, which may be read in a later session, so every rule it needs, and the
step-2 record those rules cite, is an acceptance criterion step 4 writes into the
item.
`references/…` paths below are under `${CLAUDE_PLUGIN_ROOT}`.

## 1. Input

The input is `/audit` findings, or items the user names in plain words, each a
concrete change at a concrete place ("inline `createOrder` into its callers").
Two requests are not for this command; say so and stop:

- A whole-repo, path-only or vague request ("refactor `src/`", "clean this up")
  has no items: send the user to `/audit [path]`, the path being theirs. This
  command never scans for items of its own.
- A request that needs no guard list — a single cleanup that removes, merges or
  replaces no layer, such as a rename or a local tidy — is done in the normal
  flow, tiered by HARRY.md **Tiers**.

## 2. Confirm each item

Present every item to the user with these four parts, then let the user pick:

- **Gain**: a concrete readability gain — "call chain 4 → 2 layers", "3
  cancellation mechanisms → `context`". "It is the idiom" is not a gain; an item
  with no concrete gain says so, and goes ahead only if the user still picks it.
- **Layer evidence**: why the layer was added, from git history (`git log -L`, the
  commit that added it), tests, docs, `DEBT:` notes and `.local/archive/` records,
  and whether that reason still holds. When none of them says why, write
  `no evidence` — never a reason inferred from the code's shape.
- **Observable behavior**: one verdict for each of the five classes — errors
  (type, wrapping, message), logs, ordering and concurrency, resource lifecycle,
  hot-path performance — each `unchanged`, `changed` or `not pinned by a test`.
  - `changed` needs the user's explicit consent. A `changed` verdict on a
    HARRY.md **Tiers** red line, or in retry behavior, is not done here: stop
    that item and put it to the user.
  - `not pinned by a test` on a red line or in retry behavior → a
    characterization test, named on the guard list (step 3); with none, stop
    that item and put it to the user.
- **Boundary and callers**: every caller of what changes, found by grep. When
  every caller is in this repo and only adapts to the new shape (an import, a
  name, an argument order), the boundary changes with the item, all callers in
  the same unit, with no old form kept beside the new. When a caller's own logic
  must change, or a caller sits in another repo — whoever owns it — stop that item
  and put it to the user: it is not executed here.

The user picks the items; picking is the request HARRY.md **Code** asks for. An
unpicked item is never touched. Add no new interface, seam or indirection with one
implementation — the gain is fewer layers, never a different layer.

## 3. Guard list

Propose one list of guard-test files for all picked items: tests that pin behavior
at a boundary the items do not move (an HTTP route, a CLI's output, a public
function's results), plus the new boundary and characterization tests it needs,
named but not yet written. A UI test queries elements by role or accessible name.
Get the user's approval of the list.

An existing guard test that would need to change means the boundary itself moved:
back to step 2's **Boundary and callers**. An internal test — one that pins the
shape the items change (a spy on a removed function, an assertion on a private
helper) — stays off the list.

## 4. Handoff

Hand off to brainstorming as `references/grilling.md` **Handoff** does: the picked
items, the guard list and the observable-behavior verdicts carry over and are not
asked again. The unit is always its own. The unpicked
items join brainstorming's residue manifest as destination-outside lines, read out
at its close; brainstorming files them by its own rules.

The item's acceptance criteria are measurable outcomes, never steps, written in
the order executing builds them, so that no rule follows a criterion whose build
makes a commit the rule binds. They open with two records, as criteria of their
own:

- One for the branch: the base branch by name — the branch a feature in flight
  would land on, never that feature's own; the unit's branch starts from it and
  holds no commit of another unit, a feature in flight included.
- One for the guard list: its files by name, each new test marked not yet written
  with the boundary and behavior it pins; the list passes at the unit's head.

Then these rules, copied word for word: each binds the build, so a sentence whose
case no picked item shows yet is kept, since the build may meet it. A rule makes
no commit of its own; its `complete` line is written with the last item record's.

- The new tests the guard list's criterion marks not yet written are committed on
  the unit's branch before the first refactor commit; a new UI guard test queries
  elements by role or accessible name. Every hand-mutant replay has its
  `mutant at <sha7>` line, as `skills/executing/SKILL.md` **Build** sets, and
  before that commit each picked item's region has one ending `killed by` a guard
  test: the code the item removes or changes mutated by hand (a flipped
  condition, a dropped call, an early return), the guard list run, the code
  restored. Only the lines that produce a consented `changed` verdict's change go
  unmutated, that change being the one named in that item's commit message; the
  rest of the region is mutated, and a region with no other code needs no
  `killed by` line. A survivor keeps its `survived` line; its region then gains a
  characterization test the user approved, pinned at a boundary the items do not
  move and committed, and the replay on that commit adds the region's
  `killed by` line. From that commit the test is on the guard list, and the guard
  list's criterion stands as written.
- Every existing assertion in the guard list is unchanged. No refactor commit
  changes an assertion of a new guard test or of a survivor's characterization
  test, once that test is committed.
- Every deleted internal test's commit names the guard test covering its
  behavior, and no wrapper is added or kept for one.
- Each picked item ends inside its record: no observable-behavior class changes
  beyond the record's consented `changed` verdicts, and every caller it changes
  is in this repo and only adapts to the new shape (an import, a name, an
  argument order). A build that finds a class off the red lines and retry
  behavior would change gives the item no refactor commit unless a criterion
  superseding that item's record holds the user's consent. A `changed` class on
  a HARRY.md **Tiers** red line or in retry behavior, a caller whose own logic
  must change and a caller in another repo are never built in this unit, consent
  or not. A red-line or retry class no test pins takes the survivor path above
  before that item's refactor commit; when no characterization test can pin it,
  the item is not built in this unit.
- Every caller of a changed boundary is changed in the unit, and no old form is
  kept beside the new.
- Each picked item is refactored in a commit of its own: no commit refactors two
  picked items.
- Each consented `changed` verdict is named in the commit message of that item's
  refactor commit.

Last come the picked items' records, which the rules cite:

- One criterion per picked item, holding that item's whole record: the item with
  its gain as the outcome ("`createOrder` is inlined into its callers: call chain
  3 → 2 layers"), its verdict for each of the five observable-behavior classes,
  each consented `changed` with the user's words, and its callers by file.
