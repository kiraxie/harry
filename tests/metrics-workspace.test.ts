import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { toolClone, venvPython } from "../scripts/lib/tools.mjs";
import {
  argAfter,
  calls,
  DRYER_ALL_PAIRS,
  fakeBin,
  installCrapper,
  installStub,
  lastLine,
  MUTATOR_FROM_MARKERS,
  makeRepo,
  mutatorHome,
  mutatorRuns,
  overlayChecks,
  PKG,
  pmCalls,
  runAudit,
  runMetrics,
  runPlan,
  scorerCalls,
  tempDir,
  toolSection,
  write,
  writeExecutable,
} from "./metrics-harness.ts";
import { GRAMMAR_HOME, linkRealTool, realTool } from "./real-tools.ts";
import { headingSection } from "./section.ts";

const REAL_MUTATOR = realTool("mutator", (name) => venvPython(toolClone(name)));
const REAL_CRAPPER = realTool("crapper", (name) => venvPython(toolClone(name)));

const INSTALL_FIRST = {
  pnpm_config_verify_deps_before_run: "install",
  PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: "install",
};
const NO_INSTALL = { pnpm_config_verify_deps_before_run: "false" };

test("every tool and coverage command metrics starts has pnpm's install-before-run off, whatever the caller's environment says", () => {
  const repo = makeRepo(
    { "package.json": PKG },
    { "src/a.ts": "// crap a 2 1\nexport const a = 1; // mut 1 0 killed\n" },
  );
  const home = tempDir("harry-metrics-home-");
  installStub(home, "dryer", DRYER_ALL_PAIRS);
  installCrapper(home);
  installStub(home, "mutator", MUTATOR_FROM_MARKERS);

  const bin = fakeBin();

  const run = runMetrics(repo, home, { mutate: "src/a.ts", binDir: bin, env: INSTALL_FIRST });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    pmCalls(bin).map((c) => [c.args.join(" "), c.verifyDeps]),
    [["run coverage", NO_INSTALL]],
  );
  for (const [tool, rel] of [
    ["dryer", ""],
    ["crapper", ".venv/bin"],
    ["mutator", ""],
    ["mutator", ".venv/bin"],
  ]) {
    const seen = calls(home, tool, rel).map((c) => c.verifyDeps);
    assert.ok(seen.length > 0, `${tool}/${rel} never ran`);
    for (const env of seen) assert.deepEqual(env, NO_INSTALL, `${tool}/${rel}`);
  }
});

test("the test command in a worker the real mutator builds has pnpm's install-before-run off", {
  skip: REAL_MUTATOR.absent,
}, () => {
  const repo = makeRepo(
    { "package.json": PKG, "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" },
    { "src/a.mjs": "export const a = 1; // mut 1 0 killed\n" },
  );
  const home = mutatorHome();
  writeExecutable(
    path.join(home, ".claude/harry/tools/mutator/.venv/bin/python"),
    `#!/bin/sh\nexec "${REAL_MUTATOR.python}" "$@"\n`,
  );
  const bin = tempDir("harry-metrics-bin-");
  const log = path.join(bin, "pnpm.log");
  writeExecutable(
    path.join(bin, "pnpm"),
    `#!/bin/sh\necho "$pnpm_config_verify_deps_before_run,$PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN $PWD" >> "${log}"\n`,
  );

  const run = runMetrics(repo, home, {
    mutate: "src/a.mjs",
    binDir: bin,
    env: INSTALL_FIRST,
    extra: ["--coverage-command", "true"],
  });

  assert.equal(run.status, 0, run.stderr);
  const inWorker = readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .filter((l) => l.includes("/target/mutation-workers/"));
  assert.ok(inWorker.length > 0, "no pnpm run in a worker");
  assert.deepEqual([...new Set(inWorker.map((l) => l.split(" ")[0]))], ["false,"]);
});

const pkg = (scripts: Record<string, string>) => JSON.stringify({ scripts });

