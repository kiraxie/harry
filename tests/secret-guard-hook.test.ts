import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { inOrder } from "./section.ts";

const pluginRoot = fileURLToPath(new URL("..", import.meta.url));
const GUARD = path.join(pluginRoot, "scripts", "secret-guard.mjs");

type HookEntry = { type: string; command: string; timeout?: number; onFailure?: string };
type Registration = { matcher: string; hooks: HookEntry[] };

function registrations(): Registration[] {
  const file = JSON.parse(readFileSync(path.join(pluginRoot, "hooks", "hooks.json"), "utf8"));
  return file.hooks.PreToolUse;
}

function guardEntries(): { matcher: string; entry: HookEntry }[] {
  return registrations().flatMap((r) =>
    r.hooks
      .filter((h) => h.command.includes("scripts/secret-guard.mjs"))
      .map((entry) => ({ matcher: r.matcher, entry })),
  );
}

const scratch = realpathSync(mkdtempSync(path.join(os.tmpdir(), "secret-guard-hook-")));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("hooks.json registers the guard once, for exactly the tools --tools prints", () => {
  const tools = spawnSync(process.execPath, [GUARD, "--tools"], { encoding: "utf8" })
    .stdout.trim()
    .split(" ");
  const entries = guardEntries();
  assert.equal(entries.length, 1, "one registration of the guard");
  assert.deepEqual(entries[0]?.matcher.split("|").sort(), [...tools].sort());
});

test("the guard's hook blocks on failure and times out at 10 seconds", () => {
  const [{ entry }] = guardEntries();
  assert.equal(entry.type, "command");
  assert.equal(entry.onFailure, "block");
  assert.equal(entry.timeout, 10);
});

function runHook(
  env: { pluginRoot: string; configDir?: string; home?: string; path?: string },
  payload: object,
) {
  const [{ entry }] = guardEntries();
  assert.ok(entry.timeout, "the guard's hook declares a timeout");
  const seconds = entry.timeout;
  const r = spawnSync("/bin/sh", ["-c", entry.command], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: seconds * 1000,
    env: {
      PATH: env.path ?? `${path.dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: env.home ?? scratch,
      CLAUDE_PLUGIN_ROOT: env.pluginRoot,
      ...(env.configDir === undefined ? {} : { CLAUDE_CONFIG_DIR: env.configDir }),
    },
  });
  assert.notEqual(
    (r.error as NodeJS.ErrnoException | undefined)?.code,
    "ETIMEDOUT",
    `the hook ran past its ${seconds} s timeout; stderr: ${r.stderr}`,
  );
  return r;
}

function decision(stdout: string): string | undefined {
  return stdout.trim() === ""
    ? undefined
    : JSON.parse(stdout).hookSpecificOutput.permissionDecision;
}

function fixtureDir(name: string): string {
  const dir = path.join(scratch, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

const DOTENV_READ = {
  tool_name: "Read",
  tool_input: { file_path: "/repo/.env" },
  permission_mode: "bypassPermissions",
};
const PLAIN_BASH = {
  tool_name: "Bash",
  tool_input: { command: "ls" },
  permission_mode: "bypassPermissions",
};
const LARGE_WRITE = {
  tool_name: "Write",
  tool_input: { file_path: "/repo/notes.txt", content: "x".repeat(2_000_000) },
  permission_mode: "bypassPermissions",
};

test("the registered command runs the guard from the plugin root and blocks a dotenv read", () => {
  const r = runHook(
    { pluginRoot, configDir: fixtureDir("empty-config") },
    { ...DOTENV_READ, permission_mode: "auto" },
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(decision(r.stdout), "deny");
});

for (const placement of [
  {
    name: "CLAUDE_CONFIG_DIR",
    fixture: "copy-only-config",
    copyRoot: (dir: string) => dir,
    hookVars: (dir: string) => ({ configDir: dir }),
  },
  {
    name: "~/.claude with CLAUDE_CONFIG_DIR unset",
    fixture: "copy-only-home",
    copyRoot: (dir: string) => path.join(dir, ".claude"),
    hookVars: (dir: string) => ({ home: dir }),
  },
]) {
  test(`with the plugin's guard missing, the copy under ${placement.name} decides the call`, () => {
    const dir = fixtureDir(placement.fixture);
    mkdirSync(path.join(placement.copyRoot(dir), "harry"), { recursive: true });
    copyFileSync(GUARD, path.join(placement.copyRoot(dir), "harry", "secret-guard.mjs"));
    const vars = { pluginRoot: fixtureDir("plugin-without-guard"), ...placement.hookVars(dir) };

    const dotenv = runHook(vars, DOTENV_READ);
    assert.equal(dotenv.status, 0, dotenv.stderr);
    assert.equal(decision(dotenv.stdout), "deny", "the copy denies a dotenv read");

    const plain = runHook(vars, PLAIN_BASH);
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(decision(plain.stdout), undefined, "the copy lets a plain call through");
  });
}

test("with neither the plugin's guard nor the copy, the command blocks with a reason naming both and the fix", () => {
  const pluginWithout = fixtureDir("plugin-without-guard");
  const configDir = fixtureDir("config-without-copy");
  const r = runHook({ pluginRoot: pluginWithout, configDir }, PLAIN_BASH);
  assert.equal(r.status, 2, "exit 2 is the PreToolUse block");
  assert.ok(r.stderr.includes(path.join(pluginWithout, "scripts", "secret-guard.mjs")), r.stderr);
  assert.ok(r.stderr.includes(path.join(configDir, "harry", "secret-guard.mjs")), r.stderr);
  inOrder(r.stderr, "the block reason", "with !", "/harry:sync");
});

test("with the plugin's guard present, the copy under the config dir does not run", () => {
  const configDir = fixtureDir("always-deny-copy-config");
  mkdirSync(path.join(configDir, "harry"), { recursive: true });
  writeFileSync(
    path.join(configDir, "harry", "secret-guard.mjs"),
    `process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "copy ran" } }));\n`,
  );
  const r = runHook({ pluginRoot, configDir }, PLAIN_BASH);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    decision(r.stdout),
    undefined,
    "the plugin's guard passes a plain call; the copy would deny it",
  );
});

test("with neither script present, a payload larger than the pipe buffer still gets the block reason", () => {
  const pluginWithout = fixtureDir("plugin-without-guard");
  const configDir = fixtureDir("config-without-copy");
  const r = runHook({ pluginRoot: pluginWithout, configDir }, LARGE_WRITE);
  assert.equal(r.error, undefined, "the command reads the whole payload before it exits");
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes("harry's secret guard is missing"), r.stderr);
});

test("with node not on PATH, the command blocks with a reason naming node after reading the whole payload", () => {
  const binWithoutNode = fixtureDir("bin-without-node");
  symlinkSync("/bin/cat", path.join(binWithoutNode, "cat"));
  const r = runHook(
    { pluginRoot, configDir: fixtureDir("empty-config"), path: binWithoutNode },
    LARGE_WRITE,
  );
  assert.equal(r.error, undefined, "the command reads the whole payload before it exits");
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes("node is not on"), r.stderr);
});
