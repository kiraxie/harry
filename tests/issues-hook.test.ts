import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../.claude/scripts/issues-hook.mts", import.meta.url));

type Issue = { number: number; title: string; labels: string[] };

type Fixture = { repo: string; bin: string; log: string };

const makeFixture = (t: TestContext, items: Record<string, string>): Fixture => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "harry-issues-hook-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, "repo");
  mkdirSync(path.join(repo, ".local", "items"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: repo });
  for (const [slug, text] of Object.entries(items)) {
    writeFileSync(path.join(repo, ".local", "items", `${slug}.md`), text);
  }
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  const log = path.join(root, "gh-argv.log");
  writeFileSync(
    path.join(bin, "gh"),
    `#!/bin/sh
printf '%s ' "$@" >> "${log}"
echo >> "${log}"
case "$FAKE_GH" in
  fail) cat "$FAKE_GH_JSON"; exit 1 ;;
  hang) sleep 7 >/dev/null 2>&1 ;;
esac
cat "$FAKE_GH_JSON"
`,
  );
  chmodSync(path.join(bin, "gh"), 0o755);
  return { repo, bin, log };
};

const itemWith = (frontmatter: string): string =>
  `---\nid: x\nstatus: backlog\n${frontmatter}---\n# x\n`;

type RunOpts = {
  cwd?: string;
  fake?: string;
  raw?: string;
  noGh?: boolean;
  cwdEntry?: string;
  fakeGit?: boolean;
};

const run = (f: Fixture, issues: Issue[], opts: RunOpts = {}) => {
  const json = path.join(path.dirname(f.log), "issues.json");
  writeFileSync(
    json,
    opts.raw ??
      JSON.stringify(
        issues.map((i) => ({
          number: i.number,
          title: i.title,
          labels: i.labels.map((name) => ({ name })),
        })),
      ),
  );
  let searchPath = `${f.bin}${path.delimiter}${process.env.PATH}`;
  if (opts.noGh || opts.cwdEntry !== undefined) {
    const gitOnly = path.join(path.dirname(f.log), "git-only");
    mkdirSync(gitOnly);
    for (const tool of ["git", "cat"]) {
      symlinkSync(
        execFileSync("which", [tool], { encoding: "utf8" }).trim(),
        path.join(gitOnly, tool),
      );
    }
    searchPath =
      opts.cwdEntry === undefined ? gitOnly : [opts.cwdEntry, f.bin, gitOnly].join(path.delimiter);
  }
  if (opts.fakeGit) {
    writeFileSync(
      path.join(f.bin, "git"),
      "#!/bin/sh\necho 'line one' >&2\necho 'line two' >&2\nexit 1\n",
    );
    chmodSync(path.join(f.bin, "git"), 0o755);
  }
  return spawnSync(process.execPath, [SCRIPT], {
    cwd: opts.cwd ?? f.repo,
    encoding: "utf8",
    env: { ...process.env, PATH: searchPath, FAKE_GH_JSON: json, FAKE_GH: opts.fake ?? "" },
  });
};

test("lists each open issue with its claim flag and the local item that links to it", (t) => {
  const f = makeFixture(t, {
    "feature-a": itemWith("issue: 12\n"),
    "feature-b": itemWith(""),
  });
  const r = run(f, [
    { number: 12, title: "Feature A", labels: ["enhancement", "in-progress"] },
    { number: 13, title: "Feature B", labels: ["enhancement"] },
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    r.stdout,
    [
      "Open feature issues (GitHub):",
      "#12 Feature A [in-progress] -> item: feature-a",
      "#13 Feature B -> no local item",
      "",
    ].join("\n"),
  );
});

const ghCalls = (f: Fixture): string[][] =>
  readFileSync(f.log, "utf8")
    .trim()
    .split("\n")
    .map((line) => line.trim().split(" "));

test("asks gh once, for open issues that carry enhancement, and for nothing else", (t) => {
  const f = makeFixture(t, {});
  run(f, []);
  const calls = ghCalls(f);
  assert.equal(calls.length, 1);
  const argv = calls[0] ?? [];
  assert.deepEqual(argv.slice(0, 2), ["issue", "list"]);
  assert.match(argv.join(" "), /(^| )--label enhancement( |$)/);
  assert.match(argv.join(" "), /(^| )--state open( |$)/);
});

test("shows a title as one line of at most 100 characters with no control characters", (t) => {
  const f = makeFixture(t, {});
  const r = run(f, [
    {
      number: 7,
      title: `Fix\nthe\u0007 thing${String.fromCodePoint(0x202e, 0x200b)} ${"x".repeat(150)}`,
      labels: ["enhancement"],
    },
  ]);
  assert.equal(
    r.stdout,
    `Open feature issues (GitHub):\n#7 Fix the thing ${"x".repeat(86)} -> no local item\n`,
  );
});

test("names the items marked issue: pending, one line, beside an empty issue list", (t) => {
  const f = makeFixture(t, {
    "p2-item": itemWith("issue: pending\n"),
    "p1-item": itemWith("issue: pending\n"),
    linked: itemWith("issue: 4\n"),
  });
  const [header, waiting, ...rest] = run(f, []).stdout.trimEnd().split("\n");
  assert.equal(header, "Open feature issues (GitHub): none");
  assert.deepEqual(
    waiting
      ?.match(/^Items waiting for an issue \(issue: pending\): (.*)$/)?.[1]
      ?.split(", ")
      .sort(),
    ["p1-item", "p2-item"],
  );
  assert.deepEqual(rest, []);
});

test("reads issue: from the frontmatter only, never from the item's text", (t) => {
  const f = makeFixture(t, {
    quoting: `---\nid: quoting\nstatus: backlog\n---\n# q\n\nissue: 12\nissue: pending\n`,
  });
  const r = run(f, [{ number: 12, title: "Feature A", labels: ["enhancement"] }]);
  assert.equal(r.stdout, "Open feature issues (GitHub):\n#12 Feature A -> no local item\n");
});

test("keeps the whole output at 20 lines, saying how many issues it left out", (t) => {
  const f = makeFixture(t, { waiting: itemWith("issue: pending\n") });
  const issues = Array.from({ length: 25 }, (_, i) => ({
    number: i + 1,
    title: `Issue ${i + 1}`,
    labels: ["enhancement"],
  }));
  const lines = run(f, issues).stdout.trimEnd().split("\n");
  assert.equal(lines.length, 20);
  assert.equal(lines[0], "Open feature issues (GitHub):");
  assert.equal(lines[17], "#17 Issue 17 -> no local item");
  assert.equal(lines[18], "... and 8 more");
  assert.equal(lines[19], "Items waiting for an issue (issue: pending): waiting");
});

test("finds the main checkout's store when started inside a linked worktree", (t) => {
  const f = makeFixture(t, { "feature-a": itemWith("issue: 12\n") });
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd: f.repo,
    });
  git("commit", "-q", "--allow-empty", "-m", "init");
  const linked = path.join(path.dirname(f.repo), "linked");
  git("worktree", "add", "-q", "-b", "side", linked);
  const r = run(f, [{ number: 12, title: "Feature A", labels: ["enhancement"] }], { cwd: linked });
  assert.equal(r.stdout, "Open feature issues (GitHub):\n#12 Feature A -> item: feature-a\n");
});

