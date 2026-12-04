# Skill Authoring — harry's note

For scaffolding, file structure, frontmatter, packaging, and description-optimization tooling,
use **Claude Code's official skill-creator**. Don't re-derive the mechanics here — let the tool
generate the skeleton.

What harry keeps is the part the official tooling doesn't cover: the **Superpowers
behavior-shaping methodology**. A skill is not prose, it is code that shapes agent behavior, so
it gets developed and verified like code.

## TDD for skills — no skill without a failing baseline test

Writing a skill IS test-driven development applied to documentation.

> If you didn't watch an agent fail *without* the skill, you don't know if the skill teaches the
> right thing.

The cycle:

- **RED** — run a pressure scenario with a subagent *without* the skill. Document the exact
  choices and the verbatim rationalizations it produces. This is "watch the test fail."
- **GREEN** — write the minimal skill that addresses those specific failures. No content for
  hypothetical cases.
- **REFACTOR** — re-run; when the agent finds a new rationalization, add an explicit counter.
  Repeat until bulletproof. A counter must generalize beyond the pressure scenario that
  produced it — if only the triggering example improves, the fix is overfit; switch metaphor
  or framework instead of stacking rules.

Iron law: **no skill without a failing test first** — applies to new skills *and* edits.

## Probing an instruction edit

The rule is `references/tier-gates.md` **Red-green for an instruction edit**. When writing one:

- The scenario states facts only: no sentence that hints at the answer, and no line whose
  position gives it away.
- For a rule the old text never stated, the expected old answer is "the text is silent; the
  model decides", not the unsafe outcome.
- The old side's fixture shows only output the old code really prints.
- No `CLAUDE.md` or `CLAUDE.local.md` sits between the repo root and the fixture: the harness
  loads it into the probe's context, and the old side sees the new text.
- A prompt that asks for a code change comes with the code, or says none is needed.
- An edit that only moves rules is probed on every rule whose sentence changed form.
- A fix that changes a rule re-runs the fixtures that covered that rule before, and takes its
  old side from the head the fix started from, not `main`. Both sides go in one fixture and
  one reply file.
- Save the prompt, the fixture and the reply in the unit's `.local/tmp/<branch>/` as each
  reply returns. Write the `## Progress` line from the saved reply, quoting the sentence the
  answer rests on.

## Bulletproofing discipline skills

Discipline skills (rules the agent will be tempted to skip under pressure) need to resist
rationalization. Build in:

- **Rationalization table** — every excuse from baseline testing, paired with its rebuttal
  (`"Should work now" → Run the verification.`). A row carries the full argument, not just
  the excuse's label — label-compressed rows measurably weaken behavior under pressure
  (upstream eval, n=10, two harnesses).
- **Red flags list** — self-check phrases that signal the agent is *about* to violate the rule
  ("just this once", "this is different because…").
- **Letter vs spirit** — state early: *"Violating the letter of the rule is violating the spirit
  of the rule."* This cuts off the whole "I'm following the spirit" class of loophole.
- **Close loopholes explicitly** — don't just say "delete it"; forbid the named workarounds
  ("don't keep it as reference, don't adapt it, don't look at it").

## Match the form to the failure

The form that bulletproofs one failure type backfires on another. Classify the baseline failure
first:

| Baseline failure | Right form | Wrong form |
|---|---|---|
| Skips/violates a rule under pressure (knows better, does it anyway) | Prohibition + rationalization table + red flags | Soft guidance ("prefer…", "consider…") |
| Complies, but output has the wrong shape (bloated, buried verdict, restated spec) | Positive recipe/contract: state what the output IS — its parts, in order | Prohibition list ("don't restate", "never narrate") |
| Omits a required element it already produces | Structural: a REQUIRED field/slot in the template | Prose reminders near the template |
| Behavior should depend on a condition | Conditional keyed to an observable predicate | Unconditional rule + exemption clauses |
| Violation is mechanical (a fixed syntactic pattern, banned API, import shape, file location) | Deterministic check: a lint rule, hook, or test | A prose rule of any form |

**Prohibitions backfire on output-shape problems.** Under a competing incentive, agents
negotiate with "don't X" and produce *more* of the unwanted content — a recipe leaves nothing to
negotiate. Also: no nuance clauses ("don't X unless it matters" reopens the negotiation), and
exemption clauses don't scope ("doesn't apply to code blocks" still suppresses code blocks —
restructure instead).

## SDO — description = WHEN to use, not WHAT it does

The `description` field decides whether an agent loads the skill. It must describe **only the
triggering conditions** ("Use when…"), never summarize the workflow.

> When a description summarizes the workflow, agents follow the description and skip the body. A
> description saying "code review between tasks" caused agents to do ONE review when the skill's
> flowchart specified TWO. Stripping the workflow summary fixed it.

