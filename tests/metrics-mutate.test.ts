import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import {
  argAfter,
  calls,
  DRYER_ALL_PAIRS,
  fakeBin,
  installStub,
  lastLine,
  MUTATOR_FROM_MARKERS,
  makeRepo,
  mutatedFiles,
  mutatorHome,
  mutatorRuns,
  overlayChecks,
  PKG,
  pmCalls,
  runMetrics,
  runPlan,
  status,
  tempDir,
  toolSection,
} from "./metrics-harness.ts";
import { outline } from "./section.ts";

/** `src/a.ts` holds five changed-line sites, one uncovered; `src/b.ts` one. */
function twoFileRepo(): string {
  return makeRepo(
    { "package.json": PKG, "src/old.ts": "export const old = 1; // mut 1 0 killed\n" },
    {
      "src/a.ts": [
        "export const a = 1 + 2; // mut 1 0 killed // mut + - killed",
        "export const b = 3 + 4; // mut 3 0 killed // mut + - survived",
        "export const c = 5; // mut 5 0 uncovered",
        "",
      ].join("\n"),
      "src/b.ts": "export const d = 1; // mut 1 0 survived\n",
      "tests/a.test.ts": "export const t = 1; // mut 1 0 killed\n",
    },
  );
}

function twoPackageRepo(): string {
  return makeRepo(
    { "packages/x/package.json": PKG, "packages/y/package.json": PKG },
    {
      "packages/x/src/x.ts": "export const x = 1; // mut 1 0 killed\n",
      "packages/y/src/y.ts": "export const y = 1; // mut 1 0 killed\n",
    },
  );
}

const nothingRan = (home: string, bin: string) => {
  for (const tool of ["dryer", "crapper", "mutator"])
    assert.deepEqual([...calls(home, tool), ...calls(home, tool, ".venv/bin")], [], tool);
  assert.deepEqual(pmCalls(bin), []);
};

test("without --mutate a run starts no mutator process, and the facts name mutator not requested", () => {
  const home = mutatorHome();
  const bin = fakeBin();

  const run = runMetrics(twoFileRepo(), home, { binDir: bin });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual([...calls(home, "mutator"), ...calls(home, "mutator", ".venv/bin")], []);
  assert.match(run.facts, /^Tools: .* · crapper ran · mutator not requested$/m);
  assert.match(toolSection(run.facts, "mutator"), /not requested: `--mutate <file>`/);
  assert.equal(pmCalls(bin).length, 1, "crapper's coverage run still runs");
});

test("without --mutate an absent mutator reads not requested too, and starts no coverage run of its own", () => {
  const home = tempDir("harry-metrics-home-");
  const bin = fakeBin();

  const run = runMetrics(twoFileRepo(), home, { binDir: bin });

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.facts, /^Tools: .* · mutator not requested$/m);
  assert.deepEqual(pmCalls(bin), []);
});

test("--mutate runs every covered changed-line site of the named file and no site of another", () => {
  const repo = twoFileRepo();
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin(), extra: ["--mutate", "src/a.ts"] });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(mutatedFiles(home), [["src/a.ts"]]);
  assert.equal(argAfter(mutatorRuns(home)[0].args, "--lines"), "1,2,3");
  assert.deepEqual(
    overlayChecks(home).map((args) => args[2]),
    ["src/a.ts"],
  );
  assert.match(run.facts, / · Mutate: src\/a\.ts$/m);
  const mutator = toolSection(run.facts, "mutator");
  assert.match(
    mutator,
    /^Sites on changed lines: 5 · run: 4 · not run \(uncovered\): 1 · not measured: 0$/m,
    mutator,
  );
  assert.match(mutator, /^- src\/a\.ts:2 `\+` → `-`/m, mutator);
  assert.doesNotMatch(mutator, /src\/b\.ts/, mutator);
});

test("--mutate takes a path written with a leading ./", () => {
  const home = mutatorHome();

  const run = runMetrics(twoFileRepo(), home, {
    binDir: fakeBin(),
    extra: ["--mutate", "./src/b.ts"],
  });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(mutatedFiles(home), [["src/b.ts"]]);
});

for (const [what, file] of [
  ["a source file the unit did not change", "src/old.ts"],
  ["a file that does not exist", "src/none.ts"],
  ["a changed test file", "tests/a.test.ts"],
  ["a directory", "src"],
]) {
  test(`--mutate with ${what} exits non-zero naming it and runs nothing, --plan included`, () => {
    const repo = twoFileRepo();
    const home = mutatorHome();
    installStub(home, "dryer", DRYER_ALL_PAIRS);
    const bin = fakeBin();

    const run = runMetrics(repo, home, { binDir: bin, extra: ["--mutate", file] });
    const plan = runPlan(repo, home, bin, ["--mutate", file]);

    for (const res of [run, plan]) {
      assert.notEqual(res.status, 0);
      assert.ok(
        res.stderr.includes(`--mutate ${file} is not a changed source file`),
        `${res.stderr}`,
      );
    }
    assert.equal(run.facts, "");
    nothingRan(home, bin);
  });
}

