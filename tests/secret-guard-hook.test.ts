import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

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

test("the registered command runs the guard from the plugin root and blocks a dotenv read", () => {
  const [{ entry }] = guardEntries();
  const payload = {
    tool_name: "Read",
    tool_input: { file_path: "/repo/.env" },
    permission_mode: "auto",
  };
  const r = spawnSync("/bin/sh", ["-c", entry.command], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: {
      PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: scratch,
      CLAUDE_CONFIG_DIR: scratch,
      CLAUDE_PLUGIN_ROOT: pluginRoot,
    },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, "deny");
});
