import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { SHIPPED_MARKDOWN } from "./prose-dirs.ts";
import { headingSection, section } from "./section.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const read = (rel: string): string => readFileSync(path.join(repoRoot, rel), "utf-8");
const flat = (text: string): string => text.replace(/\s+/g, " ").replace(/\*\*/g, "");

const HOME = "references/review-rubric.md";
const CITE =
  '"Scope grows only on the user\'s say" bullet of `references/review-rubric.md` Engineering judgment';
const EXECUTING = "skills/executing/SKILL.md";
const FINISHING = "skills/finishing/SKILL.md";
const heading = (rel: string, title: string): string => headingSection(read(rel), rel, title);
const between = (rel: string, start: string, end: string): string =>
  section(read(rel), rel, start, end);

const RULING_STEPS: [string, () => string][] = [
  ["triage's Rule step", () => heading("commands/triage.md", "## 4. Rule")],
  [
    "the architecture review's recommended ruling",
    () => between("references/architecture-review.md", "## Output", "- **fix now**"),
  ],
  ["the fix check's levels", () => heading("references/fix-check.md", "## Three levels")],
  ["the fix check's Rulings", () => heading("references/fix-check.md", "## Rulings")],
  ["the leftover check's List", () => heading("references/leftover-check.md", "## List")],
  [
    "executing's sort",
    () => between(EXECUTING, "**Sort the findings first.**", "**Check the fixes first.**"),
  ],
  [
    "executing's returned cause",
    () => between(EXECUTING, "**There is no second wave.**", "- **Redesign**"),
  ],
  ["finishing's Rulings", () => between(FINISHING, "**Rulings.**", "- **fix now**")],
  [
    "finishing's returned cause",
    () => between(FINISHING, "A finding whose cause returned", "No findings →"),
  ],
  [
    "finishing's Follow-ups triage",
    () => between(FINISHING, "**Follow-ups triage, before the menu.**", "**fix now** →"),
  ],
];
const RULE_PHRASES = [
  "still changes what a working feature or caller does",
  "goes wrong only if a future caller misuses it",
  "no loss that exists now",
];

for (const [step, text] of RULING_STEPS)
  test(`${step} cites the one rule on findings`, () => {
    assert.ok(flat(text()).includes(CITE), `${step} no longer cites ${CITE}`);
  });

test("only the rubric states when a finding is worth acting on and when a fix spreads", () => {
  for (const phrase of RULE_PHRASES) {
    assert.ok(flat(read(HOME)).includes(phrase), `${HOME} no longer states "${phrase}"`);
  }
  const restating = SHIPPED_MARKDOWN.filter(
    (f) => f !== HOME && RULE_PHRASES.some((phrase) => flat(read(f)).includes(phrase)),
  );
  assert.deepEqual(restating, [], `state the rule only in ${HOME}`);
});
