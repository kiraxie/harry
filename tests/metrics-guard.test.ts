import assert from "node:assert/strict";
import {
  existsSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import test from "node:test";
import { type Group, withOwnLcov } from "../src/lib/metrics/groups.ts";
import {
  argAfter,
  calls,
  DRYER_ALL_PAIRS,
  FAKE_VENV_PYTHON,
  fakeBin,
  git,
  installCrapper,
  installStub,
  lastLine,
  MUTATOR_FROM_MARKERS,
  makeRepo,
  mutatedFiles,
  mutatorHome,
  PKG,
  pmCalls,
  runAudit,
  runMetrics,
  scorerCalls,
  status,
  tempDir,
  toolSection,
  write,
  writeExecutable,
} from "./metrics-harness.ts";

const STALE_SNAPSHOT =
  '{:outcomes {"[\\"src/m.ts\\",\\"m\\",\\"defn/m\\",0,1,\\"OLD\\",\\"STALE\\"]" :survived}}\n';

const PRE_EXISTING_ARTIFACTS: Record<string, string> = {
  ".metrics/mutate/stale.edn": STALE_SNAPSHOT,
  ".metrics/keep.edn": "old\n",
  "coverage/old/lcov.info": "stale\n",
  "target/keep.txt": "build output\n",
};

for (const kind of ["untracked", "tracked", "tracked, with an uncommitted edit,"] as const) {
  test(`after a run every ${kind} artifact path is as it was before, and mutator starts from no snapshot`, () => {
    const tracked = kind !== "untracked";
    const repo = makeRepo(
      {
        "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
        ...(tracked ? PRE_EXISTING_ARTIFACTS : {}),
      },
      { "src/m.ts": "// crap m 2 1\nexport const m = (a: number) => a > 1; // mut > >= killed\n" },
    );
    const expected = { ...PRE_EXISTING_ARTIFACTS };
    if (kind === "tracked, with an uncommitted edit,") expected[".metrics/keep.edn"] = "my edit\n";
    for (const [rel, text] of Object.entries(
      tracked ? { ".metrics/keep.edn": expected[".metrics/keep.edn"] } : expected,
    )) {
      write(repo, rel, text);
    }
    const home = tempDir("harry-metrics-home-");
    installCrapper(home);
    installStub(home, "mutator", MUTATOR_FROM_MARKERS);
    const before = status(repo);

    const run = runMetrics(repo, home, { mutate: "src/m.ts", binDir: fakeBin() });

    assert.equal(run.status, 0, run.stderr);
    assert.equal(lastLine(run.facts), "Exit: 0");
    assert.doesNotMatch(run.facts, /STALE/);
    assert.equal(status(repo), before);
    for (const [rel, text] of Object.entries(expected)) {
      assert.equal(readFileSync(path.join(repo, rel), "utf8"), text, rel);
    }
    assert.ok(!existsSync(path.join(repo, ".metrics/crap.edn")));
    assert.ok(!existsSync(path.join(repo, "target/coverage")));
  });
}

test("a run that leaves a path it cannot account for exits non-zero naming it", () => {
  const repo = makeRepo(
    { "package.json": JSON.stringify({ scripts: { test: "node --test" } }) },
    { "src/m.ts": "// crap m 2 1\nexport const m = 1;\n" },
  );
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  const bin = fakeBin();
  writeFileSync(
    path.join(bin, "npx"),
    readFileSync(path.join(bin, "npx"), "utf8").replace(
      "process.exit(",
      'out("litter.txt", "x");\nprocess.exit(',
    ),
  );

  const run = runMetrics(repo, home, { binDir: bin });

  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /litter\.txt/);
  assert.equal(lastLine(run.facts), "Exit: 1");
  assert.match(run.facts, /## Checkout\n\n- .*litter\.txt.*\n\nExit: 1\n$/s);
  assert.ok(!existsSync(path.join(repo, "target")), "created target/ is still removed");
});

test("a tool failure, a bad exit or unparsable output, is recorded with its commit without stopping the others", () => {
  const repo = makeRepo(
    { "package.json": PKG },
    { "src/m.ts": "export const m = (a: number) => a > 1; // mut > >= survived\n" },
  );
  const home = tempDir("harry-metrics-home-");
  const dryerCommit = installStub(
    home,
    "dryer",
    'process.stderr.write("boom\\n"); process.exit(1);',
  );
  const crapperCommit = installStub(home, "crapper", "", {
    ".venv/bin/python": 'process.stdout.write("[{");',
  });
  installStub(home, "mutator", MUTATOR_FROM_MARKERS);

  const run = runMetrics(repo, home, { mutate: "src/m.ts", binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const dryer = toolSection(run.facts, "dryer");
  assert.match(dryer, /failed: dryer exited 1\nboom/);
  assert.match(dryer, new RegExp(`tool commit ${dryerCommit}`));
  const crapper = toolSection(run.facts, "crapper");
  assert.match(crapper, /failed: .*JSON/);
  assert.match(crapper, new RegExp(`tool commit ${crapperCommit}`));
  assert.match(toolSection(run.facts, "mutator"), /src\/m\.ts:1 `>` → `>=`/);
});

const TOOL_SETS: [string, (home: string) => void][] = [
  ["no tool", () => {}],
  ["only crapper", (home) => installCrapper(home)],
  ["only mutator", (home) => installStub(home, "mutator", MUTATOR_FROM_MARKERS)],
];
for (const [installed, install] of TOOL_SETS)
  test(`a git error reading the changed lines stops the run with no facts file, ${installed} installed`, () => {
    const repo = makeRepo(
      { "package.json": PKG, "src/a.ts": "export const a = 1;\n" },
      { "src/a.ts": "export const a = 1 > 0; // mut > >= killed\n" },
    );
    const blob = git(repo, ["rev-parse", "HEAD:src/a.ts"]);
    rmSync(path.join(repo, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
    const home = tempDir("harry-metrics-home-");
    install(home);

    const run = runMetrics(repo, home, { mutate: "src/a.ts", binDir: fakeBin() });

    assert.equal(run.status, 1, run.facts);
    assert.equal(run.facts, "");
    assert.match(run.stderr, /git diff -U0 .*failed/);
    assert.deepEqual([...calls(home, "crapper"), ...calls(home, "mutator")], [], "a tool ran");
  });

function auditRepo(): string {
  const repo = makeRepo(
    {
      "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
      "src/a.ts": "// crap big 12 0\nfunction big() {} // mut > >= survived\n",
    },
    { "src/b.ts": "// crap small 2 1\nfunction small() {}\n" },
  );
  write(repo, ".worktrees/wt/src/a.ts", "// crap ghost 40 0\n");
  return repo;
}

test("audit runs dryer and complexity-only crapper on a tracked snapshot and writes substrate files", () => {
  const repo = auditRepo();
  const home = tempDir("harry-metrics-home-");
  installStub(home, "dryer", DRYER_ALL_PAIRS);
  installCrapper(home);
  installStub(home, "mutator", MUTATOR_FROM_MARKERS);
  const bin = fakeBin();
  const before = status(repo);

  const run = runAudit(repo, home, bin);

  assert.equal(run.status, 0, run.stderr);
  const facts = readFileSync(path.join(run.out, "metrics.md"), "utf8");
  assert.match(readFileSync(path.join(run.out, "dry.edn"), "utf8"), /src\/a\.ts.*src\/b\.ts/s);
  assert.match(readFileSync(path.join(run.out, "crap.edn"), "utf8"), /"big"/);
  assert.match(toolSection(facts, "crapper"), /`big`/);
  assert.equal(lastLine(facts), "Exit: 0");
  assert.doesNotMatch(facts, /^Tools:/m, "an audit writes no Tools line");
  assert.doesNotMatch(
    `${facts}${readFileSync(path.join(run.out, "crap.edn"), "utf8")}`,
    /ghost|\.worktrees/,
  );
  for (const c of [...calls(home, "dryer"), ...calls(home, "crapper")]) {
    const root = argAfter(c.args, "--root") ?? "";
    assert.ok(!root.startsWith(repo), `ran in the checkout: ${root}`);
  }
  assert.deepEqual(
    calls(home, "crapper").map((c) => c.args.includes("--no-coverage")),
    [true],
    "the complexity-only run read a coverage report",
  );
  assert.deepEqual(calls(home, "mutator"), []);
  assert.deepEqual(pmCalls(bin), []);
  assert.equal(status(repo), before);
});

test("audit --run-tests with no tracked source file says each tool skipped the checkout", () => {
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  installStub(home, "mutator", MUTATOR_FROM_MARKERS);

  const run = runAudit(makeRepo({}, { "notes.md": "x\n" }), home, fakeBin(), ["--run-tests"]);

  assert.equal(run.status, 0, run.stderr);
  const facts = readFileSync(path.join(run.out, "metrics.md"), "utf8");
  const skipped = "\n\nskipped: no tracked source files\n";
  assert.ok(toolSection(facts, "crapper").endsWith(skipped), facts);
  assert.ok(toolSection(facts, "mutator").includes(`)${skipped}`), facts);
});

test("audit --run-tests adds coverage and mutator in the checkout and leaves it as it was", () => {
  const repo = auditRepo();
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  installStub(home, "mutator", MUTATOR_FROM_MARKERS);
  const bin = fakeBin();
  const before = status(repo);

  const run = runAudit(repo, home, bin, ["--run-tests"]);

  assert.equal(run.status, 0, run.stderr);
  const facts = readFileSync(path.join(run.out, "metrics.md"), "utf8");
  assert.ok(scorerCalls(home).some((c) => c.root === repo && c.mode === "coverage"));
  assert.match(toolSection(facts, "crapper"), /^- `big` \(.*\) src\/a\.ts:2 — CC 12/m);
  assert.match(toolSection(facts, "mutator"), /src\/a\.ts:2 `>` → `>=`/);
  assert.equal(status(repo), before);
  assert.ok(!existsSync(path.join(repo, "target")));
});

test("audit --run-tests locates a nested package's function by its repo-relative path", () => {
  const repo = makeRepo(
    {
      "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
      "packages/x/package.json": JSON.stringify({ scripts: { test: "node --test" } }),
    },
    { "packages/x/src/x.ts": "// crap deep 12 0\nfunction deep() {}\n" },
  );
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  const run = runAudit(repo, home, fakeBin(), ["--run-tests"]);

  assert.equal(run.status, 0, run.stderr);
  const facts = readFileSync(path.join(run.out, "metrics.md"), "utf8");
  assert.match(toolSection(facts, "crapper"), /^- `deep` \(.*\) packages\/x\/src\/x\.ts:2 — /m);
});

test("audit --run-tests lists a function whose CRAP score is exactly the bar", () => {
  const repo = makeRepo(
    { "package.json": PKG },
    { "src/a.ts": "// crap atBar 10 1\nfunction atBar() {}\n" },
  );
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);

  const run = runAudit(repo, home, fakeBin(), ["--run-tests"]);

  assert.equal(run.status, 0, run.stderr);
  assert.match(
    toolSection(readFileSync(path.join(run.out, "metrics.md"), "utf8"), "crapper"),
    /^- `atBar` \(a\) src\/a\.ts:2 — CC 10, coverage 100\.0%, CRAP 10\.0$/m,
  );
});

function nodeRepo(): string {
  return makeRepo(
    { "package.json": JSON.stringify({ scripts: { test: "node --test" } }) },
    { "src/m.ts": "// crap m 2 1\nexport const m = 1;\n" },
  );
}

function binWhereNpx(does: string): string {
  const bin = fakeBin();
  const npx = path.join(bin, "npx");
  writeFileSync(npx, readFileSync(npx, "utf8").replace("process.exit(", `${does}\nprocess.exit(`));
  return bin;
}

const STASH = ".git/harry-metrics-stash";

test("a dirty file the test run rewrites in place exits non-zero naming it, though its status line is unchanged", () => {
  const repo = nodeRepo();
  write(repo, "README.md", "my edit\n");
  write(repo, "notes.txt", "mine\n");
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  const bin = binWhereNpx(
    'fs.writeFileSync("README.md", "rewritten\\n"); fs.writeFileSync("notes.txt", "rewritten\\n");',
  );
  const before = status(repo);

  const run = runMetrics(repo, home, { binDir: bin });

  assert.equal(status(repo), before);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /README\.md/);
  assert.match(run.stderr, /notes\.txt/);
});

test("an interrupt that stops the child exits 128+signal with the checkout restored", () => {
  const repo = nodeRepo();
  write(repo, ".metrics/keep.edn", "old\n");
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  const bin = binWhereNpx(
    'out("target/coverage/partial.txt", "x"); process.kill(0, "SIGINT"); setTimeout(() => {}, 5000);',
  );
  const before = status(repo);

  const run = runMetrics(repo, home, { binDir: bin, detached: true });

  assert.equal(run.status, 130, `signal ${run.signal}\n${run.stderr}`);
  assert.ok(!existsSync(run.out), "an interrupted run writes no facts file");
  assert.match(run.stderr, /interrupted/i);
  assert.equal(readFileSync(path.join(repo, ".metrics/keep.edn"), "utf8"), "old\n");
  assert.ok(!existsSync(path.join(repo, "target")));
  assert.ok(!existsSync(path.join(repo, STASH)));
  assert.equal(status(repo), before);
});

test("a stash left by an earlier run is never overwritten: the run refuses, naming what it holds", () => {
  const repo = nodeRepo();
  write(repo, `${STASH}/0/keep.edn`, "stranded\n");
  write(repo, `${STASH}/manifest`, `0\t${path.join(repo, ".metrics")}\n`);
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.notEqual(run.status, 0);
  assert.ok(!existsSync(run.out), "a run that stops on an error writes no facts file");
  assert.match(run.stderr, /harry-metrics-stash/);
  assert.match(run.stderr, new RegExp(`0 → ${path.join(repo, ".metrics").replace(/[.]/g, "\\.")}`));
  assert.equal(readFileSync(path.join(repo, `${STASH}/0/keep.edn`), "utf8"), "stranded\n");
  assert.ok(!existsSync(path.join(repo, ".metrics")));
});

test("a dangling symlink at an artifact path is kept, not taken for absent and deleted", () => {
  const repo = nodeRepo();
  symlinkSync("/nonexistent/harry-cov", path.join(repo, "coverage"));
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  const before = status(repo);

  const run = runMetrics(repo, home, { binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  assert.equal(readlinkSync(path.join(repo, "coverage")), "/nonexistent/harry-cov");
  assert.equal(status(repo), before);
});

test("an interrupted run still names the files it left changed", () => {
  const repo = nodeRepo();
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  const bin = binWhereNpx(
    'out("stray.txt", "x"); process.kill(0, "SIGINT"); setTimeout(() => {}, 5000);',
  );

  const run = runMetrics(repo, home, { binDir: bin, detached: true });

  assert.equal(run.status, 130, run.stderr);
  assert.match(run.stderr, /stray\.txt/);
});

test("an interrupt during mutator's run exits 128+signal with the checkout restored", () => {
  const repo = makeRepo(
    {
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "packages/x/package.json": PKG,
      "packages/y/package.json": PKG,
    },
    {
      "packages/x/src/x.ts": "export const x = 1; // mut 1 0 killed // mutator interrupt\n",
      "packages/y/src/y.ts": "export const y = 1; // mut 1 0 killed\n",
    },
  );
  const home = mutatorHome();
  const before = status(repo);

  const run = runMetrics(repo, home, {
    mutate: "packages/x/src/x.ts",
    binDir: fakeBin(),
    detached: true,
  });

  assert.equal(run.status, 130, `signal ${run.signal}\n${run.stderr}`);
  assert.match(run.stderr, /interrupted/i);
  assert.equal(status(repo), before);
  assert.deepEqual(mutatedFiles(home), [["packages/x/src/x.ts"]]);
});

test("a stdlib-named file at a Python group root shadows no tool", () => {
  const repo = makeRepo(
    { "pyproject.toml": "[project]\nname = 'p'\n", "json.py": "raise ImportError\n" },
    { "src/p.py": "# // crap p 12 0\ndef p(a):\n    return a > 1  # // mut > >= survived\n" },
  );
  writeExecutable(path.join(repo, ".venv/bin/python"), FAKE_VENV_PYTHON);
  writeFileSync(path.join(repo, ".git/info/exclude"), ".venv/\n");
  const home = tempDir("harry-metrics-home-");
  installStub(home, "dryer", DRYER_ALL_PAIRS);
  installCrapper(home);
  installStub(home, "mutator", MUTATOR_FROM_MARKERS);

  const run = runMetrics(repo, home, { mutate: "src/p.py", binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.facts, /failed|shadowed/, run.facts);
  assert.match(toolSection(run.facts, "crapper"), /`p` \(.*\) src\/p\.py:2 /, run.facts);
  assert.match(toolSection(run.facts, "mutator"), /src\/p\.py:3 `>` → `>=`/, run.facts);
  const roots = {
    crapper: scorerCalls(home).map((c) => c.root),
    mutator: calls(home, "mutator").map((c) => argAfter(c.args, "--root")),
  };
  for (const [tool, dirs] of Object.entries(roots))
    assert.ok(dirs.includes(repo), `${tool} root ${dirs.join(", ")}`);
});

test("every tool start runs in its own fresh empty dir outside the checkout, gone once it returns, -P on the venv python only", () => {
  const repo = makeRepo(
    { "pyproject.toml": "[project]\nname = 'p'\n" },
    { "src/p.py": "# // crap p 12 0\ndef p(a):\n    return a > 1  # // mut > >= survived\n" },
  );
  writeExecutable(path.join(repo, ".venv/bin/python"), FAKE_VENV_PYTHON);
  writeFileSync(path.join(repo, ".git/info/exclude"), ".venv/\n");
  const home = tempDir("harry-metrics-home-");
  installStub(home, "dryer", DRYER_ALL_PAIRS);
  installCrapper(home);
  installStub(home, "mutator", MUTATOR_FROM_MARKERS);

  const run = runMetrics(repo, home, { mutate: "src/p.py", binDir: fakeBin() });

  assert.equal(run.status, 0, run.stderr);
  const launcher = ["dryer", "crapper", "mutator"].flatMap((t) => calls(home, t));
  const python = ["crapper", "mutator"].flatMap((t) => calls(home, t, ".venv/bin"));
  assert.ok(launcher.length >= 3, `launcher starts: ${launcher.length}`);
  assert.equal(python.length, 2, "the crapper scorer and one overlay check");
  const all = [...launcher, ...python];
  assert.equal(new Set(all.map((c) => c.cwd)).size, all.length, "a cwd was reused");
  for (const c of all) {
    assert.deepEqual(c.entries, [], `${c.cwd} was not empty`);
    assert.equal(existsSync(c.cwd), false, `${c.cwd} was left behind`);
    assert.ok(!c.cwd.startsWith(`${repo}/`) && !c.cwd.startsWith(`${home}/`), c.cwd);
  }
  for (const c of launcher) assert.notEqual(c.argv[0], "-P", c.argv.join(" "));
  for (const c of python) assert.equal(c.argv[0], "-P", c.argv.join(" "));
});

const RECORDS_LIFTED_LCOV = `if (!args.includes("--scan")) {
  const lifted = path.join(root, "target/coverage/harry-metrics/packages/x/lcov.info");
  fs.appendFileSync(path.join(__dirname, "lifted.txt"), fs.existsSync(lifted) ? fs.readFileSync(lifted, "utf8") : "absent\\n");
}`;

const RECORDS_VISIBLE_LCOV = `if (!args.includes("--scan")) {
  const seen = ["target/coverage", "coverage"].flatMap((d) => {
    const dir = path.join(root, d);
    return fs.existsSync(dir)
      ? fs.readdirSync(dir, { recursive: true }).filter((f) => path.basename(f) === "lcov.info").map((f) => path.join(d, f))
      : [];
  });
  fs.appendFileSync(path.join(__dirname, "seen.jsonl"), JSON.stringify({ root, files: args.filter((a) => a.endsWith(".ts")), seen: seen.sort() }) + "\\n");
}`;

for (const mode of ["unit", "audit --run-tests"] as const) {
  test(`in ${mode === "unit" ? "a unit" : "an audit --run-tests"} run each group's mutator sees only that group's lcov, and crapper never sees a lifted copy`, () => {
    const repo = makeRepo(
      { "package.json": PKG, "packages/x/package.json": PKG },
      {
        "src/index.ts": "export const r = 1; // mut 1 0 killed\n",
        "packages/x/src/index.ts": "export const x = 1; // mut 1 0 killed\n",
      },
    );
    const home = tempDir("harry-metrics-home-");
    installCrapper(
      home,
      `{\nlet root = groupRoot;\nwhile (!fs.existsSync(path.join(root, ".git")) && root !== path.dirname(root)) root = path.dirname(root);\n${RECORDS_VISIBLE_LCOV}\n}`,
    );
    installStub(home, "mutator", `${RECORDS_VISIBLE_LCOV}\n${MUTATOR_FROM_MARKERS}`);
    const before = status(repo);

    const runs =
      mode === "unit"
        ? ["src/index.ts", "packages/x/src/index.ts"].map((mutate) =>
            runMetrics(repo, home, { mutate, binDir: fakeBin() }),
          )
        : [runAudit(repo, home, fakeBin(), ["--run-tests"])];

    for (const run of runs) assert.equal(run.status, 0, run.stderr);
    const seen = (tool: string) =>
      readFileSync(path.join(home, `.claude/harry/tools/${tool}/seen.jsonl`), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { root: string; files: string[]; seen: string[] });
    const mutator = seen("mutator");
    assert.deepEqual(
      mutator.map((r) => [r.files, r.seen]),
      [
        [["src/index.ts"], ["coverage/lcov.info"]],
        [["packages/x/src/index.ts"], ["target/coverage/harry-metrics/packages/x/lcov.info"]],
      ],
    );
    for (const r of seen("crapper/.venv/bin")) {
      assert.ok(!r.seen.some((f) => f.includes("harry-metrics")), JSON.stringify(r));
    }
    assert.equal(status(repo), before);
    assert.equal(existsSync(path.join(repo, "target/coverage/harry-metrics")), false);
  });
}

function filesUnder(root: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((f) => statSync(path.join(root, f)).isFile())
      .sort()
      .map((f) => [f, readFileSync(path.join(root, f), "utf8")]),
  );
}

function ownLcovRoot(): string {
  const root = tempDir("harry-own-lcov-");
  write(root, "coverage/lcov.info", "SF:src/index.ts\nDA:1,1\nend_of_record\n");
  write(root, "target/coverage/unit/lcov.info", "SF:src/other.ts\nDA:2,0\nend_of_record\n");
  write(root, "target/keep.txt", "build output\n");
  write(root, "packages/x/coverage/lcov.info", "SF:src/x.ts\nDA:1,1\nend_of_record\n");
  return root;
}

const OWN_LCOV_PKG: Group = { dir: "packages/x", kind: "node", files: ["src/x.ts"] };

const visibleLcov = (root: string) =>
  Object.keys(filesUnder(root)).filter(
    (f) =>
      path.basename(f) === "lcov.info" &&
      (f.startsWith("coverage/") || f.startsWith("target/coverage/")),
  );

for (const ending of ["returns", "throws", "deletes the emptied coverage dir"] as const) {
  test(`withOwnLcov shows a package group only its own lcov, and when its run ${ending} the root is file for file as it was`, () => {
    const root = ownLcovRoot();
    const before = filesUnder(root);
    let seen: string[] = [];
    let lifted = "";
    const run = () => {
      seen = visibleLcov(root);
      lifted = readFileSync(
        path.join(root, "target/coverage/harry-metrics/packages/x/lcov.info"),
        "utf8",
      );
      if (ending === "deletes the emptied coverage dir")
        rmSync(path.join(root, "coverage"), { recursive: true });
      if (ending === "throws") throw new Error("boom");
      return 7;
    };

    if (ending === "throws")
      assert.throws(() => withOwnLcov(root, OWN_LCOV_PKG, true, run), /boom/);
    else assert.equal(withOwnLcov(root, OWN_LCOV_PKG, true, run), 7);

    assert.deepEqual(seen, ["target/coverage/harry-metrics/packages/x/lcov.info"]);
    assert.equal(lifted, `SF:${path.join(root, "packages/x/src/x.ts")}\nDA:1,1\nend_of_record\n`);
    assert.deepEqual(filesUnder(root), before);
    assert.equal(existsSync(path.join(root, ".metrics/lcov-aside")), false);
  });
}

test("withOwnLcov shows an uncovered package group no lcov, and leaves the root as it was", () => {
  const root = ownLcovRoot();
  const before = filesUnder(root);
  let seen = ["fn never ran"];

  withOwnLcov(root, OWN_LCOV_PKG, false, () => {
    seen = visibleLcov(root);
  });

  assert.deepEqual(seen, []);
  assert.deepEqual(filesUnder(root), before);
});

test("a move-aside dir an earlier killed run left is as it was after the next run, which exits 0", () => {
  const repo = makeRepo(
    { "package.json": PKG, "packages/x/package.json": PKG },
    {
      "src/index.ts": "export const r = 1; // mut 1 0 killed\n",
      "packages/x/src/index.ts": "export const x = 1; // mut 1 0 killed\n",
    },
  );
  write(repo, ".metrics/lcov-aside/0", "stale\n");
  const home = tempDir("harry-metrics-home-");
  installCrapper(home);
  installStub(home, "mutator", MUTATOR_FROM_MARKERS);
  const before = status(repo);

  const run = runMetrics(repo, home, { mutate: "packages/x/src/index.ts", binDir: fakeBin() });

  assert.equal(run.status, 0, `${run.stderr}\n${run.facts}`);
  assert.equal(status(repo), before);
  assert.equal(readFileSync(path.join(repo, ".metrics/lcov-aside/0"), "utf8"), "stale\n");
});

for (const ending of ["completes", "is interrupted"] as const) {
  test(`a run that ${ending} hands mutator the package's lcov at the repo root with absolute paths, then leaves no copy and git status as it was`, () => {
    const interrupt = ending === "is interrupted" ? " // mutator interrupt" : "";
    const repo = makeRepo(
      { "packages/x/package.json": PKG },
      { "packages/x/src/x.ts": `export const x = 1; // mut 1 0 killed${interrupt}\n` },
    );
    write(repo, "target/coverage/mine/lcov.info", "SF:mine.ts\nend_of_record\n");
    const home = tempDir("harry-metrics-home-");
    installCrapper(home);
    installStub(home, "mutator", `${RECORDS_LIFTED_LCOV}\n${MUTATOR_FROM_MARKERS}`);
    const before = status(repo);

    const run = runMetrics(repo, home, {
      binDir: fakeBin(),
      detached: true,
      mutate: "packages/x/src/x.ts",
      extra: [
        "--only",
        "packages/x",
        "--coverage-command",
        "mkdir -p coverage && printf 'SF:src/x.ts\\nDA:1,1\\nend_of_record\\n' > coverage/lcov.info",
      ],
    });

    assert.equal(run.status, interrupt ? 130 : 0, run.stderr);
    const lifted = path.join(home, ".claude/harry/tools/mutator/lifted.txt");
    assert.equal(
      readFileSync(lifted, "utf8"),
      `SF:${path.join(repo, "packages/x/src/x.ts")}\nDA:1,1\nend_of_record\n`,
    );
    assert.equal(status(repo), before);
    assert.equal(existsSync(path.join(repo, "target/coverage/harry-metrics")), false);
    assert.equal(
      readFileSync(path.join(repo, "target/coverage/mine/lcov.info"), "utf8"),
      "SF:mine.ts\nend_of_record\n",
    );
  });
}
