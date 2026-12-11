import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { harryDir } from "../scripts/lib/harry-dir.mjs";
import { isolate } from "./load-script.ts";

const pluginRoot = fileURLToPath(new URL("..", import.meta.url));
const GUARD = path.join(pluginRoot, "scripts", "secret-guard.mjs");
const INSTALL = path.join(pluginRoot, "scripts", "install.mjs");

const scratch = realpathSync(mkdtempSync(path.join(os.tmpdir(), "harry-dir-contract-")));
after(() => rmSync(scratch, { recursive: true, force: true }));
let fixtures = 0;

const MATRIX: [string, (base: string) => string | undefined][] = [
  ["absolute", (base) => path.join(base, "cfg")],
  ["unset", () => undefined],
  ["empty", () => ""],
  ["relative", () => path.join("rel", "cfg")],
];

interface Fixture {
  cwd: string;
  env: Record<string, string | undefined>;
  harry: string;
}

function resolverHarryDir(env: Fixture["env"], cwd: string): string {
  const restore = isolate({ home: env.HOME as string, config: env.CLAUDE_CONFIG_DIR, cwd });
  try {
    return harryDir();
  } finally {
    restore();
  }
}

function fixture(configDir: (base: string) => string | undefined): Fixture {
  const base = path.join(scratch, `f${fixtures++}`);
  const cwd = path.join(base, "work");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(path.join(base, "home"));
  const env = {
    PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: path.join(base, "home"),
    CLAUDE_CONFIG_DIR: configDir(base),
  };
  return { cwd, env, harry: resolverHarryDir(env, cwd) };
}

const DOTENV_READ = JSON.stringify({
  tool_name: "Read",
  tool_input: { file_path: "/repo/.env" },
  permission_mode: "bypassPermissions",
});

function guardStdout(f: Fixture): string {
  const r = spawnSync(process.execPath, [GUARD, "--deny"], {
    input: DOTENV_READ,
    encoding: "utf8",
    cwd: f.cwd,
    env: f.env,
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

function hookCommand(): string {
  const hooks = JSON.parse(readFileSync(path.join(pluginRoot, "hooks", "hooks.json"), "utf8"));
  const entries = hooks.hooks.PreToolUse.flatMap((r: { hooks: { command: string }[] }) =>
    r.hooks.filter((h) => h.command.includes("secret-guard.mjs")),
  );
  assert.equal(entries.length, 1);
  return entries[0].command;
}

for (const [name, configDir] of MATRIX) {
  test(`the guard reads its config from harryDir() (CLAUDE_CONFIG_DIR ${name})`, () => {
    const f = fixture(configDir);
    assert.notEqual(guardStdout(f), "", "the guard decides on a dotenv read with no config");
    mkdirSync(f.harry, { recursive: true });
    writeFileSync(path.join(f.harry, "secret-guard.json"), '{"enabled":false}');
    assert.equal(guardStdout(f), "", "the guard did not read the config under harryDir()");
  });

  test(`the hook falls back to the guard copy under harryDir() (CLAUDE_CONFIG_DIR ${name})`, () => {
    const f = fixture(configDir);
    const copy = path.join(f.harry, "secret-guard.mjs");
    mkdirSync(f.harry, { recursive: true });
    writeFileSync(copy, "console.log(process.argv[1]);\n");
    const r = spawnSync("/bin/sh", ["-c", hookCommand()], {
      input: DOTENV_READ,
      encoding: "utf8",
      cwd: f.cwd,
      env: { ...f.env, CLAUDE_PLUGIN_ROOT: path.join(f.cwd, "no-plugin") },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(path.resolve(f.cwd, r.stdout.trim()), copy);
  });

  test(`the installer deploys the guard copy under harryDir() (CLAUDE_CONFIG_DIR ${name})`, () => {
    const f = fixture(configDir);
    const r = spawnSync(process.execPath, [INSTALL], { encoding: "utf8", cwd: f.cwd, env: f.env });
    assert.equal(r.status, 0, r.stderr);
    const deployed = /^Deployed secret guard to (.+)$/m.exec(r.stdout)?.[1];
    assert.ok(deployed, r.stdout);
    assert.equal(path.resolve(f.cwd, deployed), path.join(f.harry, "secret-guard.mjs"));
    assert.equal(
      readFileSync(path.join(f.harry, "secret-guard.mjs"), "utf8"),
      readFileSync(GUARD, "utf8"),
    );
  });
}
