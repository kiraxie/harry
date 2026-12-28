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
import {
  fakeBin,
  installCrapper,
  installStub,
  lastLine,
  MUTATOR_FROM_MARKERS,
  makeRepo,
  mutatorHome,
  PKG,
  runAudit,
  runMetrics,
  runPlan,
  status,
  tempDir,
  toolSection,
  write,
  writeExecutable,
} from "./metrics-harness.ts";
import { GRAMMAR_HOME, linkRealTool, realTool } from "./real-tools.ts";

const REAL_MUTATOR = realTool("mutator", (name) => venvPython(toolClone(name)));

const OVERLAY_SCRIPT = path.resolve(import.meta.dirname, "../src/lib/metrics/overlay-check.py");

const REAL_MUTATOR_PYTHON = REAL_MUTATOR.python;
const GRAMMAR_CACHE = grammarCache({ ...process.env, ...GRAMMAR_HOME });
const NO_REAL_MUTATOR = REAL_MUTATOR.absent;

/** Run dirs left under a group's target/mutation-workers. */
function runDirs(root: string): string[] {
  const dir = path.join(root, "target/mutation-workers");
  return existsSync(dir) ? readdirSync(dir).filter((d) => d.startsWith("run-")) : [];
}

test("the real overlay check reads a worker baseline, a canary, and an unseen file even behind a static step, leaving no run dir", {
  skip: REAL_MUTATOR.absent,
}, () => {
  const root = tempDir("harry-overlay-");
  write(root, "package.json", "{}\n");
  write(root, "src/a.js", "module.exports = 1;\n");
  write(root, "dist/x.txt", "built\n");
  const check = (command: string) => {
    const res = spawnSync(
      REAL_MUTATOR_PYTHON,
      [OVERLAY_SCRIPT, root, "src/a.js", command, "", ""],
      {
        cwd: os.tmpdir(),
        encoding: "utf8",
      },
    );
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
  skip: REAL_MUTATOR.absent,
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
    [OVERLAY_SCRIPT, fixture, "src/commands/metrics.ts", command, "", ""],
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
    skip: REAL_MUTATOR.absent,
    files: { "pkg/b.py": "def f():\n    return 1\n", "e305.py": E305 },
    file: "pkg/b.py",
    loads: `"${REAL_MUTATOR.python}" -c "import sys; sys.path.insert(0, 'pkg'); import b"`,
    checksOnly: `"${REAL_MUTATOR.python}" -m py_compile pkg/b.py && "${REAL_MUTATOR.python}" e305.py pkg/b.py`,
  },
  {
    language: "go",
    skip: REAL_MUTATOR.absent || (HOST_GO === "" ? "no go on PATH" : false),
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
      const res = spawnSync(
        REAL_MUTATOR_PYTHON,
        [OVERLAY_SCRIPT, root, row.file, command, "", ""],
        {
          cwd: os.tmpdir(),
          encoding: "utf8",
        },
      );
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
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  return spawnSync(REAL_MUTATOR_PYTHON, ["-c", prelude + code, OVERLAY_SCRIPT, ...args], {
    cwd: os.tmpdir(),
    encoding: "utf8",
    env,
    input,
  });
}

test("a language crapper names with no canary row fails the check, naming it, with no run and no target/", {
  skip: REAL_MUTATOR.absent,
}, () => {
  const root = tempDir("harry-overlay-kt-");
  write(root, "src/a.kt", "fun a() = 1\n");

  const res = withHelper(
    'm["ensure_crapper"]().discover.EXTENSIONS[".kt"] = "kotlin"\nm["main"]([sys.argv[2], "src/a.kt", "true", "", ""])\n',
    [root],
  );

  assert.equal(res.status, 1, res.stdout);
  assert.match(res.stderr, /kotlin/);
  assert.match(res.stderr, /src\/a\.kt/);
  assert.equal(res.stdout, "");
  assert.ok(!existsSync(path.join(root, "target")), "target/ is left");
});

test("every language the installed crapper names has a canary row or is a named syntax-canary language", {
  skip: REAL_MUTATOR.absent,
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
    skip: REAL_MUTATOR.absent,
  }, () => {
    const where = tempDir("harry-failing-");
    for (const rel of [...files, "tests/other.test.ts", "src/a.ts"]) write(where, rel, "");

    assert.deepEqual(failingFiles(output, where), files);
  });
}

for (const reporter of ["spec", "tap"]) {
  test(`the failing test files are read from node --test's ${reporter} output, each once and none that passed`, {
    skip: REAL_MUTATOR.absent,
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
  test(`the tests run are counted from ${name}`, { skip: REAL_MUTATOR.absent }, () => {
    assert.equal(testsRun(output), total);
  });
}

test("a named file that is missing, outside the dir or read as an option is never listed", {
  skip: REAL_MUTATOR.absent,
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
  skip: REAL_MUTATOR.absent,
}, () => {
  const root = tempDir("harry-failing-root-");
  const worker = path.join(root, "target/mutation-workers/run-1/worker-0");
  write(root, "t/a.test.mjs", "");
  write(worker, "t/a.test.mjs", "");

  const output = `    location: '${path.join(root, "t/a.test.mjs")}:1:1'\n`;

  assert.deepEqual(failingFiles(output, worker, root), ["t/a.test.mjs"]);
});

function coveringTests(script: string, files: Record<string, string> = {}, map = "") {
  const root = tempDir("harry-covering-");
  write(root, "package.json", "{}\n");
  write(root, "src/a.mjs", "export const a = 1;\n");
  write(root, "t/has space.test.py", "");
  write(root, "run.sh", script);
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const res = spawnSync(
    REAL_MUTATOR_PYTHON,
    [OVERLAY_SCRIPT, root, "src/a.mjs", "sh run.sh", "", map],
    {
      cwd: os.tmpdir(),
      encoding: "utf8",
      env,
    },
  );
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
  skip: REAL_MUTATOR.absent,
}, () => {
  const tests = coveringTests(timed(0));

  assert.deepEqual(tests, {
    files: ["t/has space.test.py"],
    command: "(sh run.sh 't/has space.test.py') && (sh run.sh)",
  });
});

test("in a package group the covering test files are named from the package and the command runs there", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const root = tempDir("harry-covering-pkg-");
  write(root, "package.json", "{}\n");
  write(root, "pkg/package.json", "{}\n");
  write(root, "pkg/src/a.mjs", "export const a = 1;\n");
  write(root, "pkg/t/has space.test.py", "");
  write(root, "pkg/run.sh", timed(0));
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;

  const res = spawnSync(
    REAL_MUTATOR_PYTHON,
    [OVERLAY_SCRIPT, root, "pkg/src/a.mjs", "cd 'pkg' && sh run.sh", "pkg", ""],
    { cwd: os.tmpdir(), encoding: "utf8", env },
  );

  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(runDirs(root), []);
  const answer = JSON.parse(res.stdout);
  assert.deepEqual([answer.baseline, answer.canary], ["pass", "fail"], answer.tail);
  assert.deepEqual(answer.tests, {
    files: ["t/has space.test.py"],
    command: "(cd 'pkg' && sh run.sh 't/has space.test.py') && (cd 'pkg' && sh run.sh)",
  });
});

/**
 * a.test.mjs calls `f`, c.test.mjs calls it in a child process, b.test.mjs only loads the
 * file, and d.test.mjs, which never loads it, makes the whole suite slow.
 */
function v8Covering(files: Record<string, string>) {
  const root = tempDir("harry-v8-covering-");
  write(root, "package.json", '{"type":"module"}\n');
  write(root, "src/a.mjs", "export function f() {\n  return 1;\n}\n");
  write(
    root,
    "run.sh",
    'touch .start\n[ $# -eq 0 ] && set -- t/*.test.mjs\nexec node --test "$@"\n',
  );
  write(
    root,
    "t/d.test.mjs",
    'import test from "node:test";\nimport fs from "node:fs";\n' +
      'const startup = fs.existsSync(".start") ? Date.now() - fs.statSync(".start").mtimeMs : 0;\n' +
      'test("d", () => new Promise((r) => setTimeout(r, Math.max(1500, 4 * startup))));\n',
  );
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const res = spawnSync(
    REAL_MUTATOR_PYTHON,
    [OVERLAY_SCRIPT, root, "src/a.mjs", "sh run.sh", "", "map"],
    { cwd: os.tmpdir(), encoding: "utf8", env },
  );
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(runDirs(root), []);
  const answer = JSON.parse(res.stdout);
  assert.deepEqual([answer.baseline, answer.canary], ["pass", "fail"], answer.tail);
  return answer.tests;
}

const CALLS_F =
  'import test from "node:test";\nimport { f } from "../src/a.mjs";\ntest("a", () => { f(); });\n';
const LOADS_A = 'import test from "node:test";\nimport "../src/a.mjs";\ntest("b", () => {});\n';
const CHILD_CALLS_F =
  'import test from "node:test";\nimport { execFileSync } from "node:child_process";\n' +
  'test("c", () => { execFileSync(process.execPath, ["--input-type=module", "-e", \'import { f } from "./src/a.mjs"; f();\']); });\n';

test("with the per-test map on, the covering list keeps the canary's test files that ran a function of the file, through a child process too", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const tests = v8Covering({
    "t/a.test.mjs": CALLS_F,
    "t/b.test.mjs": LOADS_A,
    "t/c.test.mjs": CHILD_CALLS_F,
  });

  assert.deepEqual(tests, {
    files: ["t/a.test.mjs", "t/c.test.mjs"],
    command: "(sh run.sh t/a.test.mjs t/c.test.mjs) && (sh run.sh)",
  });
});

