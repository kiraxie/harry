import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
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
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { fences, readProse } from "./citations.ts";
import { outerLocation } from "./isolate.ts";
import { LINE_END_RE } from "./lines.ts";
import { headingSection } from "./section.ts";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const GUARD = path.join(ROOT, "scripts", "secret-guard.mjs");

const scratch = realpathSync(mkdtempSync(path.join(os.tmpdir(), "secret-guard-")));
after(() => rmSync(scratch, { recursive: true, force: true }));
let fixtures = 0;

function fixtureDir(): string {
  const dir = path.join(scratch, `f${fixtures++}`);
  mkdirSync(dir);
  return dir;
}

type Config = Record<string, unknown> | string | null;

function configDir(config: Config): string {
  const dir = fixtureDir();
  if (config !== null) {
    mkdirSync(path.join(dir, "harry"));
    writeFileSync(
      path.join(dir, "harry", "secret-guard.json"),
      typeof config === "string" ? config : JSON.stringify(config),
    );
  }
  return dir;
}

const NO_CONFIG = configDir(null);
const FAKE_HOME = fixtureDir();

function baseEnv(config = NO_CONFIG): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: FAKE_HOME, CLAUDE_CONFIG_DIR: config };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

type Result = { code: number | null; stdout: string; stderr: string };

