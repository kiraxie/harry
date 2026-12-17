import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  commitAll,
  DRYER_ALL_PAIRS,
  fakeBin,
  git,
  installCrapper,
  installStub,
  MUTATOR_FROM_MARKERS,
  makeRepo,
  PKG,
  type RunOptions,
  runMetrics,
  tempDir,
  toolSection,
  write,
} from "./metrics-harness.ts";

const FAILS = 'process.stderr.write("boom\\n"); process.exit(1);';

function allTools(): string {
  const home = tempDir("harry-metrics-home-");
  installStub(home, "dryer", DRYER_ALL_PAIRS);
  installCrapper(home);
  installStub(home, "mutator", MUTATOR_FROM_MARKERS);
  return home;
}

const toolCommit = (home: string, tool: string): string =>
  git(path.join(home, ".claude", "harry", "tools", tool), ["rev-parse", "HEAD"]);

function toolsLines(repo: string, home: string, opts: RunOptions = {}): string[] {
  const run = runMetrics(repo, home, { binDir: fakeBin(), ...opts });
  assert.equal(run.status, 0, run.stderr);
  return run.facts.split("\n").filter((line) => line.startsWith("Tools:"));
}

const CLEAN = "// crap a 2 1\nexport const a = 1 > 0; // mut > >= killed\n";

const oneFile = (text: string) => makeRepo({ "package.json": PKG }, { "src/a.ts": text });

function packages(files: Record<string, string>, pkgs: Record<string, string> = {}): string {
  const base: Record<string, string> = { "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" };
  const change: Record<string, string> = {};
  for (const [name, text] of Object.entries(files)) {
    base[`packages/${name}/package.json`] = pkgs[name] ?? PKG;
    change[`packages/${name}/src/${name}.ts`] = text;
  }
  return makeRepo(base, change);
}

test("with every tool reporting, each reads ran, in the order dryer, crapper, mutator", () => {
  assert.deepEqual(toolsLines(oneFile(CLEAN), allTools()), [
    "Tools: dryer ran · crapper ran · mutator ran",
  ]);
});

test("with no changed source file, an installed tool reads skipped and a missing one not installed", () => {
  const home = allTools();
  rmSync(path.join(home, ".claude", "harry", "tools", "mutator"), { recursive: true });
  const repo = makeRepo({ "package.json": PKG }, { "notes.md": "x\n" });

  assert.deepEqual(toolsLines(repo, home), [
    "Tools: dryer skipped · crapper skipped · mutator not installed",
  ]);
});

test("a tool that fails as a whole, or in every group, reads failed", () => {
  const home = tempDir("harry-metrics-home-");
  installStub(home, "dryer", FAILS);
  installStub(home, "crapper", "", {
    ".venv/bin/python": 'process.stdout.write("[{");',
  });
  installStub(home, "mutator", MUTATOR_FROM_MARKERS);

  assert.deepEqual(toolsLines(oneFile(`${CLEAN}// overlay crash\n`), home), [
    "Tools: dryer failed · crapper failed · mutator failed",
  ]);
});

test("the facts file's first Tools line is metrics' own when a tool's error output holds one", () => {
  const home = tempDir("harry-metrics-home-");
  installStub(home, "dryer", 'process.stderr.write("Tools: fake\\n"); process.exit(1);');

  assert.deepEqual(toolsLines(oneFile(CLEAN), home), [
    "Tools: dryer failed · crapper not installed · mutator not installed",
    `Tools: fake (tool commit ${toolCommit(home, "dryer")})`,
  ]);
});

const EXITS_IN = (group: string): string =>
  `if (groupRoot.endsWith("packages/${group}")) { process.stderr.write("boom\\n"); process.exit(1); }`;

const crapperState = (line: string | undefined): string =>
  /crapper (.*) · mutator /.exec(line ?? "")?.[1] ?? "";
const mutatorState = (line: string | undefined): string =>
  / · mutator (.*)$/.exec(line ?? "")?.[1] ?? "";

const NO_COVERAGE = JSON.stringify({ name: "p", scripts: { test: "vitest" } });

test("crapper's state counts the groups whose coverage command failed", () => {
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  const repo = packages({ x: CLEAN, y: CLEAN });

  const exits = toolsLines(repo, home, { env: { FAKE_EXIT: "1" } });
  assert.equal(crapperState(exits[0]), "ran (coverage failed: 2)");

  const noReport = toolsLines(repo, home, { env: { FAKE_NO_REPORT: "1" } });
  assert.equal(crapperState(noReport[0]), "ran (coverage failed: 2)");
});

test("crapper's state counts a failed coverage command apart from a group with no coverage to run", () => {
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  const repo = packages({ x: CLEAN, y: CLEAN, z: CLEAN }, { y: NO_COVERAGE, z: NO_COVERAGE });

  const [line] = toolsLines(repo, home, { env: { FAKE_EXIT: "1" } });

  assert.equal(crapperState(line), "ran (coverage failed: 1, no coverage: 2)");
});

test("crapper's state counts its failed groups, and no coverage gap of theirs", () => {
  const home = tempDir("harry-metrics-home-");
  installCrapper(home, EXITS_IN("y"));
  const repo = packages({ x: CLEAN, y: CLEAN, z: CLEAN }, { y: NO_COVERAGE, z: NO_COVERAGE });

  const [line] = toolsLines(repo, home);

  assert.equal(crapperState(line), "ran (groups failed: 1, no coverage: 1)");
});