```yaml
# BAD — summarizes workflow, agents follow it instead of reading the skill
description: Use when executing plans - dispatches subagent per task with review between tasks

# GOOD — triggering conditions only
description: Use when executing implementation plans with independent tasks in the current session
```

Write it in third person, lead with "Use when", pack in searchable keywords (error messages,
symptoms, tool names), and name skills verb-first (`condition-based-waiting`, not
`async-test-helpers`).

Within WHEN-only, **widen deliberately**: agents undertrigger far more than they overtrigger,
so enumerate the triggering contexts — including ones that don't name the skill — and add
near-miss exclusions ("not for X — use Y") so the widened net doesn't catch neighbors. Then
**test the description like you test the skill**: realistic, noisy should-trigger and
should-not-trigger queries. A negative sharing no surface with the skill ("write fibonacci"
against a PDF skill) tests nothing — negatives must be near-misses. A simple one-step task
won't load a skill however good the description, so don't spend eval budget there.

A description is one kind of **context pointer**: a line held in context that names material
outside it and says when to reach it. A line in `CLAUDE.md` naming a reference is the same
object. The pointer's wording, not its target, decides when the agent reaches the material.
Write **one trigger per branch** — synonyms that rename one case are one branch written twice,
so collapse them — and cut identity the body already carries. When the agent misses a target it
must reach, sharpen the pointer's wording first; inline the material only if that fails.

## Editorial vocabulary — how the prose is written

The TDD, bulletproofing, form-to-failure and SDO sections verify a skill like code; this axis
governs how its text is *written*. Both serve one end — **predictability**, the agent taking
the same process every run.
Sharpen the words *after* the baseline test is green, not instead of it.

The same levers apply to every document an agent consumes, not only skills: `HARRY.md`,
`CLAUDE.md`, `AGENTS.md`, a reference reached by a pointer. An always-loaded one pays context
load on every word, every turn, so it earns the hardest pruning.

- **Invocation is a cost choice, not a default.** A model-invoked skill spends **context load** —
  its description sits in the window every turn so the agent (or another skill) can reach it on
  its own. A user-invoked skill (`disable-model-invocation: true`) spends **cognitive load**
  instead: zero context, but *you* are the index that must remember it exists. Pick
  model-invocation only when the agent or another skill must reach it autonomously; if it only
  ever fires by hand, pay no context load. (Complements the SDO section: that governs *what* a
  model-facing description says; this governs *whether* to have one.)
- **Leading words.** A compact concept already in the model's pretraining (*tight*, *relentless*,
  *fog of war*, *tracer bullets*) anchors a whole region of behaviour in a few tokens by
  recruiting priors the model already holds. Hunt restatements that collapse into one:
  "fast, deterministic, low-overhead" → a *tight* loop. You win twice — fewer tokens *and* a
  sharper hook. Assume every skill carries restatements a leading word would retire.
- **The no-op test.** Sentence by sentence: does this line change behaviour versus the default? A
  weak leading word (*be thorough*, when the agent is already thorough-ish) is a no-op — you pay
  load to say nothing. Fix it with a stronger word (*relentless*), not more prose; when a sentence
  fails the test, delete the whole sentence rather than trim words from it.
- **The environment is a source of truth.** Anything the agent can look up — a command's
  `--help`, the scripts a manifest defines, how the tree is laid out — goes stale once a
  document copies it, so let the lookup answer. Spend the words on what no lookup returns: a
  convention nobody wrote down, why a choice was made, a trap the config files never mention.
- **Completion criteria carry demand.** Every step ends on a criterion the agent can check, and
  its wording sets how much work the step forces: "every modified model accounted for" drives
  digging that "produce a change list" does not. The strongest criteria are checkable and
  exhaustive.
- **Negation names the elephant.** *Don't think of an elephant* makes it more available, not less —
  steering by prohibition backfires. Prompt the **positive**: state the target behaviour so the
  banned one is never spoken. Keep a prohibition only as a hard guardrail you can't phrase
  positively, and even then pair it with what to do instead. (This is the general form of the
  form-to-failure section's "prohibitions backfire on output-shape problems.")
- **Explain the why — capability skills.** A capability skill earns generalization by saying
  why each instruction matters: the model extends reasons to cases the text never named, so an
  unexplained all-caps MUST is a smell there. Discipline skills are the deliberate exception —
  the bulletproofing and form-to-failure sections hold because their failure is knowing better
  and doing it anyway, where pressure-tested prohibition forms outperform explanation.
- **Point-of-use placement.** A principle restated in a recap section (Key Principles /
  Remember / The Bottom Line) is sediment in section form — delete the section, moving any
  sole-carrier line to the step where it acts. Guard sections (Common Mistakes / Red Flags)
  that restate the procedure fold into the single rationalization table; a guard earns
  separate existence only by carrying content the steps don't.
- **Failure modes to name when a skill misbehaves.** *Premature completion* — a step ends before
  it's done, attention slipping to being-done; sharpen the completion criterion first (cheap,
  local), and split to hide later steps only if it stays fuzzy. *Sediment* — stale layers that
  accrete because adding feels safe and removing feels risky, the default fate of any skill
  without a pruning discipline. *Sprawl* — simply too long even when every line is live; cure with
  **progressive disclosure**, pushing branch-specific reference behind context pointers so each
  path carries only what it needs. *Reinvented helpers* — successive runs each rewrite the same
  helper script from scratch; that repetition IS the signal to bundle it once under the skill's
  `scripts/` and point the body at it, so no future invocation reinvents it.

