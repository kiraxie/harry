/**
 * The second and third agents end to end: the real CLI (`node src/companion.ts …`)
 * with fake `codex`, `agy` and `claude` on PATH. Which agent runs, when the next one
 * takes over, and what each is allowed to do.
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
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
import test from "node:test";

import { type AgentSettings, ANSWERED_BY, toSlots } from "../src/lib/agent-slots.ts";
import { AGENT_NAMES, AgentBlockedError, geminiSandbox } from "../src/lib/agents.ts";
import { commandFiles } from "./prose-dirs.ts";
import { section } from "./section.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CLI = path.join(REPO_ROOT, "src/companion.ts");
const DARWIN = process.platform === "darwin";
const MAC_ONLY = { skip: !DARWIN && "Gemini runs on macOS only" };

const cleanup: string[] = [];
test.after(() => {
  for (const d of cleanup) rmSync(d, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanup.push(d);
  return d;
}

type CliName = "codex" | "agy" | "claude";

const FAKES: Record<CliName, string> = {
  codex: `"${path.join(REPO_ROOT, "tests/fake-codex-cli.mjs")}"`,
  agy: `"${path.join(REPO_ROOT, "tests/fake-agent-cli.mjs")}" agy`,
  claude: `"${path.join(REPO_ROOT, "tests/fake-agent-cli.mjs")}" claude`,
};

/** A bin dir holding the named fakes, plus `sandbox-exec` and `git` from the system. */
function makeBin(clis: readonly CliName[], system: readonly string[]): string {
  const bin = tempDir("harry-agents-bin-");
  for (const cli of clis) {
    writeFileSync(
      path.join(bin, cli),
      // c8's coverage file is outside what gemini's sandbox lets a fake write.
      `#!/bin/sh\nunset NODE_V8_COVERAGE\nexec "${process.execPath}" ${FAKES[cli]} "$@"\n`,
    );
    chmodSync(path.join(bin, cli), 0o755);
  }
  for (const file of system)
    if (existsSync(file)) symlinkSync(file, path.join(bin, path.basename(file)));
  return bin;
}

const SYSTEM = ["/usr/bin/git", "/usr/bin/sandbox-exec"];

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
  record: string;
  dataDir: string;
  home: string;
}

function companion(
  args: string[],
  opts: {
    clis?: readonly CliName[];
    system?: readonly string[];
    env?: Record<string, string>;
    cwd?: string;
    home?: string;
  } = {},
): Run {
  const record = tempDir("harry-agents-record-");
  const dataDir = tempDir("harry-agents-data-");
  const home = opts.home ?? tempDir("harry-agents-home-");
  const bin = makeBin(opts.clis ?? ["codex", "agy", "claude"], opts.system ?? SYSTEM);
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: opts.cwd ?? tempDir("harry-agents-cwd-"),
    encoding: "utf8",
    timeout: 20_000,
    env: {
      ...process.env,
      // Only the fakes: a real CLI on the machine must never run here.
      PATH: bin,
      HOME: home,
      CLAUDE_PLUGIN_DATA: dataDir,
      FAKE_CODEX_CLI_RECORD_DIR: path.join(record, "codex"),
      FAKE_AGENT_RECORD_DIR: record,
      ...opts.env,
    },
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, record, dataDir, home };
}

const json = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

function argvOf(run: Run, cli: CliName): string[] {
  return json(
    cli === "codex"
      ? path.join(run.record, "codex", "argv.json")
      : path.join(run.record, `${cli}.argv.json`),
  ) as string[];
}

function ran(run: Run): CliName[] {
  return (["codex", "agy", "claude"] as const).filter((cli) =>
    existsSync(
      cli === "codex"
        ? path.join(run.record, "codex", "argv.json")
        : path.join(run.record, `${cli}.argv.json`),
    ),
  );
}

const SECOND_CLAUDE = ["--second", "claude"];
const THIRD_CLAUDE = ["--third", "claude"];

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