function run(payload: unknown, env = baseEnv(), args: string[] = []): Result {
  const r = spawnSync(process.execPath, [GUARD, ...args], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    env,
    timeout: 20000,
    killSignal: "SIGKILL",
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

function invoke(command: string, env = baseEnv(), mode: string | null = "default"): Result {
  return run(
    { tool_name: "Bash", tool_input: { command }, cwd: "/tmp", permission_mode: mode },
    env,
  );
}

function output(result: Result): {
  hookEventName: string;
  permissionDecision: string;
  permissionDecisionReason: string;
} {
  return JSON.parse(result.stdout).hookSpecificOutput;
}

function decision(result: Result): string {
  assert.equal(result.code, 0, result.stderr);
  return result.stdout === "" ? "none" : output(result).permissionDecision;
}

const HINT = "In acme, use bin/prod instead, which masks every secret value.";
const PERSONAL = {
  keysOnly: [
    "acme\\.(ya?ml|env|compose\\.ya?ml)",
    "acme[-_][A-Za-z0-9_.-]*\\.(ya?ml|env)",
    "/etc/acme",
    "/docker/acme([^A-Za-z0-9_.-]|$)",
    "ACME_CONFIG_FILE",
    "broker\\.ya?ml",
    "(^|[^A-Za-z0-9_.-])\\.local/[^/\\s]+\\.ya?ml",
  ],
  hint: HINT,
};
const PERSONAL_DIR = configDir(PERSONAL);
const personal = () => baseEnv(PERSONAL_DIR);

describe("secret-guard asks before a command that names a secret-bearing file", () => {
  const personalAsked: [string, string][] = [
    ["the config by name", "grep -n dsn acme.yaml"],
    ["the config under /etc", "docker exec acme cat /etc/acme/acme.yaml"],
    ["the host copy", "cat /Users/u/docker/acme/acme.yaml"],
    [
      "the host config dir without a trailing slash",
      "ACME_CONFIG=/Users/u/docker/acme pnpm db:migrate",
    ],
    ["the host config dir via ~", "ls ~/docker/acme"],
    ["a backup of the config", "ls -l acme.yaml.pre-broker.bak"],
    ["a scratch copy", "sed -n 1,5p /tmp/x/rollout/acme.yaml"],
    ["the compose file", "cat acme.compose.yaml"],
    ["the path lookup", "F=$(grep '^ACME_CONFIG_FILE=' deploy/notes.txt | cut -d= -f2-)"],
    ["the broker credentials", "cat .local/broker.yaml"],
    ["a secret named in a heredoc body", "python3 - <<'EOF'\nopen('acme.yaml').read()\nEOF"],
    ["a token yaml under .local", "cat .local/session.yaml"],
    ["a renamed config", "cat acme-prod.yaml"],
  ];
  const genericAsked: [string, string][] = [
    ["the env file", "cat acme.env"],
    ["deploy.env itself", "cat deploy/deploy.env"],
    ["a dotenv", "cat .env"],
    ["a dotenv as a flag", "node --env-file=.env x.mjs"],
    ["a dotenv variant", "cat .env.local"],
    ["a browser session", "cat .state/broker/storage_state.json"],
    ["the process environment", "printenv"],
    ["bare env", "env | sort"],
    ["a container environment", "docker inspect acme"],
    ["a container environment by format", "docker inspect acme --format '{{.Config.Env}}'"],
    ["any *.env file", "cat ~/Projects/svc.env"],
    ["a *.env file by bare name", "grep TOKEN app.env"],
    ["a production dotenv", "cat .env.production"],
    ["aws credentials", "cat ~/.aws/credentials"],
    ["aws via $HOME", "ls $HOME/.aws/"],
    ["ssh keys", "cat ~/.ssh/id_ed25519"],
    ["ssh dir by absolute path", "ls /Users/u/.ssh/"],
    ["netrc", "cat ~/.netrc"],
    ["npmrc", "grep auth ~/.npmrc"],
    ["docker credentials", "cat ~/.docker/config.json"],
    ["a kubeconfig dir", "cat ~/.kube/config"],
    ["a kubeconfig flag", "kubectl --kubeconfig ./prod-kubeconfig get pods"],
    ["codex auth", "cat ~/.codex/auth.json"],
    ["a shell rc file", "cat ~/.zshrc"],
    ["sourcing a shell rc", "source ~/.bashrc"],
    ["a zsh env file", "grep KEY ~/.zshenv"],
    ["env as a later statement", "cd x && env"],
    ["a backup of a *.env file", "cat app.env.bak"],
    ["an old copy of a *.env file", "cp production.env.old /tmp/x"],
    ["a backup of deploy.env", "cat deploy/deploy.env.bak"],
    ["a direnv file", "cat .envrc"],
    ["sourcing a direnv file", "source .envrc"],
    ["an uppercase kubeconfig variable", "KUBECONFIG=./k kubectl get pods"],
    ["a container config as json", "docker inspect --format '{{json .Config}}' acme"],
    ["a whole container as json", "docker inspect -f '{{json .}}' acme"],
    ["the container subcommand", "docker container inspect acme"],
  ];
  for (const [name, command] of [...personalAsked, ...genericAsked]) {
    test(`asks for ${name} with the personal config, its hint in the reason`, () => {
      const r = invoke(command, personal());
      assert.equal(r.code, 0, r.stderr);
      const out = output(r);
      assert.equal(out.hookEventName, "PreToolUse");
      assert.equal(out.permissionDecision, "ask");
      assert.ok(out.permissionDecisionReason.endsWith(HINT), out.permissionDecisionReason);
    });
  }
  for (const [name, command] of genericAsked) {
    test(`asks for ${name} with no config file`, () => {
      assert.equal(decision(invoke(command)), "ask");
    });
  }
  for (const [name, command] of personalAsked) {
    test(`leaves ${name} alone with no config file`, () => {
      assert.equal(decision(invoke(command)), "none");
    });
  }

  const allowed: [string, string][] = [
    ["the example config", "cat acme.example.yaml"],
    ["the example deploy env", "cat deploy/deploy.env.example"],
    ["the example dotenv", "cp .env.example .env.example.bak"],
    ["the sanctioned channel", "bin/prod query 'select 1'"],
    ["the deploy script", "./deploy/deploy.sh"],
    ["a revision label", "docker inspect acme --format '{{index .Config.Labels \"x\"}}'"],
    ["a word that only contains env", "pnpm test:integration"],
    ["env -u wrapping a command", "env -u GH_TOKEN gh pr list"],
    ["process.env in code search", 'grep -rn "process.env.PORT" src'],
    ["the ssh command", "ssh mini uptime"],
    ["a codex plugin dir", "ls .codex-plugin/"],
    ["a harry item", "cat .local/items/x.md"],
    ["plain listing", "ls -la"],
    ["import.meta.env in code search", "grep -rn 'import.meta.env' src"],
    ["a Workers env binding in code", 'grep -rn "c.env.DB" src'],
    ["a container state read", "docker inspect acme --format '{{.State.Status}}'"],
    ["exporting a variable", "export FOO=bar"],
    ["shell options", "set -euo pipefail"],
    ["compose status", "docker compose ps"],
    ["a venv named env", "python3 -m venv env"],
    ["a directory named env", "cd env"],
    ["a Rails environment check", "grep -rn 'Rails.env.production?' config"],
    ["a config module per stage", "cat config.env.production.js"],
    ["a parenthesised env in a search", "grep -rn '(env)' src"],
    ["a compose service named config", "docker compose logs config"],
  ];
  for (const [name, command] of allowed) {
    test(`allows ${name}`, () => {
      assert.deepEqual(invoke(command, personal()), { code: 0, stdout: "", stderr: "" });
    });
  }
});

const ENV_KEYS = "'^(export )?[A-Z_][A-Z0-9_]*='";
const YAML_KEYS = "'^[[:space:]]*[A-Za-z0-9_-]+:'";

function withHome(base = baseEnv()): { parent: string; home: string; env: NodeJS.ProcessEnv } {
  const parent = fixtureDir();
  const home = path.join(parent, "u");
  mkdirSync(home);
  return { parent, home, env: { ...base, HOME: home } };
}

describe("secret-guard lets a key-only read of a maskable file through", () => {
  const passed: [string, string][] = [
    ["env keys of a dotenv", `grep -oE ${ENV_KEYS} .env`],
    ["env keys of a dotenv variant", `grep -oE ${ENV_KEYS} .env.local`],
    ["env keys of several files", `grep -oE ${ENV_KEYS} deploy/deploy.env app.env`],
    ["env keys of a shell rc through cat", `cat ~/.zshrc | grep -oE ${ENV_KEYS}`],
    ["yaml keys of the config", `grep -oE ${YAML_KEYS} acme.yaml`],
    ["yaml keys under .local", `grep -oE ${YAML_KEYS} .local/broker.yaml`],
    [
      "yaml keys inside a container",
      `docker exec acme cat /etc/acme/acme.yaml | grep -oE ${YAML_KEYS}`,
    ],
    ["env keys of the process environment", `env | grep -oE ${ENV_KEYS}`],
    ["env keys through printenv", `printenv | grep -oE ${ENV_KEYS}`],
    ["env keys of a container environment", `docker exec acme env | grep -oE ${ENV_KEYS}`],
  ];
  for (const [name, command] of passed) {
    test(`passes ${name}`, () => {
      assert.deepEqual(invoke(command, personal(), "auto"), { code: 0, stdout: "", stderr: "" });
    });
  }

  const stillAsked: [string, string][] = [
    ["a forbidden file with the env mask", `grep -oE ${ENV_KEYS} ~/.npmrc`],
    ["aws credentials through the mask", `cat ~/.aws/credentials | grep -oE ${ENV_KEYS}`],
    ["a kubeconfig with the yaml mask", `grep -oE ${YAML_KEYS} ~/.kube/config`],
    ["a browser session with the mask", `cat .state/storage_state.json | grep -oE ${YAML_KEYS}`],
    [
      "a mask that keeps unnamed values",
      "sed -E 's/(PASS|SECRET|TOKEN|KEY|PWD)[A-Z_]*=.*/\\1***/I' .env",
    ],
    ["a value mask that leaks continuation lines", "sed 's/=.*/=***/' .env"],
    ["cut, which prints lines without a delimiter whole", "cut -d= -f1 .env"],
    ["a looser key pattern", "grep -oE '^[A-Z_]+=.*' .env"],
    ["a second statement after the mask", `grep -oE ${ENV_KEYS} .env; cat .env`],
    ["a chained read after the mask", `grep -oE ${ENV_KEYS} .env && cat .env`],
    ["a tee before the mask", `cat .env | tee /tmp/x | grep -oE ${ENV_KEYS}`],
    ["a redirect before the mask", `cat .env > /tmp/x | grep -oE ${ENV_KEYS}`],
    ["a producer that writes stderr", `sed -n 'w /dev/stderr' .env | grep -oE ${ENV_KEYS}`],
    ["printenv of one variable", `printenv TOKEN | grep -oE ${ENV_KEYS}`],
    ["a command substitution for the file", `grep -oE ${ENV_KEYS} $(echo .env)`],
    ["a glob for the file", `grep -oE ${ENV_KEYS} .env*`],
    [
      "a file named through a ~NAME parameter",
      `cat ~AWS_SHARED_CREDENTIALS_FILE | grep -oE ${ENV_KEYS}`,
    ],
    ["an unmasked read through a ~NAME parameter", "cat ~DOCKER_CONFIG/config.json"],
    [
      "grep with its flags swapped, a form the rule does not name",
      `grep -Eo ${ENV_KEYS} .env.local`,
    ],
    [
      "a container printenv, a form the rule does not name",
      `docker exec acme printenv | grep -oE ${ENV_KEYS}`,
    ],
    ["a container environment with no mask", "docker exec acme env"],
    ["a container environment piped elsewhere", "docker exec acme env | sort"],
    ["a container environment with exec flags", "docker exec -it acme env"],
    ["a compose service environment", "docker compose exec app env"],
    ["a container environment as NUL lines", "docker exec acme env -0"],
  ];
  for (const [name, command] of stillAsked) {
    test(`asks for ${name}`, () => {
      assert.equal(decision(invoke(command, personal())), "ask");
    });
  }

  test("asks for a directory operand, which grep would walk", () => {
    const dir = path.join(fixtureDir(), "docker", "acme");
    mkdirSync(dir, { recursive: true });
    const yaml = invoke(`grep -oE ${YAML_KEYS} ${dir}`, personal());
    assert.equal(decision(yaml), "ask", "without a slash");
    assert.equal(
      decision(invoke(`grep -oE ${ENV_KEYS} ${dir}/`, personal())),
      "ask",
      "with a slash",
    );
    const bash = (command: string, cwd: string, env: NodeJS.ProcessEnv) =>
      decision(
        run({ tool_name: "Bash", tool_input: { command }, cwd, permission_mode: "default" }, env),
      );
    const tilde = withHome(personal());
    mkdirSync(path.join(tilde.home, "docker", "acme"), { recursive: true });
    assert.equal(
      bash(`grep -oE ${YAML_KEYS} ~/docker/acme`, "/tmp", tilde.env),
      "ask",
      "directory under ~/",
    );
    const cwd = fixtureDir();
    mkdirSync(path.join(cwd, ".env"));
    assert.equal(
      bash(`grep -oE ${ENV_KEYS} .env`, cwd, baseEnv()),
      "ask",
      "directory relative to the cwd",
    );
    const bare = withHome();
    assert.equal(
      bash(`grep -oE ${ENV_KEYS} .env ~`, fixtureDir(), bare.env),
      "ask",
      "bare ~ beside a named file",
    );
  });

  for (const [name, command] of [
    ["a git revision with a tilde", "git log HEAD~3"],
    ["a home path", "ls ~/Projects"],
  ]) {
    test(`still allows ${name}`, () => {
      assert.equal(decision(invoke(command)), "none");
    });
  }

  test("the reason names the key-only form", () => {
    const reason = output(invoke("cat .env")).permissionDecisionReason;
    assert.ok(reason.includes(`grep -oE ${ENV_KEYS} <files>`), reason);
  });

  const grepCommands = (rel: string, body: string): string[] =>
    [
      ...readProse(rel, body).flatMap((block) => block.code.map((span) => span.value)),
      ...fences(body).flatMap((fence) => fence.text.split(LINE_END_RE).map((line) => line.trim())),
    ].filter((code) => code.startsWith("grep "));

  const taught: [string, string, string][] = [
    ["HARRY.md", "## Secrets", "<files>"],
    ["README.md", "## Secret guard", ".env"],
  ];
  for (const [rel, heading, operand] of taught) {
    test(`passes every grep command ${rel} teaches, reading .env`, () => {
      const text = readFileSync(path.join(ROOT, rel), "utf8");
      const commands = grepCommands(rel, headingSection(text, rel, heading));
      assert.ok(commands.length > 0, `${rel} "${heading}" holds no grep command`);
      for (const written of commands) {
        const command = written.replace(operand, ".env");
        assert.ok(
          command.split(/\s+/).includes(".env"),
          `${rel} "${heading}" holds a grep command that does not name .env: ${written}`,
        );
        const result = invoke(command, baseEnv(), "auto");
        assert.equal(decision(result), "none", `${rel} "${heading}" teaches: ${written}`);
      }
    });
  }
});

describe("secret-guard reads its config file", () => {
  const bash = (command: string, config: Config, mode = "default") =>
    invoke(command, baseEnv(configDir(config)), mode);

  test("enabled: false passes every call", () => {
    for (const command of ["cat .env", "cat ~/.ssh/id_ed25519", "printenv"]) {
      assert.equal(decision(bash(command, { enabled: false })), "none", command);
    }
    const read = {
      tool_name: "Read",
      tool_input: { file_path: "/r/.env" },
      permission_mode: "auto",
    };
    assert.equal(decision(run(read, baseEnv(configDir({ enabled: false })))), "none");
  });
  test("enabled: true keeps the guard on", () => {
    assert.equal(decision(bash("cat .env", { enabled: true })), "ask");
  });
  test("an extra forbidden pattern guards even a key-only read", () => {
    const command = `grep -oE ${ENV_KEYS} vault/app.conf`;
    assert.equal(decision(bash(command, {})), "none");
    assert.equal(decision(bash(command, { forbidden: ["vault/"] })), "ask");
  });
  test("an extra keys-only pattern still lets a key-only read through", () => {
    const config = { keysOnly: ["app\\.conf"] };
    assert.equal(decision(bash("cat vault/app.conf", config)), "ask");
    assert.equal(decision(bash(`grep -oE ${ENV_KEYS} vault/app.conf`, config, "auto")), "none");
  });

  const broken: [string, Config, RegExp][] = [
    ["invalid JSON", "{ enabled: false", /JSON/],
    ["a top level that is not an object", "[]", /object/],
    ["an enabled that is not a boolean", { enabled: "no" }, /enabled/],
    ["a keysOnly that is not a list", { keysOnly: "x" }, /keysOnly/],
    ["a forbidden entry that is not a string", { forbidden: [1] }, /forbidden/],
    ["an invalid regex", { keysOnly: ["(unclosed"] }, /keysOnly.*\(unclosed/],
    ["a hint that is not a string", { hint: 3 }, /hint/],
    ["an unknown key", { keysonly: ["x"] }, /keysonly/],
    [
      "a keysOnly POSIX class",
      { keysOnly: ["a[[:space:]]b"] },
      /keysOnly.*POSIX class \[:space:\]/,
    ],
    [
      "a forbidden POSIX class",
      { forbidden: ["x[^[:alnum:]_]"] },
      /forbidden.*POSIX class \[:alnum:\]/,
    ],
  ];
  for (const [name, config, problem] of broken) {
    test(`${name} blocks the call, naming the file and the problem`, () => {
      const dir = configDir(config);
      const r = invoke("ls -la", baseEnv(dir), "default");
      assert.equal(decision(r), "deny");
      const reason = output(r).permissionDecisionReason;
      assert.ok(reason.includes(path.join(dir, "harry", "secret-guard.json")), reason);
      assert.match(reason, problem);
    });
  }
  test("an escaped bracket that only looks like a POSIX class is a valid pattern", () => {
    assert.equal(
      decision(bash("cat a[:space:]b", { keysOnly: [String.raw`a\[:space:\]b`] })),
      "ask",
    );
  });
  test("a broken config leaves a tool off the list alone", () => {
    const payload = { tool_name: "Glob", tool_input: { pattern: "*" }, permission_mode: "auto" };
    assert.equal(decision(run(payload, baseEnv(configDir("{")))), "none");
  });
  test("a config path that cannot be read blocks the call", () => {
    const dir = fixtureDir();
    mkdirSync(path.join(dir, "harry", "secret-guard.json"), { recursive: true });
    const r = invoke("ls -la", baseEnv(dir));
    assert.equal(decision(r), "deny");
    assert.match(output(r).permissionDecisionReason, /secret-guard\.json/);
  });
  test("without CLAUDE_CONFIG_DIR the config is read under HOME's .claude", () => {
    const { home, env } = withHome();
    mkdirSync(path.join(home, ".claude", "harry"), { recursive: true });
    writeFileSync(path.join(home, ".claude", "harry", "secret-guard.json"), '{"enabled":false}');
    delete env.CLAUDE_CONFIG_DIR;
    assert.equal(decision(invoke("cat .env", env)), "none");
  });
});

describe("secret-guard matches a call's text within the budget", () => {
  const HANGS = "(x+x+)+y";
  const TEXT = "x".repeat(40);
  function decidedAsSlow(r: Result, elapsed: number, dir: string, want: string) {
    assert.equal(decision(r), want);
    const reason = output(r).permissionDecisionReason;
    assert.match(reason, /pattern is too slow/);
    assert.ok(reason.includes(path.join(dir, "harry", "secret-guard.json")), reason);
    assert.ok(reason.endsWith(HINT), reason);
    assert.ok(elapsed < 10000, `decided after ${elapsed} ms, past the 10-second hook timeout`);
  }
  test("a keysOnly pattern that hangs on a command asks in default mode", () => {
    const dir = configDir({ keysOnly: [HANGS], hint: HINT });
    const started = Date.now();
    const r = invoke(`echo ${TEXT}`, baseEnv(dir));
    decidedAsSlow(r, Date.now() - started, dir, "ask");
  });
  test("a forbidden pattern that hangs on a key-only read denies in auto mode", () => {
    const dir = configDir({ forbidden: [HANGS], hint: HINT });
    const started = Date.now();
    const r = invoke(`grep -oE ${ENV_KEYS} ${TEXT}`, baseEnv(dir), "auto");
    decidedAsSlow(r, Date.now() - started, dir, "deny");
  });
  test("a long payload that arrives after the budget is spent is still matched", () => {
    const command = `ls -la ${"a".repeat(1_000_000)}`;
    const r = spawnSync(
      "/bin/sh",
      ["-c", '{ sleep 8.3; cat; } | "$0" "$1"', process.execPath, GUARD],
      {
        input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
        encoding: "utf8",
        env: baseEnv(),
        timeout: 20000,
        killSignal: "SIGKILL",
      },
    );
    assert.equal(decision({ code: r.status, stdout: r.stdout, stderr: r.stderr }), "none");
  });
});

describe("secret-guard never declines in silence", () => {
  test("an unreadable payload exits 2 with a reason", () => {
    const r = run("not json");
    assert.equal(r.code, 2);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /secret-guard: .*blocking this call/);
  });
});

describe("secret-guard picks its decision from the permission mode", () => {
  const modes: [string | null, string][] = [
    ["bypassPermissions", "deny"],
    ["auto", "deny"],
    ["dontAsk", "deny"],
    [null, "deny"],
    ["default", "ask"],
    ["acceptEdits", "deny"],
    ["plan", "ask"],
  ];
  for (const [mode, want] of modes) {
    test(`${mode ?? "absent"} → ${want}`, () => {
      assert.equal(decision(invoke("cat .env", baseEnv(), mode)), want);
    });
    test(`${mode ?? "absent"} leaves an ordinary command alone`, () => {
      assert.equal(decision(invoke("ls -la", baseEnv(), mode)), "none");
    });
  }
});

describe("secret-guard --deny never asks", () => {
  const codex = (command: string, mode: string | null) =>
    run(
      { tool_name: "Bash", tool_input: { command }, cwd: "/tmp", permission_mode: mode },
      baseEnv(),
      ["--deny"],
    );
  for (const mode of ["default", "plan", "bypassPermissions", null]) {
    test(`${mode ?? "absent"} → deny`, () => {
      assert.equal(decision(codex("cat .env", mode)), "deny");
    });
  }
  test("leaves an ordinary command alone", () => {
    assert.equal(decision(codex("ls -la", "default")), "none");
  });
});

describe("secret-guard covers the file tools with the same list", () => {
  const tool = (tool_name: string, tool_input: object, mode = "bypassPermissions") =>
    decision(run({ tool_name, tool_input, cwd: "/tmp", permission_mode: mode }, personal()));
  const guarded: [string, Record<string, unknown>][] = [
    ["Read", { file_path: "/Users/u/.aws/credentials" }],
    ["Read", { file_path: "/Users/u/Projects/svc.env" }],
    ["Read", { file_path: "/Users/u/Projects/acme/acme.yaml" }],
    ["Edit", { file_path: "/repo/.env", old_string: "a", new_string: "b" }],
    ["Write", { file_path: "/Users/u/.zshrc", content: "x" }],
    ["MultiEdit", { file_path: "/repo/.env.local", edits: [] }],
    ["NotebookEdit", { notebook_path: "/Users/u/.codex/x.ipynb", new_source: "" }],
    ["Grep", { pattern: "KEY", path: "/Users/u/.ssh" }],
    ["Grep", { pattern: "TOKEN", path: "/repo", glob: "*.env" }],
  ];
  for (const [name, input] of guarded) {
    const target = input.file_path ?? input.notebook_path ?? input.glob ?? input.path;
    test(`denies ${name} ${JSON.stringify(target)}`, () => {
      assert.equal(tool(name, input), "deny");
    });
  }
  test("asks for Read in default mode", () => {
    assert.equal(tool("Read", { file_path: "/Users/u/.aws/credentials" }, "default"), "ask");
  });
  const free: [string, Record<string, unknown>][] = [
    ["Read", { file_path: "/repo/acme.example.yaml" }],
    ["Read", { file_path: "/repo/.env.example" }],
    ["Read", { file_path: "/repo/src/index.ts" }],
    ["Edit", { file_path: "/repo/src/config.ts", old_string: "a", new_string: "b" }],
    ["Grep", { pattern: "process.env.PORT", path: "/repo/src" }],
    ["Grep", { pattern: "acme.yaml", path: "/repo/docs" }],
  ];
  for (const [name, input] of free) {
    test(`allows ${name} ${JSON.stringify(input.file_path ?? input.path)}`, () => {
      assert.equal(tool(name, input), "none");
    });
  }
});

describe("secret-guard --tools names exactly the tools it guards", () => {
  const listed = spawnSync(process.execPath, [GUARD, "--tools"], { encoding: "utf8" })
    .stdout.trim()
    .split(" ");
  const input: Record<string, object> = {
    Bash: { command: "cat /Users/u/.aws/credentials" },
    NotebookEdit: { notebook_path: "/Users/u/.aws/credentials" },
    Grep: { pattern: "x", path: "/Users/u/.aws/credentials" },
  };
  for (const name of listed) {
    test(`${name} is guarded`, () => {
      const tool_input = input[name] ?? { file_path: "/Users/u/.aws/credentials" };
      const payload = { tool_name: name, tool_input, cwd: "/tmp", permission_mode: "auto" };
      assert.equal(decision(run(payload)), "deny");
    });
  }
  test("a tool off the list is not guarded", () => {
    for (const name of ["Glob", "WebFetch", "Agent"]) {
      assert.ok(!listed.includes(name));
      const payload = { tool_name: name, tool_input: { path: "/Users/u/.aws" }, cwd: "/tmp" };
      assert.equal(decision(run(payload)), "none");
    }
  });
});

function plant(dir: string, ...files: string[]): string {
  for (const name of files) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), "FAKE=not-a-secret\n");
  }
  return dir;
}

