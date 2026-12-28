import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  argAfter,
  calls,
  collisionRepo,
  DRYER_ALL_PAIRS,
  fakeBin,
  fiveSiteRepo,
  installCrapper,
  installStub,
  makeRepo,
  mutatorHome,
  mutatorRuns,
  PKG,
  pmCalls,
  runAudit,
  runCli,
  runMetrics,
  status,
  tempDir,
  toolSection,
  writeExecutable,
} from "./metrics-harness.ts";
import { outline } from "./section.ts";

test("--test-command and --max-workers reach mutator's run, and --max-workers never its scan", () => {
  const repo = fiveSiteRepo();
  const home = mutatorHome();

  const run = runMetrics(repo, home, {
    mutate: "src/a.ts",
    binDir: fakeBin(),
    extra: ["--test-command", "make check", "--max-workers", "3"],
  });

  assert.equal(run.status, 0, run.stderr);
  const [only] = mutatorRuns(home);
  assert.equal(argAfter(only.args, "--test-command"), "make check");
  assert.equal(argAfter(only.args, "--max-workers"), "3");
  const scans = calls(home, "mutator").filter((c) => c.args.includes("--scan"));
  assert.ok(scans.length > 0);
  for (const scan of scans) assert.ok(!scan.args.includes("--max-workers"), scan.args.join(" "));
  assert.match(toolSection(run.facts, "mutator"), /Test command: `make check`/);
});