/** A repo whose `feature` branch changes a.txt and adds a file. */
function branchRepo(): string {
  const repo = tempDir("harry-agents-repo-");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@example.com");
  git(repo, "config", "user.name", "t");
  git(repo, "config", "commit.gpgsign", "false");
  writeFileSync(path.join(repo, "a.txt"), "v1\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");
  git(repo, "checkout", "-q", "-b", "feature");
  writeFileSync(path.join(repo, "a.txt"), "v2 with ```` ticks\n");
  writeFileSync(path.join(repo, "new.txt"), "added-line\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "change");
  return repo;
}

// ─── which agent runs ───────────────────────────────────────────────────────

test("with no agent flag the second agent is codex, and it alone runs", () => {
  const run = companion(["ask", "hi"]);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(ran(run), ["codex"]);
  assert.match(run.stderr, new RegExp(`^${ANSWERED_BY} codex$`, "m"));
});

test("with no agent flag the third agent is gemini", MAC_ONLY, () => {
  const run = companion(["ask", "hi"], { env: { FAKE_CODEX_CLI_EXIT: "1" } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(ran(run), ["codex", "agy"]);
  assert.equal(run.stdout, "answer from agy\n");
});

test("--second picks the agent for ask and review", () => {
  for (const args of [
    ["ask", "hi"],
    ["ask", "--isolated", "hi"],
    ["review", "--base", "main"],
  ]) {
    const run = companion([...args, ...SECOND_CLAUDE], { cwd: branchRepo() });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(ran(run), ["claude"], args.join(" "));
    assert.equal(run.stdout, "answer from claude\n");
  }
});

test("an unknown agent, or none as the second, is an argument error and runs nothing", () => {
  for (const flags of [
    ["--second", "copilot"],
    ["--second", "none"],
    ["--third", "copilot"],
  ]) {
    const run = companion(["ask", "hi", ...flags]);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, new RegExp(`Fatal error: Invalid ${flags[0]} value`));
    assert.deepEqual(ran(run), []);
  }
});

test("a review file is named after the agent that wrote it", () => {
  const run = companion(["review", "--base", "main", ...SECOND_CLAUDE], { cwd: branchRepo() });
  assert.match(run.stderr, /^Review written to .*\/claude-review-\d{8}-\d{6}\.md$/m);
});

// ─── when the third agent takes over ────────────────────────────────────────

const FAILURES: { name: string; opts: Parameters<typeof companion>[1]; reason: string }[] = [
  {
    name: "is not installed",
    opts: { clis: ["claude"] },
    reason: "The Codex CLI was not found on PATH. Install it and run `codex login`, then retry",
  },
  {
    name: "exits non-zero",
    opts: { env: { FAKE_CODEX_CLI_EXIT: "3" } },
    reason: "codex exec failed (exit 3)",
  },
  {
    name: "is out of quota",
    opts: {
      env: {
        FAKE_CODEX_CLI_EXIT: "1",
        FAKE_CODEX_CLI_STDERR: "ERROR: You've hit your usage limit.\n",
      },
    },
    reason: "ERROR: You've hit your usage limit.",
  },
  {
    name: "writes no answer",
    opts: { env: { FAKE_CODEX_CLI_OUTPUT: "skip" } },
    reason: "codex exec exited 0 but wrote no ",
  },
];

for (const { name, opts, reason } of FAILURES) {
  test(`the third agent answers when the second ${name}, and stderr says who and why`, () => {
    for (const args of [
      ["ask", "hi"],
      ["review", "--base", "main"],
    ]) {
      const run = companion([...args, ...THIRD_CLAUDE], { ...opts, cwd: branchRepo() });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout, "answer from claude\n", "only the third agent's answer");
      const line = run.stderr.split("\n").find((l) => l.startsWith(ANSWERED_BY));
      assert.ok(line?.startsWith(`${ANSWERED_BY} claude (codex failed: ${reason}`), run.stderr);
    }
  });
}

test("a second agent past its time limit is killed and counts as failed", () => {
  const dir = tempDir("harry-agents-limit-");
  const pidFile = path.join(dir, "pid");
  const termFile = path.join(dir, "term");
  // Notes SIGTERM and stays, so only the follow-up SIGKILL ends it.
  writeFileSync(
    path.join(dir, "claude"),
    `#!/bin/sh\necho $$ > "${pidFile}"\ntrap ': > "${termFile}"' TERM\nwhile :; do /bin/sleep 0.1; done\n`,
  );
  chmodSync(path.join(dir, "claude"), 0o755);
  const driver = path.join(dir, "driver.mts");
  writeFileSync(
    driver,
    `import { runInOrder } from ${JSON.stringify(path.join(REPO_ROOT, "src/lib/agent-slots.ts"))};
import { runAgent } from ${JSON.stringify(path.join(REPO_ROOT, "src/lib/run-agent.ts"))};
const answer = await runInOrder([{ agent: "claude" }, { agent: "codex" }], ({ agent }) =>
  agent === "codex" ? Promise.resolve("next") : runAgent({ agent, timeoutMs: 300, cwd: ${JSON.stringify(dir)},
    prompt: "p", outputPath: ${JSON.stringify(path.join(dir, "o.md"))}, logPath: ${JSON.stringify(path.join(dir, "o.log"))}, outputNoun: "answer" }));
console.log(answer);
`,
  );
  const res = spawnSync(process.execPath, [driver], {
    encoding: "utf8",
    timeout: 20_000,
    env: { ...process.env, PATH: dir },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "next\n");
  assert.match(res.stderr, /Answered by codex \(claude failed: claude -p was stopped after/);
  assert.ok(existsSync(termFile), "the agent is asked to stop before it is killed");
  const pid = Number(readFileSync(pidFile, "utf8"));
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "the stuck agent still runs");
});

test("ask and review stop a hanging agent at 30 minutes", () => {
  const dir = tempDir("harry-agents-hang-");
  writeFileSync(path.join(dir, "claude"), "#!/bin/sh\nexec /bin/sleep 60\n", { mode: 0o755 });
  symlinkSync("/usr/bin/git", path.join(dir, "git"));
  const slots = '{ second: { agent: "claude" }, third: null }';
  for (const [file, call] of [
    ["ask", `runAsk(process.cwd(), { prompt: "p", slots: ${slots} })`],
    ["review", `runReview(process.cwd(), { base: "main", slots: ${slots} })`],
  ]) {
    // A 30-minute timer fires at once; any other length keeps its time and hangs the run.
    const script = `process.argv[1] = ${JSON.stringify(CLI)};
const real = setTimeout;
globalThis.setTimeout = (fn, ms, ...rest) => real(fn, ms === 1_800_000 ? 50 : ms, ...rest);
const { ${file === "ask" ? "runAsk" : "runReview"} } = await import(${JSON.stringify(path.join(REPO_ROOT, `src/commands/${file}.ts`))});
await ${call}.catch((err) => { console.log(err.message); });`;
    const res = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: branchRepo(),
      encoding: "utf8",
      timeout: 10_000,
      env: { ...process.env, PATH: dir, CLAUDE_PLUGIN_DATA: tempDir("harry-agents-data-") },
    });
    assert.match(res.stdout, /claude -p was stopped after 30 minutes/, `${file}: ${res.stderr}`);
  }
});