function git(dir: string, ...args: string[]): void {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  const r = spawnSync(
    "/usr/bin/git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "-c",
      "protocol.file.allow=always",
      "-C",
      dir,
      ...args,
    ],
    { encoding: "utf8", env },
  );
  assert.equal(r.status, 0, r.stderr);
}

function repo(dir: string): string {
  git(dir, "init", "-q");
  return dir;
}

type GrepOptions = { cwd?: string; mode?: string; env?: NodeJS.ProcessEnv; args?: string[] };

function grepResult(input: Record<string, unknown>, opts: GrepOptions = {}): Result {
  const { cwd, mode = "bypassPermissions", env = personal(), args = [] } = opts;
  const payload = {
    tool_name: "Grep",
    tool_input: { pattern: "x", ...input },
    cwd,
    permission_mode: mode,
  };
  return run(payload, env, args);
}

function grep(input: Record<string, unknown>, opts: GrepOptions = {}): string {
  return decision(grepResult(input, opts));
}

describe("secret-guard decides a Grep by the files it would read", () => {
  test("a directory outside any repo holding a dotenv is guarded", () => {
    assert.equal(grep({ path: plant(fixtureDir(), "sub/.env") }), "deny");
  });
  test("a directory outside any repo holding no secret passes", () => {
    assert.equal(grep({ path: plant(fixtureDir(), "sub/notes.txt") }), "none");
  });
  test("the decision follows the permission mode", () => {
    const dir = plant(fixtureDir(), ".env");
    assert.equal(grep({ path: dir }, { mode: "default" }), "ask");
    assert.equal(grep({ path: dir }, { mode: "plan" }), "ask");
    assert.equal(grep({ path: dir }, { mode: "default", args: ["--deny"] }), "deny");
  });
  test("the reason names the file it would read", () => {
    const dir = plant(fixtureDir(), "sub/.env");
    const reason = output(grepResult({ path: dir })).permissionDecisionReason;
    assert.ok(reason.includes(path.join(dir, "sub/.env")), reason);
    assert.ok(reason.endsWith(HINT), reason);
  });
  test("a directory holding only example files passes", () => {
    assert.equal(grep({ path: plant(fixtureDir(), ".env.example", "acme.example.yaml") }), "none");
  });
  test("a file only the personal config names is guarded", () => {
    const dir = plant(fixtureDir(), "conf/acme.yaml");
    assert.equal(grep({ path: dir }), "deny");
    assert.equal(grep({ path: dir }, { env: baseEnv() }), "none");
  });
  test("an untracked, unignored dotenv in a repo is guarded", () => {
    assert.equal(grep({ path: plant(repo(fixtureDir()), "config/.env") }), "deny");
  });
  test("a repo holding no secret passes", () => {
    assert.equal(grep({ path: plant(repo(fixtureDir()), "src/a.ts") }), "none");
  });
  test("a gitignored dotenv passes", () => {
    const dir = plant(repo(fixtureDir()), ".gitignore", ".env");
    writeFileSync(path.join(dir, ".gitignore"), ".env\n");
    assert.equal(grep({ path: dir }), "none");
  });
  test("a dotenv in a gitignored directory passes", () => {
    const dir = plant(repo(fixtureDir()), ".gitignore", "state/.env");
    writeFileSync(path.join(dir, ".gitignore"), "state/\n");
    assert.equal(grep({ path: dir }), "none");
  });
  test("a non-repo parent of a repo with only an ignored dotenv passes", () => {
    const parent = fixtureDir();
    const inner = path.join(parent, "project");
    mkdirSync(inner);
    plant(repo(inner), ".gitignore", ".env");
    writeFileSync(path.join(inner, ".gitignore"), ".env\n");
    assert.equal(grep({ path: parent }), "none");
  });
  test("a non-repo parent of a repo with an unignored dotenv is guarded", () => {
    const parent = fixtureDir();
    const inner = path.join(parent, "project");
    mkdirSync(inner);
    plant(repo(inner), ".env");
    assert.equal(grep({ path: parent }), "deny");
  });
  test("an untracked repo nested in a repo is read by its own rules", () => {
    const outer = plant(repo(fixtureDir()), "a.ts");
    const inner = path.join(outer, "vendor/tool");
    mkdirSync(inner, { recursive: true });
    plant(repo(inner), ".env");
    assert.equal(grep({ path: outer }), "deny");
  });
  test("a submodule is read by its own rules", () => {
    const lib = plant(repo(fixtureDir()), "lib.ts");
    git(lib, "add", ".");
    git(lib, "commit", "-qm", "x");
    const outer = repo(fixtureDir());
    git(outer, "submodule", "add", "-q", lib, "sub");
    assert.equal(grep({ path: outer }), "none");
    plant(path.join(outer, "sub"), ".env");
    assert.equal(grep({ path: outer }), "deny");
  });
  test("a secret reachable only through a symlink inside the root passes", () => {
    const elsewhere = plant(fixtureDir(), ".env");
    const dir = plant(fixtureDir(), "a.ts");
    symlinkSync(elsewhere, path.join(dir, "link"));
    assert.equal(grep({ path: dir }), "none");
  });
  test("a tracked secret-named file does not guard", () => {
    const dir = plant(repo(fixtureDir()), "tests/_config/acme.yaml");
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "x");
    assert.equal(grep({ path: dir }), "none");
  });
  test("a root git ignores has its secrets guarded", () => {
    const dir = plant(repo(fixtureDir()), ".gitignore", "state/.env");
    writeFileSync(path.join(dir, ".gitignore"), "state/\n");
    assert.equal(grep({ path: path.join(dir, "state") }), "deny");
  });
  test("a directory under an ignored one has its secrets guarded", () => {
    const dir = plant(repo(fixtureDir()), ".gitignore", "state/deep/.env");
    writeFileSync(path.join(dir, ".gitignore"), "state/\n");
    assert.equal(grep({ path: path.join(dir, "state/deep") }), "deny");
  });
  test("an ignored root holding no secret passes", () => {
    const dir = plant(repo(fixtureDir()), ".gitignore", "state/a.txt");
    writeFileSync(path.join(dir, ".gitignore"), "state/\n");
    assert.equal(grep({ path: path.join(dir, "state") }), "none");
  });
  test("a repo nested in an ignored root is read by its own rules", () => {
    const dir = plant(repo(fixtureDir()), ".gitignore");
    writeFileSync(path.join(dir, ".gitignore"), "state/\n");
    const inner = path.join(dir, "state/tool");
    mkdirSync(inner, { recursive: true });
    plant(repo(inner), ".gitignore", ".env");
    writeFileSync(path.join(inner, ".gitignore"), ".env\n");
    assert.equal(grep({ path: path.join(dir, "state") }), "none");
  });
  test("a walk never enters a .git directory", () => {
    assert.equal(grep({ path: plant(fixtureDir(), ".git/refs/.env") }), "none");
  });
  describe("a glob overrides gitignore for the files it matches", () => {
    function ignoring(...patterns: string[]): string {
      const dir = plant(
        repo(fixtureDir()),
        ".gitignore",
        "acme.yaml",
        "state/storage_state.json",
        "a.ts",
      );
      writeFileSync(path.join(dir, ".gitignore"), patterns.map((p) => `${p}\n`).join(""));
      return dir;
    }
    test("without a glob an ignored secret passes", () => {
      assert.equal(grep({ path: ignoring("acme.yaml", "state/") }), "none");
    });
    test("a glob matching an ignored secret is guarded", () => {
      assert.equal(grep({ path: ignoring("acme.yaml", "state/"), glob: "*.yaml" }), "deny");
    });
    test("a glob matching no ignored secret passes", () => {
      assert.equal(grep({ path: ignoring("acme.yaml", "state/"), glob: "*.ts" }), "none");
    });
    const unreadable: [string, string][] = [
      ["a leading !", "!*.ts"],
      ["a space", "*.ts *.tsx"],
      ["a comma with no brace", "*.ts,*.tsx"],
      ["two brace groups", "*.{ts,tsx}{x,y}"],
      ["two open braces", "*.{{ts,tsx}"],
      ["two close braces", "*.{ts,tsx}}"],
      ["an unbalanced open brace", "*.{ts"],
      ["an unbalanced close brace", "*.ts}"],
      ["an empty last segment", "src/"],
    ];
    for (const [name, glob] of unreadable) {
      test(`a glob with ${name} counts as matching an ignored secret`, () => {
        assert.equal(grep({ path: ignoring("acme.yaml", "state/"), glob }), "deny");
      });
    }
    test("an unreadable glob passes when nothing ignored is secret", () => {
      const dir = plant(repo(fixtureDir()), ".gitignore", "build.log");
      writeFileSync(path.join(dir, ".gitignore"), "build.log\n");
      assert.equal(grep({ path: dir, glob: "*.{a,b}{c,d}" }), "none");
    });
    const readable: [string, string, string][] = [
      ["one brace group missing the secret", "*.{ts,tsx}", "none"],
      ["one brace group naming the secret", "*.{ts,yaml}", "deny"],
      ["a text before and after the group", "ac{me,x}.yaml", "deny"],
      ["a path whose last segment misses", "**/*.ts", "none"],
      ["a deeper path whose last segment misses", "server/**/*.ts", "none"],
      ["a path whose last segment matches", "config/*.yaml", "deny"],
      ["a character class that matches", "acme.[xy]aml", "deny"],
      ["a character class that misses", "acme.[ab]aml", "none"],
      ["a ? that matches", "acme.y?ml", "deny"],
      ["a ! class that matches", "acme.[!x]aml", "deny"],
      ["a ! class that misses", "acme.[!y]aml", "none"],
      ["a ^ class that matches", "acme.[^x]aml", "deny"],
      ["a ^ class that misses", "acme.[^y]aml", "none"],
      ["an escaped character that matches", String.raw`acme\.yaml`, "deny"],
      ["an escaped character that misses", String.raw`acme\?yaml`, "none"],
      ["a ] first in a class that matches", "[]a]cme.yaml", "deny"],
      ["a ] first in a class that misses", "[]x]cme.yaml", "none"],
      ["an unclosed [", "acme.[ya", "none"],
      ["a class nested in a class", "acme.[[:alpha:]]aml", "deny"],
    ];
    for (const [name, glob, want] of readable) {
      test(`a glob with ${name} is judged by what it matches`, () => {
        assert.equal(grep({ path: ignoring("acme.yaml", "state/"), glob }), want);
      });
    }
    test("a glob is matched against the base name of a nested ignored file", () => {
      const dir = plant(repo(fixtureDir()), ".gitignore", "sub/acme.yaml", "sub/a.ts");
      writeFileSync(path.join(dir, ".gitignore"), "acme.yaml\n");
      git(dir, "add", ".gitignore", "sub/a.ts");
      assert.equal(grep({ path: dir, glob: "acme.y*" }), "deny");
    });
    test("a glob matching a file inside an ignored directory it does not enter passes", () => {
      assert.equal(grep({ path: ignoring("acme.yaml", "state/"), glob: "*.json" }), "none");
    });
    test("a glob matching the ignored directory reaches the secret inside", () => {
      const dir = plant(repo(fixtureDir()), ".gitignore", "state/storage_state.json");
      writeFileSync(path.join(dir, ".gitignore"), "state/\n");
      assert.equal(grep({ path: dir, glob: "*.ts" }), "none");
      assert.equal(grep({ path: dir, glob: "*" }), "deny");
    });
    test("an ignored secret that is a symlink is not read", () => {
      const dir = plant(repo(fixtureDir()), ".gitignore");
      writeFileSync(path.join(dir, ".gitignore"), "acme.yaml\n");
      symlinkSync(plant(fixtureDir(), "x.txt"), path.join(dir, "acme.yaml"));
      assert.equal(grep({ path: dir, glob: "*.yaml" }), "none");
    });
  });
  test("a secret-named symlink in a repo is not read", () => {
    const dir = plant(repo(fixtureDir()), "a.ts");
    symlinkSync(plant(fixtureDir(), "x.txt"), path.join(dir, ".env"));
    assert.equal(grep({ path: dir }), "none");
  });
  test("a stale .git under an ignored root does not hand the listing to the enclosing repo", () => {
    const dir = plant(repo(fixtureDir()), ".gitignore", "state/x/.env");
    writeFileSync(path.join(dir, ".gitignore"), "state/\n");
    mkdirSync(path.join(dir, "state/x/.git"));
    assert.equal(grep({ path: path.join(dir, "state") }), "deny");
  });
  test("a stale .git at the root does not hand the listing to the enclosing repo", () => {
    const dir = plant(repo(fixtureDir()), ".gitignore", "sub/.env");
    writeFileSync(path.join(dir, ".gitignore"), ".env\n");
    mkdirSync(path.join(dir, "sub/.git"));
    assert.equal(grep({ path: path.join(dir, "sub") }), "deny");
  });
  test("core.ignorecase does not hide a file rg reads", () => {
    const dir = plant(repo(fixtureDir()), ".gitignore", ".env");
    writeFileSync(path.join(dir, ".gitignore"), ".ENV\n");
    git(dir, "config", "core.ignorecase", "true");
    assert.equal(grep({ path: dir }), "deny");
  });
  test("a file ignored only by the default global excludes passes", () => {
    const config = fixtureDir();
    plant(config, "git/ignore");
    writeFileSync(path.join(config, "git/ignore"), ".env\n");
    const dir = plant(repo(fixtureDir()), ".env");
    assert.equal(grep({ path: dir }, { env: { ...personal(), XDG_CONFIG_HOME: config } }), "none");
  });
  test("a repo-local core.excludesFile does not hide a file rg reads", () => {
    const dir = plant(repo(fixtureDir()), ".env", "a.ts");
    const excludes = path.join(fixtureDir(), "excludes");
    writeFileSync(excludes, ".env\n");
    git(dir, "config", "core.excludesFile", excludes);
    assert.equal(grep({ path: dir }), "deny");
  });
  test("core.fsmonitor from a repo under the root does not run", () => {
    const dir = plant(repo(fixtureDir()), "a.ts");
    git(dir, "add", ".");
    git(dir, "commit", "-qm", "x");
    const marker = path.join(dir, "fsmonitor-ran");
    const script = path.join(fixtureDir(), "fsmonitor.sh");
    writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
    git(dir, "config", "core.fsmonitor", script);
    grep({ path: dir });
    assert.equal(existsSync(marker), false);
  });
  test("a repository variable in the environment does not redirect the listing", () => {
    const elsewhere = plant(repo(fixtureDir()), ".env");
    git(elsewhere, "add", ".");
    git(elsewhere, "commit", "-qm", "x");
    const dir = plant(repo(fixtureDir()), ".env");
    const env = { ...personal(), GIT_DIR: path.join(elsewhere, ".git") };
    assert.equal(grep({ path: dir }, { env }), "deny");
  });
  test("an absent path searches cwd", () => {
    assert.equal(grep({}, { cwd: plant(fixtureDir(), ".env") }), "deny");
  });
  test("a relative path resolves against cwd", () => {
    assert.equal(grep({ path: "inner" }, { cwd: plant(fixtureDir(), "inner/.env") }), "deny");
  });
  test("a symlinked path is followed", () => {
    const real = plant(fixtureDir(), ".env");
    const dir = fixtureDir();
    symlinkSync(real, path.join(dir, "link"));
    assert.equal(grep({ path: path.join(dir, "link") }), "deny");
  });
});

