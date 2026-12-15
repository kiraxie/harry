import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { run as initRun } from "../scripts/lib/init-ignore.mjs";
import { toolClone, venvPython } from "../scripts/lib/tools.mjs";
import { isolate, outerLocation } from "./isolate.ts";
import {
  fakeBin,
  installCrapper,
  installStub,
  lastLine,
  MUTATOR_FROM_MARKERS,
  makeRepo,
  mutatorHome,
  PKG,
  runMetrics,
  runPlan,
  status,
  tempDir,
  toolSection,
  write,
  writeExecutable,
} from "./metrics-harness.ts";

const OVERLAY_SCRIPT = path.resolve(import.meta.dirname, "../src/lib/metrics/overlay-check.py");

const restore = isolate(outerLocation());
const REAL_MUTATOR_PYTHON = venvPython(toolClone("mutator"));
restore();

const NO_REAL_MUTATOR = existsSync(REAL_MUTATOR_PYTHON) ? false : "mutator is not installed";

/** Run dirs left under a group's target/mutation-workers. */
function runDirs(root: string): string[] {
  const dir = path.join(root, "target/mutation-workers");
  return existsSync(dir) ? readdirSync(dir).filter((d) => d.startsWith("run-")) : [];
}

test("the real overlay check reads a worker baseline, a canary, and an unseen file even behind a static step, leaving no run dir", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const root = tempDir("harry-overlay-");
  write(root, "package.json", "{}\n");
  write(root, "src/a.js", "module.exports = 1;\n");
  write(root, "dist/x.txt", "built\n");
  const check = (command: string) => {
    const res = spawnSync(REAL_MUTATOR_PYTHON, [OVERLAY_SCRIPT, root, "src/a.js", command], {
      cwd: os.tmpdir(),
      encoding: "utf8",
    });
    assert.equal(res.status, 0, res.stderr);
    return JSON.parse(res.stdout) as { baseline: string; canary: string; tail: string };
  };

  const seen = check("node src/a.js");
  const unseen = check("cat src/a.js > /dev/null");
  // A static step parses the worker copy; the canary must pass it, so only loading the file counts.
  const parsedOnly = check("node --check src/a.js && cat src/a.js > /dev/null");
  // dist/ is never linked into a worker, so this passes in the root and fails there.
  const workerOnly = check("test -f dist/x.txt || { echo 'no dist/x.txt in the worker'; exit 1; }");

  assert.deepEqual([seen.baseline, seen.canary], ["pass", "fail"]);
  assert.match(seen.tail, /harry-overlay-canary/);
  assert.deepEqual([unseen.baseline, unseen.canary], ["pass", "pass"]);
  assert.deepEqual([parsedOnly.baseline, parsedOnly.canary], ["pass", "pass"]);
  assert.deepEqual([workerOnly.baseline, workerOnly.canary], ["fail", "fail"]);
  assert.match(workerOnly.tail, /no dist\/x\.txt in the worker/);
  assert.deepEqual(runDirs(root), []);
  assert.equal(readFileSync(path.join(root, "src/a.js"), "utf8"), "module.exports = 1;\n");
});

test("in mutator's worker a CLI test over the harness loads the worker's src, not the checkout's", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const repoRoot = path.resolve(import.meta.dirname, "..");
  const fixture = tempDir("harry-overlay-harness-");
  for (const dir of ["src", "scripts/lib"]) {
    cpSync(path.join(repoRoot, dir), path.join(fixture, dir), {
      recursive: true,
      dereference: true,
    });
  }
  for (const file of [
    "package.json",
    "tests/metrics-harness.ts",
    "tests/section.ts",
    "tests/lines.ts",
    "tests/metrics-plan.test.ts",
  ]) {
    write(fixture, file, readFileSync(path.join(repoRoot, file), "utf8"));
  }
  const command = `"${process.execPath}" --preserve-symlinks-main --test --test-name-pattern="plan --max-workers sets the workers" tests/metrics-plan.test.ts`;

  // Under an inherited NODE_TEST_CONTEXT the nested runner skips every file and exits 0.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;

  const res = spawnSync(
    REAL_MUTATOR_PYTHON,
    [OVERLAY_SCRIPT, fixture, "src/commands/metrics.ts", command],
    { cwd: os.tmpdir(), encoding: "utf8", env },
  );

  assert.equal(res.status, 0, res.stderr);
  const answer = JSON.parse(res.stdout) as { baseline: string; canary: string; tail: string };
  assert.deepEqual([answer.baseline, answer.canary], ["pass", "fail"], answer.tail);
});