test("a package with no test script is measured from the nearest ancestor that has one, one with its own from its own dir", () => {
  const repo = makeRepo(
    {
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "package.json": PKG,
      "libs/package.json": PKG,
      "libs/core/package.json": pkg({ build: "tsc" }),
      "libs/broken/package.json": "{",
      "apps/web/package.json": pkg({ coverage: "c8 node --test" }),
      "apps/own/package.json": PKG,
    },
    Object.fromEntries(
      ["libs/core", "libs/broken", "apps/web", "apps/own"].map((dir) => [
        `${dir}/src/${path.basename(dir)}.ts`,
        "export const a = 1; // mut 1 0 killed\n",
      ]),
    ),
  );
  const home = mutatorHome();
  const bin = fakeBin();

  const run = runMetrics(repo, home, { binDir: bin });

  assert.equal(run.status, 0, run.stderr);
  const at = (dir: string) => path.join(repo, dir);
  assert.deepEqual(
    pmCalls(bin).map((c) => [c.bin, c.args.join(" "), c.cwd]),
    [
      ["pnpm", "run coverage", repo],
      ["pnpm", "run coverage", at("apps/own")],
      ["pnpm", "run coverage", at("libs")],
    ],
  );
  const commands = {
    "apps/web/src/web.ts": "pnpm test",
    "apps/own/src/own.ts": "cd 'apps/own' && pnpm test",
    "libs/broken/src/broken.ts": "cd 'libs' && pnpm test",
    "libs/core/src/core.ts": "cd 'libs' && pnpm test",
  };
  for (const [file, command] of Object.entries(commands)) {
    const own = tempDir("harry-metrics-home-");
    installStub(own, "mutator", MUTATOR_FROM_MARKERS);
    const mutated = runMetrics(repo, own, { mutate: file, binDir: fakeBin() });
    assert.equal(mutated.status, 0, mutated.stderr);
    assert.deepEqual(
      mutatorRuns(own).map((c) => [
        argAfter(c.args, "--root"),
        argAfter(c.args, "--test-command"),
        c.args.at(-1),
      ]),
      [[repo, command, file]],
    );
  }
});

/** Crapper names a module by its path after `src/`, so both files here are its `index`. */
function sameNamedModules(): string {
  const main = (cc: number) => `// crap main ${cc} 0\nfunction main() { return ${cc}; }\n`;
  return makeRepo(
    {
      "package.json": PKG,
      "packages/a/package.json": "{}\n",
      "packages/b/package.json": "{}\n",
      "src/own.ts": "export const own = 1;\n",
      "tests/index.ts": "export const t = 1;\n",
      "packages/a/src/index.ts": main(11),
      "packages/b/src/index.ts": main(3),
    },
    { "packages/a/src/index.ts": main(12), "packages/b/src/index.ts": main(4) },
  );
}

test("two packages measured from one dir keep their same-named functions apart", () => {
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);

  const run = runMetrics(sameNamedModules(), home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    scorerCalls(home).map(({ mode, namesakes }) => [mode, namesakes]),
    [
      ["complexity", []],
      ["coverage", ["tests/index.ts"]],
    ],
    "the covered run names the unchanged files sharing a changed one's base name, no other",
  );
  assert.deepEqual(
    toolSection(run.facts, "crapper")
      .split("\n")
      .filter((l) => l.startsWith("- "))
      .map((l) => l.replace(/, coverage.*/, "")),
    [
      "- touched `main` (index) packages/a/src/index.ts:2 — CC 11 → 12",
      "- touched `main` (index) packages/b/src/index.ts:2 — CC 3 → 4",
    ],
    run.facts,
  );
});