describe("secret-guard guards a Grep it will not or cannot list", () => {
  test("an empty $HOME is guarded", () => {
    const { home, env } = withHome(personal());
    assert.equal(grep({ path: home }, { env }), "deny");
  });
  test("an ancestor of $HOME is guarded", () => {
    const { parent, env } = withHome(personal());
    assert.equal(grep({ path: parent }, { env }), "deny");
  });
  test("a directory inside $HOME is listed, not guarded outright", () => {
    const { home, env } = withHome(personal());
    mkdirSync(path.join(home, "project"));
    assert.equal(grep({ path: path.join(home, "project") }, { env }), "none");
  });
  test("a symlink to $HOME is guarded", () => {
    const { home, env } = withHome(personal());
    const link = path.join(fixtureDir(), "link");
    symlinkSync(home, link);
    assert.equal(grep({ path: link }, { env }), "deny");
  });
  test("the filesystem root is guarded without listing", () => {
    const r = grepResult({ path: "/" }, { env: withHome(personal()).env });
    assert.equal(decision(r), "deny");
    assert.match(output(r).permissionDecisionReason, /credential files/);
  });
  test("~ is the home directory", () => {
    const { env } = withHome(personal());
    assert.equal(grep({ path: "~" }, { env }), "deny");
  });
  test("~/ resolves under the home directory", () => {
    const { home, env } = withHome(personal());
    plant(home, "project/.env", "clean/a.ts");
    assert.equal(grep({ path: "~/project" }, { env }), "deny");
    assert.equal(grep({ path: "~/clean" }, { env }), "none");
  });

  test("the listing cap sits at 100,000 files", { timeout: 120000 }, () => {
    const dir = fixtureDir();
    for (let i = 0; i < 100000; i++) writeFileSync(path.join(dir, `f${i}`), "");
    assert.equal(grep({ path: dir }), "none");
    writeFileSync(path.join(dir, "one-more"), "");
    const r = grepResult({ path: dir });
    assert.equal(decision(r), "deny");
    assert.match(output(r).permissionDecisionReason, /more than 100000 files/);
  });

  test("without git a directory Grep is guarded", () => {
    const empty = fixtureDir();
    const r = grepResult({ path: fixtureDir() }, { env: { ...personal(), PATH: empty } });
    assert.equal(decision(r), "deny");
    assert.match(output(r).permissionDecisionReason, /git is not installed/);
  });
  test("the same PATH with git added passes", () => {
    const bin = fixtureDir();
    symlinkSync("/usr/bin/git", path.join(bin, "git"));
    assert.equal(grep({ path: fixtureDir() }, { env: { ...personal(), PATH: bin } }), "none");
  });
  test("a directory with a broken .git is walked", () => {
    const parent = fixtureDir();
    const broken = path.join(parent, "broken");
    mkdirSync(broken);
    writeFileSync(path.join(broken, ".git"), "gitdir: /nonexistent\n");
    assert.equal(grep({ path: parent }), "none");
    plant(broken, ".env");
    assert.equal(grep({ path: parent }), "deny");
  });

  function gitStub(script: string): NodeJS.ProcessEnv {
    const bin = fixtureDir();
    writeFileSync(path.join(bin, "git"), `#!/bin/sh\n${script}\nexec /usr/bin/git "$@"\n`, {
      mode: 0o755,
    });
    return { ...personal(), PATH: `${bin}:${process.env.PATH}` };
  }
  const stages: [string, string, Record<string, unknown>][] = [
    ["reading the repo's own git variables", "rev-parse --local-env-vars", {}],
    ["check-ignore", "check-ignore", {}],
    ["the untracked listing", "ls-files -z -o --exclude-standard", {}],
    ["the index listing", "ls-files -z -s", {}],
    ["the ignored listing", "-i --exclude-standard", { glob: "*.ts" }],
    ["reading the global excludes", "config --global", {}],
  ];
  for (const [name, args, input] of stages) {
    test(`a failure in ${name} is guarded`, () => {
      const dir = plant(repo(fixtureDir()), "a.ts");
      assert.equal(grep({ path: dir, ...input }), "none");
      const env = gitStub(`case "$*" in *'${args}'*) exit 2 ;; esac`);
      assert.equal(grep({ path: dir, ...input }, { env }), "deny");
    });
  }
  function decidedInBudget(r: Result, elapsed: number, why: "listing" | "pattern" = "listing") {
    assert.equal(decision(r), "deny");
    const reason = output(r).permissionDecisionReason;
    assert.equal(/listing did not finish in time/.test(reason), why === "listing", reason);
    assert.equal(/Search a narrower path/.test(reason), why === "listing", reason);
    assert.equal(/pattern is too slow/.test(reason), why === "pattern", reason);
    assert.ok(elapsed < 10000, `decided after ${elapsed} ms, past the 10-second hook timeout`);
  }
  for (const [name, args] of [
    ["reading the repo's own git variables", "rev-parse --local-env-vars"],
    ["the untracked listing", "ls-files -z -o"],
  ]) {
    test(`a stall in ${name} is decided with a reason before the hook timeout`, () => {
      const dir = plant(repo(fixtureDir()), "a.ts");
      const env = gitStub(`case "$*" in *'${args}'*) sleep 30 ;; esac`);
      const started = Date.now();
      const r = grepResult({ path: dir }, { env });
      decidedInBudget(r, Date.now() - started);
    });
  }
  test("a stalled git that ignores SIGTERM is decided with a reason before the hook timeout", () => {
    const dir = plant(repo(fixtureDir()), "a.ts");
    const env = gitStub(`case "$*" in *'ls-files -z -o'*) trap '' TERM; sleep 14 ;; esac`);
    const started = Date.now();
    const r = grepResult({ path: dir }, { env });
    decidedInBudget(r, Date.now() - started);
  });
  test("a listing that leaves the match less than its second is blamed, not a pattern", () => {
    const dir = plant(repo(fixtureDir()), "a.ts");
    const env = gitStub(`case "$*" in *'ls-files -z -o'*) sleep 7.4 ;; esac`);
    const started = Date.now();
    const r = grepResult({ path: dir }, { env });
    decidedInBudget(r, Date.now() - started);
  });
  test("a match that outlasts the budget is decided with the slow-pattern reason before the hook timeout", () => {
    const dir = plant(fixtureDir(), "x".repeat(40));
    const env = baseEnv(configDir({ keysOnly: ["(x+x+)+y"] }));
    const started = Date.now();
    const r = grepResult({ path: dir }, { env });
    const elapsed = Date.now() - started;
    decidedInBudget(r, elapsed, "pattern");
    assert.ok(elapsed >= 8000, `the match was cut off after ${elapsed} ms, short of the budget`);
  });
});