/**
 * `mapped_files` over `files` in a root whose path has a space and a non-ASCII
 * character, as V8 percent-encodes them in its URLs: [the list, the note].
 */
function mapped(files: Record<string, string>, runSh = 'exec node --test "$@"\n') {
  const root = path.join(tempDir("harry-v8-map-"), "has space é");
  write(root, "package.json", '{"type":"module"}\n');
  write(root, "src/a.mjs", "export function f() {\n  return 1;\n}\n");
  write(root, "run.sh", runSh);
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  const res = withHelper(
    'from pathlib import Path\nroot = Path(sys.argv[2])\nrunner = m["CommandRunner"]()\nprint(json.dumps(m["mapped_files"](runner, "sh run.sh", root, json.loads(sys.argv[3]), {(root / "src/a.mjs").resolve()}, m["tests_run"](runner.run("sh run.sh", root, None).output))))\n',
    [root, JSON.stringify(Object.keys(files).filter((f) => f.startsWith("t/")))],
  );
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout) as [string[], string | null];
}

test("the per-test map keeps the test files that ran a function of the file, through a child process too, under a percent-encoded path", {
  skip: NO_REAL_MUTATOR,
}, () => {
  assert.deepEqual(
    mapped({ "t/a.test.mjs": CALLS_F, "t/b.test.mjs": LOADS_A, "t/c.test.mjs": CHILD_CALLS_F }),
    [["t/a.test.mjs", "t/c.test.mjs"], null],
  );
});