const HOST_GO = spawnSync("sh", ["-c", "command -v go"], { encoding: "utf8" }).stdout.trim();

/** PEP 8 E305, as flake8 and black hold it: a top-level line after an indented one needs two blank lines. */
const E305 = `import re, sys
text = open(sys.argv[1]).read()
sys.exit(1 if re.findall(r"\\n[ \\t]+\\S[^\\n]*\\n\\n?[^\\s]", text) else 0)
`;

/**
 * Per CANARIES row the real helper can run here: a fixture whose file ends in a
 * top-level definition, a command that loads it (the canary must fail it, naming
 * the marker), and one that only checks it statically (the canary must pass it).
 */
const CANARY_ROWS: {
  language: string;
  skip: string | false;
  files: Record<string, string>;
  file: string;
  loads: string;
  checksOnly: string;
}[] = [
  {
    language: "python",
    skip: NO_REAL_MUTATOR,
    files: { "pkg/b.py": "def f():\n    return 1\n", "e305.py": E305 },
    file: "pkg/b.py",
    loads: `"${REAL_MUTATOR_PYTHON}" -c "import sys; sys.path.insert(0, 'pkg'); import b"`,
    checksOnly: `"${REAL_MUTATOR_PYTHON}" -m py_compile pkg/b.py && "${REAL_MUTATOR_PYTHON}" e305.py pkg/b.py`,
  },
  {
    language: "go",
    skip: NO_REAL_MUTATOR || (HOST_GO === "" ? "no go on PATH" : false),
    files: {
      "go.mod": "module m\n\ngo 1.21\n",
      "pkg/b.go": "package pkg\n\nfunc F() int { return 1 }\n",
      "pkg/b_test.go":
        'package pkg\n\nimport "testing"\n\nfunc TestF(t *testing.T) {\n\tif F() != 1 {\n\t\tt.Fatal("F")\n\t}\n}\n',
    },
    file: "pkg/b.go",
    loads: "go test ./...",
    checksOnly: 'go vet ./... && test -z "$(gofmt -l .)"',
  },
];

for (const row of CANARY_ROWS) {
  test(`the ${row.language} canary fails a run that loads the file and passes a static check of it`, {
    skip: row.skip,
  }, () => {
    const root = tempDir("harry-overlay-row-");
    for (const [rel, text] of Object.entries(row.files)) write(root, rel, text);
    const check = (command: string) => {
      const res = spawnSync(REAL_MUTATOR_PYTHON, [OVERLAY_SCRIPT, root, row.file, command], {
        cwd: os.tmpdir(),
        encoding: "utf8",
      });
      assert.equal(res.status, 0, res.stderr);
      return JSON.parse(res.stdout) as { baseline: string; canary: string; tail: string };
    };

    const loaded = check(row.loads);
    const checked = check(row.checksOnly);

    assert.deepEqual([loaded.baseline, loaded.canary], ["pass", "fail"], loaded.tail);
    assert.match(loaded.tail, /harry-overlay-canary/);
    assert.deepEqual([checked.baseline, checked.canary], ["pass", "pass"], checked.tail);
    assert.deepEqual(runDirs(root), []);
  });
}

/** Runs `code` in mutator's venv python with the helper's globals loaded as `m` (runpy, so main() does not run). */
function withHelper(code: string, args: string[], input = "") {
  const prelude = "import json, runpy, sys\nm = runpy.run_path(sys.argv[1])\n";
  return spawnSync(REAL_MUTATOR_PYTHON, ["-c", prelude + code, OVERLAY_SCRIPT, ...args], {
    cwd: os.tmpdir(),
    encoding: "utf8",
    input,
  });
}