describe("secret-guard never passes a secret the embedded ripgrep reads", () => {
  function embeddedRg(): string | null {
    for (const bin of [
      process.env.CLAUDE_CODE_EXECPATH,
      path.join(outerLocation().home, ".local/bin/claude"),
    ]) {
      if (!bin || !existsSync(bin)) continue;
      const r = spawnSync(bin, ["--version"], { argv0: "rg", encoding: "utf8" });
      if (r.status === 0 && r.stdout.startsWith("ripgrep")) return bin;
    }
    return null;
  }
  const rg = embeddedRg();
  function ignoredRepo(gitignore: string, ...files: string[]): string {
    const root = plant(repo(fixtureDir()), ...files);
    writeFileSync(path.join(root, ".gitignore"), gitignore);
    return root;
  }
  type Layout = { root: string; secrets: string[]; env?: NodeJS.ProcessEnv };
  const layouts: Record<string, () => Layout> = {
    "an ignored file": () => ({
      root: ignoredRepo(".env\nacme.yaml\n", ".env", "acme.yaml", "a.ts"),
      secrets: [".env", "acme.yaml"],
    }),
    "an ignored directory": () => ({
      root: ignoredRepo("state/\n", "state/.env", "a.ts"),
      secrets: ["state/.env"],
    }),
    "an ignored root": () => ({
      root: path.join(ignoredRepo("state/\n", "state/.env"), "state"),
      secrets: [".env"],
    }),
    "a nested repo": () => {
      const root = plant(repo(fixtureDir()), "a.ts");
      const inner = path.join(root, "vendor/tool");
      mkdirSync(inner, { recursive: true });
      plant(repo(inner), ".env");
      return { root, secrets: ["vendor/tool/.env"] };
    },
    "a submodule": () => {
      const lib = plant(repo(fixtureDir()), "lib.ts");
      git(lib, "add", ".");
      git(lib, "commit", "-qm", "x");
      const root = repo(fixtureDir());
      git(root, "submodule", "add", "-q", lib, "sub");
      plant(path.join(root, "sub"), ".env");
      return { root, secrets: ["sub/.env"] };
    },
    "a symlink inside": () => {
      const root = plant(fixtureDir(), "a.ts");
      symlinkSync(plant(fixtureDir(), ".env"), path.join(root, "link"));
      return { root, secrets: ["link/.env", ".env"] };
    },
    "a stale .git at the root": () => {
      const outer = ignoredRepo(".env\n", "sub/.env");
      mkdirSync(path.join(outer, "sub/.git"));
      return { root: path.join(outer, "sub"), secrets: [".env"] };
    },
    "a repo-local excludesFile": () => {
      const root = plant(repo(fixtureDir()), ".env", "a.ts");
      const excludes = path.join(fixtureDir(), "excludes");
      writeFileSync(excludes, ".env\n");
      git(root, "config", "core.excludesFile", excludes);
      return { root, secrets: [".env"] };
    },
    "a case-only ignore": () => {
      const root = ignoredRepo(".ENV\n", ".env");
      git(root, "config", "core.ignorecase", "true");
      return { root, secrets: [".env"] };
    },
    "the default global excludes": () => {
      const config = plant(fixtureDir(), "git/ignore");
      writeFileSync(path.join(config, "git/ignore"), ".env\n");
      const root = plant(repo(fixtureDir()), ".env", "a.ts");
      return { root, secrets: [".env"], env: { ...personal(), XDG_CONFIG_HOME: config } };
    },
    "a .git outside any repo": () => ({
      root: plant(fixtureDir(), ".git/refs/.env", "a.ts"),
      secrets: [".git/refs/.env"],
    }),
  };
  const globs = [
    undefined,
    "*.yaml",
    "*.json",
    "*",
    "*.{ts,yaml}",
    "**/*.ts",
    "acme.[!x]aml",
    "acme.[^x]aml",
    String.raw`acme\.yaml`,
    "[]a]cme.yaml",
  ];
  for (const [name, build] of Object.entries(layouts)) {
    test(name, { skip: rg ? false : "no embedded ripgrep found" }, () => {
      const { root, secrets, env = personal() } = build();
      let exercised = 0;
      for (const glob of globs) {
        // rg lets the last matching glob win, so the .git exclusion goes last.
        const args = ["--files", "--hidden", ...(glob ? ["-g", glob] : []), "-g", "!.git", root];
        const listed = spawnSync(rg as string, args, { argv0: "rg", encoding: "utf8", env })
          .stdout.split("\n")
          .map((p) => path.relative(root, p));
        if (!secrets.some((s) => listed.includes(s))) continue;
        exercised++;
        const input = { path: root, ...(glob ? { glob } : {}) };
        assert.notEqual(
          grep(input, { env }),
          "none",
          `rg reads a secret under glob ${glob ?? "(none)"}`,
        );
      }
      if (name !== "a symlink inside" && name !== "a .git outside any repo")
        assert.ok(exercised > 0, "rg read no planted secret under any glob");
    });
  }
});
