import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OWNER = "src/lib/metrics/groups.ts";

const sources = (dir: string): string[] =>
  readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sources(path.posix.join(dir, e.name))
      : /\.(ts|mts)$/.test(e.name)
        ? [path.posix.join(dir, e.name)]
        : [],
  );

const GROUP_PATH = [/path\.posix\.(join|relative)\(\s*[\w.]+\.dir\b/, /`\$\{[\w.]+\.dir\}\//];

test("only groups.ts turns a group-relative path into a repo path or back", () => {
  const found = sources("src")
    .filter((f) => f !== OWNER)
    .flatMap((f) =>
      readFileSync(path.join(ROOT, f), "utf8")
        .split("\n")
        .flatMap((line, i) =>
          GROUP_PATH.some((re) => re.test(line)) ? [`${f}:${i + 1}: ${line.trim()}`] : [],
        ),
    );
  assert.deepEqual(found, [], "use repoPath or groupPath from groups.ts");
  const owner = readFileSync(path.join(ROOT, OWNER), "utf8");
  assert.ok(
    GROUP_PATH.every((re) => owner.split("\n").some((l) => re.test(l))),
    "the scan's patterns still match groups.ts's own rule",
  );
});

test("no localeCompare and no comparator-less sort in the metrics modules", () => {
  for (const file of [...sources("src/lib/metrics"), "src/commands/metrics.ts"]) {
    const text = readFileSync(path.join(ROOT, file), "utf8");
    assert.doesNotMatch(text, /localeCompare\(/, file);
    assert.doesNotMatch(text, /\.sort\(\)/, file);
  }
});