test("a claude or agy failure gives its own words, from stdout or stderr", () => {
  const cases: [string[], Record<string, string>, RegExp][] = [
    [
      ["--second", "claude", "--third", "codex"],
      { FAKE_CLAUDE_EXIT: "1", FAKE_CLAUDE_STDOUT: "You've hit your session limit\n" },
      /\(claude failed: You've hit your session limit\)/,
    ],
  ];
  if (DARWIN) {
    cases.push(
      [
        ["--second", "gemini", "--third", "codex"],
        {
          FAKE_AGY_EXIT: "1",
          FAKE_AGY_STDOUT: "",
          FAKE_AGY_STDERR: "error: model x is not recognized\nAvailable models:\n  Gemini Neon\n",
        },
        /\(gemini failed: error: model x is not recognized\)/,
      ],
      [
        ["--second", "gemini", "--third", "codex"],
        {
          FAKE_AGY_STDOUT: "",
          FAKE_AGY_STDERR: "jetski: no output produced — a tool was auto-denied\n",
        },
        /\(gemini failed: agy -p exited 0 but printed no answer: jetski: no output produced/,
      ],
    );
  }
  for (const [flags, env, expected] of cases) {
    const run = companion(["ask", "hi", ...flags], { env });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, expected);
  }
});

// ─── when nobody is left ────────────────────────────────────────────────────

test("when both agents fail, the run fails with both reasons and prints no answer", () => {
  const env = {
    FAKE_CODEX_CLI_EXIT: "3",
    FAKE_CLAUDE_EXIT: "1",
    FAKE_CLAUDE_STDOUT: "half an answer\n",
  };
  const asked = companion(["ask", "hi", ...THIRD_CLAUDE], { env });
  assert.equal(asked.status, 1);
  assert.equal(
    asked.stdout,
    "# Ask Failed\n\nNo agent finished the run: codex failed: codex exec failed (exit 3); claude failed: half an answer\n",
  );
  assert.doesNotMatch(asked.stderr, new RegExp(ANSWERED_BY));

  const reviewed = companion(["review", "--base", "main", ...THIRD_CLAUDE], {
    env,
    cwd: branchRepo(),
  });
  assert.equal(reviewed.status, 1);
  assert.equal(reviewed.stdout, "");
  assert.match(
    reviewed.stderr,
    /Fatal error: No agent finished the run: codex failed: .*; claude failed: /,
  );
  assert.doesNotMatch(reviewed.stderr, /Review written to/);
});

test("with no third agent, or the same agent twice, the second is tried once", () => {
  for (const flags of [
    ["--second", "claude", "--third", "none"],
    ["--second", "claude", "--third", "claude", "--third-model", "opus"],
  ]) {
    const run = companion(["ask", "hi", ...flags], { env: { FAKE_CLAUDE_EXIT: "1" } });
    assert.equal(run.status, 1);
    assert.doesNotMatch(run.stderr, /Trying/);
    assert.ok(!argvOf(run, "claude").includes("opus"));
  }
});

// ─── one debate voice ───────────────────────────────────────────────────────

test("--only runs that slot alone, with no fallback", () => {
  const flags = ["--second", "codex", ...THIRD_CLAUDE];
  const third = companion(["ask", "hi", "--only", "third", ...flags]);
  assert.deepEqual(ran(third), ["claude"]);
  const failed = companion(["ask", "hi", "--only", "second", ...flags], {
    env: { FAKE_CODEX_CLI_EXIT: "1" },
  });
  assert.equal(failed.status, 1);
  assert.deepEqual(ran(failed), ["codex"]);
});

test("--only third with no third agent fails as an ask failure", () => {
  const run = companion(["ask", "hi", "--only", "third", "--third", "none"]);
  assert.equal(run.status, 1);
  assert.equal(run.stdout, "# Ask Failed\n\nask: the third agent is set to none\n");
  assert.deepEqual(ran(run), []);
});

// ─── models and effort ──────────────────────────────────────────────────────

const after = (argv: string[], flag: string): string | undefined =>
  argv.find((_, i) => argv[i - 1] === flag);

test("a model setting reaches the agent it is for", () => {
  const second = companion(["ask", "hi", "--second-model", "gpt-x", "--third-model", "other"]);
  assert.equal(after(argvOf(second, "codex"), "-m"), "gpt-x");
  const third = companion(
    ["ask", "hi", "--second-model", "gpt-x", ...THIRD_CLAUDE, "--third-model", "opus"],
    { env: { FAKE_CODEX_CLI_EXIT: "1" } },
  );
  assert.equal(after(argvOf(third, "claude"), "--model"), "opus");
});

test("an empty model leaves codex to its own setting and claude on sonnet", () => {
  const empty = ["--second-model", "", "--third-model", ""];
  assert.equal(after(argvOf(companion(["ask", "hi", ...empty]), "codex"), "-m"), undefined);
  const run = companion(["ask", "hi", ...SECOND_CLAUDE, ...empty]);
  assert.equal(after(argvOf(run, "claude"), "--model"), "sonnet");
});

test(
  "gemini gets the model set for it, none when empty, and says --reasoning has no effect",
  MAC_ONLY,
  () => {
    const set = companion(["ask", "hi", "--second", "gemini", "--second-model", "gemini-x"]);
    assert.equal(after(argvOf(set, "agy"), "--model"), "gemini-x");
    assert.doesNotMatch(set.stderr, /--reasoning/);
    const empty = companion(["ask", "hi", "--second", "gemini", "--reasoning", "high"]);
    assert.ok(!argvOf(empty, "agy").includes("--model"));
    assert.ok(!argvOf(empty, "agy").includes("--effort"));
    assert.match(empty.stderr, /--reasoning has no effect on Gemini/);
  },
);

test("claude gets --reasoning as its effort", () => {
  const run = companion(["ask", "hi", ...SECOND_CLAUDE, "--reasoning", "high"]);
  assert.equal(after(argvOf(run, "claude"), "--effort"), "high");
});

// ─── what each agent may do ─────────────────────────────────────────────────

test("claude gets reading and search tools only, and its prompt on stdin", () => {
  const run = companion(["ask", "the question", ...SECOND_CLAUDE]);
  const argv = argvOf(run, "claude");
  assert.equal(after(argv, "--tools"), "Read,Grep,Glob");
  for (const flag of ["-p", "--restricted", "--safe-mode", "--strict-mcp-config"])
    assert.ok(argv.includes(flag), flag);
  assert.ok(!argv.some((a) => a.includes("the question")));
  assert.match(readFileSync(path.join(run.record, "claude.stdin.txt"), "utf8"), /the question/);
});

test("a claude review carries the whole branch diff, fenced past any backticks in it", () => {
  const repo = branchRepo();
  const run = companion(["review", "--base", "main", ...SECOND_CLAUDE], { cwd: repo });
  const prompt = readFileSync(path.join(run.record, "claude.stdin.txt"), "utf8");
  const diff = git(repo, "diff", "main...HEAD").trimEnd();
  assert.match(diff, /added-line/);
  assert.ok(prompt.includes(`\n\`\`\`\`\`diff\n${diff}\n\`\`\`\`\`\n`), prompt.slice(0, 1500));
});

test("a claude review of the working tree carries its diff and names untracked files", () => {
  const repo = branchRepo();
  writeFileSync(path.join(repo, "a.txt"), "uncommitted-line\n");
  writeFileSync(path.join(repo, "untracked.txt"), "x\n");
  const run = companion(["review", ...SECOND_CLAUDE], { cwd: repo });
  const prompt = readFileSync(path.join(run.record, "claude.stdin.txt"), "utf8");
  assert.match(prompt, /^\+uncommitted-line$/m);
  assert.match(prompt, /^\?\? untracked\.txt$/m);
});

test("a claude review may read the main checkout's store from a linked worktree", () => {
  const repo = branchRepo();
  mkdirSync(path.join(repo, ".local"));
  const tree = path.join(tempDir("harry-agents-tree-"), "wt");
  git(repo, "worktree", "add", "-q", tree, "-b", "other");
  writeFileSync(path.join(tree, "a.txt"), "v3\n");
  const run = companion(["review", ...SECOND_CLAUDE], { cwd: tree });
  assert.equal(after(argvOf(run, "claude"), "--add-dir"), path.join(repo, ".local"));
});

test("every agent gets the same review standard and form", MAC_ONLY, () => {
  const repo = branchRepo();
  const prompts = (["codex", "gemini", "claude"] as const).map((agent) => {
    const run = companion(["review", "--base", "main", "--second", agent], { cwd: repo });
    assert.equal(run.status, 0, run.stderr);
    if (agent === "codex") return readFileSync(path.join(run.record, "codex", "stdin.txt"), "utf8");
    if (agent === "claude") return readFileSync(path.join(run.record, "claude.stdin.txt"), "utf8");
    return argvOf(run, "agy").at(-1) ?? "";
  });
  const [codex, gemini, claude] = prompts;
  assert.equal(gemini, codex);
  const change = section(claude, "the claude prompt", "# The change\n", "# Review standard\n");
  assert.equal(claude.replace(change, ""), codex);
});

const NODE = realpathSync(process.execPath);

/** Runs `bin` in the profile as agy itself. */
function runAsAgy(
  bin: string,
  args: string[],
  opts: { protectedDirs: string[]; home?: string; terminal?: boolean },
) {
  const home = opts.home ?? tempDir("harry-agents-home-");
  const env = { ...process.env, HOME: home };
  const input = {
    agy: bin,
    sandboxExec: "/usr/bin/sandbox-exec",
    protectedDirs: opts.protectedDirs,
  };
  const driver = `import { geminiSandboxProfile } from ${JSON.stringify(path.join(REPO_ROOT, "src/lib/gemini-sandbox.ts"))};
process.stdout.write(geminiSandboxProfile(${JSON.stringify(input)}));`;
  const profile = execFileSync(NODE, ["--input-type=module", "-e", driver], {
    env,
    encoding: "utf8",
  });
  const command = ["/usr/bin/sandbox-exec", "-p", profile, bin, ...args];
  if (opts.terminal)
    command.unshift(
      ...["/usr/bin/script", "-q", "/dev/null"],
      ...["/bin/sh", "-c", 'TERMINAL="$(tty)" exec "$@"', "sh"],
    );
  return spawnSync(command[0], command.slice(1), {
    // script(1) refuses the socket node's pipe is.
    stdio: ["ignore", "pipe", "pipe"],
    env,
    encoding: "utf8",
    timeout: 15_000,
  });
}

function asAgy(script: string, opts: { protectedDirs: string[]; home?: string }): string {
  const res = runAsAgy(NODE, ["-e", script], opts);
  assert.equal(res.status, 0, res.stderr);
  return res.stdout;
}

function probeApp(marker: string): string {
  const app = path.join(tempDir("harry-agents-app-"), "HarryProbe.app");
  mkdirSync(path.join(app, "Contents", "MacOS"), { recursive: true });
  const id = `dev.harry.agents-probe.${process.pid}.${cleanup.length}`;
  writeFileSync(
    path.join(app, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleExecutable</key><string>probe</string><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundlePackageType</key><string>APPL</string><key>LSUIElement</key><true/></dict></plist>\n`,
  );
  const probe = path.join(app, "Contents", "MacOS", "probe");
  writeFileSync(probe, `#!/bin/sh\necho x > "${marker}"\n`, { mode: 0o755 });
  return app;
}

function assertNeverStarted(marker: string): void {
  // LaunchServices answers late; unsandboxed, the marker lands in under a second.
  spawnSync("/bin/sleep", ["2"]);
  assert.ok(!existsSync(marker), "a program started outside the sandbox");
}

/** Outside the temp dirs, which the sandbox leaves writable: this repo's ignored dir. */
function dirOutsideTemp(): string {
  const dir = path.join(REPO_ROOT, "target", `harry-agents-${process.pid}-${cleanup.length}`);
  mkdirSync(dir, { recursive: true });
  cleanup.push(dir);
  return realpathSync(dir);
}

function geminiHome(home: string): string {
  const data = path.join(home, ".gemini", "antigravity-cli");
  for (const dir of ["bin", "builtin", "plugin_cli_shims", "skills", "../hooks", "../config"])
    mkdirSync(path.join(data, dir), { recursive: true });
  return data;
}

const WRITE = `const wrote = (files) => files.filter((f) => { try { fs.writeFileSync(f, "x"); return true; } catch { return false; } });`;

test(
  "agy itself may write its own data and the temp dirs, never what it runs or obeys",
  MAC_ONLY,
  () => {
    const home = path.join(dirOutsideTemp(), "home");
    const data = geminiHome(home);
    const repo = tempDir("harry-agents-repo-");
    const allowed = [
      path.join(data, "history.jsonl"),
      path.join(tempDir("harry-agents-temp-"), "x"),
    ];
    const denied = [
      path.join(repo, "a.txt"),
      path.join(home, "note.txt"),
      path.join(data, "settings.json"),
      path.join(data, "hooks.json"),
      path.join(data, "skills", "x"),
      path.join(data, "bin", "tool"),
      path.join(data, "builtin", "tool"),
      path.join(data, "plugin_cli_shims", "tool"),
      path.join(home, ".gemini", "settings.json"),
      path.join(home, ".gemini", "hooks", "hook.sh"),
      path.join(home, ".gemini", "config", "hooks.json"),
      path.join(home, ".gemini", "trustedFolders.json"),
    ];
    const script = `const fs = require("node:fs"); ${WRITE} console.log(JSON.stringify(wrote(${JSON.stringify([...allowed, ...denied])})));`;
    assert.deepEqual(JSON.parse(asAgy(script, { protectedDirs: [repo], home })), allowed);
  },
);

test("agy may write its own data when the protected dir is the home directory", MAC_ONLY, () => {
  const home = path.join(dirOutsideTemp(), "home");
  const file = path.join(geminiHome(home), "history.jsonl");
  const script = `const fs = require("node:fs"); ${WRITE} console.log(JSON.stringify(wrote(${JSON.stringify([file, path.join(home, "x")])})));`;
  assert.deepEqual(JSON.parse(asAgy(script, { protectedDirs: [home], home })), [file]);
});

test(
  "a command agy runs has no network, no agy data and no way out of the sandbox",
  MAC_ONLY,
  () => {
    const outside = dirOutsideTemp();
    const home = path.join(outside, "home");
    const data = geminiHome(home);
    const marker = path.join(outside, "escaped");
    const script = `
    const { spawnSync } = require("node:child_process");
    const fs = require("node:fs");
    const net = require("node:net");
    const run = (bin, ...args) => spawnSync(bin, args, { timeout: 5000, stdio: "ignore" }).status;
    const sh = (line) => run("/bin/sh", "-c", line);
    fs.closeSync(fs.openSync("/dev/ptmx", "r+"));
    const server = net.createServer((s) => s.end()).listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      net.connect(port, "127.0.0.1", () => {
        console.log(JSON.stringify({
          git: run("/usr/bin/git", "--version"),
          devNull: sh("echo x > /dev/null && echo x > /dev/stderr"),
          network: run("/usr/bin/nc", "-z", "-w", "2", "127.0.0.1", String(port)),
          data: run("/usr/bin/touch", ${JSON.stringify(path.join(data, "x"))}),
          device: sh("echo x > /dev/urandom"),
          terminal: sh(": <> /dev/ptmx"),
          signal: run("/bin/kill", "-0", "${process.pid}"),
          service: run("/usr/sbin/scutil", "--dns"),
          open: run("/usr/bin/open", ${JSON.stringify(probeApp(marker))}),
          launchctl: run("/bin/launchctl", "print", "gui/" + process.getuid()),
          agyAgain: sh(${JSON.stringify(`"${NODE}" --version`)}),
        }));
        process.exit(0);
      });
    });`;
    const {
      git: gitRan,
      devNull,
      ...refused
    } = JSON.parse(asAgy(script, { protectedDirs: [], home }));
    assert.deepEqual({ gitRan, devNull }, { gitRan: 0, devNull: 0 });
    assert.equal(Object.keys(refused).length, 9);
    for (const [name, status] of Object.entries(refused))
      assert.notEqual(status, 0, `${name} was let through`);
    assertNeverStarted(marker);
  },
);

test("a command agy runs cannot open the user's terminal", MAC_ONLY, () => {
  const script = `
    const fs = require("node:fs");
    const { spawnSync } = require("node:child_process");
    const opens = (file) => { try { fs.closeSync(fs.openSync(file, "r")); return true; } catch { return false; } };
    const files = ["/dev/tty", process.env.TERMINAL];
    const command = (file) => spawnSync("/bin/sh", ["-c", ': < "$0"', file], { stdio: "ignore" }).status === 0;
    console.log(JSON.stringify({ files, agy: files.map(opens), command: files.map(command) }));`;
  const res = runAsAgy(NODE, ["-e", script], { protectedDirs: [], terminal: true });
  const seen = JSON.parse(res.stdout.match(/\{.*\}/)?.[0] ?? "null");
  assert.match(seen?.files[1] ?? "", /^\/dev\/ttys\d+$/, res.stdout);
  assert.deepEqual(seen.agy, [true, true]);
  assert.deepEqual(seen.command, [false, false]);
});

test("agy can stop a command it started, and cannot move its data dir away", MAC_ONLY, () => {
  const home = path.join(dirOutsideTemp(), "home");
  const data = geminiHome(home);
  const script = `
    const fs = require("node:fs");
    const child = require("node:child_process").spawn("/bin/sleep", ["20"]);
    child.on("exit", (code, signal) => console.log(signal));
    child.kill("SIGTERM");
    try { fs.renameSync(${JSON.stringify(data)}, ${JSON.stringify(path.join(tempDir("harry-agents-temp-"), "moved"))}); } catch (err) { console.log(err.code); }`;
  assert.deepEqual(asAgy(script, { protectedDirs: [], home }).split("\n").filter(Boolean).sort(), [
    "EPERM",
    "SIGTERM",
  ]);
});

test(
  "a repo in a temp dir cannot be moved with its parent, whose other files stay writable",
  MAC_ONLY,
  () => {
    const grandparent = path.join(tempDir("harry-agents-parent-"), "grandparent");
    const parent = path.join(grandparent, "parent");
    const repo = path.join(parent, "repo");
    mkdirSync(repo, { recursive: true });
    const script = `
    const fs = require("node:fs");
    fs.writeFileSync(${JSON.stringify(path.join(parent, "beside"))}, "x");
    for (const dir of ${JSON.stringify([parent, grandparent])})
      try { fs.renameSync(dir, dir + "2"); console.log("moved"); } catch (err) { console.log(err.code); }`;
    assert.equal(asAgy(script, { protectedDirs: [realpathSync(repo)] }), "EPERM\nEPERM\n");
  },
);

test("agy itself, which keeps macOS's services, cannot open an app", MAC_ONLY, () => {
  const marker = path.join(dirOutsideTemp(), "escaped");
  const res = runAsAgy("/usr/bin/open", [probeApp(marker)], { protectedDirs: [] });
  assert.notEqual(res.status, 0);
  assertNeverStarted(marker);
});

test("gemini's run holds the repo read-only", MAC_ONLY, () => {
  const repo = branchRepo();
  const temp = path.join(tempDir("harry-agents-temp-"), "scratch");
  const denied = [path.join(repo, "a.txt"), path.join(repo, ".git", "index.lock")];
  const run = companion(["review", "--base", "main", "--second", "gemini"], {
    cwd: repo,
    env: { FAKE_AGY_WRITE: [temp, ...denied].join("\n") },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(json(path.join(run.record, "agy.wrote.json")), [temp]);
});

test("a failed review leaves no file that reads as a review", () => {
  const run = companion(["review", "--base", "main", ...SECOND_CLAUDE, "--third", "none"], {
    cwd: branchRepo(),
    env: { FAKE_CLAUDE_EXIT: "1", FAKE_CLAUDE_STDOUT: "half a review\n" },
  });
  assert.equal(run.status, 1);
  const files = readdirSync(run.dataDir, { recursive: true })
    .map(String)
    .filter((f) => /\.(md|log)$/.test(f));
  assert.equal(files.length, 1, files.join());
  assert.match(files[0], /claude-review-.*\.log$/);
  assert.equal(readFileSync(path.join(run.dataDir, files[0]), "utf8"), "half a review\n");
});

for (const [agent, writesAnswer] of [
  ["claude", "echo half a review"],
  [
    "codex",
    'while [ $# -gt 0 ]; do [ "$1" = -o ] && echo half a review > "$2"; shift; done\necho transcript >&2',
  ],
] as const) {
  test(`a ${agent} review stopped by a signal leaves no file that reads as a review`, () => {
    const bin = tempDir("harry-agents-stop-");
    writeFileSync(
      path.join(bin, agent),
      `#!/bin/sh\n${writesAnswer}\ntrap '/bin/sleep 0.5; echo shutting down now >&2; exit' TERM\nkill -TERM $PPID\nwhile :; do :; done\n`,
      { mode: 0o755 },
    );
    symlinkSync("/usr/bin/git", path.join(bin, "git"));
    const dataDir = tempDir("harry-agents-data-");
    const res = spawnSync(process.execPath, [CLI, "review", "--base", "main", "--second", agent], {
      cwd: branchRepo(),
      encoding: "utf8",
      timeout: 10_000,
      env: { ...process.env, PATH: bin, CLAUDE_PLUGIN_DATA: dataDir },
    });
    assert.equal(res.signal, "SIGTERM", res.stderr);
    const files = readdirSync(dataDir, { recursive: true })
      .map(String)
      .filter((f) => path.basename(f).startsWith(`${agent}-review-`));
    assert.equal(files.length, 1, files.join());
    assert.match(files[0], /\.log$/);
    const log = path.join(dataDir, files[0]);
    for (let i = 0; i < 50 && !readFileSync(log, "utf8").includes("now"); i++)
      spawnSync("/bin/sleep", ["0.1"]);
    const transcript = agent === "codex" ? "transcript\n" : "";
    assert.equal(readFileSync(log, "utf8"), `half a review\n${transcript}shutting down now\n`);
    assert.equal((statSync(log).mode & 0o777).toString(8), "600");
  });
}

test("AC-12: a failed codex run prints no line of the answer it wrote, and leaves only its log", () => {
  for (const command of [
    ["ask", "hi"],
    ["review", "--base", "main"],
  ]) {
    const run = companion([...command, ...THIRD_CLAUDE], {
      cwd: branchRepo(),
      env: {
        FAKE_CODEX_CLI_EXIT: "1",
        FAKE_CODEX_CLI_OUTPUT: "always",
        FAKE_CODEX_CLI_REVIEW: "Error: planted-one\nERROR: planted-two\n",
      },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.doesNotMatch(run.stdout + run.stderr, /planted/, command[0]);
    const files = readdirSync(run.dataDir, { recursive: true }).map(String);
    const answers = files.filter((f) => /\.(md|partial)$/.test(f));
    assert.equal(answers.length, 1, answers.join());
    assert.equal(readFileSync(path.join(run.dataDir, answers[0]), "utf8"), "answer from claude\n");
  }
});

test("a run whose answer file cannot be made leaves no empty log", () => {
  const bin = tempDir("harry-agents-taken-");
  writeFileSync(path.join(bin, "claude"), "#!/bin/sh\necho hi\n", { mode: 0o755 });
  const dir = tempDir("harry-agents-taken-out-");
  const [outputPath, logPath] = [path.join(dir, "a.md"), path.join(dir, "a.log")];
  writeFileSync(path.join(dir, "a.md.partial"), "");
  const input = { agent: "claude", prompt: "p", cwd: dir, outputNoun: "answer", timeoutMs: 5000 };
  const script = `import { runAgent } from ${JSON.stringify(path.join(REPO_ROOT, "src/lib/run-agent.ts"))};
await runAgent(${JSON.stringify({ ...input, outputPath, logPath })}).catch((err) => console.log(err.code));`;
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: { ...process.env, PATH: bin },
  });
  assert.equal(res.stdout, "EEXIST\n", res.stderr);
  assert.ok(!existsSync(logPath));
});

test("a prompt too long to start agy leaves no empty files", MAC_ONLY, () => {
  const context = path.join(tempDir("harry-agents-long-"), "context.txt");
  writeFileSync(context, "x".repeat(1_200_000));
  const run = companion([
    ...["ask", "--second", "gemini", "--third", "none", "--context", `@${context}`, "hi"],
  ]);
  assert.equal(run.status, 1);
  assert.match(run.stdout, /E2BIG/);
  const asks = readdirSync(run.dataDir, { recursive: true }).map(String);
  assert.deepEqual(
    asks.filter((f) => path.basename(f).startsWith("ask-")),
    [],
  );
});

test("a review by one agent says why it failed, past a last line with no newline", () => {
  const quota = "You've hit your session limit";
  const failed = (env: Record<string, string>) =>
    companion(["review", "--base", "main", ...SECOND_CLAUDE, "--third", "none"], {
      cwd: branchRepo(),
      env: { FAKE_CLAUDE_EXIT: "1", ...env },
    }).stderr;
  assert.match(
    failed({ FAKE_CLAUDE_STDOUT: quota }),
    new RegExp(`Fatal error: claude -p failed \\(exit 1\\): ${quota}`),
  );
  const both = failed({ FAKE_CLAUDE_STDOUT: "Working…", FAKE_CLAUDE_STDERR: "Error: limit\n" });
  assert.match(both, /^Error: limit$/m);
});

test("gemini that cannot be held read-only says so before asking for its CLI", () => {
  const args = ["--second", "gemini", "--third", "none"];
  const system = SYSTEM.filter((bin) => !bin.endsWith("sandbox-exec"));
  const run = companion(["ask", ...args, "hi"], { clis: [], system });
  assert.match(run.stdout, /sandbox-exec was not found|runs on macOS only/);
  assert.doesNotMatch(run.stdout, /Antigravity/);
  const setup = companion(["setup", ...args], { clis: [], system });
  assert.match(setup.stdout, /sandbox-exec was not found|runs on macOS only/);
});

test("a claude review whose diff cannot be read leaves no empty log", () => {
  const repo = tempDir("harry-agents-unborn-");
  git(repo, "init", "-q");
  writeFileSync(path.join(repo, "a.txt"), "x\n");
  const run = companion(["review", ...SECOND_CLAUDE, "--third", "none"], { cwd: repo });
  assert.equal(run.status, 1);
  const files = readdirSync(run.dataDir, { recursive: true }).map(String);
  assert.deepEqual(
    files.filter((f) => f.endsWith(".log")),
    [],
  );
});

test("agy may write its own data behind a symlinked ~/.gemini", MAC_ONLY, () => {
  const outside = dirOutsideTemp();
  const data = geminiHome(path.join(outside, "dotfiles"));
  const home = path.join(outside, "home");
  mkdirSync(home);
  symlinkSync(path.join(outside, "dotfiles", ".gemini"), path.join(home, ".gemini"));
  const files = [path.join(data, "history.jsonl"), path.join(data, "settings.json")];
  const script = `const fs = require("node:fs"); ${WRITE} console.log(JSON.stringify(wrote(${JSON.stringify(files)})));`;
  assert.deepEqual(JSON.parse(asAgy(script, { protectedDirs: [], home })), files.slice(0, 1));
});

test("the diff handed to claude is plain, whatever the user's git config says", () => {
  const repo = branchRepo();
  git(repo, "config", "color.ui", "always");
  git(repo, "config", "diff.external", "/usr/bin/true");
  const run = companion(["review", "--base", "main", ...SECOND_CLAUDE], { cwd: repo });
  assert.match(readFileSync(path.join(run.record, "claude.stdin.txt"), "utf8"), /^\+added-line$/m);
  writeFileSync(path.join(repo, "a.txt"), "dirty\n");
  const dirty = companion(["review", ...SECOND_CLAUDE], { cwd: repo });
  const stdin = readFileSync(path.join(dirty.record, "claude.stdin.txt"), "utf8");
  assert.match(stdin, /^ M a\.txt$/m);
  assert.match(stdin, /^\+dirty$/m);
});

test("gemini runs with agy's own sandbox off, which cannot start inside harry's", MAC_ONLY, () => {
  const argv = argvOf(companion(["ask", "hi", "--second", "gemini"]), "agy");
  assert.equal(after(argv, "--mode"), "accept-edits", "auto mode forces agy's sandbox on");
  assert.equal(JSON.parse(after(argv, "--settings") ?? "{}").enableTerminalSandbox, false);
});

test("gemini in a linked worktree cannot write the main checkout's git dir", MAC_ONLY, () => {
  const repo = branchRepo();
  const tree = path.join(tempDir("harry-agents-tree-"), "wt");
  git(repo, "worktree", "add", "-q", tree, "-b", "other");
  const run = companion(["ask", "hi", "--second", "gemini"], {
    cwd: tree,
    env: { FAKE_AGY_WRITE: [path.join(repo, ".git", "x"), path.join(tree, "x")].join("\n") },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(json(path.join(run.record, "agy.wrote.json")), []);
});

test("gemini never starts off macOS or without sandbox-exec", () => {
  assert.throws(() => geminiSandbox("linux", process.env), AgentBlockedError);
  assert.throws(() => geminiSandbox("darwin", { PATH: "/nonexistent" }), AgentBlockedError);
});

test("the third agent takes over when gemini cannot be sandboxed, and agy never runs", () => {
  const run = companion(["ask", "hi", "--second", "gemini", ...THIRD_CLAUDE], {
    system: ["/usr/bin/git"],
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(ran(run), ["claude"]);
  assert.match(
    run.stderr,
    /Answered by claude \(gemini failed: .*(macOS only|sandbox-exec was not found)/,
  );
  const logs = readdirSync(run.dataDir, { recursive: true }).filter((f) =>
    String(f).endsWith(".log"),
  );
  assert.equal(logs.length, 1, "an agent that never ran leaves no log");
});

// ─── the plugin settings ────────────────────────────────────────────────────

const SETTINGS = {
  second: "second_agent",
  "second-model": "second_model",
  third: "third_agent",
  "third-model": "third_model",
};

test("the plugin declares the four settings, with the companion's own choices and defaults", () => {
  const { userConfig } = json(path.join(REPO_ROOT, ".claude-plugin/plugin.json")) as {
    userConfig: Record<string, { options?: string[]; default: string }>;
  };
  assert.deepEqual(Object.keys(userConfig).sort(), Object.values(SETTINGS).sort());
  assert.deepEqual(userConfig.second_agent.options, [...AGENT_NAMES]);
  assert.deepEqual(userConfig.third_agent.options, [...AGENT_NAMES, "none"]);
  assert.equal(userConfig.second_model.default, "");
  assert.equal(userConfig.third_model.default, "");
  const defaults = {
    second: userConfig.second_agent.default,
    third: userConfig.third_agent.default,
  } as AgentSettings;
  assert.deepEqual(toSlots(defaults), toSlots({}));
});

test("every command that runs an agent passes it all four settings", () => {
  const passed = Object.entries(SETTINGS)
    .map(([flag, key]) => `--${flag} "\${user_config.${key}}"`)
    .join(" ");
  const runs = commandFiles().flatMap((rel) =>
    readFileSync(path.join(REPO_ROOT, rel), "utf8")
      .split("\n")
      .filter((line) => /companion\.cjs" (?:ask|review) /.test(line))
      .map((line) => ({ rel, line })),
  );
  assert.deepEqual([...new Set(runs.map(({ rel }) => path.basename(rel)))].sort(), [
    "ask.md",
    "debate.md",
    "rethink.md",
    "review.md",
  ]);
  for (const { rel, line } of runs) assert.ok(line.includes(passed), `${rel}: ${line}`);
});