test("a language crapper names with no canary row fails the check, naming it, with no run and no target/", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const root = tempDir("harry-overlay-kt-");
  write(root, "src/a.kt", "fun a() = 1\n");

  const res = withHelper(
    'm["ensure_crapper"]().discover.EXTENSIONS[".kt"] = "kotlin"\nm["main"]([sys.argv[2], "src/a.kt", "true"])\n',
    [root],
  );

  assert.equal(res.status, 1, res.stdout);
  assert.match(res.stderr, /kotlin/);
  assert.match(res.stderr, /src\/a\.kt/);
  assert.equal(res.stdout, "");
  assert.ok(!existsSync(path.join(root, "target")), "target/ is left");
});

test("every language the installed crapper names has a canary row or is a named syntax-canary language", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const res = withHelper(
    'print(json.dumps({"syntax": sorted(m["SYNTAX_LANGUAGES"]), "known": sorted(set(m["CANARIES"]) | m["SYNTAX_LANGUAGES"]), "crapper": sorted(set(m["ensure_crapper"]().discover.EXTENSIONS.values()))}))\n',
    [],
  );

  assert.equal(res.status, 0, res.stderr);
  const sets = JSON.parse(res.stdout) as { syntax: string[]; known: string[]; crapper: string[] };
  assert.deepEqual(sets.syntax, ["java", "rust"]);
  assert.deepEqual(sets.known, sets.crapper);
});

function failingFiles(output: string, where: string, root = where): string[] {
  const res = withHelper(
    'print(json.dumps(m["failing_test_files"](sys.stdin.read(), m["Path"](sys.argv[2]), m["Path"](sys.argv[3]))))\n',
    [where, root],
    output,
  );
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
}

const RUNNER_OUTPUT: { runner: string; output: string; files: string[] }[] = [
  {
    runner: "vitest 5.0.1",
    output: `
 ❯ tests/load.test.ts (0 test)
 ❯ tests/spawn.test.ts (1 test | 1 failed) 131ms

⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  tests/load.test.ts [ tests/load.test.ts ]
Error: canary
 ❯ src/a.ts:2:7

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  tests/spawn.test.ts > cli > spawns a
AssertionError: expected 1 to be +0 // Object.is equality

 ❯ tests/spawn.test.ts:2:97

 Test Files  2 failed | 1 passed (3)
`,
    files: ["tests/load.test.ts", "tests/spawn.test.ts"],
  },
  {
    runner: "vitest 5.0.1 with a named project",
    output: ` FAIL  |unit| tests/load.test.ts [ tests/load.test.ts ]
 FAIL  |unit| tests/spawn.test.ts > cli > spawns a
`,
    files: ["tests/load.test.ts", "tests/spawn.test.ts"],
  },
  {
    runner: "pytest 9.2.0",
    output: `tests/test_spawn.py:2: AssertionError
=========================== short test summary info ============================
FAILED tests/test_spawn.py::test_s - AssertionError: assert 1 == 0
ERROR tests/test_load.py - RuntimeError: canary
1 failed, 1 passed, 1 error in 0.22s
`,
    files: ["tests/test_load.py", "tests/test_spawn.py"],
  },
  {
    runner: "pytest 9.2.0 under xdist in colour",
    output: `\x1b[36m\x1b[1m=========================== short test summary info ============================\x1b[0m
\x1b[31mFAILED\x1b[0m tests/test_spawn.py::\x1b[1mtest_s\x1b[0m - AssertionError: assert 1 == 0
\x1b[31mERROR\x1b[0m tests/test_load.py - RuntimeError: canary
\x1b[31mERROR\x1b[0m tests/test_load.py - RuntimeError: canary
`,
    files: ["tests/test_load.py", "tests/test_spawn.py"],
  },
];

for (const { runner, output, files } of RUNNER_OUTPUT) {
  test(`the failing test files are read from ${runner} output, each once and none that passed`, {
    skip: NO_REAL_MUTATOR,
  }, () => {
    const where = tempDir("harry-failing-");
    for (const rel of [...files, "tests/other.test.ts", "src/a.ts"]) write(where, rel, "");

    assert.deepEqual(failingFiles(output, where), files);
  });
}