test("with no command flag the facts state the default test and coverage commands", () => {
  const repo = fiveSiteRepo();
  const home = mutatorHome();

  const run = runMetrics(repo, home, { mutate: "src/a.ts", binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  assert.equal(argAfter(mutatorRuns(home)[0].args, "--test-command"), "npm test");
  assert.match(
    toolSection(run.facts, "mutator"),
    /Test command: `npm test` · Coverage command: `npm run coverage`/,
  );
});

test("--coverage-command replaces the coverage plan, run through the shell in the group dir", () => {
  const repo = fiveSiteRepo();
  const home = mutatorHome();
  const bin = fakeBin();
  const command = "mkdir -p coverage && echo TN: > coverage/lcov.info";

  const run = runMetrics(repo, home, {
    mutate: "src/a.ts",
    binDir: bin,
    extra: ["--coverage-command", command],
  });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(pmCalls(bin), []);
  assert.ok(mutatorRuns(home)[0].args.includes("--use-existing-coverage"));
  const mutator = toolSection(run.facts, "mutator");
  assert.match(mutator, /— uncovered lines skipped/);
  assert.ok(mutator.includes(`Coverage command: \`${command}\``), mutator);
  assert.equal(status(repo), "");
});

test("a --coverage-command that leaves no lcov.info is a coverage gap", () => {
  const repo = fiveSiteRepo();
  const home = mutatorHome();

  const run = runMetrics(repo, home, {
    mutate: "src/a.ts",
    binDir: fakeBin(),
    extra: ["--coverage-command", "true"],
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(
    toolSection(run.facts, "crapper"),
    /complexity only: coverage command `true` produced no lcov\.info/,
  );
  assert.match(
    toolSection(run.facts, "mutator"),
    /— no line skipped: coverage command `true` produced no lcov\.info/,
  );
  assert.ok(mutatorRuns(home)[0].args.includes("--no-coverage"));
});

test("a --coverage-command scores a group whose own coverage plan would skip", () => {
  const repo = makeRepo(
    { "package.json": "{}\n" },
    { "src/r.ts": "// crap r 2 1\nfunction r() {}\n" },
  );
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  const command = "mkdir -p coverage && echo TN: > coverage/lcov.info";

  const run = runMetrics(repo, home, { binDir: fakeBin(), extra: ["--coverage-command", command] });

  assert.equal(run.status, 0, run.stderr);
  assert.ok(toolSection(run.facts, "crapper").includes(`— coverage: ${command}`), run.facts);
});

test("a --coverage-command that fails is named as typed", () => {
  const repo = fiveSiteRepo();
  const home = mutatorHome();

  const run = runMetrics(repo, home, {
    binDir: fakeBin(),
    extra: ["--coverage-command", "exit 4"],
  });

  assert.equal(run.status, 0, run.stderr);
  assert.match(
    toolSection(run.facts, "crapper"),
    /complexity only: coverage command `exit 4` exited 4/,
  );
});

test("a default coverage plan whose first step fails names only that step", () => {
  const repo = makeRepo(
    { "pyproject.toml": "[project]\nname = 'p'\n" },
    { "src/p.py": "# // crap p 2 1\n" },
  );
  writeFileSync(path.join(repo, ".git/info/exclude"), ".venv/\n");
  writeExecutable(
    path.join(repo, ".venv/bin/python"),
    `#!/bin/sh\ncase "$2" in *"import pytest_cov"|*"import xdist") exit 1 ;; esac\ncase "$*" in *"coverage run"*) exit 2 ;; esac\nexit 0\n`,
  );
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const crapper = toolSection(run.facts, "crapper");
  assert.match(
    crapper,
    /complexity only: coverage command `python -m coverage run --data-file=target\/coverage\/python\/\.coverage -m pytest` exited 2/,
  );
  assert.doesNotMatch(crapper, /coverage lcov/, crapper);
});

test("a default coverage plan whose second step fails names only that step", () => {
  const repo = makeRepo(
    { "pyproject.toml": "[project]\nname = 'p'\n" },
    { "src/p.py": "# // crap p 2 1\n" },
  );
  writeFileSync(path.join(repo, ".git/info/exclude"), ".venv/\n");
  writeExecutable(
    path.join(repo, ".venv/bin/python"),
    `#!/bin/sh\ncase "$*" in *"coverage lcov"*) exit 3 ;; esac\nexit 0\n`,
  );
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const crapper = toolSection(run.facts, "crapper");
  assert.match(
    crapper,
    /complexity only: coverage command `python -m coverage lcov --data-file=target\/coverage\/python\/\.coverage -o target\/coverage\/python\/lcov\.info` exited 3/,
  );
  assert.doesNotMatch(crapper, /coverage run/, crapper);
});

test("a Python group with no venv names the PATH interpreter in its coverage command", () => {
  const repo = makeRepo(
    { "pyproject.toml": "[project]\nname = 'p'\n" },
    { "src/p.py": "# // crap p 2 1\n" },
  );
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  const bin = fakeBin();
  writeExecutable(
    path.join(bin, "python3"),
    `#!/bin/sh\ncase "$2" in *"import pytest_cov"|*"import xdist") exit 1 ;; esac\ncase "$1" in -m) shift ;; -c) shift 2 ;; esac\ncase "$*" in "coverage lcov "*) mkdir -p target/coverage/python && echo TN: > target/coverage/python/lcov.info ;; esac\nexit 0\n`,
  );

  const run = runMetrics(repo, home, { binDir: bin });

  assert.equal(run.status, 0, run.stderr);
  assert.ok(
    run.facts.includes(
      "— coverage: python3 -m coverage run --data-file=target/coverage/python/.coverage -m pytest && python3 -m coverage lcov --data-file=target/coverage/python/.coverage -o target/coverage/python/lcov.info\n",
    ),
    run.facts,
  );
});

const PYTEST_PLUGIN_CASES: { name: string; missing: string[]; run: string }[] = [
  {
    name: "neither plugin",
    missing: ["pytest_cov", "xdist"],
    run: "coverage run --data-file=target/coverage/python/.coverage -m pytest",
  },
  {
    name: "pytest-cov only",
    missing: ["xdist"],
    run: "coverage run --data-file=target/coverage/python/.coverage -m pytest -p pytest_cov --no-cov",
  },
  {
    name: "xdist only",
    missing: ["pytest_cov"],
    run: "coverage run --data-file=target/coverage/python/.coverage -m pytest -p xdist -n 0",
  },
  {
    name: "both plugins",
    missing: [],
    run: "coverage run --data-file=target/coverage/python/.coverage -m pytest -p pytest_cov --no-cov -p xdist -n 0",
  },
  {
    name: "both plugins without pytest",
    missing: ["pytest"],
    run: "coverage run --data-file=target/coverage/python/.coverage -m unittest discover",
  },
];

for (const c of PYTEST_PLUGIN_CASES) {
  test(`the default Python coverage run turns off the pytest plugins it can import: ${c.name}`, () => {
    const repo = makeRepo(
      { "pyproject.toml": "[project]\nname = 'p'\n" },
      { "src/p.py": "# // crap p 2 1\n" },
    );
    const home = tempDir("harry-metrics-home-");
    installCrapper(home);
    const bin = fakeBin();
    const fails = c.missing.map((m) => `*"import ${m}") exit 1 ;;`).join(" ");
    writeExecutable(
      path.join(bin, "python3"),
      `#!/bin/sh\ncase "$2" in ${fails} esac\ncase "$1" in -m) shift ;; -c) shift 2 ;; esac\ncase "$1" in coverage) echo "$*" >> "$(dirname "$0")/coverage-calls.log" ;; esac\ncase "$*" in "coverage lcov "*) mkdir -p target/coverage/python && echo TN: > target/coverage/python/lcov.info ;; esac\nexit 0\n`,
    );

    const run = runMetrics(repo, home, { binDir: bin });

    assert.equal(run.status, 0, run.stderr);
    const lcov =
      "coverage lcov --data-file=target/coverage/python/.coverage -o target/coverage/python/lcov.info";
    assert.equal(readFileSync(path.join(bin, "coverage-calls.log"), "utf8"), `${c.run}\n${lcov}\n`);
    assert.ok(
      run.facts.includes(`— coverage: python3 -m ${c.run} && python3 -m ${lcov}\n`),
      run.facts,
    );
  });
}

function twoPackageRepo(): string {
  return makeRepo(
    {
      "packages/x/package.json": PKG,
      "packages/y/package.json": PKG,
    },
    {
      "packages/x/src/x.ts": "export const x = 1; // mut 1 0 killed\n",
      "packages/y/src/y.ts": "export const y = 1; // mut 1 0 killed\n",
    },
  );
}

test("--coverage-command with two group dirs in scope and no --only exits naming them and runs nothing", () => {
  const repo = twoPackageRepo();
  const home = mutatorHome();
  installStub(home, "dryer", DRYER_ALL_PAIRS);
  const bin = fakeBin();

  const run = runMetrics(repo, home, {
    binDir: bin,
    extra: ["--coverage-command", "make check"],
  });

  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /2 are in scope: packages\/x, packages\/y\. Pick one with --only/);
  assert.deepEqual(calls(home, "crapper"), []);
  assert.deepEqual(calls(home, "dryer"), []);
  assert.deepEqual(pmCalls(bin), []);
  assert.equal(run.facts, "");
});

test("--only <dir> limits the run to the groups at that dir", () => {
  const repo = twoPackageRepo();
  const home = mutatorHome();
  const bin = fakeBin();

  const run = runMetrics(repo, home, {
    mutate: "packages/x/src/x.ts",
    binDir: bin,
    extra: ["--only", "packages/x", "--test-command", "make check"],
  });

  assert.equal(run.status, 0, run.stderr);
  const px = path.join(repo, "packages/x");
  assert.deepEqual(
    mutatorRuns(home).map((c) => argAfter(c.args, "--test-command")),
    ["cd 'packages/x' && make check"],
  );
  assert.deepEqual(
    pmCalls(bin).map((c) => c.cwd),
    [px],
  );
  assert.doesNotMatch(run.facts, /packages\/y/);
});

test("--only . with --coverage-command covers every group at the root, one per language", () => {
  const repo = makeRepo(
    { "package.json": PKG, "pyproject.toml": "[project]\nname = 'p'\n" },
    {
      "src/a.ts": "export const a = 1; // mut 1 0 killed\n",
      "src/p.py": "A = 1  # // mut 1 0 killed\n",
    },
  );
  const home = mutatorHome();

  const run = runMetrics(repo, home, {
    mutate: "src/p.py",
    binDir: fakeBin(),
    extra: ["--only", ".", "--test-command", "make check", "--coverage-command", "true"],
  });

  assert.equal(run.status, 0, run.stderr);
  const groups = outline(toolSection(run.facts, "crapper")).filter((l) => l.level === 3);
  assert.deepEqual(
    groups.map((l) => l.title.split(" — ")[0]),
    ["(repo root)", "(repo root)"],
    run.facts,
  );
  assert.deepEqual(
    mutatorRuns(home).map((c) => c.args.at(-1)),
    ["src/p.py"],
  );
});

for (const [args, message] of [
  [["--audit", "--base", "main", "--out", "out"], "metrics --audit takes no --base."],
  [["--audit"], "metrics requires --out <file|dir>."],
  [
    ["--base", "main", "--run-tests", "--out", "facts.md"],
    "--run-tests applies only to metrics --audit.",
  ],
  [["--out", "facts.md"], "metrics requires --base <ref> (or --audit)."],
  [["--base", "main"], "metrics requires --out <file|dir>."],
] as [string[], string][])
  test(`metrics ${args.join(" ")} is refused and runs nothing`, () => {
    const repo = collisionRepo();
    const home = mutatorHome();
    const bin = fakeBin();

    const res = runCli(repo, home, bin, args);

    assert.notEqual(res.status, 0, res.stdout);
    assert.ok(res.stderr.includes(message), res.stderr);
    assert.deepEqual([calls(home, "mutator"), pmCalls(bin)], [[], []]);
  });

test("unit-only flags are refused with --audit, and --plan with --out", () => {
  const repo = collisionRepo();
  const home = mutatorHome();
  const audit = runAudit(repo, home, fakeBin(), ["--mutate", "src/a.ts"]);
  assert.notEqual(audit.status, 0);
  assert.match(audit.stderr, /--mutate applies only to metrics --base/);

  const plan = runMetrics(repo, home, { binDir: fakeBin(), extra: ["--plan"] });
  assert.notEqual(plan.status, 0);
  assert.match(plan.stderr, /--plan writes no file; drop --out/);
  assert.deepEqual(calls(home, "mutator"), []);
});