test("a fresh clone with no .local still lists the issues", (t) => {
  const f = makeFixture(t, {});
  rmSync(path.join(f.repo, ".local"), { recursive: true });
  const r = run(f, [{ number: 3, title: "Feature C", labels: ["enhancement"] }]);
  assert.equal(r.stdout, "Open feature issues (GitHub):\n#3 Feature C -> no local item\n");
});

const SILENT: { name: string; opts: RunOpts }[] = [
  { name: "gh exits non-zero", opts: { fake: "fail" } },
  { name: "gh prints something that is not JSON", opts: { raw: "not json" } },
  { name: "gh is not installed", opts: { noGh: true } },
  { name: "gh runs past 5 seconds", opts: { fake: "hang" } },
];

for (const c of SILENT) {
  test(`prints nothing and exits 0 when ${c.name}`, (t) => {
    const f = makeFixture(t, { waiting: itemWith("issue: pending\n") });
    const r = run(f, [], c.opts);
    assert.deepEqual(
      { status: r.status, stdout: r.stdout, stderr: r.stderr },
      {
        status: 0,
        stdout: "",
        stderr: "",
      },
    );
  });
}

// An empty or relative PATH entry means "the cwd" to execvp, and the hook runs with cwd = this
// repository, so a repo shipping its own `./gh` would run its own code at every session start.
for (const [label, entry] of [
  ["an empty", ""],
  ["a relative `.`", "."],
] as const) {
  test(`never runs a cwd gh reached through ${label} PATH entry`, (t) => {
    const f = makeFixture(t, {});
    const marker = path.join(path.dirname(f.log), "cwd-gh-ran");
    writeFileSync(path.join(f.repo, "gh"), `#!/bin/sh\necho ran > "${marker}"\n`);
    chmodSync(path.join(f.repo, "gh"), 0o755);
    const r = run(f, [], { cwdEntry: entry });
    assert.equal(statSync(marker, { throwIfNoEntry: false }), undefined, "ran the repo's gh");
    assert.deepEqual(
      ghCalls(f).map((call) => call.slice(0, 2)),
      [["issue", "list"]],
    );
    assert.deepEqual(
      { status: r.status, stdout: r.stdout },
      { status: 0, stdout: "Open feature issues (GitHub): none\n" },
    );
  });
}

test("exits non-zero with one stderr line when the issue list has a shape the hook does not expect", (t) => {
  const f = makeFixture(t, {});
  const r = run(f, [], { raw: JSON.stringify([{ number: 1, title: "A" }]) });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /^issues-hook: [^\n]+\n$/);
});

test("puts a failure whose message has several lines on one stderr line", (t) => {
  const f = makeFixture(t, {});
  const r = run(f, [{ number: 1, title: "A", labels: ["enhancement"] }], { fakeGit: true });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /^issues-hook: [^\n]*line one line two\n$/);
});

const snapshot = (dir: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((rel) => !rel.startsWith(".git"))
      .map((rel) => [
        rel,
        statSync(path.join(dir, rel)).isFile() ? readFileSync(path.join(dir, rel), "utf8") : "",
      ]),
  );

test("changes nothing in the repo it runs in", (t) => {
  const f = makeFixture(t, { a: itemWith("issue: 1\n"), p: itemWith("issue: pending\n") });
  const before = snapshot(f.repo);
  run(f, [{ number: 1, title: "A", labels: ["enhancement"] }]);
  assert.deepEqual(snapshot(f.repo), before);
});

test("settings.json runs the hook script when a session starts", () => {
  const repoRoot = path.resolve(path.dirname(SCRIPT), "..", "..");
  const settings = JSON.parse(
    readFileSync(path.join(repoRoot, ".claude", "settings.json"), "utf8"),
  ) as { hooks: { SessionStart: { hooks: { command: string }[] }[] } };
  const tokens = settings.hooks.SessionStart.flatMap((group) => group.hooks).flatMap((h) =>
    h.command.replaceAll("$CLAUDE_PROJECT_DIR", repoRoot).split(/[\s"']+/),
  );
  assert.ok(tokens.includes(SCRIPT), `no SessionStart command runs ${SCRIPT}`);
});