for (const reporter of ["spec", "tap"]) {
  test(`the failing test files are read from node --test's ${reporter} output, each once and none that passed`, {
    skip: NO_REAL_MUTATOR,
  }, () => {
    const where = tempDir("harry-failing-node-");
    write(where, "t/load.test.mjs", 'throw new Error("canary");\n');
    write(
      where,
      "t/two.test.mjs",
      'import test from "node:test";\ntest("x", () => { throw new Error("x"); });\ntest("y", () => { throw new Error("y"); });\n',
    );
    write(where, "t/passes.test.mjs", 'import test from "node:test";\ntest("z", () => {});\n');
    const { NODE_TEST_CONTEXT: _, ...env } = process.env;
    const res = spawnSync(
      process.execPath,
      [
        "--test",
        `--test-reporter=${reporter}`,
        "t/load.test.mjs",
        "t/two.test.mjs",
        "t/passes.test.mjs",
      ],
      { cwd: where, encoding: "utf8", env },
    );
    assert.equal(res.status, 1, res.stdout);

    assert.deepEqual(failingFiles(res.stdout, where), ["t/load.test.mjs", "t/two.test.mjs"]);
    assert.equal(testsRun(res.stdout), 4);
  });
}

function testsRun(output: string): number | null {
  const res = withHelper('print(json.dumps(m["tests_run"](sys.stdin.read())))\n', [], output);
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
}

const TOTALS: { name: string; output: string; total: number | null }[] = [
  {
    name: "vitest",
    output:
      " Test Files  1 passed | 1 skipped (2)\n      Tests  5 passed | 1 skipped | 1 todo (7)\n   Start at  10:00:00\n",
    total: 7,
  },
  {
    name: "coloured vitest",
    output:
      "\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[32m5 passed\x1b[39m\x1b[22m\x1b[90m (5)\x1b[39m\n",
    total: 5,
  },
  {
    name: "pytest",
    output:
      "======== 6 passed, 1 skipped, 2 deselected, 1 xfailed, 1 xpassed, 3 warnings in 0.12s ========\n",
    total: 9,
  },
  { name: "pytest -q", output: "..F\n1 failed, 2 passed, 1 error in 0.22s\n", total: 4 },
  {
    name: "coloured pytest",
    output:
      "\x1b[32m===== \x1b[32m\x1b[1m9 passed\x1b[0m\x1b[32m in 0.31s\x1b[0m\x1b[32m =====\x1b[0m\n",
    total: 9,
  },
  { name: "pytest past a minute", output: "2 passed in 61.16s (0:01:01)\n", total: 2 },
  { name: "pytest with subtests", output: "2 passed, 3 subtests passed in 0.02s\n", total: 2 },
  {
    name: "two runners in one command",
    output: "# tests 9\n# pass 9\n2 passed in 0.02s\n",
    total: 11,
  },
  { name: "a runner that prints no total", output: "ok\n5 passed\n", total: null },
];

for (const { name, output, total } of TOTALS) {
  test(`the tests run are counted from ${name}`, { skip: NO_REAL_MUTATOR }, () => {
    assert.equal(testsRun(output), total);
  });
}

test("a named file that is missing, outside the dir or read as an option is never listed", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const where = tempDir("harry-failing-none-");
  write(where, "in/kept.py", "");
  write(where, "outside.py", "");
  write(where, "in/--option.py", "");

  const files = failingFiles(
    [
      "ERROR gone.py - x",
      "ERROR ../outside.py - x",
      "ERROR --option.py - x",
      "ERROR kept.py - x",
    ].join("\n"),
    path.join(where, "in"),
  );

  assert.deepEqual(files, ["kept.py"]);
});

test("a file named by its path in the checkout, the worker's symlink resolved, is listed by its path in the worker", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const root = tempDir("harry-failing-root-");
  const worker = path.join(root, "target/mutation-workers/run-1/worker-0");
  write(root, "t/a.test.mjs", "");
  write(worker, "t/a.test.mjs", "");

  const output = `    location: '${path.join(root, "t/a.test.mjs")}:1:1'\n`;

  assert.deepEqual(failingFiles(output, worker, root), ["t/a.test.mjs"]);
});