/** The changed file scored, the report's one key, the tracked files beside it, and the score due. */
const REPORT_KEYS: {
  name: string;
  scored: string;
  key: string | ((repo: string) => string);
  beside: string[];
  ignored?: string;
  coverage: "0.0" | "100.0";
}[] = [
  {
    name: "a file its path ends with",
    scored: "packages/a/src/index.mjs",
    key: "src/index.mjs",
    beside: ["src/index.mjs"],
    coverage: "0.0",
  },
  {
    name: "the same path without src/",
    scored: "src/index.mjs",
    key: "index.mjs",
    beside: ["index.mjs"],
    coverage: "0.0",
  },
  {
    name: "a file in a test dir",
    scored: "src/index.mjs",
    key: "spec/support/index.mjs",
    beside: ["spec/support/index.mjs"],
    coverage: "0.0",
  },
  {
    name: "the same path without src/, reported under another machine's root",
    scored: "src/index.mjs",
    key: "/ci/proj/index.mjs",
    beside: ["index.mjs"],
    coverage: "0.0",
  },
  {
    name: "a file in a test dir, reported under another machine's root",
    scored: "src/index.mjs",
    key: "/ci/proj/spec/support/index.mjs",
    beside: ["spec/support/index.mjs"],
    coverage: "0.0",
  },
  {
    name: "one of two packages, reported relative to its own dir",
    scored: "packages/a/src/index.mjs",
    key: "src/index.mjs",
    beside: ["packages/b/src/index.mjs"],
    coverage: "0.0",
  },
  {
    name: "an ignored build copy of it",
    scored: "src/index.mjs",
    key: "lib/index.mjs",
    beside: [],
    ignored: "lib/index.mjs",
    coverage: "0.0",
  },
  {
    name: "the file itself, under another machine's root, with a shorter path beside it",
    scored: "src/index.mjs",
    key: "/ci/proj/src/index.mjs",
    beside: ["index.mjs"],
    coverage: "100.0",
  },
  {
    name: "the file itself, by its absolute path",
    scored: "src/index.mjs",
    key: (repo) => `${repo}/src/index.mjs`,
    beside: ["index.mjs"],
    coverage: "100.0",
  },
  {
    name: "the file itself, relative to its package's dir",
    scored: "packages/a/src/index.mjs",
    key: "src/index.mjs",
    beside: [],
    coverage: "100.0",
  },
];
for (const row of REPORT_KEYS)
  test(`with the real crapper, a report naming only ${row.name} scores ${row.scored} ${row.coverage}%`, {
    skip: REAL_CRAPPER.absent,
  }, () => {
    const ifs = Array.from({ length: 9 }, (_, n) => `  if (x === ${n}) return ${n};\n`).join("");
    const branchy = (name: string) => `export function ${name}(x) {\n${ifs}  return x;\n}\n`;
    const repo = makeRepo(
      { "package.json": PKG, ...Object.fromEntries(row.beside.map((f) => [f, branchy("other")])) },
      { [row.scored]: branchy("scored") },
    );
    const home = tempDir("harry-metrics-home-");
    linkRealTool(home, REAL_CRAPPER);
    if (row.ignored !== undefined) {
      write(repo, row.ignored, branchy("other"));
      writeFileSync(path.join(repo, ".git/info/exclude"), `${row.ignored}\n`);
    }
    const key = typeof row.key === "string" ? row.key : row.key(repo);
    const hits = Array.from({ length: 12 }, (_, n) => `DA:${n + 1},1\\n`).join("");
    const report = `TN:\\nSF:${key}\\n${hits}end_of_record\\n`;

    const run = runMetrics(repo, home, {
      env: GRAMMAR_HOME,
      extra: ["--coverage-command", `mkdir -p coverage && printf '${report}' > coverage/lcov.info`],
    });

    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(
      [...toolSection(run.facts, "crapper").matchAll(/^- new `scored` .* coverage (.*)%,/gm)].map(
        (m) => m[1],
      ),
      [row.coverage],
      run.facts,
    );
  });

test("the audit locates a function by its own package when another measured from the same dir has one of that name", () => {
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);

  const run = runAudit(sameNamedModules(), home, fakeBin(), ["--run-tests"]);

  assert.equal(run.status, 0, run.stderr);
  const facts = readFileSync(path.join(run.out, "metrics.md"), "utf8");
  assert.deepEqual(
    toolSection(facts, "crapper")
      .split("\n")
      .filter((l) => / — CC /.test(l) && l.includes(".ts:"))
      .map((l) => l.replace(/, coverage.*/, "")),
    [
      "- `main` (index) packages/a/src/index.ts:2 — CC 12",
      "- `main` (index) packages/b/src/index.ts:2 — CC 4",
    ],
    facts,
  );
});

