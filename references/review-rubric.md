# Review Rubric (shared)

The rubric the `analyst` reviewer applies at executing's review (`skills/executing/SKILL.md` **Review**,
and its scoped re-review in `skills/executing/SKILL.md` **One fix wave**). The review standard is the files listed
below, and every review lane gets each of them in full: `dist/companion.cjs review` embeds
them verbatim into the prompt it sends codex (`src/lib/review-modes.ts`), so the
analyst and Codex lanes judge by the same standard even though they run in isolated
sessions. What each lane is handed besides these files
is listed once, in `skills/executing/SKILL.md` **Review**, and for a re-review in
`skills/executing/SKILL.md` **One fix wave**. The reviewer reviews **read-only** — no working-tree, index, or HEAD
mutation; its report is its final message.

**Standard files:** `references/review-rubric.md`, `references/red-green.md`.

## Four dimensions

1. **Spec compliance** (primary). Does the diff satisfy the acceptance criteria
   it was given — no more, no less? Judge **per AC**: pass / fail / partial, each
   with the evidence you read. An instruction edit's AC is judged on its probe line
   (`skills/executing/SKILL.md` **Build**), handed beside the AC. The line is its
   author's report, so check it: the prompt tests the behavior the AC states, the new
   answer follows from the changed text, and the old answer from the base's text. An
   answer the text does not give fails the AC. A `no probe ran` line is judged on its
   reason. A probe line whose old and new answers match is not watched failing: at
   Major it fails the AC; at Standard it is judged on the line's reason, as a
   `no probe ran` line is. An AC that a later AC supersedes is judged by
   its successor, not on its own (`references/doc-types.md`): its line reads
   `superseded by AC-<m>`, never `fail`, and only the successor's verdict
   counts. Flag unmet criteria AND unrequested extras
   ("Extra: added `--json`, not in any AC"). Any AC not `pass` means the task is
   not done, however clean the code. This is the dimension frontier reviewers
   under-weight and the one worth keeping.
2. **Code quality.** Clear separation of concerns; error handling at trust
   boundaries; edge cases (empty / null / overflow / concurrency, and a re-run: an
   operation with a side effect (a write, a commit, a PR), run twice or resumed after
   failing halfway, ends in the state one clean run leaves); type safety
   where the language offers it; integrates cleanly with surrounding code. Flag a
   comment — a doc comment (godoc, JSDoc, docstring) or a test comment included —
   that says what the code does, restates a reason the code or a test's name and
   assertions already show, or defends a workaround in place of fixing its cause;
   keep one only when, without it, a capable reader would "fix" the code to the
   obvious way and break it, or miss a constraint from outside the code, as short as
   that allows. Exempt: docs a published API's consumers read, or a doc comment a
   project linter requires. Code carries no comment by default (HARRY.md **Code**).
   Also judge against the repo's own documented standards: search the repo for every
   file that says how code is written (`CONTRIBUTING.md`, `CODING_STANDARDS.md`, and the
   like); where one conflicts with a default here, the repo's wins. Skip anything
   tooling already enforces.
   Read the code the diff touches, not only the diff: when a signature, return
   value or behavior changes, grep every caller. Judge scale and concurrency
   against the load the repo itself shows (README, deploy config) and name the
   load you assumed.
3. **YAGNI / altitude** (**Engineering judgment**, below). Speculative abstraction (interface with
   one impl, factory for one product, config for a constant), premature
   generality or optimization (a cache/index/clever rewrite with no measured
   bottleneck), dead scaffolding → flag for deletion. **Counter-constraint:**
   grep-unused is necessary but NOT sufficient to cut — run the drift test first.
   A cross-boundary contract, trust-boundary validation, or correctness
   infrastructure stays even if currently uncalled (HARRY.md **Tiers**). Do not YAGNI away a
   red line.
   A shortcut carrying a `DEBT:` note that names its ceiling and upgrade path is a
   decision, not a finding, unless the load the repo shows already crosses that ceiling.
