import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { labelledItems } from "./citations.ts";
import { MARKDOWN_CORPUS } from "./prose-dirs.ts";
import { headingSection } from "./section.ts";

// HARRY.md is loaded into every session, so it holds only what a session must know
// before acting; everything that moved out keeps one home where a skill or the review
// standard loads it.

// Exact count, no headroom: raise it only for a rule every session needs before acting.
const CORE_WORDS = 1153;
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const flatten = (text: string): string => text.replace(/\s+/g, " ").replace(/[*`]/g, "");
const raw = (rel: string): string => readFileSync(path.join(repoRoot, rel), "utf-8");
const plain = (rel: string): string => flatten(raw(rel));
const proseFiles = MARKDOWN_CORPUS;
const DOC_TYPES = "references/doc-types.md";
const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;
const body = (rel: string): string => flatten(raw(rel).replace(FRONTMATTER, ""));
const restaters = (phrase: string): string[] =>
  proseFiles.filter((rel) => rel !== DOC_TYPES && body(rel).includes(phrase));

test("Engineering judgment keeps its bullets, in order", () => {
  const judgmentRaw = headingSection(
    raw("references/review-rubric.md"),
    "references/review-rubric.md",
    "## Engineering judgment",
  );
  assert.deepEqual(
    labelledItems(judgmentRaw).map((item) => item.label),
    [
      "Correctness and leaving no legacy outrank saving cost",
      "The ladder",
      "Optimize on evidence, never on imagination",
      "Clean legacy in the scope you touch",
      "Pull related changes into the same PR",
      "Scope grows only on the user's say",
      "DRY is about knowledge, not code",
      "Lesson or check",
      "A fix stays pure",
      "Findings carry their structural fix",
      "Automated findings are suggestions",
    ],
    "Engineering judgment gained or lost a bullet. HARRY.md Code hands this section its exceptions to measuring first, so a bullet that changes what measuring first allows tiers Major (references/tier-gates.md Promotion rules): re-pin on purpose",
  );
});

test("a workaround is defined the same way everywhere it is defined", () => {
  const definitions = [...MARKDOWN_CORPUS, "references/audit/report-schema.json"].flatMap((rel) =>
    [...plain(rel).matchAll(/workaround \(treats[^)]*\)/gi)].map((m) => ({
      rel,
      text: m[0].toLowerCase(),
    })),
  );
  assert.equal(new Set(definitions.map((d) => d.text)).size, 1, JSON.stringify(definitions));
  assert.deepEqual(definitions.map((d) => d.rel).sort(), [
    "HARRY.md",
    "references/audit/DEEP-DIVE.md",
    "references/audit/report-schema.json",
    "references/review-rubric.md",
  ]);
});

test("the main-checkout store rule has one home, and every first writer reads it", () => {
  assert.deepEqual(
    restaters("--git-common-dir"),
    [],
    "the store rule is restated outside doc-types",
  );
  for (const rel of [
    "skills/brainstorming/SKILL.md",
    "skills/executing/SKILL.md",
    "skills/finishing/SKILL.md",
    ".claude/commands/distill.md",
  ])
    assert.match(
      plain(rel),
      /references\/doc-types\.md Naming & location/,
      `${rel} no longer points at the store rule's home`,
    );
});

test("every allowed-tools rule for the store lookup names the command doc-types runs", () => {
  const rules = proseFiles.flatMap((rel) =>
    [
      ...(raw(rel).match(FRONTMATTER)?.[1] ?? "").matchAll(
        /Bash\(([^()]*--git-common-dir[^()]*)\)/g,
      ),
    ].map((m) => ({ rel, command: m[1] ?? "" })),
  );
  assert.ok(rules.length > 0, "no command pre-approves the store lookup");
  for (const { rel, command } of rules)
    assert.ok(
      raw(DOC_TYPES).includes(command),
      `${rel}: Bash(${command}) is not what ${DOC_TYPES} runs`,
    );
});

