import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { section } from "./section.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const read = (rel: string): string => readFileSync(path.join(repoRoot, rel), "utf-8");

test("the hunter contract names short_term once, between remediation and severity", () => {
  const rel = "references/audit/DEEP-DIVE.md";
  const between = section(read(rel), rel, "- remediation:", "- severity:");
  assert.equal(between.match(/^- short_term \(/gm)?.length, 1, between);
});

test("Round 6 prints the short-term fix", () => {
  const rel = "references/audit/VALIDATION-AND-REPORTING.md";
  const entry = section(read(rel), rel, "- **Each finding**", "\n");
  assert.ok(entry.includes("`short_term`"), entry);
});