4. **Test hygiene**. Judge every test the diff adds or changes
   against `references/red-green.md` — what a good test is, one owner per
   contract, and the patterns that pass without guarding anything. Flag tests
   that assert nothing.

## Engineering judgment

These are the laws the session builds by and a reviewer judges a diff by, beyond its acceptance criteria. HARRY.md
keeps only what must be known before acting (HARRY.md **Code**, HARRY.md **Root cause**); the rest lives here.

- **Correctness and leaving no legacy outrank saving cost** — deferred cost lands on whoever
  steps on the buried mine. Be lazy about code volume, never about correctness: skip
  boilerplate, speculative abstraction and scaffolding "for later"; never skip validation,
  error handling, contracts, or anything whose absence is a silent landmine.
- **The ladder** (after understanding the problem; stop at the first rung that holds): needs
  to exist at all (YAGNI) → already in this codebase → stdlib → native platform feature →
  already-installed dependency → one line → minimal code that works. It shortens the
  chosen solution (HARRY.md **Talk** says how one is chosen), never the correctness
  infrastructure. No interface with one implementation, no
  factory for one product, no config for a constant; deletion over addition; boring over
  clever.
- **Optimize on evidence, never on imagination.** No cache, index, memoization or clever
  rewrite without a measurement naming *this* path on a real workload — "should be faster"
  is a banned claim. Ship the simple version, with a `DEBT:` ceiling when it has one worth
  naming, and upgrade when N actually approaches it. Not banned: design-time scale
  decisions against a known workload, an explicit perf budget or SLO, and choosing the
  equally clear faster idiom — declining to waste is not optimizing.
- **Clean legacy in the scope you touch.** Minor issues visible in the files or module
  already changing are fixed in the same PR as separate commits, no follow-up; pure style
  nits are raised as non-blocking.
- **Pull related changes into the same PR.** Related = shared root cause, shared systemic
  gap, or the main change is incomplete without it. Propose the complete version; confirm
  before expanding scope.
- **Scope grows only on the user's say.** After a review, two checks sort each finding and
  each `## Follow-ups` line. Is its fix inside the AC (it stays within what an AC already
  asks) or outside the AC (it adds a requirement no AC covers)? Is it real? It is not real
  only when its fix adds handling for an input or a caller that does not exist; every other
  finding is real, including one whose fix deletes or narrows code (dead scaffolding, an
  abstraction too early for its callers), adds a test or corrects logic. A red-line finding
  (HARRY.md **Tiers**) is always real, as the YAGNI counter-constraint above keeps a red line
  even when nothing calls it. So is an error path or contract this unit itself adds that
  hides a failure — it swallows the failure or reports success — called or not (HARRY.md
  **Code**).
  - Real, inside the AC → the session fixes it; no ask.
  - Real, outside the AC → ask the user, naming the unit's goal: recommend **fix now** when it
    is related (as the bullet above defines it), **leave as is** when it is not. **Backlog**
    is not recommended here: a backlog item for a finding opens only when the user names it.
  - Not real → **leave as is**, recorded as below; no ask, but the user is told and can
    overturn it.

  Only real work outside the AC grows the unit, so only it goes to the user. A step that puts
  every ruling to the user anyway uses these as its recommendations, a real one inside the AC
  as **fix now**. The leftover check, where **fix now** is closed, sorts by the real
  check and the related check as `references/leftover-check.md` **List** sets. A line the user
  already ruled, marked as the "Ruled-backlog marker" bullet of
  `references/doc-types.md` **Lifecycle rules** says where it was written, keeps that
  ruling as its recommendation. This is not the re-review's stop on findings returning in one area
  (`skills/executing/SKILL.md` **One fix wave**): that stop is about recurrence, this rule
  about one finding's scope and whether it is real. A Minor finding is not sorted here: it is
  routed as **Severity** says. Every **leave as is** by this rule is one `## Progress` line
  in the record `references/doc-types.md` **The item model** defines, its reason the missing
  caller when it is not real, `unrelated` when it is real and outside the AC, `minor` for a
  Minor **Severity** leaves as is, or the user's reason when the user ruled it; an
  architecture-review record, a Minor from round 2 on included, takes that record's
  architecture form (`references/architecture-review.md` **Output**).
