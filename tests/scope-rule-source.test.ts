import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { SHIPPED_MARKDOWN } from "./prose-dirs.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const read = (rel: string): string => readFileSync(path.join(repoRoot, rel), "utf-8");
const flat = (text: string): string => text.replace(/\s+/g, " ").replace(/\*\*/g, "");

const HOME = "references/review-rubric.md";
const CITE =
  '"Scope grows only on the user\'s say" bullet of `references/review-rubric.md` Engineering judgment';
const RULERS = ["commands/triage.md", "references/fix-check.md"];
const RULE_PHRASES = ["a caller that does not exist", "always real"];

test("the files that rule on findings cite the real-or-not scope rule", () => {
  const uncited = RULERS.filter((f) => !flat(read(f)).includes(CITE));
  assert.deepEqual(uncited, [], `these files no longer cite ${CITE}`);
});

test("only the rubric states the real-or-not scope rule", () => {
  for (const phrase of RULE_PHRASES) {
    assert.ok(flat(read(HOME)).includes(phrase), `${HOME} no longer states "${phrase}"`);
  }
  const restating = SHIPPED_MARKDOWN.filter(
    (f) => f !== HOME && RULE_PHRASES.some((phrase) => flat(read(f)).includes(phrase)),
  );
  assert.deepEqual(restating, [], `state the real-or-not rule only in ${HOME}`);
});
