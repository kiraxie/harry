/**
 * `companion setup` reports whether the second and third agents can run, by asking
 * each CLI its version and sign-in state. `tests/fake-codex-cli.mjs` and
 * `tests/fake-agent-cli.mjs` stand in for the CLIs.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import pkg from "../package.json" with { type: "json" };

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CLI = path.join(REPO_ROOT, "src/companion.ts");
const FAKE = path.join(REPO_ROOT, "tests/fake-codex-cli.mjs");
const FAKE_AGENT = path.join(REPO_ROOT, "tests/fake-agent-cli.mjs");
const MAC_ONLY = { skip: process.platform !== "darwin" && "Gemini runs on macOS only" };

const cleanup: string[] = [];
test.after(() => {
  for (const d of cleanup) fs.rmSync(d, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanup.push(d);
  return d;
}

type Cli = "codex" | "agy" | "claude";

function runSetup(
  args: string[],
  opts: { fake?: Record<string, string>; clis?: Cli[]; system?: string[] } = {},
): { status: number | null; stdout: string; stderr: string } {
  const bin = tempDir("harry-setup-bin-");
  for (const cli of opts.clis ?? ["codex", "agy", "claude"]) {
    const fake = cli === "codex" ? `"${FAKE}"` : `"${FAKE_AGENT}" ${cli}`;
    const shim = path.join(bin, cli);
    fs.writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" ${fake} "$@"\n`);
    fs.chmodSync(shim, 0o755);
  }
  for (const file of opts.system ?? ["/usr/bin/sandbox-exec"])
    if (fs.existsSync(file)) fs.symlinkSync(file, path.join(bin, path.basename(file)));
  const res = spawnSync(process.execPath, [CLI, "setup", ...args], {
    cwd: tempDir("harry-setup-cwd-"),
    encoding: "utf8",
    timeout: 15_000,
    env: {
      ...process.env,
      // Only the fakes: a real CLI on the machine must never run here.
      PATH: bin,
      CLAUDE_PLUGIN_DATA: tempDir("harry-setup-data-"),
      ...opts.fake,
    },
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

function parseJson(stdout: string): unknown {
  try {
    return JSON.parse(stdout);
  } catch {
    return assert.fail(`expected JSON on stdout, got:\n${stdout}`);
  }
}

const HEADING = `## Agents (harry v${pkg.version})`;

function agents(args: string[], opts?: Parameters<typeof runSetup>[1]) {
  const run = runSetup(["--json", ...args], opts);
  assert.equal(run.status, 0, run.stderr);
  return parseJson(run.stdout) as Record<"second" | "third", Record<string, unknown> | null>;
}

test("setup --json reports both agents, each with its model, version and sign-in", () => {
  assert.deepEqual(
    agents(["--second-model", "m1", "--third", "claude"], {
      fake: { FAKE_CODEX_CLI_VERSION: "9.8.7" },
    }),
    {
      second: {
        agent: "codex",
        model: "m1",
        usable: true,
        version: "9.8.7",
        detail: "Logged in using ChatGPT",
        fix: null,
      },
      third: {
        agent: "claude",
        model: null,
        usable: true,
        version: "2.1.357",
        detail: "Signed in",
        fix: null,
      },
    },
  );
});

test("setup reports gemini as usable when agy is signed in", MAC_ONLY, () => {
  const { third } = agents([]);
  assert.equal(third?.agent, "gemini");
  assert.equal(third?.usable, true);
  assert.equal(third?.version, "1.5.16");
});

test("setup reports gemini as not usable where it cannot be held read-only", () => {
  const { third } = agents([], { system: [] });
  assert.equal(third?.usable, false);
  assert.match(String(third?.detail), /macOS only|sandbox-exec was not found/);
  assert.equal(third?.fix, "Choose another agent.");
});

test("setup --json reports third as null when it is set to none", () => {
  assert.equal(agents(["--third", "none"]).third, null);
});

for (const login of ["in", "out"] as const) {
  test(`setup picks codex's version and login lines past a startup warning (logged ${login})`, () => {
    // codex can print a warning before its real output; the first line is not the answer.
    const { second } = agents(["--third", "none"], {
      fake: {
        FAKE_CODEX_CLI_VERSION: "9.8.7",
        FAKE_CODEX_CLI_LOGIN: login,
        FAKE_CODEX_CLI_WARNING: "WARNING: proceeding, even though we could not update PATH",
      },
    });
    assert.equal(second?.version, "9.8.7");
    assert.equal(second?.usable, login === "in");
    assert.equal(second?.detail, login === "in" ? "Logged in using ChatGPT" : "Not logged in");
  });
}

test("setup text names each agent, its state and what an empty model means", () => {
  const run = runSetup(["--third", "claude"]);
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.startsWith(`${HEADING}\n`), run.stdout);
  assert.match(run.stdout, /### Second agent: codex\n\n\*\*Usable:\*\* yes/);
  assert.match(run.stdout, /\*\*Model:\*\* codex's own setting/);
  assert.match(run.stdout, /### Third agent: claude\n\n\*\*Usable:\*\* yes/);
  assert.match(run.stdout, /\*\*Model:\*\* sonnet/);
  assert.doesNotMatch(run.stdout, /\*\*Fix:\*\*/);
});

test("setup text says how to sign in to each agent that is signed out", () => {
  const cases: [string, Record<string, string>, string][] = [
    ["codex", { FAKE_CODEX_CLI_LOGIN: "out" }, "Run `codex login`."],
    ["claude", { FAKE_CLAUDE_LOGIN: "out" }, "Run `claude auth login`."],
  ];
  if (process.platform === "darwin")
    cases.push(["gemini", { FAKE_AGY_LOGIN: "out" }, "Run `agy` once and sign in."]);
  for (const [agent, fake, fix] of cases) {
    const run = runSetup(["--second", agent, "--third", "none"], { fake });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /\*\*Usable:\*\* no/);
    assert.ok(run.stdout.includes(`**Fix:** ${fix}`), run.stdout);
  }
});

test("setup text says how to install each agent whose CLI is missing", () => {
  const agents = ["codex", "claude"];
  if (process.platform === "darwin") agents.push("gemini");
  for (const agent of agents) {
    const run = runSetup(["--second", agent, "--third", "none"], { clis: [] });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /\*\*Usable:\*\* no/);
    assert.match(run.stdout, /was not found on PATH\. Install it/);
  }
});

test("setup says a CLI that hangs gave no answer, not that it is signed out", () => {
  const bin = tempDir("harry-setup-hang-");
  fs.writeFileSync(
    path.join(bin, "claude"),
    '#!/bin/sh\n[ "$1" = --version ] && { echo 2.1.357; exit 0; }\nexec /bin/sleep 20\n',
    { mode: 0o755 },
  );
  const setup = JSON.stringify(path.join(REPO_ROOT, "src/commands/setup.ts"));
  const script = `import { runSetup } from ${setup};
await runSetup({ slots: { second: { agent: "claude" }, third: null }, timeoutMs: 1500 });`;
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    timeout: 15_000,
    env: { ...process.env, PATH: bin },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /claude auth status gave no answer in 2 seconds/);
  assert.doesNotMatch(res.stdout, /claude auth login/);
});