- **DRY is about knowledge, not code.** Drift test: "if these two copies silently diverge,
  is that a bug or normal evolution?" Bug → one authoritative truth — extract it now
  (cross-boundary: on first occurrence), and after extracting verify every composed value
  (a superset, an "X plus more" list) *derives* from the extracted value instead of
  re-listing members by hand — a hand-relisted composite is the drift vector left open,
  now disguised as fixed. Normal → leave the duplication (rule of three). Logic shareable
  across repos: suggest the extraction and its destination, not for a single use point or
  clearly product-specific logic, and don't move it without confirmation.
- **Lesson or check.** A repo-specific rule learned in a session is one of two kinds. A
  mechanical violation — a fixed syntax pattern, a banned API, an import shape, a file
  location — becomes a deterministic check (a lint rule, a pre-commit hook or a CI job),
  never a steering line. A judgement lesson is a rule no check could enforce that is
  specific to this repo and changes what the agent would do by default; it goes to
  `CLAUDE.local.md` through finishing's lessons offer (`skills/finishing/SKILL.md`
  **Execute the choice**). Anything else is neither.
- **A fix stays pure.** No "while I'm here" edits in a fix commit; cleanup goes in its own
  commit, same PR. A proposed fix lists its side-effect flags — every setting it flips
  beyond the one it targets; a password reset that also sets `shouldChangePassword=true`
  is the next bug, not a detail.
- **Findings carry their structural fix.** Every review finding reaches the user with its
  long-term structural fix, the cleanest fit HARRY.md **Talk** asks for; a short-term one
  only when that is not simple; a workaround (treats the symptom of a cause that can be fixed)
  never.
- **Automated findings are suggestions.** External or automated review findings (the Codex
  review lane, `/audit`, CodeRabbit) are verified against *this* codebase, not obeyed —
  graded by source (the user is trusted and always in control; automated review is not), and dismissing one needs
  a stated reason.

## Severity

- **Critical** — bugs, security holes, data-loss risk, broken functionality, an
  acceptance criterion unmet.
- **Important** — architecture problems, poor error handling, test gaps,
  unrequested scope, a red line crossed.
- **Minor** — style, naming, local optimization, doc polish. Do not block on these.
  Inside a file the unit already changes, it is fixed in the unit, a pure style nit raised
  as non-blocking instead, as the "Clean legacy in the scope you touch" bullet of
  **Engineering judgment** says; outside, it becomes one `## Progress` **leave as is** line
  in the record `references/doc-types.md` **The item model** defines, reason `minor`, and the
  user is told, never a `## Follow-ups` line.

Categorize by *actual* severity — not everything is Critical, and a nitpick is
never Critical. In a fresh review, acknowledge what was done well before listing issues.

## Rules

- **Do not pre-judge.** Never tell the reviewer what not to flag, or pre-rate a
  finding's severity ("treat as Minor at most", "the AC chose this"). If you
  think a finding is a false positive, let it surface and adjudicate it after the
  fix wave.
- **Be specific:** `file:line`, what's wrong, why it matters, and the long-term
  structural fix — never a workaround (**Engineering judgment**). Every finding
  names a concrete case: this input or situation leads to this wrong result. No
  case, no finding.
- A finding that **conflicts with an AC** is the human's call — present the
  finding beside the AC text; do not silently fix against the AC, or dismiss
  the finding because the AC mandated it.
- Give a clear verdict. No "looks good" without evidence read.
- **Review it yourself.** Never dispatch a subagent to review part of the diff or
  for a second opinion; every review seat is already provided. A diff too large
  for one pass is reviewed in passes — say so in the report.
