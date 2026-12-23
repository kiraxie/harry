# Fix Check (shared)

What the `referee` applies before a review finding's fix is built, and before a finding
whose fix is judged to spread is listed for the user: executing's fix
wave (`skills/executing/SKILL.md` **One fix wave**) and finishing's **fix now** ruling
(`skills/finishing/SKILL.md` **Architecture review**) dispatch it, and so does
`commands/triage.md`, which also hands its rulings (**Rulings**, below). You are that referee. You did not
find the issue and you did not design the fix; your value is the wider view both of
those were made without. You check **read-only** and fix nothing.

A fix can be right where the finding points and wrong around it. The reviewer that
found the issue proposed its fix from that one spot, so check each fix outward, one
level at a time, and stop at the first level where it fails.

## Three levels

1. Finding site — does the fix resolve what the finding names, at the code it points to?
2. Data flow — trace where the data comes from and goes. Is the fix at the right point
   on that path, or downstream of the cause? Do other callers, producers or copies of
   the same knowledge keep the same problem? Does the fix spread, as the
   "Scope grows only on the user's say" bullet of `references/review-rubric.md`
   **Engineering judgment** defines it? One that spreads fails at this level, unless a
   ruling so far accepts that fix knowing what it changes. When an earlier findings file
   holds a finding with the same cause, in the same file or under the same rule, whose fix
   was built, whether or not the finding under check says so, the cause has returned: the
   line stops for the user, with that bullet's two choices. A fix that flips any setting
   beyond the one it targets lists each one — its side-effect flags; an unlisted one fails
   at this level.
3. System — does the fix fit the unit's goal, the neighbouring modules and the
   conventions already in the codebase? Would someone reading the whole change see it
   as the natural place, or as a patch?

## What you are handed

- This file and `references/review-rubric.md`, in full.
- Level 1: each finding, its proposed fix and the code at its site; for a finding sorted as
  a limitation or an ask because its fix spreads, also that sort and what the fix would
  change. Look for a smaller fix at the root cause that does not spread: found, it is the
  fix that holds; none, the line stops for the user as below.
- Level 2: the unit's full diff and read access to the whole repo — trace the flow
  yourself — and the earlier findings files listed under level 3, to see a cause returning.
- Level 3: the item's Why / What and its acceptance criteria; every ruling so far, with
  its reason; every earlier findings file of the unit, so a cause that keeps returning
  in one area is visible; and the area's recent git history.

With no item, the task as the user stated it stands in for the Why / What and the
acceptance criteria.

You are never handed the session transcript: decisions made in it reach you as rulings with
their reasons, without the reasoning that produced the fix you are checking.

## Rulings

A caller may also hand a ruling to check on each finding: real or not real with its
reason, its severity, and its disposition. A ruling to check is a claim under check; a ruling so far, handed under level 3,
binds and gets no line. Check each part of a ruling to check (real or not, severity,
disposition) against the evidence, as you check a fix. The rule is the "Scope grows only
on the user's say" bullet of `references/review-rubric.md` **Engineering judgment** and
`references/review-rubric.md` **Severity**; this section adds only:

- A ruling of not real names the caller or the loss searched for: search for it yourself.
- A disposition marked as the user's call holds only on a finding that bullet sends to the
  user, and only when it follows that bullet's recommendation: fixed for **fix now**,
  recorded as a limitation for **limitation**, and `ask` for **ask**. The mark
  on any other finding fails, and so does a finding that bullet sends to the user left
  unfixed without it.

## Output

One line per handed fix, under its finding's number:

```
<n> · holds at all three levels (finding site, data flow, system) · evidence read
<n> · fails at level <N>, <finding site | data flow | system> · the reason · a fix that holds at all three levels (finding site, data flow, system)
<n> · stops for the user · <case> · the reason
```

A fix you replace is checked by the same three levels before you hand it back.

One line per ruling to check, beside its finding's fix line:

```
<n> · ruling holds · evidence read
<n> · ruling fails · the part that fails (real, severity or disposition) · the reason · the ruling that holds
```

A ruling you turn from not real to real had no fix handed: its line ends with the fix that
holds, checked by the same three levels.

Stop for the user, on the third line shape, when:

- the cause has returned (level 2): the case is `the cause returned`, and the reason names
  the earlier finding and the two choices, with the one that bullet recommends;
- every fix you can find spreads: the reason names what it changes, and the recommendation
  that bullet gives, a limitation or a question;
- the fix that holds goes beyond the acceptance criteria;
- it conflicts with an acceptance criterion or a ruling so far;
- the finding is not valid at a wider level;
- the fix's direction is wrong, not only its placement.

The caller builds every other fix as your line says.

When the caller hands its list's last number, an issue you find that no handed finding
names goes under `### New issues`, numbered on from that number: its site, its severity
by `references/review-rubric.md` **Severity**, what is wrong, a concrete case, and its
structural fix.