test("when no test file runs a function of the file, the per-test map keeps the list, saying why", {
  skip: NO_REAL_MUTATOR,
}, () => {
  assert.deepEqual(
    mapped({
      "t/b.test.mjs": LOADS_A,
      "u/x.test.mjs": 'import test from "node:test";\ntest("x", () => {});\n',
    }),
    [["t/b.test.mjs"], "no covering test file ran a function of it"],
  );
});

test("when a per-test coverage run fails, the per-test map keeps the list, naming the test file", {
  skip: NO_REAL_MUTATOR,
}, () => {
  assert.deepEqual(
    mapped(
      { "t/a.test.mjs": CALLS_F, "t/b.test.mjs": LOADS_A },
      '[ "$*" = t/b.test.mjs ] && exit 1\nexec node --test "$@"\n',
    ),
    [["t/a.test.mjs", "t/b.test.mjs"], "the per-test coverage run of t/b.test.mjs exited 1"],
  );
});

test("a canary list the per-test map kept and the whole suite then replaced still says why the map did not narrow", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const tests = coveringTests(
    'exec node --test t/*.test.mjs "$@"\n',
    {
      "t/a.test.mjs":
        'import test from "node:test";\nimport "../src/a.mjs";\ntest("a", () => {});\n',
      "t/b.test.mjs":
        'import test from "node:test";\nimport "../src/a.mjs";\ntest("b", () => {});\n',
    },
    "map",
  );

  assert.match(
    tests.why,
    /^the test command ran 2 tests with its 2 covering test files appended, against 2 for the whole suite$/,
  );
  assert.equal(
    tests.note,
    "the per-test coverage run of t/a.test.mjs ran 2 tests, against 2 for the whole suite",
  );
});

