import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  argAfter,
  BAD_ANSWERS,
  COVERING,
  calls,
  collisionRepo,
  fakeBin,
  makeRepo,
  mutatedFiles,
  mutatorHome,
  mutatorRuns,
  overlayChecks,
  PKG,
  runMetrics,
  status,
  toolSection,
} from "./metrics-harness.ts";
import { headingSection } from "./section.ts";

test("mutator runs each file on its own changed lines only, whatever lines another file changed", () => {
  const repo = collisionRepo();
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const runs = mutatorRuns(home);
  assert.deepEqual(
    runs.map((r) => [r.args.at(-1), argAfter(r.args, "--lines")]),
    [
      ["src/a.ts", "5"],
      ["src/b.ts", "2"],
    ],
  );
  const mutator = toolSection(run.facts, "mutator");
  assert.doesNotMatch(mutator, /src\/b\.ts:5/, mutator);
  assert.match(mutator, /No mutant survived\./, mutator);
  assert.match(mutator, /Sites on changed lines: 2 · run: 2 · /, mutator);
});

test("a file with a covering list runs its mutants on it, the next one on the whole suite, and the facts say which and why", () => {
  const repo = makeRepo(
    { "package.json": PKG },
    {
      "src/a.ts": "export const a = 1 > 0; // mut > >= survived // overlay covering\n",
      "src/b.ts": "export const b = 2 > 0; // mut > >= survived\n",
    },
  );
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    mutatorRuns(home).map((r) => [r.args.at(-1), argAfter(r.args, "--test-command")]),
    [
      ["src/a.ts", COVERING.command],
      ["src/b.ts", "npm test"],
    ],
  );
  const mutator = toolSection(run.facts, "mutator");
  assert.match(
    mutator,
    /^Tests per mutant:\n- src\/a\.ts: 2 covering test files, then the whole suite to confirm a survivor\n- src\/b\.ts: the whole suite: no test file was named:\n {4}see the log$/m,
    mutator,
  );
  assert.match(mutator, /src\/a\.ts:1 `>` → `>=`/, mutator);
  assert.match(mutator, /src\/b\.ts:1 `>` → `>=`/, mutator);
});

test("a covering list the per-test map could not narrow says why beside its count", () => {
  const repo = makeRepo(
    { "package.json": PKG },
    { "src/a.ts": "export const a = 1 > 0; // mut > >= survived // overlay covering-note\n" },
  );
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const mutator = toolSection(run.facts, "mutator");
  assert.match(
    mutator,
    /^- src\/a\.ts: 2 covering test files \(the canary's list: no covering test file ran a function of it\), then the whole suite to confirm a survivor$/m,
    mutator,
  );
  assert.doesNotMatch(mutator, /No per-test coverage map/, mutator);
});

test("a whole-suite fallback after the per-test map could not narrow says both why, on its first line", () => {
  const repo = makeRepo(
    { "package.json": PKG },
    { "src/a.ts": "export const a = 1 > 0; // mut > >= survived // overlay whole-note\n" },
  );
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const mutator = toolSection(run.facts, "mutator");
  assert.match(
    mutator,
    /^- src\/a\.ts: the whole suite \(the canary's list: no covering test file ran a function of it\): no test file was named:$/m,
    mutator,
  );
});

test("with --coverage-command the overlay check builds no per-test map, and the facts say so once", () => {
  const repo = makeRepo(
    { "package.json": PKG },
    { "src/a.ts": "export const a = 1 > 0; // mut > >= survived // overlay covering\n" },
  );
  const home = mutatorHome();

  const run = runMetrics(repo, home, {
    binDir: fakeBin(),
    extra: ["--coverage-command", "npm test"],
  });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    overlayChecks(home).map((args) => args.at(-1)),
    [""],
  );
  const mutator = toolSection(run.facts, "mutator");
  assert.equal(
    mutator.match(
      /^No per-test coverage map: --coverage-command is given, so covering lists are the canary's\.$/gm,
    )?.length,
    1,
    mutator,
  );
});

test("a group that is not Node gets no per-test map, and the facts say so once", () => {
  const repo = makeRepo(
    { "pyproject.toml": "[project]\nname = 'p'\n" },
    { "src/b.py": "B = 1 > 0  # // mut > >= survived // overlay covering\n" },
  );
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    overlayChecks(home).map((args) => args.at(-1)),
    [""],
  );
  const mutator = toolSection(run.facts, "mutator");
  assert.equal(
    mutator.match(
      /^No per-test coverage map: not a Node group, so covering lists are the canary's\.$/gm,
    )?.length,
    1,
    mutator,
  );
});

