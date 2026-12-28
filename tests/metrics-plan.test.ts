import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileCost } from "../src/lib/metrics/mutator.ts";
import {
  collisionRepo,
  fakeBin,
  fiveSiteRepo,
  installStub,
  lastLine,
  makeRepo,
  mutatorHome,
  PKG,
  runMetrics,
  runPlan,
  status,
  tempDir,
  toolSection,
  writeExecutable,
} from "./metrics-harness.ts";

test("a scan that prints a handed file's header twice fails --plan, naming it", () => {
  const repo = collisionRepo();
  const home = tempDir("harry-metrics-home-");
  installStub(
    home,
    "mutator",
    `const a = "Scan: 1 mutation sites in src/a.ts\\n  src/a.ts:5 1 -> 0  [defn/fn]\\n";
process.stdout.write(a + a + "Scan: 0 mutation sites in src/b.ts\\n");`,
  );

  const plan = runPlan(repo, home, fakeBin(), ["--mutate", "src/a.ts"]);

  assert.notEqual(plan.status, 0, plan.stdout);
  assert.match(
    plan.stderr,
    /mutator --scan printed more than one header for src\/a\.ts/,
    plan.stderr,
  );
});

test("--plan names the per-test runs Estimate: leaves out only where the check builds a per-test map", () => {
  const map = /one run alone of each test file/;
  const node = runPlan(collisionRepo(), mutatorHome(), fakeBin(), ["--mutate", "src/a.ts"]);
  const covered = runPlan(collisionRepo(), mutatorHome(), fakeBin(), [
    "--mutate",
    "src/a.ts",
    "--coverage-command",
    "npm test",
  ]);
  const python = runPlan(
    makeRepo(
      { "pyproject.toml": "[project]\nname = 'p'\n" },
      { "src/b.py": "B = 1 > 0  # // mut > >= survived\n" },
    ),
    mutatorHome(),
    fakeBin(),
    ["--mutate", "src/b.py"],
  );

  for (const res of [node, covered, python]) assert.equal(res.status, 0, res.stderr);
  assert.match(node.stdout, map, node.stdout);
  assert.doesNotMatch(covered.stdout, map, covered.stdout);
  assert.doesNotMatch(python.stdout, map, python.stdout);
});

test("fileCost takes mutator's workers per file, the fewest of sites, cores and --max-workers, and rounds up", () => {
  const rows: [number, number | null, number, { workers: number; rounds: number }][] = [
    [1, null, 8, { workers: 1, rounds: 1 }],
    [2, null, 8, { workers: 2, rounds: 1 }],
    [5, 1, 8, { workers: 1, rounds: 5 }],
    [5, 2, 8, { workers: 2, rounds: 3 }],
    [17, null, 8, { workers: 8, rounds: 3 }],
    [17, 13, 8, { workers: 8, rounds: 3 }],
    [5, null, 0, { workers: 1, rounds: 5 }],
  ];
  for (const [count, maxWorkers, cores, want] of rows) {
    assert.deepEqual(fileCost(count, maxWorkers, cores), want, `${count}, ${maxWorkers}, ${cores}`);
  }
});

test("--plan --max-workers sets the workers and rounds it prints", () => {
  const repo = fiveSiteRepo();
  const home = mutatorHome();
  const mutate = ["--mutate", "src/a.ts"];

  const one = runPlan(repo, home, fakeBin(), [...mutate, "--max-workers", "1"]);
  const four = runPlan(repo, home, fakeBin(), [...mutate, "--max-workers", "4"]);

  assert.equal(one.status, 0, one.stderr);
  assert.equal(four.status, 0, four.stderr);
  assert.match(one.stdout, /^- src\/a\.ts: 5 on changed lines, 1 worker, 5 rounds, 3 check runs/m);
  assert.match(
    four.stdout,
    /^- src\/a\.ts: 5 on changed lines, 3 workers, 2 rounds, 3 check runs/m,
  );
});

/** A repo with `files` changed on `feat` and a `.venv` python whose every import succeeds. */
function repoWithPython(base: Record<string, string>, change: Record<string, string>): string {
  const repo = makeRepo(base, change);
  writeFileSync(path.join(repo, ".git/info/exclude"), ".venv/\n");
  writeExecutable(path.join(repo, ".venv/bin/python"), "#!/bin/sh\nexit 0\n");
  return repo;
}