function coveringTests(script: string, files: Record<string, string> = {}) {
  const root = tempDir("harry-covering-");
  write(root, "package.json", "{}\n");
  write(root, "src/a.mjs", "export const a = 1;\n");
  write(root, "t/has space.test.py", "");
  write(root, "run.sh", script);
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const res = spawnSync(REAL_MUTATOR_PYTHON, [OVERLAY_SCRIPT, root, "src/a.mjs", "sh run.sh"], {
    cwd: os.tmpdir(),
    encoding: "utf8",
    env,
  });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(runDirs(root), []);
  const answer = JSON.parse(res.stdout);
  assert.deepEqual([answer.baseline, answer.canary], ["pass", "fail"], answer.tail);
  return answer.tests;
}

const NAMES_ONE =
  'grep -q canary src/a.mjs && { echo "FAILED t/has space.test.py::x - y"; exit 1; }';

const timed = (trial: number) =>
  `${NAMES_ONE}\nif [ $# -eq 0 ]; then sleep 1; echo "# tests 9"; else sleep ${trial}; echo "# tests 1"; fi\n`;

test("a list that passes on its own, runs fewer tests and takes at most half the time comes first, the whole suite confirming", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const tests = coveringTests(timed(0));

  assert.deepEqual(tests, {
    files: ["t/has space.test.py"],
    command: "(sh run.sh 't/has space.test.py') && (sh run.sh)",
  });
});

const WHOLE_SUITE: {
  name: string;
  script: string;
  files?: Record<string, string>;
  why: RegExp;
}[] = [
  {
    name: "a failing run that names no test file",
    script: "grep -q canary src/a.mjs && exit 1\nexit 0\n",
    why: /^the failing run named no test file$/,
  },
  {
    name: "a list that fails without a mutant",
    script: `${NAMES_ONE}\n[ $# -eq 0 ] || echo "no such test"\nexit $#\n`,
    why: /^the test command fails with its 1 covering test file appended:\nno such test$/,
  },
  {
    name: "a list that takes more than half the whole suite's time",
    script: timed(0.8),
    why: /^its 1 covering test file takes more than half the whole suite's time \(\d+\.\d s against \d+\.\d s\)$/,
  },
  {
    name: "a command that runs its own glob whatever files are appended",
    script: 'exec node --test t/*.test.mjs "$@"\n',
    files: {
      "t/a.test.mjs":
        'import test from "node:test";\nimport "../src/a.mjs";\ntest("a", () => {});\n',
      "t/b.test.mjs": 'import test from "node:test";\ntest("b", () => {});\n',
    },
    why: /^the test command ran 2 tests with its 1 covering test file appended, against 2 for the whole suite$/,
  },
  {
    name: "a command that runs no test with the files appended",
    script: `${NAMES_ONE}\n[ $# -eq 0 ] && { sleep 1; echo "# tests 9"; } || echo "# tests 0"\n`,
    why: /^the test command ran 0 tests with its 1 covering test file appended, against 9 for the whole suite$/,
  },
  {
    name: "a command that prints a test count only with files appended",
    script: `${NAMES_ONE}\n[ $# -eq 0 ] && sleep 1 || echo "# tests 1"\n`,
    why: /^the test command's output gives no test count$/,
  },
  {
    name: "a command that prints a test count only for the whole suite",
    script: `${NAMES_ONE}\n[ $# -eq 0 ] && { sleep 1; echo "# tests 9"; }\nexit 0\n`,
    why: /^the test command's output gives no test count$/,
  },
  {
    name: "a command that prints no test count",
    script: `${NAMES_ONE}\n[ $# -eq 0 ] && sleep 1\nexit 0\n`,
    why: /^the test command's output gives no test count$/,
  },
];

for (const { name, script, files, why } of WHOLE_SUITE) {
  test(`${name} leaves the whole suite, saying why`, { skip: NO_REAL_MUTATOR }, () => {
    const tests = coveringTests(script, files);

    assert.deepEqual(Object.keys(tests), ["why"]);
    assert.match(tests.why, why);
  });
}

/**
 * `sum` is loaded by a.test.mjs; `above` is only read as text, by b.test.mjs, which no
 * load-time break fails. Each test file logs the source it ran on, so the log says which
 * test files every mutant reached.
 */
