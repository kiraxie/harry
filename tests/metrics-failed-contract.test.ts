import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  exitLine,
  FACTS_LISTS,
  TOOL_COUNTS,
  TOOL_STATES,
  TOOLS_LABEL,
} from "../src/commands/metrics.ts";
import { readProse } from "./citations.ts";
import { section } from "./section.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const read = (rel: string): string => readFileSync(path.join(repoRoot, rel), "utf-8");

const EXECUTING = path.join("skills", "executing", "SKILL.md");
const DOC_TYPES = path.join("references", "doc-types.md");

const spans = (rel: string, text: string, opening: string): string[] => [
  ...new Set(
    readProse(rel, text)
      .flatMap((block) => block.code.map((span) => span.value))
      .filter((value) => value.startsWith(opening)),
  ),
];

test("each metrics failed line step 2 writes is one Resuming reads", () => {
  const executing = read(EXECUTING);
  const written = spans(
    EXECUTING,
    section(executing, EXECUTING, "**Metrics** (Standard and Major)", "3. **Review.**"),
    "metrics failed at ",
  );
  const read_ = spans(
    EXECUTING,
    section(executing, EXECUTING, "**Resuming**", "## Steps"),
    "metrics failed … ",
  ).map((span) => span.slice("metrics failed … ".length));
  assert.ok(written.length > 0, "step 2 writes no `metrics failed at` line");
  for (const marker of read_) {
    const forms = written.filter((form) => form.includes(marker));
    assert.equal(forms.length, 1, `Resuming reads "${marker}", which ${forms.length} forms hold`);
  }
  for (const form of written) {
    const markers = read_.filter((marker) => form.includes(marker));
    assert.equal(markers.length, 1, `step 2 writes \`${form}\`, which Resuming does not read once`);
  }
});

const codeSpans = (rel: string, text: string): string[] =>
  readProse(rel, text).flatMap((block) => block.code.map((span) => span.value));

const labels = (rel: string, text: string): string[] =>
  codeSpans(rel, text).filter((value) => /^[A-Za-z][A-Za-z ]*:$/.test(value));

test("each facts-file list the rubric's hits name is one metrics writes", () => {
  const rubricPath = path.join("references", "review-rubric.md");
  const bullet = section(
    read(rubricPath),
    rubricPath,
    "- **Metrics facts are answered line by line.**",
    "- **A review beside a metrics run reads only.**",
  );
  const lists = new Set(labels(rubricPath, bullet));
  assert.ok(lists.has(FACTS_LISTS.notMeasured), "the rubric does not name the not-measured list");
  const written: string[] = Object.values(FACTS_LISTS);
  for (const list of lists)
    assert.ok(
      written.includes(list),
      `\`${list}\` is named in the prose but metrics writes no such list`,
    );
});

const metricsAtSentence = (): string =>
  section(read(EXECUTING), EXECUTING, "Once a run has ended with exit 0", "3. **Review.**");

test("the line step 2 copies the tools from is the one metrics writes", () => {
  assert.deepEqual([...new Set(labels(EXECUTING, metricsAtSentence()))], [TOOLS_LABEL]);
});

test("recorded-evidence's metrics row has the form step 2 writes", () => {
  const evidence = path.join("references", "recorded-evidence.md");
  const written = spans(EXECUTING, metricsAtSentence(), "metrics at ");
  assert.equal(written.length, 1, "step 2 writes one `metrics at` form");
  assert.deepEqual(spans(evidence, read(evidence), "metrics at "), written);
});

const RESUMING = (): string => section(read(EXECUTING), EXECUTING, "**Resuming**", "## Steps");

test("each Exit line Resuming reads is one the facts file ends with", () => {
  const read_ = readProse(EXECUTING, RESUMING())
    .flatMap((block) => block.code.map((span) => span.value))
    .filter((value) => /^exit\b/i.test(value));
  assert.deepEqual(
    [...new Set(read_)].sort(),
    [exitLine(0), exitLine(1)],
    "Resuming must name each Exit line `src/commands/metrics.ts` writes, and none else",
  );
});

test("each table row about a facts file names an Exit line the facts file ends with", () => {
  const rows = RESUMING()
    .split("\n")
    .filter((line) => /^\s*\|\s*the facts file/.test(line));
  assert.ok(rows.length > 0, "Resuming's table has no row about a facts file");
  for (const row of rows)
    assert.ok(
      row.includes(`\`${exitLine(0)}\``) || row.includes(`\`${exitLine(1)}\``),
      `the row names no Exit line: ${row.slice(0, 80)}`,
    );
});