function untestableRepo(): string {
  return makeRepo(
    {
      "package.json": "{}\n",
      "packages/x/package.json": pkg({ coverage: "c8 node --test" }),
    },
    {
      "packages/x/src/a.ts": "export const a = 1; // mut 1 0 killed\n",
      "packages/x/src/b.ts": "export const b = 1; // mut 1 0 killed // mut 1 2 survived\n",
    },
  );
}

test("with no test script to run, the file is listed not measured, and no mutant or check runs", () => {
  const repo = untestableRepo();
  const home = mutatorHome();
  const bin = fakeBin();

  const run = runMetrics(repo, home, { mutate: "packages/x/src/b.ts", binDir: bin });

  assert.equal(run.status, 0, run.stderr);
  const facts = toolSection(run.facts, "mutator");
  const reason = "not measured: package\\.json has no test script";
  assert.match(facts, new RegExp(`^Not measured:\\n- packages/x/src/b\\.ts: ${reason}$`, "m"));
  assert.match(facts, /^Test command: none · /m);
  assert.match(facts, /^Sites on changed lines: 2 · run: 0 · .* · not measured: 2$/m);
  assert.match(run.facts, /^Tools: .* · mutator ran \(files not measured: 1\)$/m);
  assert.deepEqual(overlayChecks(home), []);
  assert.deepEqual(mutatorRuns(home), []);
  assert.deepEqual(
    pmCalls(bin).map((c) => [c.args.join(" "), c.cwd]),
    [["run coverage", path.join(repo, "packages/x")]],
    "the package's own coverage script still runs",
  );
});

test("a group whose mutants do not run never claims that a line was run", () => {
  const repo = makeRepo(
    { "package.json": "{}\n" },
    { "src/a.ts": "export const a = 1; // mut 1 0 killed\n" },
  );

  const run = runMetrics(repo, mutatorHome(), { mutate: "src/a.ts", binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const root = headingSection(
    toolSection(run.facts, "mutator"),
    "mutator section",
    /### \(repo root\)/,
  );
  assert.match(root, / — no line skipped: package\.json has no test script\n/);
});

test("--test-command runs the mutants of a package with no test script", () => {
  const home = mutatorHome();

  const run = runMetrics(untestableRepo(), home, {
    mutate: "packages/x/src/a.ts",
    binDir: fakeBin(),
    extra: ["--test-command", "make test"],
  });

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    mutatorRuns(home).map((c) => [argAfter(c.args, "--test-command"), c.args.at(-1)]),
    [["cd 'packages/x' && make test", "packages/x/src/a.ts"]],
  );
});

test("--plan counts no round and no check run for a package with no test script, unless --test-command gives one", () => {
  const repo = untestableRepo();
  const home = mutatorHome();

  const own = runPlan(repo, home, fakeBin(), ["--mutate", "packages/x/src/b.ts"]);
  const given = runPlan(repo, home, fakeBin(), [
    "--mutate",
    "packages/x/src/b.ts",
    "--test-command",
    "make test",
  ]);

  assert.equal(own.status, 0, own.stderr);
  assert.match(
    own.stdout,
    /^- packages\/x\/src\/b\.ts: 2 on changed lines, 0 workers, 0 rounds, 0 check runs, not measured: package\.json has no test script$/m,
  );
  assert.equal(
    lastLine(own.stdout),
    "Estimate: 1 coverage run + 0 baselines + 0 test-command rounds (0 for mutants, 0 for overlay checks)",
  );
  assert.equal(given.status, 0, given.stderr);
  assert.equal(
    lastLine(given.stdout),
    "Estimate: 1 coverage run + 1 baseline + 4 test-command rounds (1 for mutants, 3 for overlay checks)",
  );
});

test("the audit gives a group with no test script that reason and runs no mutant of it", () => {
  const home = mutatorHome();

  const run = runAudit(untestableRepo(), home, fakeBin(), ["--run-tests"]);

  assert.equal(run.status, 0, run.stderr);
  const facts = readFileSync(path.join(run.out, "metrics.md"), "utf8");
  const x = headingSection(toolSection(facts, "mutator"), "mutator section", /### packages\/x\b/);
  assert.match(x, /\n\nnot measured: package\.json has no test script$/m);
  assert.deepEqual(mutatorRuns(home), []);
});