## Citations — how prose names another file's section

A name in prose that points into another file is checked by `tests/prose-refs.test.ts`, so each
kind has exactly one form:

- A heading, numbered step or lettered step (`a. **Label**`, as finishing's tail uses) of a
  `.md` file: the backticked path, whitespace (a line break is fine), then the bold name —
  `references/red-green.md` **What a good test is**.
- A skill directory: through its file, `skills/executing/SKILL.md` **Steps**; never the bare
  directory.
- A bullet in a section: the quoted name, `bullet of`, then the section's citation —
  "Optimize on evidence, never on imagination" bullet of `references/review-rubric.md`
  **Engineering judgment**. The name is the bullet's whole bold label with a trailing `.` or
  `:` dropped, never a leading part of it, and exactly one top-level bullet (an unordered list
  item) of that section, its subsections included, must carry it as its bold label. A numbered
  item is a step, cited in the step form above.
- A law: HARRY.md **Evidence**, with only whitespace between — no possessive, comma or colon,
  and never the law name in plain text or a section number (`§N`).
- An audit dimension: dimension **Low-value tests**, by the name of a `##` heading of
  `references/audit/SCAN-DIMENSIONS.md`, never by number, wherever the text names the dimension:
  sending a reader to its section, assigning it to an agent, weighting a run toward it. The one
  exception is the literal `dimension` value a finding carries, as in "a `low-value-tests` finding":
  write the slug from its Slug line, in a code span. In the audit prose, its untagged fences
  included, write a hyphenated code span only for a term the schema defines or a name the
  test lists, such as `allowed-tools`; put a hyphenated slug in a code span unless it is plain
  English there, as `dead-code` is; and cite a dimension by a `##` heading of
  `references/audit/SCAN-DIMENSIONS.md`. In the finding-field lists of
  `references/audit/DEEP-DIVE.md`, the DRIFT TEST and RETENTION TEST steps of
  `references/audit/VALIDATION-AND-REPORTING.md` and the field descriptions of
  `references/audit/report-schema.json`, list the dimensions `validate-findings.cjs` NAMES applies
  the rule to. `tests/audit-dimension-slugs.test.ts` checks these four rules; no test checks that
  any other slug names the right dimension.

A heading or step is cited by its core name: the heading, or the bold step label with a trailing
`.` or `:` dropped, without a leading `N. `, a trailing ` — …` or a trailing `(…)`, so
renumbering a step or rewording a subtitle leaves every citation standing. It must be unique in
its file. A bullet is cited by its whole label, as its entry above says.

`tests/citations.ts` reads Markdown as GitHub renders it (CommonMark plus GitHub's extensions, such
as tables): bold is what renders bold. It reads an untagged fence whole, as prose: every line of it
except a fence nested inside it. A fence with an info string, and an indented code block or an
HTML block outside a fence, are not read, so a fence of commands, a file tree or data carries a
tag. A file that is not markdown is read as an untagged fence body is. `tests/citations.ts` adds
only these rules. A `**` that renders as asterisks fails. A quote is `“…”`, `‘…’`, `"…"` or
`'…'` within one paragraph, and a straight single quote opens only after a character that is not a
letter or digit and closes only before one, so an apostrophe never opens one. A path counts with or
without backticks; without them, only when it ends in `.md` or names a tracked file or directory. A
code span that holds only a path is read as that path, and no other code span is read. Front matter
is read as prose.

The test reads four things as citation attempts, and each must be in the form above:

- a bold or quoted string right after a path, even through an apostrophe-s, a comma, a colon, an
  em dash, an en dash, a hyphen with a space on each side or an opening parenthesis — whether
  it names anything or not;
- a plain word right after a path that names a heading or step of that file;
- a bold or quoted heading or step name of the path's file anywhere else in the same sentence;
- a name without quotes right before `bullet of` and a path, when it is a bullet label of the
  section cited after the path: quote it.

A law heading set in bold outside HARRY.md needs HARRY.md directly before it, unless it is
another file's citation of its own heading of that name.

Steps and categories are cited by label, never by number — a number moves when a step is added.
A step or category number after a path or after a bold name fails, and so does a step number in
parentheses after a path in its sentence, and a skill named with a step number and no path.