test("--mutate with a changed file outside --only's dir exits naming both and runs nothing", () => {
  const home = mutatorHome();
  const bin = fakeBin();

  const run = runMetrics(twoPackageRepo(), home, {
    binDir: bin,
    extra: ["--only", "packages/y", "--mutate", "packages/x/src/x.ts"],
  });

  assert.notEqual(run.status, 0);
  assert.match(
    run.stderr,
    /--mutate packages\/x\/src\/x\.ts is not a changed source file under --only packages\/y/,
  );
  nothingRan(home, bin);
});

test("--mutate reaches a package's file, and --test-command needs no --only beside another changed package", () => {
  const repo = twoPackageRepo();
  const home = mutatorHome();

  const run = runMetrics(repo, home, {
    binDir: fakeBin(),
    extra: ["--mutate", "packages/x/src/x.ts", "--test-command", "make check"],
  });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    mutatorRuns(home).map((c) => [argAfter(c.args, "--test-command"), c.args.at(-1)]),
    [["cd 'packages/x' && make check", "packages/x/src/x.ts"]],
  );
  assert.deepEqual(
    outline(toolSection(run.facts, "mutator"))
      .filter((l) => l.level === 3)
      .map((l) => l.title),
    ["packages/x — uncovered lines skipped"],
  );
});

test("with only mutator installed, coverage runs in the named file's package alone", () => {
  const repo = twoPackageRepo();
  const home = tempDir("harry-metrics-home-");
  installStub(home, "mutator", MUTATOR_FROM_MARKERS);
  const bin = fakeBin();

  const run = runMetrics(repo, home, {
    binDir: bin,
    extra: ["--mutate", "packages/y/src/y.ts"],
  });
  const plan = runPlan(repo, home, fakeBin(), ["--mutate", "packages/y/src/y.ts"]);

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    pmCalls(bin).map((c) => c.cwd),
    [path.join(repo, "packages/y")],
  );
  assert.match(lastLine(plan.stdout), /^Estimate: 1 coverage run \+ 1 baseline \+ /, plan.stdout);
});

test("--plan --mutate estimates the named file's sites alone, running and writing nothing", () => {
  const repo = twoFileRepo();
  const home = mutatorHome();
  const bin = fakeBin();
  const before = status(repo);

  const res = runPlan(repo, home, bin, ["--mutate", "src/a.ts"]);

  assert.equal(res.status, 0, res.stderr);
  assert.match(
    res.stdout,
    /^- src\/a\.ts: 5 on changed lines, 3 workers, 2 rounds, 3 check runs/m,
    res.stdout,
  );
  assert.doesNotMatch(res.stdout, /src\/b\.ts/, res.stdout);
  assert.match(res.stdout, /^Cores: 3$/m);
  assert.match(res.stdout, /^Load average: 1 min \d+\.\d\d · 5 min \d+\.\d\d$/m);
  assert.equal(
    lastLine(res.stdout),
    "Estimate: 1 coverage run + 1 baseline + 5 test-command rounds (2 for mutants, 3 for overlay checks)",
  );
  assert.deepEqual([...mutatorRuns(home), ...overlayChecks(home), ...pmCalls(bin)], []);
  assert.equal(status(repo), before);
});

test("--plan without --mutate counts no mutator work and starts no mutator process", () => {
  const home = mutatorHome();

  const res = runPlan(twoFileRepo(), home, fakeBin());

  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^- mutator not requested/m, res.stdout);
  assert.equal(lastLine(res.stdout), "Estimate: 1 coverage run");
  assert.deepEqual(calls(home, "mutator"), []);
});

test("--max-mutants is an unknown flag", () => {
  const home = mutatorHome();
  const bin = fakeBin();

  const run = runMetrics(twoFileRepo(), home, { binDir: bin, extra: ["--max-mutants", "1"] });

  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /Unknown flag --max-mutants for 'metrics'/);
  nothingRan(home, bin);
});

for (const [flag, value] of [
  ["--test-command", "make check"],
  ["--max-workers", "2"],
]) {
  test(`${flag} without --mutate exits saying so and runs nothing`, () => {
    const home = mutatorHome();
    const bin = fakeBin();

    const run = runMetrics(twoFileRepo(), home, { binDir: bin, extra: [flag, value] });

    assert.notEqual(run.status, 0);
    assert.ok(run.stderr.includes(`${flag} applies only with --mutate <file>.`), run.stderr);
    nothingRan(home, bin);
  });
}
