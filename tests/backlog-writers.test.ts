import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { labelledItems } from "./citations.ts";
import { MARKDOWN_CORPUS, SHIPPED_MARKDOWN } from "./prose-dirs.ts";
import { headingSection, section } from "./section.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const read = (rel: string): string => readFileSync(path.join(repoRoot, rel), "utf-8");
const flat = (text: string): string => text.replace(/\s+/g, " ").replace(/\*\*/g, "");
const DOC_TYPES = "references/doc-types.md";
const MENTION = /status: backlog|## Follow-ups/;

// The writers doc-types' Writers bullet must name, the sentences that open a backlog
// item and so cite the Similar backlog items rule, and /sync's legacy migration, which
// doc-types puts outside that rule.
// /sync's item-store migration (Phase 4) is not outside it: it lands tasks by Milestone items.
const WRITERS = [
  "brainstorming's residue manifest",
  "an author copying in a Non-Goal",
  "`/grill`'s residue manifest",
  "Critical and Important findings outside the fix range",
  "findings adjudicated to Follow-ups",
  "findings the user rules backlog before the fix wave",
  "executing: follow-on work found mid-build",
  "finishing's backlog ruling",
  "the leftover check for a unit with no item (`references/leftover-check.md`, run by finishing and by `/leftovers`",
  "the leftover check, on the user's say, run by finishing and by `/leftovers`",
  "`/debt`, on request",
  "`/retro`, for a candidate the user keeps",
  "finishing's lessons offer, for a check the user keeps",
  "a writer asked to record a task on a milestone",
  "`/sync`'s legacy migration",
  "`/sync`'s item-store migration splitting a container's tasks out",
];

const WRITER_RULES = ["Follow-ups flush", "Active → backlog (discard)"];

const SIMILAR_SITES: { file: string; snippet: string }[] = [
  {
    file: "skills/brainstorming/SKILL.md",
    snippet: "The manifest's dispositions are *commitments*",
  },
  { file: "skills/brainstorming/SKILL.md", snippet: "Discharge step 5's manifest commitments" },
  {
    file: "skills/brainstorming/SKILL.md",
    snippet: "The manifest's deferred lines land the same way",
  },
  { file: "skills/brainstorming/SKILL.md", snippet: "rule it in step 5's residue manifest" },
  { file: "references/grilling.md", snippet: "becomes a `status: backlog` item" },
  { file: "skills/finishing/SKILL.md", snippet: "- **backlog** → the finding quoted" },
  {
    file: "skills/finishing/SKILL.md",
    snippet: "always lands in a `status: backlog` item, never only in the reply",
  },
  {
    file: "references/leftover-check.md",
    snippet: "Any other kept leftover is appended to the item's `## Follow-ups`",
  },
  {
    file: "references/leftover-check.md",
    snippet: "A kept one lands at once in a `status: backlog` item",
  },
  { file: "references/debt-audit.md", snippet: "row as a `status: backlog` item" },
  {
    file: "references/debt-audit.md",
    snippet: "Sweep candidates persist, on request, as **one** `status: backlog` sweep item",
  },
  { file: "commands/retro.md", snippet: "A kept candidate is filed as a `status: backlog` item" },
  {
    file: "skills/finishing/SKILL.md",
    snippet: "A check the user keeps is filed as a `status: backlog` item",
  },
  { file: "references/doc-types.md", snippet: "the task lands in a member item, opened as" },
];

const SYNC_MIGRATION = "references/sync-migration.md";
const legacyMigration = (): string =>
  flat(
    headingSection(
      read(SYNC_MIGRATION),
      SYNC_MIGRATION,
      "## Phase 3 — Legacy migration (agent-driven)",
    ),
  );