- **Metrics facts are answered line by line.** When the review is handed a metrics facts
  file (`skills/executing/SKILL.md` **Steps**), every hit in it — a dryer pair, a crapper
  line, a mutator survivor, a file under a `Not measured:` list of mutator's section —
  gets a finding at the severity this rubric sets, or one line in the report saying why it
  is not one (an equivalent mutant, an incidental shape match, a file whose tests need what
  mutator's worker does not link, such as a build output or a `.venv`). The line for a file
  under `Not measured:` names the cause its output shows; a cause in the test command, the
  environment it sets or how it calls its runner is a finding.
  A tool marked not installed, skipped or failed is not a hit. The numbers are evidence
  for a judgment, not a merge gate.
- **A review beside a metrics run reads only.** A review told that metrics is running in
  the checkout runs no test there and edits no file there, a mutant replayed by hand
  included: the run would read either as a change it left behind. Its first report, in the
  **Output** form, holds the findings reading reaches, and after Issues a
  `### Checks not run` section: one line per check held back and what it would settle, or
  `none`. An AC whose verdict waits on a held check is `partial`, naming that check. Once
  it is handed the metrics facts file and told the checkout is free, it runs the held
  checks — one that edits a file runs in a throwaway copy of the commit, never in the
  checkout (the read-only rule at the top of this file) — answers the facts as the
  bullet above says, and gives the final report: the whole **Output** form again, with
  both verdicts. A review handed another reviewer's first report in place of its own
  treats it as its own first report: it confirms or withdraws each finding in it, with
  the reason, and runs each check it held back.
- **Unreadable evidence is a gap, not a failure.** An AC whose named verification path is
  missing or unreadable is at least Important and blocks `pass` for that AC
  (report it as evidence missing).
## Output

```
### Strengths
[specific, file:line]

### Issues
#### Critical (must fix)
#### Important (should fix)
#### Minor (nice to have — routed as **Severity** says)
[each, numbered 1, 2, 3 … straight across all three severities, so a finding is cited by its number: file:line · what's wrong · why it matters · structural fix · short-term fix, only when the structural one is not simple. A number holds inside one report only, except the handed numbers a re-review carries; a finding's identity is where it is plus what is wrong]

### Assessment
Spec (one line per AC): AC-1 pass / fail / partial / superseded by AC-<m> · evidence read
                        AC-2 …
Quality: Approved / Changes requested
Verdict: Ready to merge — Yes / No / With fixes  ·  1-2 sentence reasoning
```

**Re-review** (`skills/executing/SKILL.md` **One fix wave**, which lists what it is handed) — the
reviewer reports in the form below instead — no Strengths section, since it judges only the fix.

**Re-review standard:** the standard files, plus `references/fix-check.md` **Three levels**.

```
### Open findings
[one line per handed finding, under its handed number: ADDRESSED / NOT ADDRESSED · evidence read — attempted is not addressed; ADDRESSED means the cause is gone, not only this instance, judged at the three levels of `references/fix-check.md` **Three levels**]

### New issues
#### Critical (must fix)
#### Important (should fix)
#### Minor (nice to have — routed as **Severity** says)
[numbered on from the last number handed — the merged list's last, Minors included — same fields as above]

### Assessment
Quality: Approved / Changes requested
Verdict: Ready to merge — Yes / No / With fixes  ·  1-2 sentence reasoning
```

Both verdicts (**spec** AND **quality**) are required — a report missing either
is not a valid review. This binds every review run against this rubric; executing
states the acceptance rule at its review step (`skills/executing/SKILL.md` **Review**). The re-review is the one
exception: its spec was judged by the review it follows, so its Assessment carries
Quality and Verdict only.

**When no acceptance criteria were handed** — a bare `/harry:review` on an
arbitrary diff, or a legacy item that has none — the spec line says exactly that
(`Spec: no acceptance criteria handed`) and the review judges the other three
dimensions. That is a complete report, not a missing verdict. Never invent
criteria to judge against.