test("a group none of whose files ran a mutant has no tests-per-mutant facts, the missing map included", () => {
  const repo = makeRepo(
    { "pyproject.toml": "[project]\nname = 'p'\n" },
    { "src/b.py": "B = 1 > 0  # // mut > >= survived // overlay baseline-fail\n" },
  );
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const mutator = toolSection(run.facts, "mutator");
  assert.match(mutator, /not measured/, mutator);
  assert.doesNotMatch(mutator, /Tests per mutant:|No per-test coverage map/, mutator);
});

/** `src/a.ts` passes the overlay check; `src/b.ts` carries `mark`. Both change line 1. */
function overlayRepo(mark: string): string {
  return makeRepo(
    { "package.json": PKG },
    {
      "src/a.ts": "export const a = 1 > 0; // mut > >= survived\n",
      "src/b.ts": `export const b = 2 > 0; // mut > >= survived ${mark}\n`,
    },
  );
}

test("a file whose baseline fails in mutator is listed failed, and the files around it keep their outcomes", () => {
  const repo = makeRepo(
    { "package.json": PKG },
    {
      "src/a.ts": "export const a = 1 > 0; // mut > >= survived\n",
      "src/b.ts": "export const b = 2 > 0; // mut > >= survived // mut 2 0 killed // mutator red\n",
      "src/c.ts": "export const c = 3 > 0; // mut > >= survived\n",
    },
  );

  const run = runMetrics(repo, mutatorHome(), { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const mutator = toolSection(run.facts, "mutator");
  assert.match(mutator, /src\/a\.ts:1 `>` → `>=`/, mutator);
  assert.match(mutator, /src\/c\.ts:1 `>` → `>=`/, mutator);
  assert.match(
    mutator,
    /^Tests per mutant:\n- src\/a\.ts: .*\n {4}see the log\n- src\/c\.ts: .*\n {4}see the log\n\nFailed:\n- src\/b\.ts: baseline tests fail\n {4}baseline failed\n {4}flaky: 1 of 9$/m,
    mutator,
  );
  assert.match(
    mutator,
    /Sites on changed lines: 4 · run: 2 · not run \(uncovered\): 0 · failed: 2 · not measured: 0 · /,
    mutator,
  );
});

test("a file whose sites are all uncovered is not listed as having run any test", () => {
  const repo = makeRepo(
    { "package.json": PKG },
    {
      "src/a.ts": "export const a = 1 > 0; // mut > >= survived\n",
      "src/b.ts": "export const b = 2 > 0; // mut > >= uncovered\n",
    },
  );

  const run = runMetrics(repo, mutatorHome(), { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const mutator = toolSection(run.facts, "mutator");
  assert.match(mutator, /run: 1 · not run \(uncovered\): 1 · /, mutator);
  assert.match(mutator, /^- src\/a\.ts: the whole suite/m, mutator);
  assert.doesNotMatch(mutator, /^- src\/b\.ts: /m, mutator);
});

test("every handed file is checked in mutator's worker with the command mutator gets, before mutator runs", () => {
  const repo = collisionRepo();
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const checks = overlayChecks(home);
  for (const [script] of checks) {
    assert.ok(
      path.isAbsolute(script) && script.endsWith("/src/lib/metrics/overlay-check.py"),
      script,
    );
    assert.ok(existsSync(script), script);
  }
  assert.deepEqual(
    checks.map(([, ...rest]) => rest),
    [
      [repo, "src/a.ts", "npm test", "", "map"],
      [repo, "src/b.ts", "npm test", "", "map"],
    ],
  );
  assert.deepEqual(mutatedFiles(home), [["src/a.ts"], ["src/b.ts"]]);
  assert.doesNotMatch(toolSection(run.facts, "mutator"), /Not measured/);
});

test("a file no test sees in mutator's worker is listed not measured, never as survivors", () => {
  const repo = overlayRepo("// overlay unseen");
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const mutator = toolSection(run.facts, "mutator");
  assert.match(
    mutator,
    /^Not measured:\n- src\/b\.ts: not measured: no test sees this file in mutator's worker$/m,
    mutator,
  );
  assert.doesNotMatch(mutator, /src\/b\.ts:1 `>`/, mutator);
  assert.match(mutator, /src\/a\.ts:1 `>` → `>=`/, mutator);
  assert.match(
    mutator,
    /Sites on changed lines: 2 · run: 1 · not run \(uncovered\): 0 · not measured: 1 · /,
    mutator,
  );
  assert.deepEqual(mutatedFiles(home), [["src/a.ts"]]);
});

test("a file whose tests fail in mutator's worker without a mutant is listed not measured with the tail, and mutator never runs it", () => {
  const repo = overlayRepo("// overlay baseline-fail");
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const mutator = toolSection(run.facts, "mutator");
  assert.match(
    mutator,
    /^- src\/b\.ts: not measured: tests fail in mutator's worker without a mutant\n {4}not ok 1 - reads dist\/x\.txt\n {4}ENOENT: dist\/x\.txt$/m,
    mutator,
  );
  assert.doesNotMatch(mutator, /src\/b\.ts:1 `>`/, mutator);
  assert.deepEqual(mutatedFiles(home), [["src/a.ts"]]);
});

test("with every handed file not measured, mutator does not run and the section says so", () => {
  const repo = makeRepo(
    { "package.json": PKG },
    { "src/b.ts": "export const b = 2 > 0; // mut > >= survived // overlay unseen\n" },
  );
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(mutatorRuns(home), []);
  const mutator = toolSection(run.facts, "mutator");
  assert.match(mutator, /run: 0 · not run \(uncovered\): 0 · not measured: 1 · /, mutator);
  assert.match(mutator, /- src\/b\.ts: not measured: no test sees/, mutator);
  assert.match(mutator, /^No mutant ran\.$/m, mutator);
  assert.doesNotMatch(mutator, /No mutant survived/, mutator);
});

test("an overlay check that crashes or prints no JSON fails the mutator section with its tail", () => {
  const repo = overlayRepo("// overlay crash");
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const mutator = toolSection(run.facts, "mutator");
  assert.match(
    mutator,
    /failed: overlay check of src\/b\.ts exited 1 with no verdict\nTraceback: overlay boom/,
    mutator,
  );
  assert.doesNotMatch(mutator, /No mutant survived|Not measured/, mutator);
  assert.deepEqual(mutatorRuns(home), []);
});

test("an overlay check that errors in one group fails the whole mutator section, the other group's files included", () => {
  const repo = makeRepo(
    {
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "packages/x/package.json": PKG,
      "packages/y/package.json": PKG,
    },
    {
      "packages/x/src/x.ts": "export const x = 1; // mut 1 0 killed\n",
      "packages/y/src/y.ts": "export const y = 1; // mut 1 0 killed // overlay crash\n",
    },
  );
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const mutator = toolSection(run.facts, "mutator");
  assert.match(
    mutator,
    /failed: packages\/y: overlay check of src\/y\.ts exited 1 with no verdict\nTraceback: overlay boom/,
    mutator,
  );
  assert.doesNotMatch(mutator, /### packages\/x/, mutator);
  assert.deepEqual(mutatorRuns(home), []);
});

test("two groups' files at the same group-relative path are each checked and reported in their own section", () => {
  const repo = makeRepo(
    {
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "packages/x/package.json": PKG,
      "packages/y/package.json": PKG,
    },
    {
      "packages/x/src/index.ts": "export const x = 1; // mut 1 0 killed // overlay unseen\n",
      "packages/y/src/index.ts": "export const y = 1; // mut 1 0 killed\n",
    },
  );
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    overlayChecks(home).map((args) => [args[1], args[2], args[4]]),
    [
      [repo, "packages/x/src/index.ts", "packages/x"],
      [repo, "packages/y/src/index.ts", "packages/y"],
    ],
  );
  const mutator = toolSection(run.facts, "mutator");
  const x = headingSection(mutator, "mutator section", /### packages\/x\b/);
  const y = headingSection(mutator, "mutator section", /### packages\/y\b/);
  assert.match(x, /^- packages\/x\/src\/index\.ts: not measured: no test sees/m, mutator);
  assert.match(y, /Sites on changed lines: 1 · run: 1 · /, mutator);
  assert.doesNotMatch(y, /Not measured/, mutator);
});

test("an interrupt during a non-root group's overlay check exits 128+signal, not a failed section", () => {
  const repo = makeRepo(
    {
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "packages/x/package.json": PKG,
      "packages/y/package.json": PKG,
    },
    {
      "packages/x/src/x.ts": "export const x = 1; // mut 1 0 killed\n",
      "packages/y/src/y.ts": "export const y = 1; // mut 1 0 killed // overlay interrupt\n",
    },
  );
  const home = mutatorHome();
  const before = status(repo);

  const run = runMetrics(repo, home, { binDir: fakeBin(), detached: true });

  assert.equal(run.status, 130, `signal ${run.signal}\n${run.stderr}`);
  assert.match(run.stderr, /interrupted/i);
  assert.equal(status(repo), before);
  const interrupted = calls(home, "mutator", ".venv/bin").at(-1);
  assert.ok(interrupted, "no overlay check ran");
  assert.equal(existsSync(interrupted.cwd), false, `${interrupted.cwd} was left behind`);
});

for (const name of Object.keys(BAD_ANSWERS)) {
  test(`an overlay check that exits 0 with no verdict (${name}) fails the mutator section, never reads as a pass`, () => {
    const repo = overlayRepo(`// overlay prints ${name}`);
    const home = mutatorHome();

    const run = runMetrics(repo, home, { binDir: fakeBin() });

    assert.equal(run.status, 0, run.stderr);
    const mutator = toolSection(run.facts, "mutator");
    assert.match(mutator, /failed: overlay check of src\/b\.ts exited 0 with no verdict/, mutator);
    assert.deepEqual(mutatorRuns(home), []);
  });
}

test("a Python package whose default test command cannot be resolved is listed not measured, and the other groups keep their outcomes", () => {
  const repo = makeRepo(
    { "package.json": PKG, "pkg/pyproject.toml": "[project]\nname = 'p'\n" },
    {
      "src/a.ts": "export const a = 1 > 0; // mut > >= survived\n",
      "pkg/src/b.py": "B = 1 > 0  # // mut > >= killed // overlay default-fail\n",
    },
  );
  const home = mutatorHome();

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.facts, /^Tools: .* · mutator ran/m, run.facts);
  const mutator = toolSection(run.facts, "mutator");
  assert.match(mutator, /^- src\/a\.ts:1 `>` → `>=`/m, mutator);
  assert.match(
    mutator,
    /^- pkg\/src\/b\.py: not measured: the default test command of src\/b\.py exited 1 with none$/m,
    mutator,
  );
  assert.match(mutator, /^ {4}Traceback: no default$/m, mutator);
});