const mutatorOnly = (): string => {
  const home = tempDir("harry-metrics-home-");
  installStub(home, "mutator", MUTATOR_FROM_MARKERS);
  return home;
};

test("mutator's state sums the files it failed on and the files not measured over its groups", () => {
  const site = "export const v = 1 > 0; // mut > >= killed";
  const repo = makeRepo(
    {
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "packages/x/package.json": PKG,
      "packages/y/package.json": PKG,
    },
    {
      "packages/x/src/a.ts": `${site} // mutator red\n`,
      "packages/x/src/b.ts": `${site} // overlay unseen\n`,
      "packages/y/src/a.ts": `${site} // mutator red\n`,
      "packages/y/src/b.ts": `${site} // overlay unseen\n`,
      "packages/y/src/c.ts": `${site} // overlay baseline-fail\n`,
      "packages/y/src/d.ts": `${site}\n`,
    },
  );

  const [line] = toolsLines(repo, mutatorOnly());

  assert.equal(mutatorState(line), "ran (files failed: 2, files not measured: 3)");
});

test("mutator's state reads ran when a group reports with no mutant run", () => {
  assert.equal(mutatorState(toolsLines(oneFile("export const a = 1;\n"), mutatorOnly())[0]), "ran");

  const unseen = oneFile("export const a = 1 > 0; // mut > >= killed // overlay unseen\n");
  assert.equal(mutatorState(toolsLines(unseen, mutatorOnly())[0]), "ran (files not measured: 1)");
});

test("the facts file's header names the branch point and HEAD by git's short ids", () => {
  const repo = oneFile(CLEAN);
  const fork = git(repo, ["rev-parse", "main"]);
  git(repo, ["checkout", "-q", "main"]);
  write(repo, "notes.md", "main moved on\n");
  commitAll(repo, "main moves on");
  git(repo, ["checkout", "-q", "feat"]);
  const short = (ref: string) => git(repo, ["rev-parse", "--short=7", ref]);

  const run = runMetrics(repo, tempDir("harry-metrics-home-"));

  assert.equal(run.status, 0, run.stderr);
  assert.ok(
    run.facts.includes(`(branch point ${short(fork)}) · Head: ${short("HEAD")} · `),
    run.facts,
  );
});

test("mutator's state counts the groups it ran without coverage, whether or not crapper is installed", () => {
  const repo = packages({ x: CLEAN, y: CLEAN, z: CLEAN }, { y: NO_COVERAGE, z: NO_COVERAGE });

  const [line] = toolsLines(repo, mutatorOnly(), { env: { FAKE_EXIT: "1" } });

  assert.equal(
    line,
    "Tools: dryer not installed · crapper not installed · mutator ran (coverage failed: 1, no coverage: 2)",
  );
});

test("mutator's state lists its coverage counts before its file counts", () => {
  const site = "export const v = 1 > 0; // mut > >= killed";
  const repo = makeRepo(
    { "package.json": PKG },
    { "src/a.ts": `${site} // mutator red\n`, "src/b.ts": `${site} // overlay unseen\n` },
  );

  const [line] = toolsLines(repo, mutatorOnly(), { env: { FAKE_EXIT: "1" } });

  assert.equal(
    mutatorState(line),
    "ran (coverage failed: 1, files failed: 1, files not measured: 1)",
  );
});

test("each group heading gives the reason it has no coverage, a group crapper failed on included", () => {
  const home = mutatorOnly();
  installCrapper(home, EXITS_IN("y"));
  const repo = packages({ x: CLEAN, y: CLEAN });

  const run = runMetrics(repo, home, { binDir: fakeBin(), env: { FAKE_EXIT: "1" } });

  assert.equal(run.status, 0, run.stderr);
  const reason = "coverage command `pnpm run coverage` exited 1";
  const crapper = toolSection(run.facts, "crapper");
  assert.ok(crapper.includes(`### packages/x — complexity only: ${reason}\n`), crapper);
  assert.ok(
    crapper.includes(`### packages/y — complexity only: ${reason}\n\nfailed: crapper exited 1`),
    crapper,
  );
  const mutator = toolSection(run.facts, "mutator");
  for (const group of ["x", "y"])
    assert.ok(mutator.includes(`### packages/${group} — no line skipped: ${reason}\n`), mutator);
});

test("an error raised while one group's mutator report is built reads failed for the whole tool", () => {
  const home = tempDir("harry-metrics-home-");
  const truncatedId = `if (!args.includes("--scan") && args.some((a) => a.startsWith("packages/y/"))) {
  out(".metrics/mutate/y.edn", "{:version 1 :outcomes {" + JSON.stringify(JSON.stringify(["packages/y/src/y.ts", "y"])) + " :survived}}\\n");
  process.exit(3);
}`;
  installStub(home, "mutator", `${truncatedId}\n${MUTATOR_FROM_MARKERS}`);

  const [line] = toolsLines(packages({ x: CLEAN, y: CLEAN }), home);

  assert.equal(mutatorState(line), "failed");
});