test("a test command that runs its own glob whatever is appended stops the per-test map after one run, keeping the list", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const log = path.join(tempDir("harry-map-log-"), "runs.log");
  const calls =
    'import test from "node:test";\nimport { f } from "../src/a.mjs";\ntest("t", () => f());\n';
  const tests = coveringTests(
    `[ $# -eq 1 ] && echo "map $*" >> '${log}'\nexec node --test t/*.test.mjs "$@"\n`,
    {
      "src/a.mjs": "export function f() {\n  return 1;\n}\n",
      "t/a.test.mjs": calls,
      "t/b.test.mjs": calls,
      "t/c.test.mjs": calls,
    },
    "map",
  );

  assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 1);
  assert.equal(
    tests.note,
    "the per-test coverage run of t/a.test.mjs ran 3 tests, against 3 for the whole suite",
  );
});

test("a per-test coverage run that prints no test count stops the per-test map, keeping the list and naming the test file", {
  skip: NO_REAL_MUTATOR,
}, () => {
  assert.deepEqual(
    mapped(
      { "t/a.test.mjs": CALLS_F, "t/b.test.mjs": CALLS_F },
      '[ $# -eq 1 ] && { node --test "$@" > /dev/null; exit $?; }\nexec node --test "$@"\n',
    ),
    [
      ["t/a.test.mjs", "t/b.test.mjs"],
      "the per-test coverage run of t/a.test.mjs printed no test count",
    ],
  );
});

test("a whole suite that prints no test count gets no per-test map, which the trial could not use", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const log = path.join(tempDir("harry-map-log-"), "runs.log");
  const tests = coveringTests(
    `[ $# -eq 1 ] && echo "map $*" >> '${log}'\n` +
      'if [ $# -eq 0 ]; then node --test t/*.test.mjs > out.txt 2>&1; rc=$?; grep -v "tests " out.txt; exit $rc; fi\n' +
      'exec node --test "$@"\n',
    {
      "src/a.mjs": "export function f() {\n  return 1;\n}\n",
      "t/a.test.mjs": CALLS_F,
      "t/b.test.mjs": CALLS_F,
    },
    "map",
  );

  assert.equal(existsSync(log), false);
  assert.deepEqual(tests, { why: "the test command's output gives no test count" });
});