test("with the real mutator a killed mutant runs only the covering tests, and one only another test kills is no survivor", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const log = path.join(tempDir("harry-covering-log-"), "runs.jsonl");
  const logs = (name: string) =>
    `import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
const source = fs.readFileSync("src/x.mjs", "utf8");
fs.appendFileSync(process.env.RUN_LOG, JSON.stringify({ name: "${name}", source }) + "\\n");
`;
  const source =
    "export const sum = (a, b) => a + b;\nexport const above = (a, b) => a > b;\nexport const loose = (a, b) => a - b;\n";
  const repo = makeRepo(
    {
      "package.json": "{}\n",
      ".gitignore": "target/\n.metrics/\n",
      "t.sh":
        'touch "$RUN_LOG.start"\n[ $# -eq 0 ] && set -- t/a.test.mjs t/b.test.mjs\nexec node --test "$@"\n',
      "t/a.test.mjs": `${logs("a")}const { sum } = await import("../src/x.mjs");
test("sum", () => assert.equal(sum(1, 2), 3));
`,
      "t/b.test.mjs": `${logs("b")}test("above", async () => {
  const startup = Date.now() - fs.statSync(process.env.RUN_LOG + ".start").mtimeMs;
  await new Promise((r) => setTimeout(r, Math.max(1500, 4 * startup)));
  assert.match(source, /a > b/);
});
`,
    },
    { "src/x.mjs": source },
  );
  const home = tempDir("harry-metrics-home-");
  const tools = path.join(home, ".claude/harry/tools");
  mkdirSync(tools, { recursive: true });
  symlinkSync(path.resolve(REAL_MUTATOR_PYTHON, "../../.."), path.join(tools, "mutator"));

  const run = runMetrics(repo, home, {
    extra: ["--test-command", "sh t.sh", "--max-workers", "1"],
    env: { RUN_LOG: log, NODE_TEST_CONTEXT: undefined },
  });

  assert.equal(run.status, 0, run.stderr);
  const facts = toolSection(run.facts, "mutator");
  const ranOn = new Map<string, string[]>();
  for (const line of readFileSync(log, "utf8").trim().split("\n")) {
    const { name, source: ran } = JSON.parse(line);
    if (ran === source || ran.includes("harry-overlay-canary")) continue;
    ranOn.set(ran, [...(ranOn.get(ran) ?? []), name]);
  }
  const reached = (line: string) =>
    [...ranOn].filter(([ran]) => !ran.includes(line)).map(([, names]) => names.sort().join(""));
  const [sumRuns, aboveRuns, looseRuns] = source.trim().split("\n").map(reached);
  assert.ok(sumRuns.length > 0 && aboveRuns.length > 0 && looseRuns.length > 0, facts);
  assert.deepEqual([...new Set(sumRuns)], ["a"], facts);
  assert.deepEqual([...new Set(aboveRuns)], ["aab"], facts);
  assert.deepEqual([...new Set(looseRuns)], ["aab"], facts);
  assert.doesNotMatch(facts, /- src\/x\.mjs:[12] /, facts);
  assert.match(facts, /- src\/x\.mjs:3 /, facts);
  assert.match(
    facts,
    /^- src\/x\.mjs: 1 covering test file, then the whole suite to confirm a survivor$/m,
    facts,
  );
});

test("a run with the real overlay check leaves git status and target/ as they were", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const repo = makeRepo(
    { "package.json": PKG },
    { "src/a.ts": "export const a = 1 > 0; // mut > >= survived\n" },
  );
  const home = mutatorHome();
  writeExecutable(
    path.join(home, ".claude/harry/tools/mutator/.venv/bin/python"),
    `#!/bin/sh\nexec "${REAL_MUTATOR_PYTHON}" "$@"\n`,
  );
  const before = status(repo);

  // The fake npm passes every run, the canary's included: nothing sees the file.
  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  assert.match(
    toolSection(run.facts, "mutator"),
    /- src\/a\.ts: not measured: no test sees this file in mutator's worker/,
    run.facts,
  );
  assert.equal(status(repo), before);
  assert.ok(!existsSync(path.join(repo, "target")), "target/ is removed");
});

const HOST_PYTHON = spawnSync("sh", ["-c", "command -v python3"], {
  encoding: "utf8",
}).stdout.trim();

/**
 * A Python group whose root holds a `coverage.py` and a `runpy.py`, each writing `marker` when
 * imported. `runpy` is frozen from 3.11 on, so its shadow only bites on an older host python.
 */
