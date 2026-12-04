import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readProse } from "./citations.ts";
import { section } from "./section.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const read = (rel: string): string => readFileSync(path.join(repoRoot, rel), "utf-8");

const EXECUTING = path.join("skills", "executing", "SKILL.md");
const RECAP = path.join("commands", "recap.md");
const RESULT_LINE = /^review (clean|adjudicated)/;

const codeSpans = (rel: string, text: string): string[] => [
  ...new Set(readProse(rel, text).flatMap((block) => block.code.map((span) => span.value))),
];

const fixWave = (): string[] =>
  codeSpans(
    EXECUTING,
    section(read(EXECUTING), EXECUTING, "4. **One fix wave.**", "## Follow-ups discovered"),
  );

const whereItStands = (): string[] =>
  codeSpans(RECAP, section(read(RECAP), RECAP, "2. **Where it stands**", "3. **Waiting on you**"));

test("recap's stage rule names exactly the review result lines One fix wave appends", () => {
  const written = fixWave()
    .filter((span) => RESULT_LINE.test(span))
    .sort();
  const named = whereItStands()
    .filter((span) => RESULT_LINE.test(span))
    .sort();
  assert.ok(written.length > 0, "One fix wave appends no review result line");
  assert.deepEqual(named, written, "recap reads a different set of review result lines");
});

test("recap's fix check marker opens the fix check line One fix wave appends", () => {
  const marker = whereItStands().filter((span) => span.startsWith("fix check"));
  assert.deepEqual(marker, ["fix check at"], "recap no longer names one `fix check at` marker");
  assert.ok(
    fixWave().some((span) => span.startsWith(`${marker[0]} `)),
    "One fix wave appends no line that opens with `fix check at `",
  );
});