test("a one-file canary list gets no per-test map, which could not narrow it", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const tests = coveringTests(
    'exec node --test t/*.test.mjs "$@"\n',
    {
      "t/a.test.mjs":
        'import test from "node:test";\nimport "../src/a.mjs";\ntest("a", () => {});\n',
    },
    "map",
  );

  assert.equal(tests.note, undefined);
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
  test(`${name} leaves the whole suite, saying why`, { skip: REAL_MUTATOR.absent }, () => {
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
  skip: REAL_MUTATOR.absent,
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
  await new Promise((r) => setTimeout(r, Math.max(4000, 4 * startup)));
  assert.match(source, /a > b/);
});
`,
    },
    { "src/x.mjs": source },
  );
  const home = realMutatorHome();

  const run = runMetrics(repo, home, {
    mutate: "src/x.mjs",
    extra: ["--test-command", "sh t.sh", "--max-workers", "1"],
    env: { ...GRAMMAR_HOME, RUN_LOG: log, NODE_TEST_CONTEXT: undefined },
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

test("inside the real mutator's worker nothing is untracked, and the project's own .gitignore files come back", {
  skip: REAL_MUTATOR.absent,
}, () => {
  const logs = tempDir("harry-worker-status-");
  const repo = makeRepo(
    {
      "package.json": "{}\n",
      "t.sh":
        'pwd >> "$LOGS/cwd"\nGIT_CONFIG_GLOBAL=/dev/null git -c core.excludesFile=/dev/null status --porcelain -uall >> "$LOGS/status"\nexec node --test t/a.test.mjs\n',
      "t/a.test.mjs": `import assert from "node:assert/strict";
import test from "node:test";
import { sum } from "../src/x.mjs";
test("sum", () => assert.equal(sum(1, 2), 3));
`,
    },
    { "src/x.mjs": "export const sum = (a, b) => a + b;\n" },
  );
  const own = [".metrics/.gitignore", "target/coverage/.gitignore"];
  for (const file of own) write(repo, file, `# ${file}\n*\n`);

  const run = runMetrics(repo, realMutatorHome(), {
    mutate: "src/x.mjs",
    extra: ["--test-command", "sh t.sh", "--max-workers", "1"],
    env: { ...GRAMMAR_HOME, LOGS: logs, NODE_TEST_CONTEXT: undefined },
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(readFileSync(path.join(logs, "cwd"), "utf8"), /target\/mutation-workers\/run-/);
  assert.equal(readFileSync(path.join(logs, "status"), "utf8"), "");
  for (const file of own) {
    assert.equal(readFileSync(path.join(repo, file), "utf8"), `# ${file}\n*\n`);
  }
});

test("a run with the real overlay check leaves git status and target/ as they were", {
  skip: REAL_MUTATOR.absent,
}, () => {
  const repo = makeRepo(
    { "package.json": PKG },
    { "src/a.ts": "export const a = 1 > 0; // mut > >= survived\n" },
  );
  const home = mutatorHome();
  writeExecutable(
    path.join(home, ".claude/harry/tools/mutator/.venv/bin/python"),
    `#!/bin/sh\nexec "${REAL_MUTATOR.python}" "$@"\n`,
  );
  const before = status(repo);

  // The fake npm passes every run, the canary's included: nothing sees the file.
  const run = runMetrics(repo, home, { mutate: "src/a.ts", binDir: fakeBin() });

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

    const res = runPlan(repo, home, fakeBin(), ["--mutate", "src/p.py"], {
      PYTHONPATH: form.entry(repo),
    });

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

const MUTATOR_RECORDING_BACKUPS = `
if (!args.includes("--scan")) {
  const dir = root + "/target/mutator-backup";
  fs.appendFileSync(process.env.BACKUP_LOG, "ran:" + (fs.existsSync(dir) ? fs.readdirSync(dir).join() : "") + "\\n");
}
${MUTATOR_FROM_MARKERS}`;

test("nothing is written under target/mutator-backup, which mutator copies back over the project", () => {
  const repo = makeRepo(
    { "package.json": PKG },
    { "src/index.ts": "export const r = 1; // mut 1 0 killed\n" },
  );
  const home = tempDir("harry-metrics-home-");
  installStub(home, "mutator", MUTATOR_RECORDING_BACKUPS);
  const log = path.join(tempDir("harry-metrics-backups-"), "backups.log");

  const run = runMetrics(repo, home, {
    mutate: "src/index.ts",
    binDir: fakeBin(),
    env: { BACKUP_LOG: log },
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(readFileSync(log, "utf8"), /^(ran:\n)+$/, "files under target/mutator-backup/");
});

// A consumer test that lists untracked files reads whatever metrics leaves in a group dir
// while mutator runs it; each dir metrics writes ignoring itself is what keeps that list empty.
test("while mutator runs a nested Python group's tests, a project synced by init has nothing untracked", {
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
    mutate: "packages/api/src/p.py",
    binDir: fakeBin(),
    env: { PYTHONPATH: coverageStandIn(), STATUS_LOG: log },
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(toolSection(run.facts, "crapper"), /— coverage: /, run.facts);
  assert.ok(existsSync(log), `mutator ran no mutants\n${run.facts}`);
  assert.equal(readFileSync(log, "utf8"), "");
});

test("while a package group's mutator runs beside a root group, a project synced by init has nothing untracked", () => {
  const ignores = tempDir("harry-metrics-ignore-");
  initRun(ignores);
  const repo = makeRepo(
    {
      ".gitignore": `coverage/\n${readFileSync(path.join(ignores, ".gitignore"), "utf8")}`,
      "package.json": PKG,
      "packages/x/package.json": PKG,
    },
    {
      "src/index.ts": "export const r = 1; // mut 1 0 killed\n",
      "packages/x/src/index.ts": "export const x = 1; // mut 1 0 killed\n",
    },
  );
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  installStub(home, "mutator", MUTATOR_RECORDING_STATUS);
  const log = path.join(tempDir("harry-metrics-status-"), "status.log");

  const run = runMetrics(repo, home, {
    mutate: "packages/x/src/index.ts",
    binDir: fakeBin(),
    env: { STATUS_LOG: log },
  });

  assert.equal(run.status, 0, run.stderr);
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

function grammarCache(env: NodeJS.ProcessEnv): string | null {
  if (!existsSync(REAL_MUTATOR_PYTHON)) return null;
  const res = spawnSync(
    REAL_MUTATOR_PYTHON,
    ["-c", "import tree_sitter_language_pack as t; print(t.cache_dir())"],
    { encoding: "utf8", env },
  );
  return res.status === 0 ? res.stdout.trim() : null;
}

/**
 * A HOME whose only tool is the real mutator, linked in so it still finds its sibling
 * crapper. The grammars are cached under HOME, so the outer cache is linked in too: a
 * fresh one downloads them, and a download that times out fails the test.
 */
function realMutatorHome(): string {
  const home = tempDir("harry-metrics-home-");
  linkRealTool(home, REAL_MUTATOR);
  const inner = grammarCache({ ...process.env, HOME: home });
  if (GRAMMAR_CACHE !== null && existsSync(GRAMMAR_CACHE) && inner !== null) {
    mkdirSync(path.dirname(inner), { recursive: true });
    symlinkSync(GRAMMAR_CACHE, inner);
  }
  return home;
}

test("--only a package measures its sites when the package's test reads a repo-level file by relative path", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const repo = makeRepo(
    {
      "contracts/spec.txt": "answer=42\n",
      "pkg/package.json": JSON.stringify({ name: "pkg", type: "module" }),
      "pkg/test/a.test.js": [
        'import assert from "node:assert/strict";',
        'import { readFileSync } from "node:fs";',
        'import test from "node:test";',
        'import { answer } from "../src/a.js";',
        'test("answer matches the contract", () => {',
        '  const spec = readFileSync(new URL("../../contracts/spec.txt", import.meta.url), "utf8");',
        '  assert.equal("answer=" + answer() + "\\n", spec);',
        "});",
        "",
      ].join("\n"),
      "pkg/src/a.js": "export function answer() {\n  return 42;\n}\n",
    },
    { "pkg/src/a.js": "export function answer() {\n  return 40 + 2;\n}\n" },
  );
  const home = realMutatorHome();
  const before = status(repo);
  const lcov =
    "mkdir -p coverage && printf 'SF:src/a.js\\nDA:1,1\\nDA:2,1\\nend_of_record\\n' > coverage/lcov.info";

  const run = runMetrics(repo, home, {
    mutate: "pkg/src/a.js",
    extra: [
      "--only",
      "pkg",
      "--test-command",
      `env -u NODE_TEST_CONTEXT "${process.execPath}" --test test/a.test.js`,
      "--coverage-command",
      lcov,
    ],
  });

  assert.equal(run.status, 0, run.stderr);
  const mutator = toolSection(run.facts, "mutator");
  assert.doesNotMatch(mutator, /^- \S+: not measured:/m, run.facts);
  assert.match(mutator, /Sites on changed lines: (\d+) · run: \1 · /, run.facts);
  assert.match(mutator, /No mutant survived\./, run.facts);
  assert.equal(status(repo), before);
});

/**
 * A Python package under a toplevel pyproject.toml, marked only by `marker`, its `src`
 * layout also reachable from its venv through an editable install's .pth into the checkout.
 * Its tests import `venvonly`, which only the package's venv holds.
 */
function editablePythonPackage(marker: "setup.cfg" | "setup.py"): string {
  const repo = makeRepo(
    {
      "pyproject.toml": "[project]\nname = 'top'\n",
      [`pkg/${marker}`]: marker === "setup.cfg" ? "[metadata]\nname = mypkg\n" : "",
      "pkg/src/mypkg/__init__.py": "",
      "pkg/tests/__init__.py": "",
      "pkg/tests/test_mod.py": [
        "import unittest",
        "",
        "import venvonly",
        "from mypkg.mod import f",
        "",
        "",
        "class F(unittest.TestCase):",
        "    def test_adds(self):",
        "        self.assertEqual(f(2, 3), 5)",
        "",
      ].join("\n"),
    },
    { "pkg/src/mypkg/mod.py": "def f(a, b):\n    return a + b\n" },
  );
  writeFileSync(path.join(repo, ".git/info/exclude"), ".venv/\n__pycache__/\n");
  const venv = path.join(repo, "pkg/.venv");
  execFileSync(HOST_PYTHON, ["-m", "venv", "--without-pip", venv]);
  const lib = path.join(venv, "lib");
  const site = path.join(lib, readdirSync(lib)[0] as string, "site-packages");
  writeFileSync(path.join(site, "mypkg.pth"), `${path.join(repo, "pkg/src")}\n`);
  writeFileSync(path.join(site, "venvonly.py"), "");
  return repo;
}

const EDITABLE_SKIP = NO_REAL_MUTATOR || (HOST_PYTHON === "" ? "no python3 on PATH" : false);

for (const marker of ["setup.cfg", "setup.py"] as const) {
  test(`a Python package marked by ${marker} under an editable install has its mutant killed with mutator's default test command`, {
    skip: EDITABLE_SKIP,
  }, () => {
    const repo = editablePythonPackage(marker);
    const before = status(repo);

    const run = runMetrics(repo, realMutatorHome(), { mutate: "pkg/src/mypkg/mod.py" });

    assert.equal(run.status, 0, run.stderr);
    const mutator = toolSection(run.facts, "mutator");
    assert.doesNotMatch(mutator, /^- \S+: not measured:/m, run.facts);
    assert.match(mutator, /Sites on changed lines: ([1-9]\d*) · run: \1 · /, run.facts);
    assert.match(mutator, /No mutant survived\./, run.facts);
    assert.equal(status(repo), before);
  });
}

test("a Python package under an editable install has its mutant killed with a --test-command run in the package", {
  skip: EDITABLE_SKIP,
}, () => {
  const repo = editablePythonPackage("setup.cfg");
  const before = status(repo);

  const run = runMetrics(repo, realMutatorHome(), {
    mutate: "pkg/src/mypkg/mod.py",
    extra: [
      "--only",
      "pkg",
      "--test-command",
      `"${path.join(repo, "pkg/.venv/bin/python")}" -m unittest discover`,
    ],
  });

  assert.equal(run.status, 0, run.stderr);
  const mutator = toolSection(run.facts, "mutator");
  assert.doesNotMatch(mutator, /^- \S+: not measured:/m, run.facts);
  assert.match(mutator, /Sites on changed lines: ([1-9]\d*) · run: \1 · /, run.facts);
  assert.match(mutator, /No mutant survived\./, run.facts);
  assert.equal(status(repo), before);
});

test("an audit with --run-tests kills a Python package's mutant under an editable install", {
  skip: EDITABLE_SKIP,
}, () => {
  const repo = editablePythonPackage("setup.cfg");
  const before = status(repo);

  const run = runAudit(repo, realMutatorHome(), fakeBin(), ["--run-tests"]);

  assert.equal(run.status, 0, run.stderr);
  const facts = readFileSync(path.join(run.out, "metrics.md"), "utf8");
  const mutator = toolSection(facts, "mutator");
  assert.doesNotMatch(mutator, /failed:/, facts);
  assert.match(mutator, /No mutant survived\./, facts);
  assert.equal(status(repo), before);
});

function defaultOf(...args: string[]) {
  return spawnSync(REAL_MUTATOR_PYTHON, [OVERLAY_SCRIPT, "default", ...args], {
    cwd: os.tmpdir(),
    encoding: "utf8",
  });
}

test("the overlay script's default mode resolves a package's default test command with the package as its root", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const root = tempDir("harry-default-");
  write(root, "pyproject.toml", "[project]\nname = 'top'\n");
  write(root, "pkg/setup.py", "from setuptools import setup\nsetup()\n");
  write(root, "pkg/pytest.ini", "[pytest]\n");
  write(root, "pkg/src/mypkg/__init__.py", "");
  write(root, "pkg/src/mypkg/mod.py", "def f(a, b):\n    return a + b\n");

  const res = defaultOf(root, "pkg/src/mypkg/mod.py", "pkg");

  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).command, `${REAL_MUTATOR_PYTHON} -m pytest`);
});

test("the overlay script's default mode with a missing argument exits with its usage", {
  skip: NO_REAL_MUTATOR,
}, () => {
  const res = defaultOf(tempDir("harry-default-"), "pkg/src/mypkg/mod.py");

  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /^usage: overlay-check\.py /m, res.stderr);
});