const metricsHelp = (): string =>
  execFileSync(
    process.execPath,
    [path.join(repoRoot, "src", "companion.ts"), "metrics", "--help"],
    { encoding: "utf8" },
  );

test("`companion metrics --help` names the Exit line the facts file ends with", () => {
  const help = metricsHelp();
  const form = exitLine(0).replace(/0$/, "<code>");
  assert.ok(
    help.includes(`last line is \`${form}\``),
    `--help does not say the facts file's last line is \`${form}\``,
  );
});

const toolsEntry = (): string =>
  section(metricsHelp(), "--help", `\`${TOOLS_LABEL}\` line`, "Its last line");

test("`companion metrics --help` names each state the Tools line can hold, and none else", () => {
  const states = section(toolsEntry(), "--help", `\`${TOOLS_LABEL}\``, "    dryer ");
  assert.deepEqual(
    [...new Set(codeSpans("--help", states))].sort(),
    ["Base:", TOOLS_LABEL, ...Object.values(TOOL_STATES)].sort(),
  );
});

test("`companion metrics --help` names each tool's counts as metrics writes them, in order", () => {
  const entry = toolsEntry();
  const tools = Object.keys(TOOL_COUNTS) as (keyof typeof TOOL_COUNTS)[];
  for (const [i, tool] of tools.entries()) {
    const next = tools[i + 1];
    const own = section(entry, "--help", `    ${tool} `, next && `    ${next} `);
    assert.deepEqual(codeSpans("--help", own), [...TOOL_COUNTS[tool]], `${tool}'s counts`);
  }
});

const SENTENCE_END = /[.?!]\s/g;

const sentences = (prose: string): [number, number][] => {
  const ends = [...prose.matchAll(SENTENCE_END)].map((m) => m.index + 1);
  return [0, ...ends].map((from, i) => [from, ends[i] ?? prose.length]);
};

const appendedForms = (rel: string, text: string): string[] => [
  ...new Set(
    readProse(rel, text)
      .filter((block) => !block.fenced)
      .flatMap((block) =>
        sentences(block.prose).flatMap(([from, to]) => {
          const verb = /\bappend(?:s|ed)?\b/i.exec(block.prose.slice(from, to));
          if (!verb) return [];
          const spans = block.code.filter((s) => s.from >= from + verb.index && s.to <= to);
          return spans
            .filter((s, i) => {
              const next = spans[i + 1];
              const toProgress =
                next?.value === "## Progress" && block.prose.slice(s.to, next.from).trim() === "to";
              return s.value !== "## Progress" && (s.value.includes(" at <sha7>") || toProgress);
            })
            .map((s) => s.value);
        }),
      ),
  ),
];

const stepForms = (): string[] => {
  const executing = read(EXECUTING);
  return appendedForms(
    EXECUTING,
    section(executing, EXECUTING, "2. **Verify**", "4. **One fix wave.**"),
  );
};

test("every line steps 2–3 append to Progress names the head it was written at", () => {
  const forms = stepForms();
  assert.ok(forms.length > 0, "steps 2–3 append no line to `## Progress`");
  for (const form of forms)
    assert.ok(
      form.includes(" at <sha7>"),
      `\`${form}\` has no \` at <sha7>\`, so HEAD's filter drops it`,
    );
});

const headOf = (form: string): string => /^(.*?) at <sha7>/.exec(form)?.[1] ?? form;

const names = (named: string[], head: string): boolean =>
  named.some(
    (span) =>
      span === head ||
      span === `${head} at` ||
      span.startsWith(`${head} at `) ||
      span.startsWith(`${head} …`),
  );

test("every line steps 2–3 append to Progress is named by Resuming and doc-types", () => {
  const executing = read(EXECUTING);
  const heads = [...new Set(stepForms().map(headOf))];
  assert.ok(heads.length > 0, "steps 2–3 append no line to `## Progress`");
  const readers: [string, string[]][] = [
    ["Resuming", codeSpans(EXECUTING, section(executing, EXECUTING, "**Resuming**", "## Steps"))],
    [
      "doc-types' read-back sentence",
      codeSpans(
        DOC_TYPES,
        section(read(DOC_TYPES), DOC_TYPES, "lines that rules read back:", "is a log line only"),
      ),
    ],
  ];
  for (const [reader, named] of readers)
    for (const head of heads)
      assert.ok(names(named, head), `${reader} does not name \`${head}\`, a line steps 2–3 append`);
});