// A site's own block: its table row, or the paragraph it opens.
const site = (rel: string, heading: string, start: RegExp): string => {
  const lines = headingSection(raw(rel), rel, heading).split("\n");
  const at = lines.findIndex((line) => start.test(line));
  assert.ok(at !== -1, `${rel} ${heading} lost the site ${start}`);
  const end = lines.findIndex(
    (line, i) => i > at && (!line.trim() || /^(\||\d+\. |- )/.test(line)),
  );
  return flatten(lines.slice(at, end === -1 ? undefined : end).join("\n"));
};

const labelledItem = (rel: string, heading: string, label: string): string => {
  const found = labelledItems(headingSection(raw(rel), rel, heading)).find(
    (i) => i.label === label,
  );
  assert.ok(found, `${rel} ${heading} lost the item ${label}`);
  return flatten(found.body);
};

const FILE_TOOL_FORM = "A slash command reaches the store through file tools";

test("the store's file-tool form has one home, and exactly the commands that pre-approve the lookup cite it", () => {
  const form = labelledItem(DOC_TYPES, "## Naming & location", FILE_TOOL_FORM);
  const own = [
    "as a Bash call of its own, with nothing else in that call",
    "never through a shell command",
  ];
  for (const phrase of ["git rev-parse --path-format=absolute --git-common-dir", ...own])
    assert.ok(form.includes(phrase), `${DOC_TYPES} "${FILE_TOOL_FORM}" no longer says: ${phrase}`);
  for (const phrase of own)
    assert.deepEqual(restaters(phrase), [], `the file-tool form is restated outside doc-types`);
  const holders = proseFiles.filter((rel) =>
    /Bash\([^()]*--git-common-dir[^()]*\)/.test(raw(rel).match(FRONTMATTER)?.[1] ?? ""),
  );
  assert.ok(holders.length > 0, "no command pre-approves the store lookup");
  assert.deepEqual(
    proseFiles.filter((rel) =>
      body(rel).includes(`"${FILE_TOOL_FORM}" bullet of ${DOC_TYPES} Naming & location`),
    ),
    holders,
    "a command pre-approves the store lookup without citing the file-tool form, or cites it without the rule",
  );
});

test("the item's shape has one home, and every site that shapes an item cites it", () => {
  assert.deepEqual(
    restaters("unless a real design decision was weighed"),
    [],
    "the item's shape is restated outside doc-types The item model",
  );
  for (const [rel, heading, start] of [
    ["references/tier-gates.md", "### Standard", /^\| Item \|/],
    ["references/tier-gates.md", "### Major", /^\| Item \|/],
    ["skills/brainstorming/SKILL.md", "## Entry: tier, then depth", /^\| Compressed \|/],
    ["skills/brainstorming/SKILL.md", "## Full Flow", /^The compressed path runs/],
    ["skills/brainstorming/SKILL.md", "## Item Template", /gives the AC list alone/],
  ] as const)
    assert.match(
      site(rel, heading, start),
      /references\/doc-types\.md The item model/,
      `${rel} ${heading} ${start} no longer cites the item's shape`,
    );
  assert.match(
    labelledItem("skills/brainstorming/SKILL.md", "## Full Flow", "Write the item"),
    /references\/doc-types\.md The item model/,
    "brainstorming's Write the item step no longer cites the item's shape",
  );
  assert.match(
    labelledItem("references/doc-types.md", "## Lifecycle rules", "Backlog → active promotion"),
    /The item model/,
    "doc-types' promotion bullet no longer points at The item model",
  );
});

test("the resident core does not grow back", () => {
  const words = readFileSync(path.join(repoRoot, "HARRY.md"), "utf-8").split(/\s+/).filter(Boolean);
  assert.ok(
    words.length <= CORE_WORDS,
    `HARRY.md grew to ${words.length} words; move the new rule to the skill or reference that uses it, or raise CORE_WORDS on purpose`,
  );
});