function shadowedPythonRepo(marker: string): string {
  const repo = makeRepo(
    { "pyproject.toml": "[project]\nname = 'p'\n" },
    { "src/p.py": "A = 1  # // mut 1 0 killed\n" },
  );
  writeFileSync(
    path.join(repo, ".git/info/exclude"),
    ".venv/\n__pycache__/\ncoverage.py\nrunpy.py\n",
  );
  // A real venv runs site, which turns an empty PYTHONPATH component into the cwd's absolute
  // path, and keeps the host's site-packages out: only PYTHONPATH or the group dir can answer.
  execFileSync(HOST_PYTHON, ["-m", "venv", "--without-pip", path.join(repo, ".venv")]);
  write(repo, "coverage.py", `open(${JSON.stringify(marker)}, "w").write("x")\n`);
  write(repo, "runpy.py", `open(${JSON.stringify(marker)}, "w").write("x")\n`);
  return repo;
}

/** PYTHONPATH forms: none (the cwd alone), then each that puts the group dir on sys.path again. */
const GROUP_ON_PYTHONPATH: { name: string; entry: (repo: string) => string }[] = [
  { name: "nothing", entry: () => "" },
  { name: "an empty component", entry: () => "/nonexistent:" },
  { name: "`.`", entry: () => "." },
  { name: "the group's absolute dir", entry: (repo) => repo },
];

for (const form of GROUP_ON_PYTHONPATH) {
  test(`with ${form.name} on PYTHONPATH, --plan's python import probe never imports a module from the group dir`, {
    skip: HOST_PYTHON === "" ? "no python3 on PATH" : false,
  }, () => {
    const marker = path.join(tempDir("harry-metrics-marker-"), "imported");
    const repo = shadowedPythonRepo(marker);
    const home = mutatorHome();
    const before = status(repo);

    const res = runPlan(repo, home, fakeBin(), [], { PYTHONPATH: form.entry(repo) });

    assert.equal(res.status, 0, res.stderr);
    assert.equal(
      lastLine(res.stdout),
      "Estimate: 0 coverage runs + 1 baseline + 4 test-command rounds (1 for mutants, 3 for overlay checks)",
      res.stdout,
    );
    assert.equal(
      existsSync(marker),
      false,
      "a coverage.py or runpy.py in the group dir was imported",
    );
    assert.equal(status(repo), before);
  });

  test(`with ${form.name} on PYTHONPATH, the run's python import probe never imports a module from the group dir`, {
    skip: HOST_PYTHON === "" ? "no python3 on PATH" : false,
  }, () => {
    const marker = path.join(tempDir("harry-metrics-marker-"), "imported");
    const repo = shadowedPythonRepo(marker);
    const home = tempDir("harry-metrics-home-");
    installCrapper(home);
    const before = status(repo);

    const run = runMetrics(repo, home, {
      binDir: fakeBin(),
      env: { PYTHONPATH: form.entry(repo) },
    });

    assert.equal(run.status, 0, run.stderr);
    assert.match(toolSection(run.facts, "crapper"), /complexity only: coverage is not installed/);
    assert.equal(
      existsSync(marker),
      false,
      "a coverage.py or runpy.py in the group dir was imported",
    );
    assert.equal(status(repo), before);
  });
}

/**
 * A `coverage` package that stands in for the real one: `run` writes its data file where
 * coverage.py would (`--data-file=`, else `./.coverage`), first importing `imports`, as the
 * tests it runs would; `lcov -o <file>` reads that data file and writes an empty report.
 */
function coverageStandIn(imports: string | null = null): string {
  const dir = tempDir("harry-metrics-coverage-");
  write(dir, "coverage/__init__.py", "");
  write(
    dir,
    "coverage/__main__.py",
    [
      "import os, sys",
      "args = sys.argv[1:]",
      "flag = [a for a in args if a.startswith('--data-file=')]",
      "data = flag[0].split('=', 1)[1] if flag else '.coverage'",
      "if args[:1] == ['run']:",
      ...(imports === null ? [] : [`    import ${imports}`]),
      "    os.makedirs(os.path.dirname(data) or '.', exist_ok=True)",
      "    open(data, 'w').write('')",
      "if args[:1] == ['lcov']:",
      "    if not os.path.exists(data):",
      "        sys.exit('No data to report.')",
      "    out = args[args.index('-o') + 1]",
      "    os.makedirs(os.path.dirname(out), exist_ok=True)",
      "    open(out, 'w').write('TN:\\nend_of_record\\n')",
      "",
    ].join("\n"),
  );
  return dir;
}