test("--plan ends with one coverage run per group and one baseline for the named file, two groups at one dir included", () => {
  const repo = repoWithPython(
    { "package.json": PKG, "pyproject.toml": "[project]\nname = 'p'\n" },
    {
      "src/a.ts": "export const a = 1; // mut 1 0 killed\nexport const b = 2; // mut 2 0 killed\n",
      "src/p.py": "A = 1  # // mut 1 0 killed\n",
    },
  );
  const home = mutatorHome();
  const before = status(repo);

  const res = runPlan(repo, home, fakeBin(), ["--mutate", "src/a.ts", "--max-workers", "1"]);

  assert.equal(res.status, 0, res.stderr);
  assert.equal(
    lastLine(res.stdout),
    "Estimate: 2 coverage runs + 1 baseline + 5 test-command rounds (2 for mutants, 3 for overlay checks)",
    res.stdout,
  );
  assert.equal(status(repo), before);
});

test("--plan counts no coverage run for a skipped coverage plan unless --coverage-command replaces it", () => {
  const repo = makeRepo(
    { "package.json": JSON.stringify({ scripts: { test: "vitest" } }) },
    { "src/a.ts": "export const a = 1; // mut 1 0 killed\n" },
  );
  const home = mutatorHome();

  const own = runPlan(repo, home, fakeBin(), ["--mutate", "src/a.ts"]);
  const replaced = runPlan(repo, home, fakeBin(), [
    "--mutate",
    "src/a.ts",
    "--coverage-command",
    "true",
  ]);

  assert.equal(own.status, 0, own.stderr);
  assert.equal(
    lastLine(own.stdout),
    "Estimate: 0 coverage runs + 1 baseline + 4 test-command rounds (1 for mutants, 3 for overlay checks)",
    own.stdout,
  );
  assert.equal(replaced.status, 0, replaced.stderr);
  assert.equal(
    lastLine(replaced.stdout),
    "Estimate: 1 coverage run + 1 baseline + 4 test-command rounds (1 for mutants, 3 for overlay checks)",
    replaced.stdout,
  );
});

test("--plan with no changed source file estimates none, naming why", () => {
  const repo = makeRepo({}, { "README.md": "y\n" });
  const home = mutatorHome();

  const res = runPlan(repo, home, fakeBin());

  assert.equal(res.status, 0, res.stderr);
  assert.equal(lastLine(res.stdout), "Estimate: none (no changed source files)", res.stdout);
});

test("--plan exits non-zero when a scan's listed sites disagree with its own count", () => {
  const repo = collisionRepo();
  const home = tempDir("harry-metrics-home-");
  installStub(
    home,
    "mutator",
    'process.stdout.write("Scan: 3 mutation sites in src/a.ts\\n  src/a.ts:5 1 -> 0  [defn/fn]\\n");',
  );

  const res = runPlan(repo, home, fakeBin(), ["--mutate", "src/a.ts"]);

  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /lists 1 sites in src\/a\.ts but counts 3/, res.stderr);
});

test("--plan counts no baseline, round or check run for a file whose changed lines hold no site", () => {
  const repo = makeRepo(
    {
      "package.json": PKG,
      "src/c.ts": "export const a = 1;\nexport const b = 1; // mut 1 0 killed\n",
    },
    { "src/c.ts": "export const a = 2;\nexport const b = 1; // mut 1 0 killed\n" },
  );

  const res = runPlan(repo, mutatorHome(), fakeBin(), ["--mutate", "src/c.ts"]);

  assert.equal(res.status, 0, res.stderr);
  assert.match(
    res.stdout,
    /^- src\/c\.ts: 0 on changed lines, 0 workers, 0 rounds, 0 check runs$/m,
    res.stdout,
  );
  assert.equal(
    lastLine(res.stdout),
    "Estimate: 1 coverage run + 0 baselines + 0 test-command rounds (0 for mutants, 0 for overlay checks)",
  );
});

/** Lists 14 sites for `src/a.ts`, more stdout than a 12-line tail holds, then skips `src/b.ts` on stderr. */
const SCAN_SKIPS_B = `const site = "  src/a.ts:5 1 -> 0  [defn/fn]\\n";
process.stdout.write("Scan: 14 mutation sites in src/a.ts\\n" + site.repeat(14));
process.stderr.write("Skipping test file src/b.ts\\n");`;

test("a scan that prints no header for the file fails --plan and the mutator section, naming it", () => {
  const repo = collisionRepo();
  const home = tempDir("harry-metrics-home-");
  installStub(home, "mutator", SCAN_SKIPS_B);

  const plan = runPlan(repo, home, fakeBin(), ["--mutate", "src/b.ts"]);
  const run = runMetrics(repo, home, { mutate: "src/b.ts", binDir: fakeBin() });

  assert.notEqual(plan.status, 0, plan.stdout);
  assert.match(plan.stderr, /mutator --scan printed no header for src\/b\.ts/, plan.stderr);
  assert.match(plan.stderr, /Skipping test file src\/b\.ts/, plan.stderr);
  assert.equal(run.status, 0, run.stderr);
  assert.match(
    toolSection(run.facts, "mutator"),
    /failed: .*mutator --scan printed no header for src\/b\.ts/s,
    run.facts,
  );
});