const BLOCK_START = /^\s*(?:$|#|[-*] |\d+\. |[a-z]\. |\||```|<!--)/;

const sentences = (text: string): string[] =>
  text
    .split("\n")
    .reduce<string[]>((blocks, line) => {
      if (BLOCK_START.test(line) || blocks.length === 0) blocks.push(line.trim());
      else blocks[blocks.length - 1] += ` ${line.trim()}`;
      return blocks;
    }, [])
    .flatMap((block) => block.split(/(?<=[.!?])\s+(?=\S)/))
    .map((s) => s.trim());

const mentions = (file: string): string[] => sentences(read(file)).filter((s) => MENTION.test(s));

const lifecycleEntries = (): (readonly [string, string])[] =>
  labelledItems(headingSection(read(DOC_TYPES), DOC_TYPES, "## Lifecycle rules")).map(
    ({ label, body }) => [label, flat(body)] as const,
  );

const lifecycleBullets = (): Map<string, string> => new Map(lifecycleEntries());

test("doc-types' Writers bullet names every writer", () => {
  const list = lifecycleBullets().get("Writers") ?? "";
  const missing = WRITERS.filter((w) => !list.includes(flat(w)));
  assert.deepEqual(missing, [], "doc-types' Writers bullet no longer names these writers");
});

test("the writers outside the Writers bullet are Lifecycle rules of their own", () => {
  const bullets = lifecycleBullets();
  const missing = WRITER_RULES.filter((rule) => !bullets.has(rule));
  assert.deepEqual(missing, [], "doc-types' Lifecycle rules no longer have these bullets");
});

const SIMILAR = "Similar backlog items";
const CITES_SIMILAR = new RegExp(
  `"${SIMILAR}" bullet of \`references/doc-types\\.md\` Lifecycle rules`,
);

test("every writer that opens a backlog item cites the Similar backlog items rule", () => {
  assert.ok(
    lifecycleBullets().has(SIMILAR),
    `doc-types' Lifecycle rules have no ${SIMILAR} bullet`,
  );
  const uncited = SIMILAR_SITES.flatMap(({ file, snippet }) => {
    const found = mentions(file).filter((s) => s.includes(snippet));
    assert.ok(found.length > 0, `${file} no longer has a mention holding "${snippet}"`);
    return found
      .filter((s) => !CITES_SIMILAR.test(flat(s)))
      .map((s) => `${file}: ${s.slice(0, 100)}`);
  });
  assert.deepEqual(
    uncited,
    [],
    `cite the "${SIMILAR}" bullet of \`references/doc-types.md\` **Lifecycle rules**`,
  );
});

const ITEM_MODEL = "The item model";
const ENTRY_SHAPE = /`## Notes` (line|section) quoting/;

test("the Notes entry's shape is stated only in doc-types", () => {
  const restating = MARKDOWN_CORPUS.filter(
    (f) => f !== DOC_TYPES && ENTRY_SHAPE.test(flat(read(f))),
  );
  assert.deepEqual(
    restating,
    [],
    `cite references/doc-types.md ${ITEM_MODEL} instead of restating the entry`,
  );
});

test("every site that writes a backlog item's Notes entry cites The item model", () => {
  const bullets = lifecycleBullets();
  const sites = [
    ["Follow-ups flush", bullets.get("Follow-ups flush") ?? ""],
    [SIMILAR, bullets.get(SIMILAR) ?? ""],
    ...[
      ["skills/finishing/SKILL.md", "For each line, file it as a `status: backlog` entry"],
      ["references/leftover-check.md", "A kept one lands at once in a `status: backlog` item"],
      ["references/debt-audit.md", "row as a `status: backlog` item"],
      ["commands/retro.md", "A kept candidate is filed as a `status: backlog` item"],
      ["skills/finishing/SKILL.md", "A check the user keeps is filed as a `status: backlog` item"],
      ["references/sync-migration.md", "A member item the row opens is `status: backlog`"],
    ].map(([file, snippet]) => [file, flat(mentions(file).find((s) => s.includes(snippet)) ?? "")]),
  ];
  const uncited = sites.filter(([, text]) => !text.includes(ITEM_MODEL)).map(([site]) => site);
  assert.deepEqual(uncited, [], `these sites no longer cite ${ITEM_MODEL}`);
});

test("/sync's legacy migration, outside the Similar backlog items rule, never names it", () => {
  assert.ok(
    !legacyMigration().includes(SIMILAR),
    `${SYNC_MIGRATION} Phase 3 names ${SIMILAR} though doc-types' Writers puts it outside it`,
  );
});

const MARKER = "Ruled-backlog marker";
const TARGET_FORM = "(ruled backlog →";
const MARKER_FORMS = [
  "(ruled backlog)",
  "(ruled backlog → merge into <slug>)",
  "(ruled backlog → new item <slug>)",
];

test("the ruled-backlog marker's target forms live only in its own Lifecycle bullet", () => {
  const homes = lifecycleEntries().filter(([name]) => name === MARKER);
  assert.equal(homes.length, 1, `one ${MARKER} bullet`);
  const home = homes[0]?.[1] ?? "";
  const missing = MARKER_FORMS.filter((form) => !home.includes(form));
  assert.deepEqual(missing, [], `the ${MARKER} bullet no longer holds these forms`);
  const elsewhere = SHIPPED_MARKDOWN.filter((f) =>
    (f === DOC_TYPES ? flat(read(f)).replace(home, "") : flat(read(f))).includes(TARGET_FORM),
  );
  assert.deepEqual(elsewhere, [], `state the target forms only in the ${MARKER} bullet`);
});

const MARKER_SITES: { file: string; snippet: string }[] = [
  { file: "skills/finishing/SKILL.md", snippet: "keeps its ruling, and only its target is asked" },
  { file: "skills/finishing/SKILL.md", snippet: "the line stays, its marker carrying" },
  {
    file: "references/leftover-check.md",
    snippet: "Any other kept leftover is appended to the item's",
  },
  { file: "skills/finishing/SKILL.md", snippet: "at the target its marker names" },
  { file: "skills/executing/SKILL.md", snippet: "A line the user's own ruling sends to" },
  { file: "references/review-rubric.md", snippet: "A line the user already ruled" },
];
const CITES_MARKER = new RegExp(
  `"${MARKER}" bullet of \`references/doc-types\\.md\` Lifecycle rules`,
);
const CITES_WRITERS = /"Writers" bullet of/;

test("every site that writes or reads the ruled-backlog marker cites its bullet", () => {
  const wrong = MARKER_SITES.flatMap(({ file, snippet }) => {
    const found = sentences(read(file)).filter((s) => s.includes(snippet));
    assert.ok(found.length > 0, `${file} no longer has a sentence holding "${snippet}"`);
    return found
      .map(flat)
      .filter((s) => !CITES_MARKER.test(s) || CITES_WRITERS.test(s))
      .map((s) => `${file}: ${s.slice(0, 100)}`);
  });
  assert.deepEqual(wrong, [], `cite the "${MARKER}" bullet, not the Writers bullet`);
});

const DEBT_AUDIT = "references/debt-audit.md";
const LEGACY_BLOCK = "is a block too";
const CITES_ITEM_MODEL = /references\/doc-types\.md`? The item model/;

const LEAD_LINE = /`From <[^`]*:`/;
const BLOCKQUOTE = "as a `>` blockquote";

test("every shipped sentence that sets a Notes entry's From lead line says the quote is a blockquote", () => {
  const model = flat(headingSection(read(DOC_TYPES), DOC_TYPES, "## The item model"));
  assert.ok(
    model.includes(`then the quote ${BLOCKQUOTE}`),
    `${ITEM_MODEL} no longer sets the blockquote`,
  );
  const loose = SHIPPED_MARKDOWN.filter((f) => f !== DOC_TYPES).flatMap((file) =>
    sentences(read(file))
      .map(flat)
      .filter((s) => LEAD_LINE.test(s) && !s.includes(BLOCKQUOTE))
      .map((s) => `${file}: ${s.slice(0, 120)}`),
  );
  assert.deepEqual(loose, [], `say the quote is ${BLOCKQUOTE}, as ${ITEM_MODEL} sets`);
});

test("a Notes quote with an older lead line is a block, defined only in The item model", () => {
  const model = flat(headingSection(read(DOC_TYPES), DOC_TYPES, "## The item model"));
  assert.ok(
    model.includes(LEGACY_BLOCK),
    `${ITEM_MODEL} no longer counts an older quote as a block`,
  );
  const restating = SHIPPED_MARKDOWN.filter(
    (f) => f !== DOC_TYPES && flat(read(f)).includes(LEGACY_BLOCK),
  );
  assert.deepEqual(restating, [], `cite references/doc-types.md ${ITEM_MODEL} instead`);
});

test("/debt's Backlog items reading cites The item model's block", () => {
  const backlog = labelledItems(
    headingSection(read(DEBT_AUDIT), DEBT_AUDIT, "## 1. Reconcile the sources into one view"),
  ).find((item) => item.label === "Backlog items");
  assert.ok(backlog, `${DEBT_AUDIT} lost its Backlog items bullet`);
  assert.match(flat(backlog.body), CITES_ITEM_MODEL, `${DEBT_AUDIT} Backlog items`);
});

test("the flush's read of the ruled-backlog marker cites The item model's block", () => {
  const flushRead = section(
    lifecycleBullets().get(MARKER) ?? "",
    DOC_TYPES,
    "How the flush reads it",
    "The flush's reply",
  );
  assert.match(
    flushRead,
    /The item model/,
    `doc-types' ${MARKER} flush read no longer cites ${ITEM_MODEL} for the block it skips`,
  );
});

const ALREADY = "Already recorded";
const CITES_ALREADY = new RegExp(
  `"${ALREADY}" bullet of \`references/doc-types\\.md\` Lifecycle rules`,
);
const ALREADY_SITES: { file: string; snippet: string }[] = [
  { file: "references/leftover-check.md", snippet: "Skip anything already" },
  { file: "skills/finishing/SKILL.md", snippet: "a check an open item already holds" },
  { file: "commands/retro.md", snippet: "already recorded in" },
  { file: "references/doc-types.md", snippet: "It finds every item that already holds the task" },
];

test("every writer that skips an already-recorded line cites the Already recorded rule", () => {
  assert.ok(
    lifecycleBullets().has(ALREADY),
    `doc-types' Lifecycle rules have no ${ALREADY} bullet`,
  );
  const uncited = ALREADY_SITES.flatMap(({ file, snippet }) => {
    const found = sentences(read(file)).filter((s) => s.includes(snippet));
    assert.ok(found.length > 0, `${file} no longer has a sentence holding "${snippet}"`);
    return found
      .filter((s) => !CITES_ALREADY.test(flat(s)))
      .map((s) => `${file}: ${s.slice(0, 100)}`);
  });
  assert.deepEqual(
    uncited,
    [],
    `cite the "${ALREADY}" bullet of \`references/doc-types.md\` **Lifecycle rules**`,
  );
});

const ALREADY_EXCEPTS =
  /the Follow-ups flush \(Follow-ups flush, above\) and `\/sync`'s legacy migration \(Writers, below\) excepted/;

test("the Already recorded rule excepts the flush and /sync's legacy migration, and neither names it", () => {
  const bullets = lifecycleBullets();
  assert.match(
    bullets.get(ALREADY) ?? "",
    ALREADY_EXCEPTS,
    `the ${ALREADY} bullet no longer excepts both`,
  );
  assert.ok(
    !(bullets.get("Follow-ups flush") ?? "").includes(ALREADY),
    `the Follow-ups flush names ${ALREADY} though the bullet excepts it`,
  );
  assert.ok(
    !legacyMigration().includes(ALREADY),
    `${SYNC_MIGRATION} Phase 3 names ${ALREADY} though the bullet excepts it`,
  );
});

const LEFTOVER_CHECK = "references/leftover-check.md";
const RUNS_CHECK = /\brun the leftover check \(references\/leftover-check\.md\)/i;
const STAGES = ["built", "in progress"];
const stageCited = (text: string, stage: string): boolean => text.includes(`\`${stage}\``);

test("every caller of the leftover check sets a stage the check defines", () => {
  const stageBullet =
    labelledItems(headingSection(read(LEFTOVER_CHECK), LEFTOVER_CHECK, "## Inputs")).find(
      (item) => item.label === "Stage",
    )?.body ?? "";
  const undefinedStages = STAGES.filter((st) => !stageCited(stageBullet, st));
  assert.deepEqual(undefinedStages, [], `${LEFTOVER_CHECK} Inputs no longer defines these stages`);
  const calls = SHIPPED_MARKDOWN.filter((f) => f !== LEFTOVER_CHECK).flatMap((file) =>
    sentences(read(file))
      .map((s) => s.replace(/\s+/g, " "))
      .filter((s) => RUNS_CHECK.test(s.replaceAll("\u0060", "")))
      .map((s) => ({ file, s })),
  );
  assert.ok(calls.length >= 3, "the scan no longer finds finishing's and /leftovers' calls");
  const unset = calls
    .filter(({ s }) => !STAGES.some((st) => s.includes(`at stage \`${st}\``)))
    .map(({ file, s }) => `${file}: ${s.slice(0, 100)}`);
  assert.deepEqual(unset, [], "a call to the leftover check sets no stage the check defines");
});