/** Stub mutator that records the checkout's untracked files each time it runs mutants. */
const MUTATOR_RECORDING_STATUS = `
if (!args.includes("--scan")) {
  const seen = require("node:child_process").execFileSync(
    "git",
    ["-c", "core.excludesFile=/dev/null", "status", "--porcelain", "-uall"],
    { cwd: root, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } },
  );
  fs.appendFileSync(process.env.STATUS_LOG, seen);
}
${MUTATOR_FROM_MARKERS}`;

// A consumer test that lists untracked files reads whatever metrics leaves in a group dir
// while mutator runs it; init's .gitignore is what keeps that list empty.
test("while mutator runs a nested Python group's tests, the checkout under init's .gitignore has nothing untracked", {
  skip: HOST_PYTHON === "" ? "no python3 on PATH" : false,
}, () => {
  const ignores = tempDir("harry-metrics-ignore-");
  initRun(ignores);
  const repo = makeRepo(
    {
      ".gitignore": readFileSync(path.join(ignores, ".gitignore"), "utf8"),
      "packages/api/pyproject.toml": "[project]\nname = 'api'\n",
    },
    { "packages/api/src/p.py": "# // crap p 2 1\nA = 1  # // mut 1 0 killed\n" },
  );
  writeFileSync(path.join(repo, ".git/info/exclude"), ".venv/\n__pycache__/\n");
  execFileSync(HOST_PYTHON, ["-m", "venv", "--without-pip", path.join(repo, "packages/api/.venv")]);
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  installStub(home, "mutator", MUTATOR_RECORDING_STATUS);
  const log = path.join(tempDir("harry-metrics-status-"), "status.log");

  const run = runMetrics(repo, home, {
    binDir: fakeBin(),
    env: { PYTHONPATH: coverageStandIn(), STATUS_LOG: log },
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(toolSection(run.facts, "crapper"), /— coverage: /, run.facts);
  assert.ok(existsSync(log), `mutator ran no mutants\n${run.facts}`);
  assert.equal(readFileSync(log, "utf8"), "");
});

test("the coverage run's target still imports a module from the group dir when PYTHONPATH names another dir", {
  skip: HOST_PYTHON === "" ? "no python3 on PATH" : false,
}, () => {
  const marker = path.join(tempDir("harry-metrics-marker-"), "imported");
  const repo = shadowedPythonRepo(marker);
  write(repo, "helpers.py", "");
  writeFileSync(
    path.join(repo, ".git/info/exclude"),
    ".venv/\n__pycache__/\ncoverage.py\nrunpy.py\nhelpers.py\ntarget/\n",
  );
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);

  const run = runMetrics(repo, home, {
    binDir: fakeBin(),
    env: { PYTHONPATH: coverageStandIn("helpers") },
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(toolSection(run.facts, "crapper"), /— coverage: python -m coverage run/, run.facts);
  assert.equal(existsSync(marker), false, "a coverage.py or runpy.py in the group dir ran");
});

test("the coverage run executes the coverage package on PYTHONPATH, never a coverage.py in the group dir", {
  skip: HOST_PYTHON === "" ? "no python3 on PATH" : false,
}, () => {
  const marker = path.join(tempDir("harry-metrics-marker-"), "imported");
  const repo = shadowedPythonRepo(marker);
  writeFileSync(
    path.join(repo, ".git/info/exclude"),
    ".venv/\n__pycache__/\ncoverage.py\nrunpy.py\ntarget/\n",
  );
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);

  const run = runMetrics(repo, home, { binDir: fakeBin(), env: { PYTHONPATH: coverageStandIn() } });

  assert.equal(run.status, 0, run.stderr);
  assert.match(toolSection(run.facts, "crapper"), /— coverage: python -m coverage run/, run.facts);
  assert.equal(existsSync(marker), false, "a coverage.py or runpy.py in the group dir ran");
});
