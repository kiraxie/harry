#!/usr/bin/env node
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key2 of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key2) && key2 !== except)
        __defProp(to, key2, { get: () => from[key2], enumerable: !(desc = __getOwnPropDesc(from, key2)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/companion.ts
var import_node_process = __toESM(require("node:process"), 1);

// src/commands/ask.ts
var import_node_fs8 = require("node:fs");
var import_node_os3 = require("node:os");
var import_node_path7 = require("node:path");

// src/lib/run-agent.ts
var import_node_child_process2 = require("node:child_process");
var import_node_fs5 = require("node:fs");

// src/lib/agents.ts
var import_node_fs3 = require("node:fs");

// src/lib/gemini-sandbox.ts
var import_node_fs = require("node:fs");
var import_node_os = require("node:os");
var import_node_path = require("node:path");
var TEMP_DIRS = ["/private/tmp", "/private/var/folders"];
var TERMINALS = '(require-any (literal "/dev/ptmx") (literal "/dev/tty") (regex #"^/dev/ttys[0-9]+$"))';
var FIXED_DATA = ["settings.json", "hooks.json", "skills", "bin", "builtin", "plugin_cli_shims"];
var quote = (path10) => `"${path10.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
var subpath = (path10) => `(subpath ${quote(path10)})`;
var literal = (path10) => `(literal ${quote(path10)})`;
var parents = (path10) => (0, import_node_path.dirname)(path10) === path10 ? [] : [(0, import_node_path.dirname)(path10), ...parents((0, import_node_path.dirname)(path10))];
function geminiSandboxProfile({ agy, sandboxExec, protectedDirs }) {
  const link = (0, import_node_path.join)((0, import_node_fs.realpathSync)((0, import_node_os.homedir)()), ".gemini", "antigravity-cli");
  const data = (0, import_node_fs.existsSync)(link) ? (0, import_node_fs.realpathSync)(link) : link;
  const isAgy = `(process-path ${quote(agy)})`;
  const renamable = [...new Set(protectedDirs.flatMap(parents))];
  const notAgy = `(require-not ${isAgy})`;
  return [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    `(allow file-write* ${[...TEMP_DIRS, "/dev/fd"].map(subpath).join(" ")} (literal "/dev/null"))`,
    `(allow file-write* (require-all ${isAgy} ${TERMINALS}))`,
    `(deny file-write* ${[...protectedDirs.map(subpath), ...renamable.map(literal)].join(" ")})`,
    `(allow file-write* (require-all ${isAgy} ${subpath(data)}))`,
    `(deny file-write* ${literal(data)} ${FIXED_DATA.map((name) => subpath((0, import_node_path.join)(data, name))).join(" ")})`,
    // With a terminal open even for reading, a command could type into the user's shell.
    `(deny file-read* (require-all ${notAgy} ${TERMINALS}))`,
    `(deny network* ${notAgy})`,
    `(deny mach-lookup ${notAgy})`,
    '(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo"))',
    "(deny lsopen)",
    "(deny signal)",
    "(allow signal (target same-sandbox))",
    '(deny process-exec (literal "/bin/launchctl"))',
    `(deny process-exec (require-all ${literal(agy)} (require-not (process-path ${quote(sandboxExec)}))))`
  ].join("\n");
}

// src/lib/git.ts
var import_node_child_process = require("node:child_process");
var import_node_path3 = require("node:path");

// scripts/lib/path-search.mjs
var import_node_fs2 = require("node:fs");
var import_node_path2 = require("node:path");
function isExecutableFile(path10) {
  try {
    if (!(0, import_node_fs2.statSync)(path10).isFile()) return false;
    (0, import_node_fs2.accessSync)(path10, import_node_fs2.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
function resolveOnPath(name, env) {
  for (const dir of (env.PATH ?? "").split(":")) {
    if (!import_node_path2.posix.isAbsolute(dir)) continue;
    const candidate = import_node_path2.posix.join(dir, name);
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

// src/lib/path-search.ts
function notFoundError(syscall, name) {
  return Object.assign(new Error(`${syscall} ENOENT`), { code: "ENOENT", syscall, path: name });
}

// src/lib/git.ts
function failureReason(result) {
  if (result.stderr.trim()) return result.stderr.trim();
  return result.status === null ? "killed by a signal or failed to spawn" : `exit ${result.status}`;
}
function git(cwd, args) {
  const command = resolveOnPath("git", process.env);
  if (command === null) {
    return { status: null, stdout: "", stderr: "", error: notFoundError("spawnSync git", "git") };
  }
  const result = (0, import_node_child_process.spawnSync)(command, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error ?? null
  };
}
function gitChecked(cwd, args) {
  const result = git(cwd, args);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${failureReason(result)}`);
  }
  return result;
}
function ensureGitRepository(cwd) {
  const result = git(cwd, ["rev-parse", "--show-toplevel"]);
  if (result.error?.code === "ENOENT")
    throw new Error("git is not installed. Install Git and retry.");
  if (result.status !== 0) throw new Error("This command must run inside a Git repository.");
  return result.stdout.trim();
}
function getRepoRoot(cwd) {
  return gitChecked(cwd, ["rev-parse", "--show-toplevel"]).stdout.trim();
}
function getRepoDirs(cwd) {
  const res = git(cwd, [
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
    "--git-common-dir"
  ]);
  return res.status === 0 ? res.stdout.split("\n").filter(Boolean) : [];
}
function getStoreDir(cwd) {
  const commonDir = gitChecked(cwd, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir"
  ]).stdout.trim();
  return (0, import_node_path3.join)((0, import_node_path3.dirname)(commonDir), ".local");
}
function unitTmpDir(store, branch) {
  return (0, import_node_path3.join)(store, "tmp", branch);
}
function getBranchOrShortSha(cwd) {
  const branch = gitChecked(cwd, ["branch", "--show-current"]).stdout.trim();
  return branch || gitChecked(cwd, ["rev-parse", "--short", "HEAD"]).stdout.trim();
}
function countBranchChanges(cwd, baseRef) {
  return gitChecked(cwd, ["diff", "--name-only", `${baseRef}...HEAD`]).stdout.split("\n").filter(Boolean).length;
}
function detectDefaultBranch(cwd) {
  const symbolic = git(cwd, ["symbolic-ref", "refs/remotes/origin/HEAD"]);
  if (symbolic.status === 0) {
    const head = symbolic.stdout.trim();
    if (head.startsWith("refs/remotes/")) return head.replace("refs/remotes/", "");
  }
  for (const candidate of ["main", "master", "trunk"]) {
    if (git(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${candidate}`]).status === 0)
      return candidate;
    if (git(cwd, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${candidate}`]).status === 0)
      return `origin/${candidate}`;
  }
  throw new Error("Unable to detect the repository default branch. Pass --base <ref>.");
}
function getWorkingTreeState(cwd) {
  const split = (s) => s.trim().split("\n").filter(Boolean);
  const staged = split(gitChecked(cwd, ["diff", "--cached", "--name-only"]).stdout);
  const unstaged = split(gitChecked(cwd, ["diff", "--name-only"]).stdout);
  const untracked = split(gitChecked(cwd, ["ls-files", "--others", "--exclude-standard"]).stdout);
  return {
    staged,
    unstaged,
    untracked,
    isDirty: staged.length > 0 || unstaged.length > 0 || untracked.length > 0
  };
}
function resolveReviewTarget(cwd, options = {}) {
  ensureGitRepository(cwd);
  if (options.base) {
    return { mode: "branch", label: `branch diff against ${options.base}`, baseRef: options.base };
  }
  if (getWorkingTreeState(cwd).isDirty) {
    return { mode: "working-tree", label: "working tree diff" };
  }
  const detected = detectDefaultBranch(cwd);
  return { mode: "branch", label: `branch diff against ${detected}`, baseRef: detected };
}
var DIFF = ["diff", "--no-ext-diff", "--no-color"];
function readChange(cwd, target) {
  if (target.mode === "branch") {
    return gitChecked(cwd, [...DIFF, `${target.baseRef}...HEAD`]).stdout;
  }
  const status = gitChecked(cwd, ["status", "--porcelain", "--untracked-files=all"]).stdout;
  return `${status}
${gitChecked(cwd, [...DIFF, "HEAD"]).stdout}`;
}

// src/lib/agents.ts
var AGENT_NAMES = ["codex", "gemini", "claude"];
var REASONING_EFFORTS = ["low", "medium", "high", "xhigh"];
var AgentBlockedError = class extends Error {
};
function launchCodex(cli, input) {
  const args = ["exec", "--ephemeral", "-s", "read-only"];
  if (input.skipGitRepoCheck) args.push("--skip-git-repo-check");
  args.push("-o", input.outputPath);
  if (input.model) args.push("-m", input.model);
  if (input.reasoning) args.push("-c", `model_reasoning_effort="${input.reasoning}"`);
  args.push("-");
  return { bin: cli, args, stdin: input.prompt };
}
var GEMINI_SETTINGS = JSON.stringify({
  enableTerminalSandbox: false,
  permissions: { allow: ["command(*)", "read_file(*)"], deny: ["write_file(*)"] }
});
function geminiSandbox(platform, env) {
  if (platform !== "darwin") {
    throw new AgentBlockedError(
      "Gemini runs on macOS only: agy has no read-only mode, and harry holds it with macOS's sandbox-exec."
    );
  }
  const sandbox = resolveOnPath("sandbox-exec", env);
  if (sandbox === null) {
    throw new AgentBlockedError(
      "sandbox-exec was not found on PATH, so Gemini was not started: agy has no read-only mode of its own."
    );
  }
  return sandbox;
}
function blockedReason(agent) {
  if (agent !== "gemini") return null;
  try {
    geminiSandbox(process.platform, process.env);
    return null;
  } catch (err) {
    if (err instanceof AgentBlockedError) return err.message;
    throw err;
  }
}
function launchGemini(cli, input) {
  const sandbox = geminiSandbox(process.platform, process.env);
  const profile = geminiSandboxProfile({
    agy: (0, import_node_fs3.realpathSync)(cli),
    sandboxExec: (0, import_node_fs3.realpathSync)(sandbox),
    protectedDirs: [input.cwd, ...getRepoDirs(input.cwd)].map((dir) => (0, import_node_fs3.realpathSync)(dir))
  });
  const args = ["-p", profile, cli, "--settings", GEMINI_SETTINGS];
  args.push("--mode", "accept-edits");
  if (input.model) args.push("--model", input.model);
  args.push("-p", input.prompt);
  return { bin: sandbox, args, stdin: "" };
}
function launchClaude(cli, input) {
  const args = [
    "-p",
    "--model",
    input.model ?? AGENTS.claude.defaultModel ?? "",
    "--restricted",
    "--safe-mode",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--tools",
    "Read,Grep,Glob"
  ];
  if (input.reasoning) args.push("--effort", input.reasoning);
  if (input.readDirs?.length) args.push("--add-dir", ...input.readDirs);
  return { bin: cli, args, stdin: input.prompt };
}
var AGENTS = {
  codex: {
    cli: "codex",
    runs: "codex exec",
    missing: "The Codex CLI was not found on PATH. Install it and run `codex login`, then retry.",
    runsCommands: true,
    answersOn: "file",
    logIsTranscript: true,
    launch: launchCodex
  },
  gemini: {
    cli: "agy",
    runs: "agy -p",
    missing: "The Antigravity CLI (agy) was not found on PATH. Install it and sign in by running `agy` once, then retry.",
    runsCommands: true,
    answersOn: "stdout",
    logIsTranscript: false,
    reasoningIgnored: "--reasoning has no effect on Gemini: the effort is part of its model name (gemini-4-neon-high).",
    launch: launchGemini
  },
  claude: {
    cli: "claude",
    runs: "claude -p",
    missing: "The Claude Code CLI was not found on PATH. Install it and run `claude auth login`, then retry.",
    runsCommands: false,
    answersOn: "stdout",
    logIsTranscript: false,
    defaultModel: "sonnet",
    launch: launchClaude
  }
};

// src/lib/run-files.ts
var import_node_fs4 = require("node:fs");
var import_node_path4 = require("node:path");
var STAMP = "YYYYMMDD-hhmmss";
var OUTPUT_EXT = ".md";
var LOG_EXT = ".log";
var PARTIAL_EXT = `${OUTPUT_EXT}.partial`;
function runFileStem(prefix, now, n) {
  const p = (v, width = 2) => String(v).padStart(width, "0");
  const fields = {
    YYYY: p(now.getFullYear(), 4),
    MM: p(now.getMonth() + 1),
    DD: p(now.getDate()),
    hh: p(now.getHours()),
    mm: p(now.getMinutes()),
    ss: p(now.getSeconds())
  };
  const stamp = STAMP.replace(/YYYY|MM|DD|hh|mm|ss/g, (f) => fields[f]);
  return `${prefix}-${stamp}${n === 1 ? "" : `-${n}`}`;
}
function partialPathOf(outputPath) {
  return outputPath.slice(0, -OUTPUT_EXT.length) + PARTIAL_EXT;
}
function runFilePattern(prefix) {
  const literal2 = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stamp = STAMP.replace(/[A-Za-z]/g, "\\d");
  const ext = [OUTPUT_EXT, LOG_EXT, PARTIAL_EXT].map(literal2).join("|");
  return new RegExp(`^${literal2(prefix)}-${stamp}(?:-\\d+)?(?:${ext})$`);
}
function reserveRunFiles(dir, prefix, now = /* @__PURE__ */ new Date()) {
  for (let n = 1; ; n++) {
    const stem = (0, import_node_path4.join)(dir, runFileStem(prefix, now, n));
    const outputPath = `${stem}${OUTPUT_EXT}`;
    const logPath = `${stem}${LOG_EXT}`;
    if ((0, import_node_fs4.existsSync)(outputPath)) continue;
    try {
      (0, import_node_fs4.closeSync)((0, import_node_fs4.openSync)(logPath, "wx", 384));
    } catch (err) {
      if (err.code === "EEXIST") continue;
      throw err;
    }
    return { outputPath, logPath };
  }
}
function pruneRunFiles(dir, prefix, maxAgeMs, now = Date.now()) {
  const runFile = runFilePattern(prefix);
  let names;
  try {
    names = (0, import_node_fs4.readdirSync)(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!runFile.test(name)) continue;
    const path10 = (0, import_node_path4.join)(dir, name);
    try {
      const st = (0, import_node_fs4.lstatSync)(path10);
      if (st.isFile() && now - st.mtimeMs > maxAgeMs) (0, import_node_fs4.rmSync)(path10);
    } catch {
    }
  }
}
function narrowOutput(path10) {
  (0, import_node_fs4.chmodSync)(path10, 384);
}

// src/lib/run-agent.ts
function cliMissing(res) {
  return res.error?.code === "ENOENT";
}
function queryAgent([agent, ...args], options) {
  const { cli } = AGENTS[agent];
  const command = resolveOnPath(cli, options.env ?? process.env);
  if (command === null) {
    const error = notFoundError(`spawnSync ${cli}`, cli);
    return { pid: 0, output: [], stdout: "", stderr: "", status: null, signal: null, error };
  }
  return (0, import_node_child_process2.spawnSync)(command, args, options);
}
var FORWARDED_SIGNALS = ["SIGTERM", "SIGINT", "SIGHUP"];
var KILL_GRACE_MS = 5e3;
function spawnAgent({ bin, args, stdin }, options) {
  return new Promise((resolve5) => {
    let child;
    const forward = (signal) => {
      try {
        child.kill(signal);
      } catch {
      }
      try {
        options.onStop?.();
      } catch {
      }
      stopForwarding();
      process.kill(process.pid, signal);
    };
    const stopForwarding = () => {
      for (const s of FORWARDED_SIGNALS) process.off(s, forward);
    };
    for (const s of FORWARDED_SIGNALS) process.on(s, forward);
    try {
      child = (0, import_node_child_process2.spawn)(bin, args, {
        cwd: options.cwd,
        stdio: ["pipe", options.outFd, options.logFd]
      });
    } catch (err) {
      stopForwarding();
      throw err;
    }
    let timedOut = false;
    let killTimer;
    const limitTimer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS);
    }, options.timeoutMs);
    let spawnError;
    let stdinError;
    child.on("error", (err) => {
      spawnError ??= err;
    });
    child.stdin?.on("error", (err) => {
      stdinError ??= err;
    });
    child.stdin?.end(stdin);
    child.on("close", (code, signal) => {
      clearTimeout(limitTimer);
      clearTimeout(killTimer);
      stopForwarding();
      resolve5({
        timedOut,
        status: spawnError ? null : code,
        signal,
        error: spawnError ?? stdinError
      });
    });
  });
}
var FAILURE_TAIL_LINES = 40;
var NO_ERROR_LINE = "No error line at the end of the agent's log.";
var AgentRunError = class extends Error {
  /** Why it failed in the agent's own words, when it gave any. */
  said;
  constructor(message, said) {
    super(message);
    this.name = "AgentRunError";
    this.said = said;
  }
};
function failureReason2(err) {
  const reason = err instanceof AgentRunError ? err.said ?? err.message.replace(/\.$/, "") : err instanceof Error ? err.message : String(err);
  return reason.replace(/\s+/g, " ").trim();
}
function logTail(logPath) {
  const lines2 = (0, import_node_fs5.readFileSync)(logPath, "utf8").split(/\r\n|\n|\r/);
  if (lines2.at(-1) === "") lines2.pop();
  return lines2.slice(-FAILURE_TAIL_LINES);
}
var MAX_LINE_BYTES = 1e3;
var TRUNCATED = "\u2026[truncated]";
function capLogLine(line) {
  if (Buffer.byteLength(line) <= MAX_LINE_BYTES) return line;
  const budget = MAX_LINE_BYTES - Buffer.byteLength(TRUNCATED);
  let kept = "";
  let bytes = 0;
  for (const ch of line) {
    bytes += Buffer.byteLength(ch);
    if (bytes > budget) break;
    kept += ch;
  }
  return `${kept}${TRUNCATED}`;
}
var ERROR_LINE_RE = /^(?:ERROR|Error|error):/;
var CONTROL_RE = /[^\P{Cc}\t]/gu;
var printable = (line) => line.replace(CONTROL_RE, "").trimEnd();
function tailErrorLines(logPath) {
  return logTail(logPath).filter((l) => ERROR_LINE_RE.test(l)).map(printable).map(capLogLine);
}
function reportErrors(errors, logPath) {
  const lines2 = errors.length > 0 ? errors : [NO_ERROR_LINE];
  process.stderr.write(`${lines2.join("\n")}
Log: ${logPath}
`);
}
function lastWords(paths) {
  const lines2 = paths.flatMap((path10) => logTail(path10).map(printable).filter(Boolean));
  const line = lines2.filter((l) => ERROR_LINE_RE.test(l)).at(-1) ?? lines2.at(-1);
  return line === void 0 ? void 0 : capLogLine(line);
}
function moveIntoLog(partialPath, logPath) {
  const written = (0, import_node_fs5.readFileSync)(partialPath);
  if (written.length > 0) {
    const newline = written.at(-1) === 10 ? "" : "\n";
    (0, import_node_fs5.writeFileSync)(logPath, Buffer.concat([written, Buffer.from(newline), (0, import_node_fs5.readFileSync)(logPath)]));
  }
  (0, import_node_fs5.rmSync)(partialPath);
}
function prepareLaunch(opts) {
  const agent = AGENTS[opts.agent];
  const blocked = blockedReason(opts.agent);
  if (blocked) throw new AgentRunError(blocked);
  const cli = resolveOnPath(agent.cli, process.env);
  if (cli === null) throw new AgentRunError(agent.missing);
  return agent.launch(cli, { ...opts, outputPath: partialPathOf(opts.outputPath) });
}
async function runAgent(opts) {
  const agent = AGENTS[opts.agent];
  let launch;
  try {
    launch = prepareLaunch(opts);
  } catch (err) {
    (0, import_node_fs5.rmSync)(opts.logPath, { force: true });
    throw err;
  }
  if (opts.reasoning && agent.reasoningIgnored) {
    process.stderr.write(`${agent.reasoningIgnored}
`);
  }
  const logFd = (0, import_node_fs5.openSync)(opts.logPath, "a", 384);
  const partialPath = partialPathOf(opts.outputPath);
  let partialFd;
  let res;
  try {
    partialFd = (0, import_node_fs5.openSync)(partialPath, "wx", 384);
    res = await spawnAgent(launch, {
      cwd: opts.cwd,
      outFd: agent.answersOn === "stdout" ? partialFd : "ignore",
      logFd,
      timeoutMs: opts.timeoutMs,
      onStop: () => {
        try {
          moveIntoLog(partialPath, opts.logPath);
        } finally {
          opts.onStop?.();
        }
      }
    });
  } catch (err) {
    for (const path10 of [opts.logPath, partialPath]) (0, import_node_fs5.rmSync)(path10, { force: true });
    throw err;
  } finally {
    (0, import_node_fs5.closeSync)(logFd);
    if (partialFd !== void 0) (0, import_node_fs5.closeSync)(partialFd);
  }
  if (!res.timedOut && !res.error && res.status === 0 && (0, import_node_fs5.readFileSync)(partialPath, "utf8").trim() !== "") {
    narrowOutput(partialPath);
    (0, import_node_fs5.renameSync)(partialPath, opts.outputPath);
    const output = (0, import_node_fs5.readFileSync)(opts.outputPath, "utf8");
    return output.endsWith("\n") ? output : `${output}
`;
  }
  const codexErrors = agent.logIsTranscript ? tailErrorLines(opts.logPath) : null;
  const said = codexErrors ? void 0 : lastWords([partialPath, opts.logPath]);
  moveIntoLog(partialPath, opts.logPath);
  if (cliMissing(res)) {
    (0, import_node_fs5.rmSync)(opts.logPath, { force: true });
    throw new AgentRunError(agent.missing);
  }
  const spawnFailed = !res.timedOut && res.error && (res.status === null || res.status === 0);
  if (spawnFailed && (0, import_node_fs5.statSync)(opts.logPath).size === 0) {
    (0, import_node_fs5.rmSync)(opts.logPath);
    throw res.error;
  }
  reportErrors(codexErrors ?? tailErrorLines(opts.logPath), opts.logPath);
  if (res.timedOut) {
    const minutes = Math.round(opts.timeoutMs / 6e4);
    throw new AgentRunError(`${agent.runs} was stopped after ${minutes} minutes with no answer.`);
  }
  if (spawnFailed) throw res.error;
  if (res.status !== 0) {
    const how = res.status === null ? `signal ${res.signal}` : `exit ${res.status}`;
    throw new AgentRunError(
      `${agent.runs} failed (${how})${said ? `: ${said}` : "."}`,
      // Only the log's tail: earlier an `ERROR:` line is output of a command codex ran.
      codexErrors ? codexErrors.filter((l) => l.startsWith("ERROR:")).at(-1) : said
    );
  }
  throw new AgentRunError(
    agent.answersOn === "file" ? `${agent.runs} exited 0 but wrote no ${opts.outputNoun} to ${opts.outputPath}.` : `${agent.runs} exited 0 but printed no ${opts.outputNoun}${said ? `: ${said}` : "."}`
  );
}

// src/lib/agent-slots.ts
var AGENT_TIME_LIMIT_MS = 30 * 60 * 1e3;
var DEFAULT_SECOND = "codex";
var DEFAULT_THIRD = "gemini";
function toSlots(settings) {
  const third = settings.third ?? DEFAULT_THIRD;
  return {
    second: { agent: settings.second ?? DEFAULT_SECOND, model: settings.secondModel },
    third: third === "none" ? null : { agent: third, model: settings.thirdModel }
  };
}
function fallbackOrder({ second, third }) {
  return third === null || third.agent === second.agent ? [second] : [second, third];
}
var ANSWERED_BY = "Answered by";
async function runInOrder(slots, attempt2) {
  const failures = [];
  let last;
  for (const [i, slot] of slots.entries()) {
    try {
      const answer = await attempt2(slot);
      const before = failures.length > 0 ? ` (${failures.join("; ")})` : "";
      process.stderr.write(`${ANSWERED_BY} ${slot.agent}${before}
`);
      return answer;
    } catch (err) {
      last = err;
      failures.push(`${slot.agent} failed: ${failureReason2(err)}`);
      const next = slots[i + 1];
      if (next) process.stderr.write(`${failures.at(-1)}
Trying ${next.agent}\u2026
`);
    }
  }
  if (failures.length === 1) throw last;
  throw new Error(`No agent finished the run: ${failures.join("; ")}`);
}

// src/lib/context.ts
var import_node_fs6 = require("node:fs");
var import_node_path5 = require("node:path");
function resolveTextFlag(cwd, flag, raw) {
  if (!raw?.trim()) return void 0;
  if (!raw.startsWith("@")) return raw.trim();
  const ref = raw.slice(1);
  const source = ref === "-" ? "from stdin" : `file ${ref}`;
  let text;
  try {
    text = (0, import_node_fs6.readFileSync)(ref === "-" ? 0 : (0, import_node_path5.resolve)(cwd, ref), "utf-8").trim();
  } catch (err) {
    throw new Error(`Could not read ${flag} ${source}: ${err.message}`);
  }
  if (!text) throw new Error(`${flag} ${source} is empty.`);
  return text;
}

// src/lib/state.ts
var import_node_child_process3 = require("node:child_process");
var import_node_crypto = require("node:crypto");
var import_node_fs7 = require("node:fs");
var import_node_os2 = require("node:os");
var import_node_path6 = require("node:path");
var PLUGIN_DATA_ENV = "CLAUDE_PLUGIN_DATA";
var FALLBACK_STATE_ROOT = (0, import_node_path6.join)((0, import_node_os2.tmpdir)(), "harry");
function repoRootOf(cwd) {
  const git2 = resolveOnPath("git", process.env);
  if (git2 === null) return (0, import_node_path6.resolve)(cwd);
  try {
    const root = (0, import_node_child_process3.execFileSync)(git2, ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    return root || (0, import_node_path6.resolve)(cwd);
  } catch {
    return (0, import_node_path6.resolve)(cwd);
  }
}
function resolveStateDir(cwd) {
  const workspaceRoot = repoRootOf(cwd);
  const slug = (0, import_node_path6.basename)(workspaceRoot).replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "workspace";
  const hash = (0, import_node_crypto.createHash)("sha256").update(workspaceRoot).digest("hex").slice(0, 16);
  const dirName = `${slug}-${hash}`;
  const pluginDataDir = process.env[PLUGIN_DATA_ENV];
  if (pluginDataDir) {
    return (0, import_node_path6.join)(pluginDataDir, "state", dirName);
  }
  return (0, import_node_path6.join)(FALLBACK_STATE_ROOT, dirName);
}
function ensureDir(dir) {
  (0, import_node_fs7.mkdirSync)(dir, { recursive: true, mode: 448 });
}

// src/commands/ask.ts
var ASK_FAILED_MARKER = "# Ask Failed";
var ASK_PREFIX = "ask";
var ASK_RETENTION_MS = 7 * 24 * 60 * 60 * 1e3;
var ASK_PREAMBLE = [
  "You are one independent voice being consulted on a question.",
  "Answer from this prompt and any Background given below.",
  "Do not explore the working directory or run commands unless the prompt explicitly asks about files in it.",
  "Be concrete and decisive; state your key assumptions and the strongest counter-argument to your own position."
].join(" ");
function buildAskPrompt(prompt, context) {
  if (!context) return `${ASK_PREAMBLE}

${prompt}
`;
  return `${ASK_PREAMBLE}

## Background (settled facts from the working session)

${context}

## Prompt

${prompt}
`;
}
function slotsToRun({ slots, only }) {
  if (only === void 0) return fallbackOrder(slots);
  const slot = slots[only];
  if (slot === null) throw new Error(`ask: the ${only} agent is set to none`);
  return [slot];
}
function removeIsolatedDir(dir) {
  try {
    (0, import_node_fs8.rmSync)(dir, { recursive: true, force: true });
  } catch (err) {
    process.stderr.write(
      `ask: could not remove ${dir}: ${err instanceof Error ? err.message : String(err)}
`
    );
  }
}
async function ask(cwd, options) {
  const prompt = options.prompt.trim();
  if (!prompt) throw new Error("ask: empty prompt");
  const slots = slotsToRun(options);
  const context = resolveTextFlag(cwd, "--context", options.context);
  const dir = (0, import_node_path7.join)(resolveStateDir(cwd), "asks");
  ensureDir(dir);
  pruneRunFiles(dir, ASK_PREFIX, ASK_RETENTION_MS);
  const agentCwd = options.isolated ? (0, import_node_fs8.mkdtempSync)((0, import_node_path7.join)((0, import_node_os3.tmpdir)(), "harry-ask-")) : cwd;
  const isolated = agentCwd !== cwd;
  let log = "";
  let answer;
  try {
    answer = await runInOrder(slots, async ({ agent, model }) => {
      const { outputPath, logPath } = reserveRunFiles(dir, ASK_PREFIX);
      log = logPath;
      return runAgent({
        agent,
        model,
        skipGitRepoCheck: true,
        reasoning: options.reasoning,
        cwd: agentCwd,
        prompt: buildAskPrompt(prompt, context),
        outputPath,
        logPath,
        outputNoun: "answer",
        timeoutMs: AGENT_TIME_LIMIT_MS,
        onStop: isolated ? () => removeIsolatedDir(agentCwd) : void 0
      });
    });
  } finally {
    if (isolated) removeIsolatedDir(agentCwd);
  }
  process.stdout.write(answer);
  process.stderr.write(`Log: ${log}
`);
}
async function runAsk(cwd, options) {
  try {
    await ask(cwd, options);
  } catch (err) {
    const reason = failureReason2(err);
    process.stdout.write(`${ASK_FAILED_MARKER}

${reason}
`);
    process.stderr.write(`Ask failed: ${reason}
`);
    process.exitCode = 1;
  }
}

// src/commands/item-rows.ts
var import_node_fs9 = require("node:fs");
var import_node_path8 = require("node:path");
function frontmatter(text) {
  const front = /* @__PURE__ */ new Map();
  const lines2 = text.split("\n");
  if (lines2[0]?.trim() !== "---") return front;
  for (const line of lines2.slice(1)) {
    if (line.trim() === "---") return front;
    const match = /^([\w-]+):\s*(.*)$/.exec(line);
    if (match?.[1] !== void 0) front.set(match[1], (match[2] ?? "").trim());
  }
  return /* @__PURE__ */ new Map();
}
function linkId(line) {
  const rest = line.replace(/^\s*-\s+/, "");
  const target = /^\[[^\]]*\]\(([^)\s]+)\)/.exec(rest)?.[1] ?? /^[`*[]*([\w./-]+)/.exec(rest)?.[1];
  return target === void 0 ? void 0 : (0, import_node_path8.basename)(target).replace(/\.md$/, "");
}
function links(text, heading) {
  const out = [];
  let inside = false;
  for (const line of text.split("\n")) {
    if (/^#{1,6}\s/.test(line)) {
      inside = line.trim() === heading;
      continue;
    }
    if (!inside || !/^\s*-\s+\S/.test(line)) continue;
    const id = linkId(line);
    if (id !== void 0) out.push(id);
  }
  return out;
}
function readItems(dir) {
  if (!(0, import_node_fs9.existsSync)(dir)) return [];
  return (0, import_node_fs9.readdirSync)(dir, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith(".md")).map((entry) => entry.name).sort().map((name) => {
    const text = (0, import_node_fs9.readFileSync)((0, import_node_path8.join)(dir, name), "utf8");
    return {
      id: name.slice(0, -".md".length),
      front: frontmatter(text),
      members: links(text, "## Members"),
      delivered: links(text, "## Delivered")
    };
  });
}
var ITEM_STORE_SHAPE = "2";
function recordedShape(store) {
  const marker = (0, import_node_path8.join)(store, "STORE.md");
  return (0, import_node_fs9.existsSync)(marker) ? frontmatter((0, import_node_fs9.readFileSync)(marker, "utf8")).get("shape") : void 0;
}
function itemRows(store) {
  if (recordedShape(store) === ITEM_STORE_SHAPE) return [];
  const items = readItems((0, import_node_path8.join)(store, "items"));
  const scanned = items.filter((it) => it.front.has("id") && it.front.has("status"));
  const isScanned = new Set(scanned.map((it) => it.id));
  const milestones = items.filter((it) => it.front.get("type") === "milestone");
  const isMilestone = new Set(milestones.map((it) => it.id));
  const out = [`current-shape: ${ITEM_STORE_SHAPE}`, ...scanned.map((it) => `scanned: ${it.id}`)];
  for (const it of scanned) {
    if (isMilestone.has(it.id)) continue;
    const linking = milestones.filter((m) => m.members.includes(it.id) || m.delivered.includes(it.id)).map((m) => m.id);
    const key2 = it.front.get("milestone") || void 0;
    if (key2 === void 0 && linking.length === 0) continue;
    if (key2 !== void 0 && linking.length === 1 && linking[0] === key2) continue;
    const named = [.../* @__PURE__ */ new Set([...key2 && isMilestone.has(key2) ? [key2] : [], ...linking])].sort();
    const branch = named.length === 0 ? "none" : `${named.length === 1 ? "one" : "many"}: ${named.join(", ")}`;
    let keyText = key2 ?? "none";
    if (key2 !== void 0 && !isMilestone.has(key2)) {
      const archived = (0, import_node_fs9.existsSync)((0, import_node_path8.join)(store, "archive", `${key2}.md`));
      keyText += archived ? ` (dangling; the archive holds ${key2}.md)` : " (dangling)";
    }
    out.push(
      `membership: ${it.id} \xB7 ${branch} \xB7 key: ${keyText} \xB7 links: ${linking.join(", ") || "none"}`
    );
  }
  for (const outer of milestones) {
    for (const inner of outer.members) {
      if (inner === outer.id || !isMilestone.has(inner)) continue;
      if (isScanned.has(outer.id) || isScanned.has(inner))
        out.push(`nested: ${outer.id} \u2192 ${inner}`);
    }
  }
  return out;
}
function runItemRows(cwd) {
  const rows = itemRows(getStoreDir(cwd));
  if (rows.length > 0) console.log(rows.join("\n"));
}

// src/commands/metrics.ts
var import_node_fs18 = require("node:fs");
var import_node_os9 = __toESM(require("node:os"), 1);
var import_node_path20 = __toESM(require("node:path"), 1);

// src/lib/metrics/crapper.ts
var import_node_fs13 = require("node:fs");
var import_node_path13 = __toESM(require("node:path"), 1);

// src/lib/metrics/edn.ts
var DELIMITERS = /* @__PURE__ */ new Set(["{", "}", "[", "]", '"', ";"]);
var Reader = class {
  pos = 0;
  text;
  constructor(text) {
    this.text = text;
  }
  fail(message) {
    throw new Error(`EDN: ${message} at offset ${this.pos}`);
  }
  skip() {
    while (this.pos < this.text.length) {
      const c = this.text[this.pos];
      if (c === ";") {
        while (this.pos < this.text.length && this.text[this.pos] !== "\n") this.pos++;
      } else if (c === "," || /\s/.test(c)) {
        this.pos++;
      } else {
        return;
      }
    }
  }
  done() {
    this.skip();
    return this.pos >= this.text.length;
  }
  value() {
    this.skip();
    const c = this.text[this.pos];
    if (c === void 0) this.fail("unexpected end of input");
    if (c === "{") return this.map();
    if (c === "[") return this.vector();
    if (c === '"') return this.string();
    if (c === ":") {
      this.pos++;
      return this.token();
    }
    const token = this.token();
    if (token === "nil") return null;
    if (token === "true") return true;
    if (token === "false") return false;
    const n = Number(token);
    if (token === "" || Number.isNaN(n)) this.fail(`unsupported token "${token}"`);
    return n;
  }
  token() {
    const start = this.pos;
    while (this.pos < this.text.length) {
      const c = this.text[this.pos];
      if (c === "," || /\s/.test(c) || DELIMITERS.has(c)) break;
      this.pos++;
    }
    return this.text.slice(start, this.pos);
  }
  string() {
    this.pos++;
    let out = "";
    while (this.pos < this.text.length) {
      const c = this.text[this.pos++];
      if (c === '"') return out;
      if (c !== "\\") {
        out += c;
        continue;
      }
      const e = this.text[this.pos++];
      out += e === "n" ? "\n" : e === "t" ? "	" : e === "r" ? "\r" : e;
    }
    return this.fail("unterminated string");
  }
  vector() {
    this.pos++;
    const items = [];
    for (; ; ) {
      this.skip();
      if (this.text[this.pos] === "]") {
        this.pos++;
        return items;
      }
      items.push(this.value());
    }
  }
  map() {
    this.pos++;
    const out = {};
    for (; ; ) {
      this.skip();
      if (this.text[this.pos] === "}") {
        this.pos++;
        return out;
      }
      const key2 = this.value();
      if (typeof key2 !== "string") this.fail("map key is not a keyword or string");
      out[key2] = this.value();
    }
  }
};
function parseEdn(text) {
  const reader = new Reader(text);
  const value = reader.value();
  if (!reader.done()) reader.fail("trailing input");
  return value;
}

// src/lib/metrics/scope.ts
var import_node_child_process4 = require("node:child_process");
var import_node_fs10 = require("node:fs");
var import_node_os5 = __toESM(require("node:os"), 1);
var import_node_path9 = __toESM(require("node:path"), 1);

// src/lib/metrics/interrupt.ts
var import_node_os4 = require("node:os");
var STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];
var Interrupted = class extends Error {
  signal;
  constructor(signal) {
    super(`metrics interrupted by ${signal}`);
    this.signal = signal;
  }
  get exitCode() {
    return 128 + import_node_os4.constants.signals[this.signal];
  }
};
function throwIfInterrupted(res) {
  if (res.signal && STOP_SIGNALS.includes(res.signal)) {
    throw new Interrupted(res.signal);
  }
}
function rethrowInterrupt(err) {
  if (err instanceof Interrupted) throw err;
}
function holdStopSignals() {
  const ignore = () => {
  };
  for (const s of STOP_SIGNALS) process.on(s, ignore);
  return () => {
    for (const s of STOP_SIGNALS) process.off(s, ignore);
  };
}

// src/lib/metrics/scope.ts
function byPath(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
var SOURCE_EXTENSIONS = /* @__PURE__ */ new Set([
  ".clj",
  ".cljc",
  ".cljs",
  ".bb",
  ".java",
  ".go",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".rs",
  ".py"
]);
var TEST_DIRS = /* @__PURE__ */ new Set(["test", "tests", "spec", "specs", "__tests__"]);
var SKIP_DIRS = /* @__PURE__ */ new Set([
  ".git",
  ".hg",
  ".svn",
  ".idea",
  ".venv",
  "venv",
  "node_modules",
  "vendor",
  "target",
  "dist",
  "build",
  "out",
  "coverage",
  ".metrics",
  "testdata",
  "__pycache__",
  ".clj-kondo"
]);
var TEST_SUFFIX = /(_test\.(go|clj|cljc|cljs|bb|py)|\.(test|spec)\.(ts|tsx|mts|cts|js|jsx|mjs|cjs))$/;
function isSourceFile(rel) {
  const name = import_node_path9.default.posix.basename(rel);
  if (name.endsWith(".d.ts")) return false;
  if (!SOURCE_EXTENSIONS.has(import_node_path9.default.posix.extname(name))) return false;
  if (TEST_SUFFIX.test(name) || name === "conftest.py") return false;
  if (name.startsWith("test_") && name.endsWith(".py")) return false;
  return !rel.split("/").some((part) => TEST_DIRS.has(part) || SKIP_DIRS.has(part));
}
function lines(text) {
  return text.split("\n").filter(Boolean);
}
function changedSourceFiles(root, base) {
  const diff = gitChecked(root, [
    "diff",
    "--name-only",
    "--no-renames",
    "--diff-filter=AM",
    `${base}...HEAD`
  ]);
  return lines(diff.stdout).filter(isSourceFile).sort(byPath);
}
function diffHunks(root, base, file) {
  const diff = gitChecked(root, ["diff", "-U0", "--no-renames", `${base}...HEAD`, "--", file]);
  return [...diff.stdout.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)].map((m) => [
    Number(m[1]),
    m[2] === void 0 ? 1 : Number(m[2])
  ]);
}
function addedLines(root, base, file) {
  const lines2 = /* @__PURE__ */ new Set();
  for (const [start, count2] of diffHunks(root, base, file)) {
    for (let n = start; n < start + count2; n++) lines2.add(n);
  }
  return lines2;
}
function trackedFiles(root) {
  return lines(gitChecked(root, ["ls-files"]).stdout).sort(byPath);
}
function trackedSourceFiles(root) {
  return trackedFiles(root).filter(isSourceFile);
}
function withSnapshot(root, ref, fn) {
  const dir = (0, import_node_fs10.mkdtempSync)(import_node_path9.default.join(import_node_os5.default.tmpdir(), "harry-metrics-snap-"));
  try {
    const tar = import_node_path9.default.join(dir, "..", `${import_node_path9.default.basename(dir)}.tar`);
    try {
      gitChecked(root, ["archive", "--format=tar", "-o", tar, ref]);
      const tarBin = resolveOnPath("tar", process.env);
      if (tarBin === null) throw new Error("tar is not on PATH");
      const res = (0, import_node_child_process4.spawnSync)(tarBin, ["-xf", tar, "-C", dir], { encoding: "utf8" });
      throwIfInterrupted(res);
      if (res.status !== 0) throw new Error(`tar -xf failed: ${res.stderr.trim()}`);
    } finally {
      (0, import_node_fs10.rmSync)(tar, { force: true });
    }
    return fn(dir);
  } finally {
    (0, import_node_fs10.rmSync)(dir, { recursive: true, force: true });
  }
}

// src/lib/metrics/tools.ts
var import_node_child_process6 = require("node:child_process");
var import_node_fs12 = require("node:fs");
var import_node_os7 = __toESM(require("node:os"), 1);
var import_node_path12 = __toESM(require("node:path"), 1);

// scripts/lib/tools.mjs
var import_node_child_process5 = require("node:child_process");
var import_node_fs11 = require("node:fs");
var import_node_path11 = require("node:path");

// scripts/lib/harry-dir.mjs
var import_node_os6 = require("node:os");
var import_node_path10 = require("node:path");
function configRoot() {
  const dir = process.env.CLAUDE_CONFIG_DIR;
  return dir ? (0, import_node_path10.resolve)(dir) : (0, import_node_path10.join)((0, import_node_os6.homedir)(), ".claude");
}
function harryDir() {
  return (0, import_node_path10.join)(configRoot(), "harry");
}

// scripts/lib/tools.mjs
var TREE_SITTER = [
  { dist: "tree-sitter", version: "0.26.1" },
  { dist: "tree-sitter-language-pack", version: "1.25.2" }
];
var PINNED_TOOLS = [
  {
    name: "crapper",
    dist: "crapper",
    url: "https://github.com/unclebob/crapper.git",
    commit: "6fd92c4c9bcc56efb64a2f8743d5a2993bcfd42d",
    requires: TREE_SITTER
  },
  {
    name: "dryer",
    dist: "dryer",
    url: "https://github.com/unclebob/dryer.git",
    commit: "66ff6d21a42c04afcad89c78a80066176d1294b0",
    requires: TREE_SITTER
  },
  {
    name: "mutator",
    dist: "mutator",
    url: "https://github.com/unclebob/mutator.git",
    commit: "a5a0cb803b66e0cdb8bf471b3b08af701d424a41",
    requires: TREE_SITTER
  }
];
function toolsDir() {
  return (0, import_node_path11.join)(harryDir(), "tools");
}
function toolClone(name) {
  return (0, import_node_path11.join)(toolsDir(), name);
}
function toolLauncher(clone, name) {
  return (0, import_node_path11.join)(clone, name);
}
function pipSpec({ dist, version }) {
  return `${dist}==${version}`;
}
function venvDir(clone) {
  return (0, import_node_path11.join)(clone, ".venv");
}
function venvPython(clone) {
  return (0, import_node_path11.join)(venvDir(clone), "bin", "python");
}
function normalizeDist(name) {
  return name.toLowerCase().replace(/[-_.]+/g, "_");
}
function venvDists(clone) {
  const dirs = (dir) => {
    try {
      return (0, import_node_fs11.readdirSync)(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }
  };
  const lib = (0, import_node_path11.join)(venvDir(clone), "lib");
  return dirs(lib).filter((py) => py.startsWith("python")).flatMap((py) => dirs((0, import_node_path11.join)(lib, py, "site-packages"))).filter((d) => d.endsWith(".dist-info")).map((d) => {
    const [name, ...version] = d.slice(0, -".dist-info".length).split("-");
    return { name: normalizeDist(name), version: version.join("-") };
  });
}
function buildReadiness(clone, tool) {
  const launcher = toolLauncher(clone, tool.name);
  if (!isExecutableFile(launcher)) return { kind: "launcher", path: launcher };
  const python = venvPython(clone);
  if (!isExecutableFile(python)) return { kind: "python", path: python };
  const want = normalizeDist(tool.dist);
  if (!venvDists(clone).some((d) => d.name === want)) {
    return { kind: "package", path: venvDir(clone) };
  }
  return null;
}
function toolReadiness(clone, tool) {
  const notBuilt = buildReadiness(clone, tool);
  if (notBuilt) return notBuilt;
  const dists = venvDists(clone);
  const lacks = tool.requires.find(
    ({ dist, version }) => !dists.some((d) => d.name === normalizeDist(dist) && d.version === version)
  );
  return lacks ? { kind: "dependency", path: venvDir(clone), lacks } : null;
}

// src/lib/metrics/tools.ts
var TOOL_NAMES = ["dryer", "crapper", "mutator"];
function displayPath(p) {
  const home = import_node_os7.default.homedir();
  return p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p;
}
function toolPaths(name) {
  const dir = toolClone(name);
  return { dir, launcher: toolLauncher(dir, name), python: venvPython(dir) };
}
function isMissing(tool) {
  return "missing" in tool;
}
function notInstalled(notReady, pin) {
  const at = displayPath(notReady.path);
  const python = displayPath(venvPython(toolClone(pin.name)));
  const installPins = `\`${python} -m pip install ${pin.requires.map(pipSpec).join(" ")}\``;
  switch (notReady.kind) {
    case "launcher":
      return `expected at ${at}; \`/harry:sync --tools\` installs it`;
    case "python":
      return `no venv Python at ${at}; \`/harry:sync --tools\` builds it, or run the launcher once and then ${installPins} by hand when sync leaves the clone as is`;
    case "package":
      return `venv at ${at} lacks the ${pin.dist} package; \`/harry:sync --tools\` rebuilds it, or remove that .venv, run the launcher once and then ${installPins} by hand when sync leaves the clone as is`;
    case "dependency":
      return `venv at ${at} lacks ${pipSpec(notReady.lacks)}; \`/harry:sync --tools\` installs it, or run ${installPins} by hand when sync leaves the clone as is`;
  }
}
function findTool(name) {
  const { dir, launcher, python } = toolPaths(name);
  const pin = PINNED_TOOLS.find((t) => t.name === name);
  if (!pin) throw new Error(`no pin for tool ${name}`);
  const notReady = toolReadiness(dir, pin);
  if (notReady) {
    return {
      missing: `not installed (${notInstalled(notReady, pin)})`
    };
  }
  const head = git(dir, ["rev-parse", "HEAD"]);
  const commit = head.status === 0 ? head.stdout.trim() : "unknown";
  return { name, dir, launcher, python, commit };
}
var INSTALL_FIRST = "pnpm_config_verify_deps_before_run";
function noInstallEnv() {
  const kept = Object.entries(process.env).filter(([name]) => name.toLowerCase() !== INSTALL_FIRST);
  return { ...Object.fromEntries(kept), [INSTALL_FIRST]: "false" };
}
function spawnTool(bin, args) {
  const cwd = (0, import_node_fs12.mkdtempSync)(import_node_path12.default.join(import_node_os7.default.tmpdir(), "harry-tool-"));
  try {
    const res = (0, import_node_child_process6.spawnSync)(bin, args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      env: noInstallEnv()
    });
    throwIfInterrupted(res);
    if (res.error) throw res.error;
    return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
  } finally {
    (0, import_node_fs12.rmSync)(cwd, { recursive: true, force: true });
  }
}
function runTool(tool, args) {
  return spawnTool(tool.launcher, args);
}
function runToolPython(tool, args) {
  return spawnTool(tool.python, ["-P", ...args]);
}
function failureTail(run) {
  const tail = (text) => text.trim().split("\n").slice(-12).join("\n");
  return [run.stderr, run.stdout].map(tail).filter((t) => t !== "").join("\n");
}

// src/lib/metrics/crapper.ts
var CRAP_LIMIT = 10;
var key = (s) => `${s.file}\0${s.namespace}\0${s.name}`;
function runCrapper(tool, root) {
  const run = runTool(tool, ["--no-coverage", "--root", root]);
  if (run.status !== 0) throw new Error(`crapper exited ${run.status}
${failureTail(run)}`);
  const text = (0, import_node_fs13.readFileSync)(import_node_path13.default.join(root, ".metrics", "crap.edn"), "utf8");
  const snap = parseEdn(text);
  if (!Array.isArray(snap?.entries)) throw new Error("crap.edn has no :entries vector");
  return snap.entries;
}
var SCORE_SCRIPT = `
import json, sys
from pathlib import Path
from crapper.coverage import load_bundle, normalize_path
from crapper.crap import make_entry
from crapper.discover import language_of
from crapper.languages import functions_in_file
mode, root = sys.argv[1], Path(sys.argv[2]).resolve()
split = sys.argv.index("--", 3)
files = sys.argv[3:split]
known = [*files, *sys.argv[split + 1:]]
def segments(name):
    return tuple(part for part in normalize_path(name).split("/") if part)
by_segments = {segments(rel): (root / rel).resolve() for rel in known}
def owner_of(report_key):
    named = (root / normalize_path(report_key)).resolve()
    if named.is_file():
        return named
    parts = segments(report_key)
    ends = (by_segments.get(parts[n:]) for n in range(len(parts)))
    return next((p for p in ends if p is not None), None)
bundle = load_bundle(root) if mode == "coverage" else None
owned = {}
if bundle is not None:
    bundle.bind_sources(known)
    for report_key, lines in bundle.lcov.items():
        owned.setdefault(owner_of(report_key), {})[report_key] = lines
unowned = owned.pop(None, {})
out = []
for rel in files:
    p = (root / rel).resolve()
    lang = language_of(p)
    if lang is None:
        continue
    if bundle is not None:
        bundle.lcov = owned.get(p, unowned)
    source = p.read_text(encoding="utf-8", errors="replace")
    for f in functions_in_file(lang, source, p.relative_to(root).as_posix(), str(root)):
        e = make_entry(f, None if bundle is None else bundle.percent_for(f) or 0.0)
        out.append({"file": rel, "namespace": e.namespace, "name": e.name, "start": f.start_line, "end": f.end_line, "complexity": e.complexity, "coverage": e.coverage, "crap": e.crap})
print(json.dumps(out))
`;
function scoreFiles(tool, root, files, namesakes2) {
  if (files.length === 0) return [];
  const mode = namesakes2 === null ? "complexity" : "coverage";
  const args = ["-c", SCORE_SCRIPT, mode, root, ...files, "--", ...namesakes2 ?? []];
  const run = runToolPython(tool, args);
  if (run.status !== 0) throw new Error(`crapper exited ${run.status}
${failureTail(run)}`);
  return JSON.parse(run.stdout);
}
function changedRanges(repo, base, file) {
  return diffHunks(repo, base, file).map(
    ([start, count2]) => count2 === 0 ? [start, start + 1] : [start, start + count2 - 1]
  );
}
function touches(s, ranges) {
  return ranges.some(([a, b]) => a <= s.end && b >= s.start);
}
function crapFloor(e) {
  return e.crap ?? e.complexity;
}
function worstFirst(a, b) {
  return crapFloor(b) - crapFloor(a);
}
function judge(after, before, rangesOf) {
  const out = [];
  for (const entry of after) {
    const old = before.get(key(entry));
    if (old === void 0) {
      if (crapFloor(entry) >= CRAP_LIMIT) out.push({ kind: "new", entry });
      continue;
    }
    if (!touches(entry, rangesOf(entry.file))) continue;
    if (entry.complexity > old || crapFloor(entry) >= CRAP_LIMIT) {
      out.push({ kind: "touched", entry, before: old });
    }
  }
  return out.sort((a, b) => worstFirst(a.entry, b.entry));
}
function beforeComplexity(entries) {
  return new Map(entries.map((e) => [key(e), e.complexity]));
}
function scored(e) {
  return e.crap === null ? `CRAP \u2265 ${e.complexity} (complexity only)` : `coverage ${(e.coverage ?? 0).toFixed(1)}%, CRAP ${e.crap.toFixed(1)}`;
}
function renderJudged(j, where) {
  const e = j.entry;
  const cc = j.before === void 0 ? `CC ${e.complexity}` : `CC ${j.before} \u2192 ${e.complexity}`;
  return `- ${j.kind} \`${e.name}\` (${e.namespace}) ${where(e)} \u2014 ${cc}, ${scored(e)}`;
}
function renderOverBar(entries, where) {
  const over = entries.filter((e) => crapFloor(e) >= CRAP_LIMIT).sort(worstFirst);
  if (over.length === 0) return "No function crosses the bar.";
  return over.map((e) => {
    const at = where ? ` ${where(e)}` : "";
    return `- \`${e.name}\` (${e.namespace})${at} \u2014 CC ${e.complexity}, ${scored(e)}`;
  }).join("\n");
}

// src/lib/metrics/dryer.ts
var import_node_fs14 = require("node:fs");
var import_node_path14 = __toESM(require("node:path"), 1);
var DRYER_SCOPE_NOTE = "dryer compares TypeScript (.ts .tsx .mts .cts), Java, Go, Rust, Python and Clojure; .js/.mjs files are not compared.";
function runDryer(tool, dir) {
  const run = runTool(tool, ["--root", dir]);
  if (run.status !== 0) throw new Error(`dryer exited ${run.status}
${failureTail(run)}`);
  let text;
  try {
    text = (0, import_node_fs14.readFileSync)(import_node_path14.default.join(dir, ".metrics", "dry.edn"), "utf8");
  } catch {
    if (/No source files to analyze/.test(run.stdout)) return [];
    throw new Error(`dryer wrote no .metrics/dry.edn
${failureTail(run)}`);
  }
  const snap = parseEdn(text);
  if (!Array.isArray(snap?.candidates)) throw new Error("dry.edn has no :candidates vector");
  return snap.candidates;
}
function span(s) {
  return `${s.file}:${s["start-line"]}-${s["end-line"]}`;
}
function renderPairs(pairs, empty) {
  if (pairs.length === 0) return empty;
  return pairs.map((p) => `- score ${p.score.toFixed(2)}: ${span(p.left)} \u2194 ${span(p.right)}`).join("\n");
}
function touching(pairs, files) {
  return pairs.filter((p) => files.has(p.left.file) || files.has(p.right.file));
}

// src/lib/metrics/groups.ts
var import_node_child_process7 = require("node:child_process");
var import_node_fs15 = require("node:fs");
var import_node_module = require("node:module");
var import_node_path15 = __toESM(require("node:path"), 1);
var NODE_EXT = /* @__PURE__ */ new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
var PYTHON_MARKERS = ["pyproject.toml", "setup.cfg", "setup.py", "pytest.ini"];
function kindOf(rel) {
  const ext = import_node_path15.default.posix.extname(rel);
  if (NODE_EXT.has(ext)) return "node";
  if (ext === ".py") return "python";
  return "other";
}
function nearest(root, rel, holds) {
  let dir = import_node_path15.default.posix.dirname(rel);
  for (; ; ) {
    const here = dir === "." ? "" : dir;
    if (holds(import_node_path15.default.join(root, here))) return here;
    if (here === "") return null;
    dir = import_node_path15.default.posix.dirname(dir);
  }
}
function hasMarker(markers) {
  return (dir) => markers.some((m) => (0, import_node_fs15.existsSync)(import_node_path15.default.join(dir, m)));
}
var isPackage = hasMarker(["package.json"]);
function hasTestScript(dir) {
  return Boolean(readPackage(dir).scripts?.test);
}
function groupDir(root, rel, kind) {
  if (kind === "node") {
    return nearest(root, rel, hasTestScript) ?? nearest(root, rel, isPackage) ?? "";
  }
  if (kind === "python") return nearest(root, rel, hasMarker(PYTHON_MARKERS)) ?? "";
  return "";
}
function groupFiles(root, files) {
  const groups = /* @__PURE__ */ new Map();
  for (const rel of files) {
    const kind = kindOf(rel);
    const dir = groupDir(root, rel, kind);
    const key2 = `${kind}\0${dir}`;
    const group = groups.get(key2) ?? { dir, kind, files: [] };
    group.files.push(groupPath({ dir }, rel));
    groups.set(key2, group);
  }
  return [...groups.values()].sort((a, b) => byPath(repoPath(a, ""), repoPath(b, "")));
}
function repoPath(group, file) {
  return group.dir === "" ? file : `${group.dir}/${file}`;
}
function groupPath(group, file) {
  return group.dir === "" ? file : import_node_path15.default.posix.relative(group.dir, file);
}
function shellQuote(text) {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}
function groupTestCommand(group, command) {
  if (group.dir === "") return command;
  const sources = group.kind === "python" ? (
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell expansion, not a template
    'export PYTHONPATH="$PWD/src:$PWD${PYTHONPATH:+:$PYTHONPATH}" && '
  ) : "";
  return `cd ${shellQuote(group.dir)} && ${sources}${command}`;
}
function packageManager(root) {
  if ((0, import_node_fs15.existsSync)(import_node_path15.default.join(root, "pnpm-lock.yaml"))) return "pnpm";
  if ((0, import_node_fs15.existsSync)(import_node_path15.default.join(root, "yarn.lock"))) return "yarn";
  return "npm";
}
var NO_TEST_SCRIPT = "package.json has no test script";
function testPlan(root, group, override) {
  if (override !== null) return { command: override };
  if (group.kind !== "node") return { command: null };
  if (!hasTestScript(import_node_path15.default.join(root, group.dir))) return { skip: NO_TEST_SCRIPT };
  return { command: `${packageManager(root)} test` };
}
function step(argv, meaning = argv) {
  return { argv, label: meaning.map((p) => import_node_path15.default.isAbsolute(p) ? import_node_path15.default.basename(p) : p).join(" ") };
}
function readPackage(dir) {
  try {
    return JSON.parse((0, import_node_fs15.readFileSync)(import_node_path15.default.join(dir, "package.json"), "utf8"));
  } catch {
    return {};
  }
}
function resolvesFrom(dir, request) {
  try {
    (0, import_node_module.createRequire)(import_node_path15.default.join(dir, "package.json")).resolve(request);
    return true;
  } catch {
    return false;
  }
}
function nodePlan(groupDir2, pm) {
  const pkg = readPackage(groupDir2);
  const scripts = pkg.scripts ?? {};
  if (scripts.coverage) return { steps: [step([pm, "run", "coverage"])] };
  const usesVitest = Boolean(pkg.dependencies?.vitest ?? pkg.devDependencies?.vitest) || /\bvitest\b/.test(scripts.test ?? "");
  if (usesVitest) {
    if (!resolvesFrom(groupDir2, "@vitest/coverage-v8/package.json")) {
      return {
        skip: "vitest without @vitest/coverage-v8 resolvable from this package; install it to score coverage"
      };
    }
    return {
      steps: [
        step([
          pm,
          "exec",
          "vitest",
          "run",
          "--coverage",
          "--coverage.reporter=lcov",
          "--coverage.reportsDirectory=target/coverage/typescript"
        ])
      ]
    };
  }
  if (!scripts.test) return { skip: NO_TEST_SCRIPT };
  return {
    steps: [
      step([
        "npx",
        "--yes",
        "c8",
        "--reporter=lcov",
        "--reports-dir",
        "target/coverage/typescript",
        // c8's default extension list has no .mts or .cts, and the flag replaces it.
        ...[...NODE_EXT].flatMap((ext) => ["--extension", ext]),
        pm,
        "test"
      ])
    ]
  };
}
function pythonInterpreter(groupDir2) {
  for (const venv of [".venv", "venv"]) {
    const py = import_node_path15.default.join(groupDir2, venv, "bin", "python");
    if ((0, import_node_fs15.existsSync)(py)) return py;
  }
  return resolveOnPath("python3", process.env);
}
var OFF_GROUP_DIR = "import os, sys; here = os.path.realpath(os.getcwd()); sys.path = [p for p in sys.path if os.path.realpath(p or '.') != here]";
var RUN_MODULE = `import sys; kept = sys.path; ${OFF_GROUP_DIR}; import importlib, runpy; module = sys.argv[1]; importlib.import_module(module); sys.path = kept; sys.argv = sys.argv[1:]; runpy.run_module(module, run_name='__main__', alter_sys=True)`;
function pythonModule(python, module2, args) {
  return step([python, "-c", RUN_MODULE, module2, ...args], [python, "-m", module2, ...args]);
}
function canImport(python, module2, cwd) {
  const res = (0, import_node_child_process7.spawnSync)(python, ["-c", `${OFF_GROUP_DIR}; import ${module2}`], { cwd });
  throwIfInterrupted(res);
  return res.status === 0;
}
var PYTHON_REPORT_DIR = "target/coverage/python";
var PYTEST_PLUGINS_OFF = [
  ["pytest_cov", ["--no-cov"]],
  ["xdist", ["-n", "0"]]
];
function pytestRunner(py, groupDir2) {
  return [
    "pytest",
    ...PYTEST_PLUGINS_OFF.filter(([plugin]) => canImport(py, plugin, groupDir2)).flatMap(
      ([plugin, off]) => ["-p", plugin, ...off]
    )
  ];
}
function pythonPlan(groupDir2) {
  const py = pythonInterpreter(groupDir2);
  if (py === null) return { skip: "no python3 on PATH" };
  if (!canImport(py, "coverage", groupDir2)) {
    return { skip: `coverage is not installed in ${py}; install coverage there to score coverage` };
  }
  const runner = canImport(py, "pytest", groupDir2) ? pytestRunner(py, groupDir2) : ["unittest", "discover"];
  const data = `--data-file=${PYTHON_REPORT_DIR}/.coverage`;
  return {
    steps: [
      pythonModule(py, "coverage", ["run", data, "-m", ...runner]),
      pythonModule(py, "coverage", ["lcov", data, "-o", `${PYTHON_REPORT_DIR}/lcov.info`])
    ]
  };
}
function coveragePlan(root, group, override) {
  const dir = import_node_path15.default.join(root, group.dir);
  const own = override !== null ? { steps: [{ argv: ["sh", "-c", override], label: override }] } : group.kind === "node" ? nodePlan(dir, packageManager(root)) : group.kind === "python" ? pythonPlan(dir) : { skip: "metrics runs coverage for JavaScript/TypeScript and Python only" };
  return "skip" in own ? own : { steps: own.steps, label: own.steps.map((s) => s.label).join(" && ") };
}
function findLcov(dir) {
  if (!(0, import_node_fs15.existsSync)(dir)) return [];
  return (0, import_node_fs15.readdirSync)(dir, { recursive: true, encoding: "utf8" }).filter((f) => import_node_path15.default.basename(f) === "lcov.info").map((f) => import_node_path15.default.join(dir, f));
}
function lcovReports(groupDir2) {
  return [
    ...findLcov(import_node_path15.default.join(groupDir2, "target", "coverage")),
    ...findLcov(import_node_path15.default.join(groupDir2, "coverage"))
  ];
}
function hasLcovReport(groupDir2) {
  return lcovReports(groupDir2).length > 0;
}
function withOwnLcov(root, group, covered, fn) {
  if (group.dir === "") return fn();
  const aside = import_node_path15.default.join(root, ".metrics", "lcov-aside");
  const moved = [];
  try {
    for (const report of lcovReports(root)) {
      const to = import_node_path15.default.join(aside, String(moved.length));
      (0, import_node_fs15.mkdirSync)(aside, { recursive: true });
      (0, import_node_fs15.renameSync)(report, to);
      moved.push([report, to]);
    }
    if (covered) liftLcov(root, group);
    return fn();
  } finally {
    (0, import_node_fs15.rmSync)(import_node_path15.default.join(root, LIFTED), { recursive: true, force: true });
    for (const [report, to] of moved) {
      (0, import_node_fs15.mkdirSync)(import_node_path15.default.dirname(report), { recursive: true });
      (0, import_node_fs15.renameSync)(to, report);
    }
    (0, import_node_fs15.rmSync)(aside, { recursive: true, force: true });
  }
}
var LIFTED = import_node_path15.default.join("target", "coverage", "harry-metrics");
function liftLcov(root, group) {
  const groupDir2 = import_node_path15.default.join(root, group.dir);
  const text = lcovReports(groupDir2).map(
    (f) => (0, import_node_fs15.readFileSync)(f, "utf8").replace(
      /^SF:(.*)$/gm,
      (_, sf) => `SF:${import_node_path15.default.resolve(groupDir2, sf)}`
    )
  ).join("\n");
  const to = import_node_path15.default.join(root, LIFTED, group.dir, "lcov.info");
  (0, import_node_fs15.mkdirSync)(import_node_path15.default.dirname(to), { recursive: true });
  (0, import_node_fs15.writeFileSync)(to, text);
}
function runCoverage(groupDir2, plan) {
  for (const { argv, label } of plan.steps) {
    const [bin, ...args] = argv;
    const resolved = import_node_path15.default.isAbsolute(bin) ? bin : resolveOnPath(bin, process.env);
    if (resolved === null) return `${bin} is not on PATH`;
    const res = (0, import_node_child_process7.spawnSync)(resolved, args, { cwd: groupDir2, stdio: "ignore", env: noInstallEnv() });
    throwIfInterrupted(res);
    if (res.status !== 0)
      return `coverage command \`${label}\` exited ${res.status ?? "by signal"}`;
  }
  if (!hasLcovReport(groupDir2)) return `coverage command \`${plan.label}\` produced no lcov.info`;
  return null;
}

// src/lib/metrics/guard.ts
var import_node_crypto2 = require("node:crypto");
var import_node_fs16 = require("node:fs");
var import_node_path16 = __toESM(require("node:path"), 1);
var METRICS_DIRS = [
  ".metrics",
  "target/coverage",
  "target/mutation-workers",
  "target/mutator-backup"
];
var ARTIFACTS = [...METRICS_DIRS, ".coverage", "coverage"];
var STASH_NAME = "harry-metrics-stash";
function statusEntries(root) {
  const tokens = gitChecked(root, ["status", "--porcelain", "-z", "-uall"]).stdout.split("\0");
  const entries = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === "") continue;
    const xy = token.slice(0, 2);
    const file = token.slice(3);
    if (/[RC]/.test(xy)) {
      entries.push({ line: `${xy} ${tokens[i + 1]} -> ${file}`, path: file });
      i++;
    } else {
      entries.push({ line: token, path: file });
    }
  }
  return entries;
}
function present(p) {
  try {
    (0, import_node_fs16.lstatSync)(p);
    return true;
  } catch {
    return false;
  }
}
function fingerprint(file) {
  try {
    const st = (0, import_node_fs16.lstatSync)(file);
    if (st.isSymbolicLink()) return `link:${(0, import_node_fs16.readlinkSync)(file)}`;
    if (!st.isFile()) return `other:${st.mode}`;
    return `file:${(0, import_node_crypto2.createHash)("sha256").update((0, import_node_fs16.readFileSync)(file)).digest("hex")}`;
  } catch {
    return "absent";
  }
}
function readManifest(stash) {
  try {
    return (0, import_node_fs16.readFileSync)(import_node_path16.default.join(stash, "manifest"), "utf8").split("\n").filter(Boolean).map((l) => l.replace("	", " \u2192 "));
  } catch {
    return [];
  }
}
function claimStash(stash) {
  try {
    (0, import_node_fs16.mkdirSync)(stash);
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
    const held = readManifest(stash);
    const entries = (0, import_node_fs16.readdirSync)(stash).filter((e) => e !== "manifest");
    throw new Error(
      [
        `${stash} exists: another metrics run is in progress, or an earlier one stopped before restoring.`,
        held.length > 0 ? `It holds (entry \u2192 original path):
${held.map((h) => `  ${h}`).join("\n")}` : `It holds: ${entries.length > 0 ? entries.join(", ") : "nothing"}`,
        "Once no run is in progress, move each entry back to its path and remove the dir."
      ].join("\n")
    );
  }
}
function withArtifactGuard(root, dirs, fn) {
  const gitDir = gitChecked(root, ["rev-parse", "--absolute-git-dir"]).stdout.trim();
  const stash = import_node_path16.default.join(gitDir, STASH_NAME);
  claimStash(stash);
  const releaseSignals = holdStopSignals();
  const unrestored = [];
  try {
    return guarded(root, dirs, stash, unrestored, fn);
  } finally {
    if (unrestored.length === 0) (0, import_node_fs16.rmSync)(stash, { recursive: true, force: true });
    releaseSignals();
  }
}
function guarded(root, dirs, stash, unrestored, fn) {
  const before = statusEntries(root);
  const sums = new Map(before.map((e) => [e.path, fingerprint(import_node_path16.default.join(root, e.path))]));
  const unique = [...new Set(dirs.map((d) => import_node_path16.default.resolve(root, d)))];
  const existed = new Set(
    unique.flatMap((d) => ARTIFACTS.map((rel) => import_node_path16.default.join(d, rel))).filter(present)
  );
  const hadTarget = new Map(unique.map((d) => [d, present(import_node_path16.default.join(d, "target"))]));
  const moved = [];
  const notRemoved = [];
  const remove = (p) => {
    try {
      (0, import_node_fs16.rmSync)(p, { recursive: true, force: true });
    } catch (err) {
      notRemoved.push(`${p} (could not remove: ${err.message})`);
    }
  };
  let outcome;
  try {
    for (const p of existed) {
      const aside = import_node_path16.default.join(stash, String(moved.length));
      (0, import_node_fs16.appendFileSync)(import_node_path16.default.join(stash, "manifest"), `${moved.length}	${p}
`);
      (0, import_node_fs16.renameSync)(p, aside);
      moved.push([p, aside]);
    }
    for (const dir of unique) {
      for (const rel of METRICS_DIRS.filter((d) => d !== "target/mutator-backup")) {
        (0, import_node_fs16.mkdirSync)(import_node_path16.default.join(dir, rel), { recursive: true });
        (0, import_node_fs16.writeFileSync)(import_node_path16.default.join(dir, rel, ".gitignore"), "*\n");
      }
    }
    outcome = { ok: true, value: fn() };
  } catch (error) {
    outcome = { ok: false, error };
  } finally {
    const restoring = new Set(moved.map(([p]) => p));
    for (const dir of unique) {
      for (const rel of ARTIFACTS) {
        const p = import_node_path16.default.join(dir, rel);
        if (!existed.has(p) || restoring.has(p)) remove(p);
      }
      if (!hadTarget.get(dir)) remove(import_node_path16.default.join(dir, "target"));
    }
    for (const [p, aside] of moved) {
      try {
        (0, import_node_fs16.mkdirSync)(import_node_path16.default.dirname(p), { recursive: true });
        (0, import_node_fs16.renameSync)(aside, p);
      } catch (err) {
        unrestored.push(`${p} (left at ${aside}: ${err.message})`);
      }
    }
  }
  const after = statusEntries(root);
  const beforeLines = new Set(before.map((e) => e.line));
  const afterLines = new Set(after.map((e) => e.line));
  const changedInPlace = before.filter((e) => afterLines.has(e.line)).filter((e) => fingerprint(import_node_path16.default.join(root, e.path)) !== sums.get(e.path)).map((e) => `${e.line} (content changed during the run)`);
  const leftovers = [
    ...after.filter((e) => !beforeLines.has(e.line)).map((e) => e.line),
    ...before.filter((e) => !afterLines.has(e.line)).map((e) => e.line),
    ...changedInPlace,
    ...notRemoved
  ];
  if (!outcome.ok) {
    const error = outcome.error instanceof Error ? outcome.error : new Error(String(outcome.error));
    if (leftovers.length > 0) error.message += `
left in the checkout:
${leftovers.join("\n")}`;
    if (unrestored.length > 0) error.message += `
not restored:
${unrestored.join("\n")}`;
    throw error;
  }
  return { result: outcome.value, leftovers, unrestored };
}

// src/lib/metrics/mutator.ts
var import_node_fs17 = require("node:fs");
var import_node_os8 = __toESM(require("node:os"), 1);
var import_node_path17 = __toESM(require("node:path"), 1);
function lineAt(dir, file, byte) {
  const buf = (0, import_node_fs17.readFileSync)(import_node_path17.default.join(dir, file));
  let line = 1;
  for (let i = 0; i < byte && i < buf.length; i++) if (buf[i] === 10) line++;
  return line;
}
function snapshots(dir) {
  const root = import_node_path17.default.join(dir, ".metrics", "mutate");
  if (!(0, import_node_fs17.existsSync)(root)) return [];
  return (0, import_node_fs17.readdirSync)(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".edn")).map((f) => import_node_path17.default.join(root, f));
}
var SCAN_HEADER = /^Scan: (\d+) mutation sites in (.+)$/;
var SCAN_SITE = /^[* ] (.+?):(\d+) /;
function parseScan(stdout, files, tail) {
  const sites = [];
  const headers = /* @__PURE__ */ new Map();
  let current = null;
  const close = () => {
    if (current && current.listed !== current.expected) {
      throw new Error(
        `mutator --scan lists ${current.listed} sites in ${current.file} but counts ${current.expected}`
      );
    }
  };
  for (const line of stdout.split("\n")) {
    const header = SCAN_HEADER.exec(line);
    if (header) {
      close();
      current = { file: header[2], expected: Number(header[1]), listed: 0 };
      headers.set(header[2], (headers.get(header[2]) ?? 0) + 1);
      continue;
    }
    const site = SCAN_SITE.exec(line);
    if (!site || current === null || site[1] !== current.file) continue;
    current.listed++;
    sites.push({ file: site[1], line: Number(site[2]) });
  }
  close();
  const missing = files.filter((f) => !headers.has(f));
  const repeated = files.filter((f) => (headers.get(f) ?? 0) > 1);
  if (missing.length > 0 || repeated.length > 0) {
    const why = [
      missing.length > 0 ? `printed no header for ${missing.join(", ")}` : "",
      repeated.length > 0 ? `printed more than one header for ${repeated.join(", ")}` : ""
    ].filter(Boolean);
    throw new Error(`mutator --scan ${why.join(" and ")}
${tail}`);
  }
  return sites;
}
function scanSites(tool, place, handed, lines2) {
  const files = handed.map((f) => repoPath(place, f)).filter((f) => !(0, import_node_fs17.lstatSync)(import_node_path17.default.join(place.root, f)).isSymbolicLink());
  if (files.length === 0 || lines2.length === 0) return [];
  const run = runTool(tool, [
    "--root",
    place.root,
    "--scan",
    "--no-coverage",
    "--lines",
    lines2.join(","),
    ...files
  ]);
  if (run.status !== 0) throw new Error(`mutator --scan exited ${run.status}
${failureTail(run)}`);
  return parseScan(run.stdout, files, failureTail(run)).map((s) => ({
    ...s,
    file: groupPath(place, s.file)
  }));
}
function runMutator(tool, place, files, coverage, opts) {
  const args = ["--root", place.root, coverage ? "--use-existing-coverage" : "--no-coverage"];
  if (opts.testCommand !== null) args.push("--test-command", opts.testCommand);
  if (opts.lines !== null) args.push("--lines", opts.lines.join(","));
  if (opts.maxWorkers !== null) args.push("--max-workers", String(opts.maxWorkers));
  const repoFiles = files.map((f) => repoPath(place, f));
  const run = runTool(tool, [...args, ...repoFiles]);
  if (run.status === 2) throw new Error(`baseline tests fail
${failureTail(run)}`);
  if (run.status !== 0 && run.status !== 3) {
    throw new Error(`mutator exited ${run.status}
${failureTail(run)}`);
  }
  const wanted = new Set(repoFiles);
  const outcomes = [];
  for (const snap of snapshots(place.root)) {
    const data = parseEdn((0, import_node_fs17.readFileSync)(snap, "utf8"));
    for (const [id, outcome] of Object.entries(data.outcomes ?? {})) {
      const [file, , form, start, , original, mutant] = JSON.parse(id);
      if (!wanted.has(file)) continue;
      outcomes.push({
        file: groupPath(place, file),
        line: lineAt(place.root, file, start),
        original,
        mutant,
        form,
        survived: outcome === "survived"
      });
    }
  }
  return outcomes.sort((a, b) => byPath(a.file, b.file) || a.line - b.line);
}
function renderSurvivor(s, where) {
  const fn = s.form.replace(/^defn-?\//, "");
  const mutation = s.mutant === "" ? `delete \`${s.original}\`` : `\`${s.original}\` \u2192 \`${s.mutant}\``;
  return `- ${where} ${mutation} in ${fn}`;
}
function scanChanged(tool, place, changedByFile) {
  const files = [...changedByFile].filter(([, lines3]) => lines3.size > 0).map(([f]) => f);
  const on = (file) => changedByFile.get(file) ?? /* @__PURE__ */ new Set();
  const lines2 = [...new Set(files.flatMap((f) => [...on(f)]))].sort((a, b) => a - b);
  return scanSites(tool, place, files, lines2).filter((s) => on(s.file).has(s.line));
}
function sitesByFile(sites) {
  const out = /* @__PURE__ */ new Map();
  for (const site of sites) {
    const own = out.get(site.file);
    if (own === void 0) out.set(site.file, [site]);
    else own.push(site);
  }
  return out;
}
function runSelected(tool, place, selected, coverage, testCommandOf2, maxWorkers) {
  return [...sitesByFile(selected)].map(([file, sites]) => {
    const lines2 = [...new Set(sites.map((s) => s.line))].sort((a, b) => a - b);
    const testCommand = testCommandOf2(file);
    const ran = { file, sites: sites.length };
    try {
      const opts = { testCommand, lines: lines2, maxWorkers };
      return { ...ran, outcomes: runMutator(tool, place, [file], coverage, opts) };
    } catch (err) {
      rethrowInterrupt(err);
      return { ...ran, failed: err.message.trim() };
    }
  });
}
function fileCost(sites, maxWorkers, cores) {
  const workers = Math.max(1, Math.min(sites, cores, maxWorkers ?? cores));
  return { workers, rounds: Math.ceil(sites / workers) };
}
function mutatorCores() {
  return import_node_os8.default.cpus().length;
}
function runCost(selected, maxWorkers, cores) {
  const files = /* @__PURE__ */ new Map();
  let rounds = 0;
  for (const [file, sites] of sitesByFile(selected)) {
    const cost = fileCost(sites.length, maxWorkers, cores);
    files.set(file, cost);
    rounds += cost.rounds;
  }
  return { files, rounds };
}

// src/lib/metrics/overlay.ts
var import_node_path19 = __toESM(require("node:path"), 1);

// src/lib/plugin-root.ts
var import_node_path18 = require("node:path");
function pluginRoot() {
  return (0, import_node_path18.dirname)((0, import_node_path18.dirname)((0, import_node_path18.resolve)(process.argv[1])));
}

// src/lib/metrics/overlay.ts
var OVERLAY_CHECK_RUNS = 3;
var OVERLAY_VERDICTS = { baseline: ["pass", "fail"], canary: ["pass", "fail"] };
function checkFile(tool, place, file, testCommand, perTest) {
  const { run, answer } = runOverlay(tool, [
    place.root,
    repoPath(place, file),
    testCommand ?? "",
    place.dir,
    perTest ? "map" : ""
  ]);
  const check = parseAnswer(answer, file);
  if (check === null) {
    throw new Error(
      `overlay check of ${file} exited ${run.status} with no verdict
${failureTail(run)}`
    );
  }
  return check;
}
function defaultTestCommand(tool, place, file) {
  const { run, answer } = runOverlay(tool, [
    "default",
    place.root,
    repoPath(place, file),
    place.dir
  ]);
  const command = answer?.command;
  if (typeof command !== "string") {
    throw new Error(
      `the default test command of ${file} exited ${run.status} with none
${failureTail(run)}`
    );
  }
  return command;
}
function runOverlay(tool, args) {
  const script = import_node_path19.default.join(pluginRoot(), "src", "lib", "metrics", "overlay-check.py");
  const run = runToolPython(tool, [script, ...args]);
  if (run.status !== 0) return { run, answer: null };
  try {
    return { run, answer: JSON.parse(run.stdout.trim().split("\n").at(-1) ?? "") };
  } catch {
    return { run, answer: null };
  }
}
function parseAnswer(answer, file) {
  const v = answer;
  if (v === null || typeof v !== "object" || !OVERLAY_VERDICTS.baseline.some((b) => b === v.baseline) || !OVERLAY_VERDICTS.canary.some((c) => c === v.canary) || typeof v.tail !== "string") {
    return null;
  }
  if (v.baseline === "fail") return { rejected: { file, kind: "baseline", tail: v.tail } };
  if (v.canary === "pass") return { rejected: { file, kind: "unseen", tail: "" } };
  const passed = parseTests(v.tests);
  return passed === null ? null : { passed };
}
function parseTests(value) {
  const t = value;
  const note = typeof t?.note === "string" ? t.note : null;
  if (typeof t?.why === "string") return { kind: "whole", why: t.why, note };
  if (typeof t?.command === "string" && Array.isArray(t.files)) {
    return { kind: "covering", command: t.command, files: t.files.length, note };
  }
  return null;
}

// src/lib/metrics/select.ts
function inGroup(group, body) {
  try {
    return body();
  } catch (err) {
    rethrowInterrupt(err);
    if (group.dir === "") throw err;
    throw new Error(`${group.dir}: ${err.message}`);
  }
}
function selectSites(tool, root, groups, changed, maxMutants, refuse, check) {
  const entries = groups.flatMap((group) => {
    const own = new Map(
      group.files.map((f) => [f, changed.get(repoPath(group, f)) ?? /* @__PURE__ */ new Set()])
    );
    const sites = inGroup(group, () => scanChanged(tool, { root, dir: group.dir }, own));
    return sites.map((site) => ({ group, at: repoPath(group, site.file), site }));
  });
  entries.sort((a, b) => byPath(a.at, b.at) || a.site.line - b.site.line);
  const named = (group, file) => inGroup(group, () => check(group, file));
  return walkSites(groups, entries, maxMutants, refuse, named);
}
function walkSites(groups, entries, maxMutants, refuse, check) {
  const out = new Map(
    groups.map((g) => [
      g,
      {
        sites: [],
        selected: [],
        unmeasured: [],
        notSelected: [],
        notMeasured: [],
        passed: /* @__PURE__ */ new Map()
      }
    ])
  );
  const rejected = /* @__PURE__ */ new Map();
  let lastAt = null;
  let lastLine = 0;
  let taken = 0;
  for (const e of entries) {
    const walk = out.get(e.group);
    walk.sites.push(e.site);
    if (!rejected.has(e.at)) {
      const refused = refuse(e.group, e.site.file);
      if (refused !== null) {
        rejected.set(e.at, true);
        walk.notMeasured.push(refused);
      }
    }
    if (rejected.get(e.at)) {
      walk.unmeasured.push(e.site);
      continue;
    }
    const onLastLine = lastAt === e.at && lastLine === e.site.line;
    if (maxMutants !== null && taken >= maxMutants && !onLastLine) {
      walk.notSelected.push(e.site);
      continue;
    }
    if (!rejected.has(e.at)) {
      const verdict = check(e.group, e.site.file);
      rejected.set(e.at, "rejected" in verdict);
      if ("rejected" in verdict) {
        walk.notMeasured.push(verdict.rejected);
        walk.unmeasured.push(e.site);
        continue;
      }
      walk.passed.set(e.site.file, verdict.passed);
    }
    walk.selected.push(e.site);
    taken++;
    lastAt = e.at;
    lastLine = e.site.line;
  }
  return out;
}

// src/commands/metrics.ts
var FACTS_LISTS = {
  groupFailed: "failed:",
  filesFailed: "Failed:",
  notMeasured: "Not measured:"
};
var TOOLS_LABEL = "Tools:";
var TOOL_STATES = {
  missing: "not installed",
  skipped: "skipped",
  failed: "failed",
  ran: "ran"
};
var TOOL_COUNTS = {
  dryer: [],
  crapper: ["groups failed", "coverage failed", "no coverage"],
  mutator: ["coverage failed", "no coverage", "files failed", "files not measured"]
};
function outcomeText(name, outcome) {
  const state = `${name} ${TOOL_STATES[outcome.state]}`;
  if (outcome.state !== "ran") return state;
  const counts = outcome.counts;
  const named = TOOL_COUNTS[name].filter((what) => counts[what] > 0);
  return named.length > 0 ? `${state} (${named.map((what) => `${what}: ${counts[what]}`).join(", ")})` : state;
}
function failed(err, tool) {
  return `${FACTS_LISTS.groupFailed} ${err.message.trim()} (tool commit ${tool.commit})`;
}
function attempt(tool, body, onFailure) {
  try {
    return body();
  } catch (err) {
    rethrowInterrupt(err);
    return onFailure(failed(err, tool));
  }
}
function attemptText(tool, body) {
  if (isMissing(tool)) return tool.missing;
  return attempt(
    tool,
    () => body(tool),
    (text) => text
  );
}
function attemptReport(tool, body) {
  if (isMissing(tool)) return { outcome: { state: "missing" }, text: tool.missing };
  return attempt(
    tool,
    () => body(tool),
    (text) => ({ outcome: { state: "failed" }, text })
  );
}
function section(name, tool, text) {
  const commit = isMissing(tool) ? "" : ` (${tool.commit.slice(0, 7)})`;
  return `## ${name}${commit}

${text}
`;
}
function measureCoverage(root, group, override) {
  const plan = coveragePlan(root, group, override);
  if ("skip" in plan) return { kind: "none", reason: plan.skip };
  const gap = runCoverage(import_node_path20.default.join(root, group.dir), plan);
  return gap === null ? { kind: "ready", command: plan.label } : { kind: "failed", command: plan.label, reason: gap };
}
function coverageCounts(coverages) {
  const of = (kind) => coverages.filter((c) => c.kind === kind).length;
  return { "coverage failed": of("failed"), "no coverage": of("none") };
}
var COVERAGE_HEADING = {
  crapper: { ready: (command) => `coverage: ${command}`, without: "complexity only" },
  mutator: { ready: () => "uncovered lines skipped", without: "no line skipped" }
};
function coverageHeading(name, coverage) {
  const { ready, without } = COVERAGE_HEADING[name];
  return coverage.kind === "ready" ? ready(coverage.command) : `${without}: ${coverage.reason}`;
}
function groupLabel(group) {
  return group.dir === "" ? "(repo root)" : group.dir;
}
function onlyName(dir) {
  return dir === "" ? "." : dir;
}
function beforeRun(tool, root, base, groups) {
  return withSnapshot(root, base, (snap) => {
    const complexity = (group) => {
      const dir = import_node_path20.default.join(snap, group.dir);
      const files = group.files.filter((f) => (0, import_node_fs18.existsSync)(import_node_path20.default.join(dir, f)));
      return beforeComplexity(scoreFiles(tool, dir, files, null));
    };
    return new Map(groups.map((g) => [g, complexity(g)]));
  });
}
function namesakes(root, group) {
  const under = repoPath(group, "");
  const own = new Set(group.files);
  const names = new Set(group.files.map((f) => import_node_path20.default.posix.basename(f)));
  return trackedFiles(root).filter((f) => f.startsWith(under) && names.has(import_node_path20.default.posix.basename(f))).map((f) => f.slice(under.length)).filter((f) => !own.has(f));
}
function scoreGroup(tool, root, group, coverage) {
  const others = coverage.kind === "ready" ? namesakes(root, group) : null;
  return scoreFiles(tool, import_node_path20.default.join(root, group.dir), group.files, others);
}
function placeIn(group) {
  return (e) => `${repoPath(group, e.file)}:${e.start}`;
}
function crapperGroup(tool, root, base, group, before, coverage) {
  const hits = judge(
    scoreGroup(tool, root, group, coverage),
    before,
    (file) => changedRanges(root, base, repoPath(group, file))
  );
  const lines2 = hits.map((h) => renderJudged(h, placeIn(group)));
  return lines2.length > 0 ? lines2.join("\n") : "No new or touched function crosses the bar.";
}
function groupSection(name, group, coverage, text) {
  return `### ${groupLabel(group)} \u2014 ${coverageHeading(name, coverage)}

${text}`;
}
function eachGroup(name, groups, tool, coverageOf, body) {
  const reported = [];
  const parts = groups.map((group) => {
    const coverage = coverageOf(group);
    const text = attempt(
      tool,
      () => {
        const own = body(group, coverage);
        reported.push(group);
        return own;
      },
      (failure) => failure
    );
    return groupSection(name, group, coverage, text);
  });
  return { text: parts.join("\n\n"), reported };
}
function checkoutPhase(root, groups, tools, coverageCommand, body) {
  const guarded2 = withArtifactGuard(root, ["", ...groups.map((g) => g.dir)], () => {
    const needsCoverage = !isMissing(tools.crapper) || !isMissing(tools.mutator);
    const coverage = new Map(
      needsCoverage ? groups.map((g) => [g, measureCoverage(root, g, coverageCommand)]) : []
    );
    return body((group) => coverage.get(group));
  });
  return {
    result: guarded2.result,
    problems: [
      ...guarded2.leftovers.map((l) => `left in the checkout: ${l}`),
      ...guarded2.unrestored.map((u) => `not restored: ${u}`)
    ]
  };
}
var exitLine = (code) => `Exit: ${code}`;
function writeFacts(file, header, sections, problems) {
  const facts = ["# Metrics facts", "", header, "", ...sections];
  const code = problems.length > 0 ? 1 : 0;
  if (code === 1) {
    facts.push("## Checkout", "", ...problems.map((p) => `- ${p}`), "");
    console.error(`metrics changed the checkout:
${problems.join("\n")}`);
    process.exitCode = code;
  }
  facts.push(exitLine(code), "");
  (0, import_node_fs18.mkdirSync)(import_node_path20.default.dirname(file), { recursive: true });
  (0, import_node_fs18.writeFileSync)(file, facts.join("\n"));
}
function loadTools() {
  return Object.fromEntries(TOOL_NAMES.map((n) => [n, findTool(n)]));
}
function headOf(root) {
  return gitChecked(root, ["rev-parse", "HEAD"]).stdout.trim();
}
function survivorLines(group, outcomes) {
  if (outcomes.length === 0) return "No mutant ran.";
  const survivors = outcomes.filter((o) => o.survived);
  if (survivors.length === 0) return "No mutant survived.";
  return survivors.map((s) => renderSurvivor(s, `${repoPath(group, s.file)}:${s.line}`)).join("\n");
}
function auditMutator(root, groups, tool, coverageOf) {
  return eachGroup("mutator", groups, tool, coverageOf, (group, coverage) => {
    const command = testCommandOf(tool, root, group, testPlan(root, group, null));
    if ("skip" in command) return untestedText(command.skip);
    const ready = coverage.kind === "ready";
    const outcomes = withOwnLcov(
      root,
      group,
      ready,
      () => runMutator(tool, { root, dir: group.dir }, group.files, ready, {
        testCommand: command.run,
        lines: null,
        maxWorkers: null
      })
    );
    return survivorLines(group, outcomes);
  }).text;
}
function auditCrapper(root, groups, tool, coverageOf) {
  return eachGroup(
    "crapper",
    groups,
    tool,
    coverageOf,
    (group, coverage) => renderOverBar(scoreGroup(tool, root, group, coverage), placeIn(group))
  ).text;
}
function changedLinesOf(root, base, groups) {
  const lines2 = /* @__PURE__ */ new Map();
  for (const group of groups) {
    for (const file of group.files) {
      const rel = repoPath(group, file);
      lines2.set(rel, addedLines(root, base, rel));
    }
  }
  return lines2;
}
function notSelectedLines(group, notSelected) {
  const counts = /* @__PURE__ */ new Map();
  for (const site of notSelected) {
    const at = `${repoPath(group, site.file)}:${site.line}`;
    counts.set(at, (counts.get(at) ?? 0) + 1);
  }
  return [...counts].map(([at, n]) => `- ${at}${n > 1 ? ` (${n} sites)` : ""}`);
}
var NOT_MEASURED = {
  baseline: "not measured: tests fail in mutator's worker without a mutant",
  unseen: "not measured: no test sees this file in mutator's worker"
};
function untestedText(why) {
  return `not measured: ${why}`;
}
function fileLines(group, file, text) {
  const [first, ...rest] = text.split("\n");
  return [`- ${repoPath(group, file)}: ${first}`, ...rest.map((l) => `    ${l}`)];
}
function notMeasuredText(n) {
  if (n.kind === "untested") return untestedText(n.why);
  return n.tail === "" ? NOT_MEASURED[n.kind] : `${NOT_MEASURED[n.kind]}
${n.tail}`;
}
function testPlans(root, groups, override) {
  const plans = new Map(groups.map((g) => [g, testPlan(root, g, override)]));
  return (group) => plans.get(group);
}
function refuseUntested(planOf) {
  return (group, file) => {
    const plan = planOf(group);
    return "skip" in plan ? { file, kind: "untested", why: plan.skip } : null;
  };
}
function testCommandText(command) {
  if ("skip" in command) return "none";
  return command.shown === null ? "mutator's default for the language" : `\`${command.shown}\``;
}
function mutantTestsText(t) {
  const map = t.note === null ? "" : ` (the canary's list: ${t.note})`;
  return t.kind === "covering" ? `${count(t.files, "covering test file")}${map}, then the whole suite to confirm a survivor` : `the whole suite${map}: ${t.why}`;
}
function noPerTestMap(group, coverageCommand) {
  if (coverageCommand !== null) return "--coverage-command is given";
  return group.kind !== "node" ? "not a Node group" : null;
}
function testCommandOf(tool, root, group, plan) {
  if ("skip" in plan) return plan;
  let shown = plan.command;
  if (shown === null && group.dir !== "") {
    try {
      shown = defaultTestCommand(tool, { root, dir: group.dir }, group.files[0]);
    } catch (err) {
      rethrowInterrupt(err);
      return { skip: err instanceof Error ? err.message : String(err) };
    }
  }
  return { shown, run: shown === null ? null : groupTestCommand(group, shown) };
}
function unitMutator(root, groups, changed, opts, tool, coverageOf) {
  const planOf = testPlans(root, groups, opts.testCommand);
  const commands = /* @__PURE__ */ new Map();
  const commandOf = (group) => {
    const known = commands.get(group);
    if (known !== void 0) return known;
    const command = testCommandOf(tool, root, group, planOf(group));
    commands.set(group, command);
    return command;
  };
  const runOf = (group) => {
    const command = commandOf(group);
    return "skip" in command ? null : command.run;
  };
  let filesFailed = 0;
  let filesNotMeasured = 0;
  const selection = selectSites(
    tool,
    root,
    groups,
    changed,
    opts.maxMutants,
    refuseUntested(commandOf),
    (group, file) => checkFile(
      tool,
      { root, dir: group.dir },
      file,
      runOf(group),
      noPerTestMap(group, opts.coverageCommand) === null
    )
  );
  const parts = groups.map((group) => {
    const coverage = coverageOf(group);
    const sel = selection.get(group);
    const testCommand = runOf(group);
    const ready = coverage.kind === "ready";
    const runs = withOwnLcov(
      root,
      group,
      ready,
      () => runSelected(
        tool,
        { root, dir: group.dir },
        sel.selected,
        ready,
        (file) => {
          const t = sel.passed.get(file);
          return t?.kind === "covering" ? t.command : testCommand;
        },
        opts.maxWorkers
      )
    );
    const outcomes = runs.flatMap((r) => "outcomes" in r ? r.outcomes : []);
    const failures = runs.filter((r) => "failed" in r);
    const failedSites = failures.reduce((n, r) => n + r.sites, 0);
    const uncovered = sel.selected.length - outcomes.length - failedSites;
    const ranTests = runs.flatMap((r) => {
      const t = sel.passed.get(r.file);
      return "outcomes" in r && r.outcomes.length > 0 && t !== void 0 ? fileLines(group, r.file, mutantTestsText(t)) : [];
    });
    const facts = [
      `Test command: ${testCommandText(commandOf(group))} \xB7 Coverage command: ${coverage.kind === "none" ? "none" : `\`${coverage.command}\``}`,
      `Sites on changed lines: ${sel.sites.length} \xB7 run: ${outcomes.length} \xB7 not run (uncovered): ${uncovered}${failedSites > 0 ? ` \xB7 failed: ${failedSites}` : ""} \xB7 not measured: ${sel.unmeasured.length} \xB7 not selected (--max-mutants): ${sel.notSelected.length}`,
      "",
      survivorLines(group, outcomes)
    ];
    if (ranTests.length > 0) {
      const off = noPerTestMap(group, opts.coverageCommand);
      facts.push("", "Tests per mutant:", ...ranTests);
      if (off !== null)
        facts.push(`No per-test coverage map: ${off}, so covering lists are the canary's.`);
    }
    if (failures.length > 0) {
      facts.push(
        "",
        FACTS_LISTS.filesFailed,
        ...failures.flatMap((f) => fileLines(group, f.file, f.failed))
      );
    }
    if (sel.notMeasured.length > 0) {
      facts.push(
        "",
        FACTS_LISTS.notMeasured,
        ...sel.notMeasured.flatMap((n) => fileLines(group, n.file, notMeasuredText(n)))
      );
    }
    if (sel.notSelected.length > 0) {
      facts.push("", "Not selected (--max-mutants):", ...notSelectedLines(group, sel.notSelected));
    }
    filesFailed += failures.length;
    filesNotMeasured += sel.notMeasured.length;
    return groupSection("mutator", group, coverage, facts.join("\n"));
  });
  return {
    outcome: {
      state: "ran",
      counts: {
        ...coverageCounts(groups.map(coverageOf)),
        "files failed": filesFailed,
        "files not measured": filesNotMeasured
      }
    },
    text: parts.join("\n\n")
  };
}
function unitCrapper(root, base, groups, tool, coverageOf) {
  const before = beforeRun(tool, root, base, groups);
  const { text, reported } = eachGroup(
    "crapper",
    groups,
    tool,
    coverageOf,
    (group, coverage) => crapperGroup(tool, root, base, group, before.get(group), coverage)
  );
  if (reported.length === 0) return { outcome: { state: "failed" }, text };
  return {
    outcome: {
      state: "ran",
      counts: {
        "groups failed": groups.length - reported.length,
        ...coverageCounts(reported.map(coverageOf))
      }
    },
    text
  };
}
function scopeGroups(groups, opts) {
  const names = (gs) => [...new Set(gs.map((g) => onlyName(g.dir)))];
  let scoped = groups;
  if (opts.only !== null) {
    const dir = import_node_path20.default.posix.normalize(opts.only).replace(/^\.\/|\/$/g, "");
    scoped = groups.filter((g) => g.dir === (dir === "." ? "" : dir));
    if (scoped.length === 0) {
      const known = names(groups);
      throw new Error(
        `--only ${opts.only} matches no group with changed source files${known.length > 0 ? ` (groups: ${known.join(", ")})` : ""}.`
      );
    }
  }
  const dirs = names(scoped);
  if ((opts.testCommand !== null || opts.coverageCommand !== null) && dirs.length > 1) {
    throw new Error(
      `--test-command and --coverage-command apply to one group directory, and ${dirs.length} are in scope: ${dirs.join(", ")}. Pick one with --only <dir>.`
    );
  }
  return scoped;
}
function unitScope(cwd, baseRef, opts) {
  const root = getRepoRoot(cwd);
  const base = gitChecked(root, ["merge-base", baseRef, "HEAD"]).stdout.trim();
  const changed = changedSourceFiles(root, base);
  const groups = scopeGroups(changed.length > 0 ? groupFiles(root, changed) : [], opts);
  return { root, base, changed, groups };
}
function count(n, noun) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}
function runPlan(cwd, baseRef, opts) {
  const { root, base, groups } = unitScope(cwd, baseRef, opts);
  const mutator = findTool("mutator");
  const cores = mutatorCores();
  let estimate;
  const lines2 = [
    `Mutation sites per group and file, before coverage (a run skips uncovered lines): on changed lines,${opts.maxMutants === null ? "" : " selected by the cap,"} and the workers and rounds they take; each handed file adds ${count(OVERLAY_CHECK_RUNS, "check run")} at most, mutator's worker checked before mutator runs, plus the per-test runs a group's line names:`
  ];
  if (isMissing(mutator)) {
    lines2.push(`- mutator ${mutator.missing}`);
    estimate = `none (mutator ${mutator.missing})`;
  } else if (groups.length === 0) {
    lines2.push("- none: no changed source files");
    estimate = "none (no changed source files)";
  } else {
    let coverageRuns = 0;
    let baselines = 0;
    let allRounds = 0;
    let checkRuns = 0;
    const changed = changedLinesOf(root, base, groups);
    const cap = opts.maxMutants;
    const planOf = testPlans(root, groups, opts.testCommand);
    const selection = selectSites(
      mutator,
      root,
      groups,
      changed,
      cap,
      refuseUntested(planOf),
      () => ({ passed: null })
    );
    const picked = (n, groupLine) => cap === null ? "" : ` ${n} selected${groupLine ? ` (--max-mutants ${cap})` : ""},`;
    for (const group of groups) {
      const sel = selection.get(group);
      const cost = runCost(sel.selected, opts.maxWorkers, cores);
      const none = { workers: 0, rounds: 0 };
      const files = [...new Set(sel.sites.map((s) => s.file))].map((file) => ({
        file,
        ...cost.files.get(file) ?? none
      }));
      if (!("skip" in coveragePlan(root, group, opts.coverageCommand))) coverageRuns++;
      baselines += cost.files.size;
      allRounds += cost.rounds;
      const groupChecks = sel.passed.size * OVERLAY_CHECK_RUNS;
      checkRuns += groupChecks;
      const plan = planOf(group);
      const untested = "skip" in plan ? `, ${untestedText(plan.skip)}` : "";
      const perTest = sel.passed.size > 0 && noPerTestMap(group, opts.coverageCommand) === null ? "; and per checked file, one run alone of each test file the check finds loading it, which Estimate: does not count" : "";
      lines2.push(
        `- ${onlyName(group.dir)} (${group.kind}): ${sel.sites.length} on changed lines,${picked(sel.selected.length, true)} ${count(cost.rounds, "round")}, ${count(groupChecks, "check run")}${untested}${perTest}`
      );
      for (const f of files) {
        const own = sel.sites.filter((s) => s.file === f.file).length;
        const chosen = sel.selected.filter((s) => s.file === f.file).length;
        lines2.push(
          `  - ${repoPath(group, f.file)}: ${own} on changed lines,${picked(chosen, false)} ${count(f.workers, "worker")}, ${count(f.rounds, "round")}, ${count(sel.passed.has(f.file) ? OVERLAY_CHECK_RUNS : 0, "check run")}`
        );
      }
    }
    const rejected = cap === null ? "a file it rejects runs none of its mutants" : `each file it rejects adds ${count(OVERLAY_CHECK_RUNS, "check run")} and moves its share of the cap to later files`;
    lines2.push(
      `The estimate assumes every checked file passes the overlay check; ${rejected}.`,
      "A round is one test-command run when a file's mutants run the whole suite. When its covering tests run first, a mutant they kill costs less, and a survivor and the file's baseline up to two."
    );
    estimate = `${count(coverageRuns, "coverage run")} + ${count(baselines, "baseline")} + ${count(allRounds + checkRuns, "test-command round")} (${allRounds} for mutants, ${checkRuns} for overlay checks)`;
  }
  const [one, five] = import_node_os9.default.loadavg();
  lines2.push(
    `Cores: ${cores}`,
    `Load average: 1 min ${one.toFixed(2)} \xB7 5 min ${five.toFixed(2)}`,
    `Estimate: ${estimate}`
  );
  console.log(lines2.join("\n"));
}
async function runUnit(cwd, baseRef, out, opts) {
  const { root, base, changed, groups } = unitScope(cwd, baseRef, opts);
  const head = headOf(root);
  const changedLines = changedLinesOf(root, base, groups);
  const tools = loadTools();
  const none = {
    outcome: { state: "skipped" },
    text: "skipped: no changed source files"
  };
  const inScope = new Set(groups.flatMap((g) => g.files.map((f) => repoPath(g, f))));
  const dryer = attemptReport(tools.dryer, (tool) => {
    if (inScope.size === 0) return none;
    const pairs = withSnapshot(root, head, (dir) => runDryer(tool, dir));
    const hits = renderPairs(touching(pairs, inScope), "No duplicate pair touches a changed file.");
    return { outcome: { state: "ran", counts: {} }, text: `${hits}

${DRYER_SCOPE_NOTE}` };
  });
  const { result, problems } = groups.length === 0 ? {
    result: {
      crapper: attemptReport(tools.crapper, () => none),
      mutator: attemptReport(tools.mutator, () => none)
    },
    problems: []
  } : checkoutPhase(root, groups, tools, opts.coverageCommand, (coverageOf) => ({
    crapper: attemptReport(
      tools.crapper,
      (tool) => unitCrapper(root, base, groups, tool, coverageOf)
    ),
    mutator: attemptReport(
      tools.mutator,
      (tool) => unitMutator(root, groups, changedLines, opts, tool, coverageOf)
    )
  }));
  const { crapper, mutator } = result;
  const states = [
    outcomeText("dryer", dryer.outcome),
    outcomeText("crapper", crapper.outcome),
    outcomeText("mutator", mutator.outcome)
  ].join(" \xB7 ");
  const only = opts.only === null ? "" : ` \xB7 Only: ${opts.only}`;
  writeFacts(
    import_node_path20.default.resolve(cwd, out),
    `Base: ${baseRef} (branch point ${base.slice(0, 7)}) \xB7 Head: ${head.slice(0, 7)} \xB7 Changed source files: ${changed.length}${only}

${TOOLS_LABEL} ${states}`,
    [
      section("dryer", tools.dryer, dryer.text),
      section("crapper", tools.crapper, crapper.text),
      section("mutator", tools.mutator, mutator.text)
    ],
    problems
  );
}
function copyFrom(dir, rel, to) {
  (0, import_node_fs18.mkdirSync)(import_node_path20.default.dirname(to), { recursive: true });
  (0, import_node_fs18.copyFileSync)(import_node_path20.default.join(dir, rel), to);
}
async function runAudit(cwd, out, runTests) {
  const root = getRepoRoot(cwd);
  const head = headOf(root);
  const tools = loadTools();
  const outDir = import_node_path20.default.resolve(cwd, out);
  (0, import_node_fs18.mkdirSync)(outDir, { recursive: true });
  const dryer = attemptText(tools.dryer, (tool) => {
    const pairs = withSnapshot(root, head, (dir) => {
      const found = runDryer(tool, dir);
      if ((0, import_node_fs18.existsSync)(import_node_path20.default.join(dir, ".metrics/dry.edn"))) {
        copyFrom(dir, ".metrics/dry.edn", import_node_path20.default.join(outDir, "dry.edn"));
      }
      return found;
    });
    return `${renderPairs(pairs, "No duplicate pair found.")}

${DRYER_SCOPE_NOTE}`;
  });
  const groups = runTests ? groupFiles(root, trackedSourceFiles(root)) : [];
  const { result: inCheckout, problems } = groups.length === 0 ? { result: null, problems: [] } : checkoutPhase(root, groups, tools, null, (coverageOf) => ({
    crapper: attemptText(
      tools.crapper,
      (tool) => auditCrapper(root, groups, tool, coverageOf)
    ),
    mutator: attemptText(
      tools.mutator,
      (tool) => auditMutator(root, groups, tool, coverageOf)
    )
  }));
  const noSource = "skipped: no tracked source files";
  const complexity = attemptText(
    tools.crapper,
    (tool) => withSnapshot(root, head, (dir) => {
      const entries = runCrapper(tool, dir);
      copyFrom(dir, ".metrics/crap.edn", import_node_path20.default.join(outDir, "crap.edn"));
      return renderOverBar(entries);
    })
  );
  const crapper = isMissing(tools.crapper) ? tools.crapper.missing : [
    `### complexity only, tracked files at ${head.slice(0, 7)}

${complexity}`,
    ...runTests ? [inCheckout?.crapper ?? noSource] : []
  ].join("\n\n");
  const notRun = runTests ? noSource : "skipped: runs only with --run-tests (it runs the test suite once per mutant)";
  const mutator = isMissing(tools.mutator) ? tools.mutator.missing : inCheckout?.mutator ?? notRun;
  writeFacts(
    import_node_path20.default.join(outDir, "metrics.md"),
    `Audit of ${head.slice(0, 7)} (tracked files)${runTests ? " \xB7 with --run-tests" : ""}`,
    [
      section("dryer", tools.dryer, dryer),
      section("crapper", tools.crapper, crapper),
      section("mutator", tools.mutator, mutator)
    ],
    problems
  );
}
async function runMetrics(cwd, options) {
  try {
    await dispatch(cwd, options);
  } catch (err) {
    if (!(err instanceof Interrupted)) throw err;
    console.error(err.message);
    process.exitCode = err.exitCode;
  }
}
var UNIT_ONLY = [
  ["plan", "--plan"],
  ["only", "--only"],
  ["testCommand", "--test-command"],
  ["coverageCommand", "--coverage-command"],
  ["maxWorkers", "--max-workers"],
  ["maxMutants", "--max-mutants"]
];
async function dispatch(cwd, options) {
  if (options.audit) {
    if (options.base) throw new Error("metrics --audit takes no --base.");
    const given = UNIT_ONLY.find(([key2]) => options[key2] !== void 0 && options[key2] !== false);
    if (given) throw new Error(`${given[1]} applies only to metrics --base.`);
    if (!options.out) throw new Error("metrics requires --out <file|dir>.");
    return runAudit(cwd, options.out, options.runTests === true);
  }
  if (options.runTests) throw new Error("--run-tests applies only to metrics --audit.");
  if (!options.base) throw new Error("metrics requires --base <ref> (or --audit).");
  const opts = {
    only: options.only ?? null,
    testCommand: options.testCommand ?? null,
    coverageCommand: options.coverageCommand ?? null,
    maxWorkers: options.maxWorkers ?? null,
    maxMutants: options.maxMutants ?? null
  };
  if (options.plan) {
    if (options.out) throw new Error("metrics --plan writes no file; drop --out.");
    return runPlan(cwd, options.base, opts);
  }
  if (!options.out) throw new Error("metrics requires --out <file|dir>.");
  return runUnit(cwd, options.base, options.out, opts);
}

// src/commands/review.ts
var import_node_fs20 = require("node:fs");
var import_node_path22 = require("node:path");

// src/lib/review-modes.ts
var import_node_fs19 = require("node:fs");
var import_node_path21 = require("node:path");
var JUDGMENT = {
  file: "review-rubric.md",
  heading: "Ruling standard (`references/review-rubric.md` **Engineering judgment**)",
  section: "Engineering judgment"
};
var PER_DIFF = [
  { file: "review-rubric.md", heading: "Review standard" },
  { file: "red-green.md", heading: "Test standard (`references/red-green.md`)" }
];
function loadReference(file) {
  const refPath = (0, import_node_path21.join)(pluginRoot(), "references", file);
  let text;
  try {
    text = (0, import_node_fs19.readFileSync)(refPath, "utf8");
  } catch (err) {
    throw new Error(
      `Review reference not found at ${refPath} (${err.message}). Reinstall the harry plugin.`
    );
  }
  if (!text.trim()) throw new Error(`Review reference at ${refPath} is empty.`);
  return text.trim();
}
function cutSection(file, text, title) {
  const lines2 = text.split("\n");
  const start = lines2.indexOf(`## ${title}`);
  if (start === -1) {
    throw new Error(
      `Review reference ${(0, import_node_path21.join)(pluginRoot(), "references", file)} has no \`## ${title}\` section. Reinstall the harry plugin.`
    );
  }
  const end = lines2.findIndex((line, i) => i > start && /^#{1,2} /.test(line));
  return lines2.slice(start, end === -1 ? void 0 : end).join("\n").trim();
}
function embed({ file, heading, section: section2 }) {
  const text = loadReference(file);
  return `# ${heading}

${section2 ? cutSection(file, text, section2) : text}`;
}
var OUTSIDE_THE_DIFF = "Code outside those changes is context, not a review target: read it to understand the change, but problems that live only outside the changes must not be reported.";
var OUTSIDE_THE_SHAPES = "Code outside those changes is context for judging the shapes this change adds or alters: read it, one level up and through the recent history, as the review standard below asks. Report findings about those shapes only, not unrelated problems elsewhere.";
function reviewTarget(target, outside) {
  if (target.mode === "branch") {
    if (!target.baseRef) throw new Error("Branch target requires baseRef.");
    return [
      "# Review target",
      "",
      `Review the changes this branch makes against \`${target.baseRef}\`. Run \`git diff ${target.baseRef}...HEAD\` to see them \u2014 that diff is the review target.`,
      "",
      outside
    ].join("\n");
  }
  return [
    "# Review target",
    "",
    "Review the uncommitted changes in this working tree \u2014 staged, unstaged and untracked. See them with:",
    "",
    "- `git status --short --untracked-files=all` \u2014 every changed and untracked path",
    "- `git diff HEAD` \u2014 staged and unstaged changes to tracked files",
    "- read each untracked file in full \u2014 it has no diff",
    "",
    outside
  ].join("\n");
}
function fixCheckTarget(target) {
  if (target.mode !== "branch" || !target.baseRef)
    throw new Error("A fix check requires a branch target.");
  return [
    "# Fix check target",
    "",
    `This is a fix check, not a review. An earlier review of this branch raised the findings handed below, each with a proposed fix that is not built yet. The unit's changes are \`git diff ${target.baseRef}...HEAD\` \u2014 run it to see the code the findings point at.`,
    "",
    "Read the whole repo as far as you need to trace the data flow and the system around each fix: callers, producers and copies of the same knowledge, wherever they live. Judge only the handed fixes: one line per handed fix, in the output form of the fix check standard below, under its finding's number \u2014 the number the handed text gives the finding (its `1.`, `2.` \u2026), never a number from the handed file's title or name; raise no new findings."
  ].join("\n");
}
var REREVIEW_MODE = [
  "# Re-review mode",
  "",
  "This is a scoped re-review, not a fresh review. The diff above is the fix range: the fixes made for the open findings handed below, after an earlier review of this branch. Report in the review standard's re-review form, not its fresh form:",
  "",
  "- Under `### Open findings`, one line per handed finding, under its handed number: ADDRESSED or NOT ADDRESSED, with the evidence read. Attempted is not addressed.",
  "- Judge each handed finding at the levels in the Three levels section above: ADDRESSED means the cause is gone, not only this instance.",
  "- Number new issues on from the last number handed, never from 1.",
  "- A record line under a handed finding is its author's report of a check the fix passed, not a settled fact: check it by reading the files it cites, and in that finding's line under `### Open findings` name each file you read, by its path. A finding marked `no record line` has no recorded check."
].join("\n");
var MODES = {
  review: {
    files: PER_DIFF,
    target: (target) => reviewTarget(target, OUTSIDE_THE_DIFF),
    onEmpty: "summary"
  },
  architecture: {
    flag: "--architecture",
    files: [{ file: "architecture-review.md", heading: "Review standard" }, JUDGMENT],
    target: (target) => reviewTarget(target, OUTSIDE_THE_SHAPES),
    onEmpty: "summary"
  },
  rereview: {
    flag: "--rereview",
    files: [
      ...PER_DIFF,
      {
        file: "fix-check.md",
        heading: "Fix levels (`references/fix-check.md` **Three levels**)",
        section: "Three levels"
      }
    ],
    target: (target) => reviewTarget(target, OUTSIDE_THE_DIFF),
    baseReason: "the head the review it follows reviewed",
    modeSection: REREVIEW_MODE,
    heading: "Open findings handed to this re-review",
    onEmpty: "fail"
  },
  "fix-check": {
    flag: "--fix-check",
    files: [
      { file: "fix-check.md", heading: "Fix check standard (`references/fix-check.md`)" },
      JUDGMENT
    ],
    target: fixCheckTarget,
    baseReason: "the unit's branch point",
    heading: "Fixes handed to this fix check",
    onEmpty: "fail"
  }
};
function takesHanded(standard) {
  return "heading" in MODES[standard];
}
var CHANGE_NOTE = "You cannot run commands in this review. Below is everything the git commands above print; read any other file with your tools, and list a check that needs a command as one you did not run.";
function changeSection(change) {
  const longest = Math.max(0, ...[...change.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `# The change

${CHANGE_NOTE}

${fence}diff
${change.trimEnd()}
${fence}`;
}
var SPEC_HEADING = "Acceptance criteria handed to this review";
var SPEC_NOTE = "Judge Spec compliance per AC against the acceptance criteria below. A probe line beside an AC is its author's report, not a settled fact: check it as the review standard's Spec compliance says.";
function buildReviewPrompt(input) {
  const mode = MODES[input.standard];
  const sections = [mode.target(input.target)];
  if (input.change !== void 0) sections.push(changeSection(input.change));
  sections.push(...mode.files.map(embed));
  if ("handed" in input && "heading" in mode) {
    if (mode.modeSection) sections.push(mode.modeSection);
    const handed = input.handed.trim();
    if (!handed) throw new Error(`A ${input.standard} prompt requires its handed text.`);
    sections.push(`# ${mode.heading}

${handed}`);
  }
  const spec = input.standard === "review" ? input.spec?.trim() : void 0;
  if (spec) sections.push(`# ${SPEC_HEADING}

${SPEC_NOTE}

${spec}`);
  const context = input.context?.trim();
  if (context) {
    sections.push(`## Background (settled facts from the working session)

${context}`);
  }
  const focus = input.focusText?.trim();
  if (focus) sections.push(`## Focus

${focus}`);
  return `${sections.join("\n\n")}
`;
}

// src/commands/review.ts
function assertOneStdinReader(context, flag, raw) {
  if (context === "@-" && raw === "@-") {
    throw new Error(`--context and ${flag} cannot both read stdin (@-): pass one as @file.`);
  }
}
function resolveStandard(cwd, options) {
  const handedRaw = {
    rereview: options.rereview,
    "fix-check": options.fixCheck
  };
  const given = {
    architecture: options.architecture === true,
    rereview: handedRaw.rereview !== void 0,
    "fix-check": handedRaw["fix-check"] !== void 0
  };
  const chosen = Object.keys(given).filter(
    (standard2) => given[standard2]
  );
  if (chosen.length > 1) {
    const flags = chosen.map((standard2) => MODES[standard2].flag);
    throw new Error(`${flags.join(" and ")} cannot be combined: each is its own review.`);
  }
  const standard = chosen.at(0) ?? "review";
  if (options.spec !== void 0 && standard !== "review") {
    throw new Error(
      `--spec goes with the plain review only: ${MODES[standard].flag} judges no spec.`
    );
  }
  if (standard === "review") {
    assertOneStdinReader(options.context, "--spec", options.spec);
    return { standard, spec: resolveTextFlag(cwd, "--spec", options.spec) };
  }
  if (!takesHanded(standard)) return { standard };
  const mode = MODES[standard];
  const raw = handedRaw[standard];
  assertOneStdinReader(options.context, mode.flag, raw);
  if (!options.base) {
    throw new Error(`${mode.flag} requires --base <ref>: ${mode.baseReason}.`);
  }
  return { standard, handed: resolveTextFlag(cwd, mode.flag, raw) ?? "" };
}
var REVIEW_WRITTEN = "Review written to";
function resolveOutputDir(repoRoot) {
  const branch = getBranchOrShortSha(repoRoot);
  const local = getStoreDir(repoRoot);
  const dir = (0, import_node_fs20.existsSync)(local) && (0, import_node_fs20.statSync)(local).isDirectory() ? unitTmpDir(local, branch) : (0, import_node_path22.join)(resolveStateDir(repoRoot), "reviews", branch);
  ensureDir(dir);
  return dir;
}
function reserveReviewFiles(dir, agent, now = /* @__PURE__ */ new Date()) {
  const { outputPath, logPath } = reserveRunFiles(dir, `${agent}-review`, now);
  return { reviewPath: outputPath, logPath };
}
async function runReview(cwd, options) {
  const selected = resolveStandard(cwd, options);
  const mode = MODES[selected.standard];
  const target = resolveReviewTarget(cwd, { base: options.base });
  const repoRoot = getRepoRoot(cwd);
  const empty = target.mode === "branch" && countBranchChanges(repoRoot, target.baseRef ?? "") === 0;
  if (empty && mode.onEmpty === "summary") {
    process.stdout.write(`# Review Summary

No changes to review under ${target.label}.
`);
    return;
  }
  const input = {
    ...selected,
    target,
    // Strict: a reviewer silently missing its facts would review a different question.
    context: resolveTextFlag(cwd, "--context", options.context),
    focusText: options.focusText
  };
  const prompt = buildReviewPrompt(input);
  if (empty && mode.onEmpty === "fail") {
    throw new Error(
      `${mode.flag} has no changes to judge under ${target.label}: commit them first, or check --base.`
    );
  }
  const dir = resolveOutputDir(repoRoot);
  const store = getStoreDir(repoRoot);
  let written = "";
  const review = await runInOrder(fallbackOrder(options.slots), async ({ agent, model }) => {
    const agentPrompt = AGENTS[agent].runsCommands ? prompt : buildReviewPrompt({ ...input, change: readChange(repoRoot, target) });
    const { reviewPath, logPath } = reserveReviewFiles(dir, agent);
    process.stderr.write(`Reviewing ${target.label} with ${AGENTS[agent].runs}\u2026
`);
    const answer = await runAgent({
      agent,
      model,
      reasoning: options.reasoning,
      cwd: repoRoot,
      prompt: agentPrompt,
      readDirs: (0, import_node_fs20.existsSync)(store) ? [store] : [],
      outputPath: reviewPath,
      logPath,
      outputNoun: "review",
      timeoutMs: AGENT_TIME_LIMIT_MS
    });
    written = `${REVIEW_WRITTEN} ${reviewPath}
Log: ${logPath}
`;
    return answer;
  });
  process.stdout.write(review);
  process.stderr.write(written);
}

// package.json
var package_default = { version: "0.31.0" };

// src/lib/version.ts
var PLUGIN_VERSION = package_default.version;
var CLIENT_NAME = "harry";

// src/commands/setup.ts
var PROBES = {
  codex: {
    version: ["codex", "--version"],
    versionLine: /^codex-cli\s+(\S+)/,
    login: ["codex", "login", "status"],
    loginLine: /\b(?:Not logged in|Logged in)\b/i,
    fix: "Run `codex login`."
  },
  gemini: {
    version: ["gemini", "--version"],
    versionLine: /^(\d+\.\S+)/,
    login: ["gemini", "models"],
    fix: "Run `agy` once and sign in."
  },
  claude: {
    version: ["claude", "--version"],
    versionLine: /^(\d+\.\S+)/,
    login: ["claude", "auth", "status"],
    fix: "Run `claude auth login`."
  }
};
var QUERY_TIMEOUT_MS = 3e4;
function call(cwd, query, timeout) {
  const res = queryAgent(query, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout
  });
  if (cliMissing(res)) return { missing: true, timedOut: false, status: null, lines: [] };
  const timedOut = res.error?.code === "ETIMEDOUT";
  if (res.error && !timedOut) throw res.error;
  const lines2 = `${String(res.stderr ?? "")}
${String(res.stdout ?? "")}`.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  return { missing: false, timedOut, status: res.status, lines: lines2 };
}
function inspect(cwd, { agent, model }, timeoutMs) {
  const probe = PROBES[agent];
  const state = (rest) => ({
    agent,
    model: model ?? null,
    ...rest
  });
  const name = (query) => [AGENTS[agent].cli, ...query.slice(1)].join(" ");
  const hung = (query, version2) => state({
    usable: false,
    version: version2,
    detail: `${name(query)} gave no answer in ${Math.round(timeoutMs / 1e3)} seconds.`,
    fix: "Check the network, then retry."
  });
  const blocked = blockedReason(agent);
  if (blocked) {
    return state({ usable: false, version: null, detail: blocked, fix: "Choose another agent." });
  }
  const versionCall = call(cwd, probe.version, timeoutMs);
  if (versionCall.missing) {
    return state({ usable: false, version: null, detail: AGENTS[agent].missing, fix: null });
  }
  if (versionCall.timedOut) return hung(probe.version, null);
  if (versionCall.status !== 0) {
    const detail2 = `${name(probe.version)} failed (exit ${versionCall.status}): ${versionCall.lines.at(-1) ?? ""}`;
    return state({ usable: false, version: null, detail: detail2, fix: "Reinstall the CLI." });
  }
  const version = versionCall.lines.map((l) => probe.versionLine.exec(l)?.[1]).find(Boolean) ?? null;
  const loginCall = call(cwd, probe.login, timeoutMs);
  if (loginCall.timedOut) return hung(probe.login, version);
  const usable = loginCall.status === 0;
  const said = loginCall.lines.find((l) => probe.loginLine?.test(l));
  const detail = said ?? (usable ? "Signed in" : `${name(probe.login)} exited ${loginCall.status}`);
  return state({ usable, version, detail, fix: usable ? null : probe.fix });
}
function describe(title, state) {
  if (state === null) return [`### ${title}: none`, "", "No fallback, and no third debate voice."];
  const { cli, defaultModel } = AGENTS[state.agent];
  return [
    `### ${title}: ${state.agent}`,
    "",
    `**Usable:** ${state.usable ? "yes" : "no"}`,
    `**CLI:** ${cli} ${state.version ?? "(version unknown)"}`,
    `**Model:** ${state.model ?? defaultModel ?? `${cli}'s own setting`}`,
    `**Detail:** ${state.detail}`,
    ...state.fix ? [`**Fix:** ${state.fix}`] : []
  ];
}
async function runSetup({
  slots,
  json,
  cwd = process.cwd(),
  timeoutMs
}) {
  const second = inspect(cwd, slots.second, timeoutMs);
  const third = slots.third && inspect(cwd, slots.third, timeoutMs);
  if (json) {
    console.log(JSON.stringify({ second, third }, null, 2));
    return;
  }
  console.log(
    [
      `## Agents (${CLIENT_NAME} v${PLUGIN_VERSION})`,
      "",
      ...describe("Second agent", second),
      "",
      ...describe("Third agent", third)
    ].join("\n")
  );
}

// src/commands/store.ts
var import_node_fs21 = require("node:fs");
var import_node_path23 = require("node:path");
function runStore(cwd) {
  const store = getStoreDir(cwd);
  const index = (0, import_node_path23.join)(store, "INDEX.md");
  const items = (0, import_node_path23.join)(store, "items");
  const itemFiles = (0, import_node_fs21.existsSync)(items) ? (0, import_node_fs21.readdirSync)(items, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith(".md")).map((entry) => entry.name).sort() : [];
  console.log(
    [
      `store: ${store}${(0, import_node_fs21.existsSync)(store) ? "" : " (missing)"}`,
      `index: ${(0, import_node_fs21.existsSync)(index) ? index : "missing"}`,
      ...itemFiles.map((name) => `item: ${(0, import_node_path23.join)(items, name)}`)
    ].join("\n")
  );
}

// src/lib/args.ts
var BOOLEAN_FLAGS = /* @__PURE__ */ new Set([
  "help",
  "json",
  "architecture",
  "isolated",
  "audit",
  "run-tests",
  "plan"
]);
var SLOT_FLAGS = ["second", "second-model", "third", "third-model"];
var KNOWN_FLAGS = {
  setup: /* @__PURE__ */ new Set(["json", ...SLOT_FLAGS]),
  review: /* @__PURE__ */ new Set([
    ...SLOT_FLAGS,
    "base",
    "reasoning",
    "context",
    "spec",
    "architecture",
    "rereview",
    "fix-check"
  ]),
  ask: /* @__PURE__ */ new Set(["task", "reasoning", "context", "isolated", "only", ...SLOT_FLAGS]),
  metrics: /* @__PURE__ */ new Set([
    "base",
    "out",
    "audit",
    "run-tests",
    "plan",
    "only",
    "test-command",
    "coverage-command",
    "max-workers",
    "max-mutants"
  ]),
  store: /* @__PURE__ */ new Set(),
  "item-rows": /* @__PURE__ */ new Set()
};
function assertKnownFlags(command, flags) {
  const allowed = KNOWN_FLAGS[command];
  if (!allowed) return;
  for (const key2 of Object.keys(flags)) {
    if (key2 === "help") continue;
    if (!allowed.has(key2)) {
      throw new Error(`Unknown flag --${key2} for '${command}'. Run 'companion help' for usage.`);
    }
  }
}
function parseArgs(argv) {
  const command = argv[0] ?? "help";
  const args = [];
  const flags = {};
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        const key3 = arg.slice(2, eq);
        const value = arg.slice(eq + 1);
        if (BOOLEAN_FLAGS.has(key3)) {
          const lc = value.toLowerCase();
          if (lc === "" || lc === "true" || lc === "1" || lc === "yes") {
            flags[key3] = true;
          } else if (lc === "false" || lc === "0" || lc === "no") {
            flags[key3] = false;
          } else {
            throw new Error(
              `Flag --${key3} is boolean and cannot take value "${value}". Use --${key3} or --no-${key3}.`
            );
          }
          continue;
        }
        flags[key3] = value;
        continue;
      }
      const key2 = arg.slice(2);
      if (BOOLEAN_FLAGS.has(key2)) {
        flags[key2] = true;
        continue;
      }
      const next = argv[i + 1];
      if (next !== void 0 && !next.startsWith("--")) {
        flags[key2] = next;
        i++;
      } else {
        flags[key2] = true;
      }
    } else {
      args.push(arg);
    }
  }
  return { command, args, flags };
}
function flagEnum(flags, key2, allowed) {
  const v = flags[key2];
  if (v === void 0) return void 0;
  if (typeof v !== "string") {
    throw new Error(`Flag --${key2} requires a value (one of: ${allowed.join(", ")}).`);
  }
  if (!allowed.includes(v)) {
    throw new Error(`Invalid --${key2} value "${v}". Expected one of: ${allowed.join(", ")}.`);
  }
  return v;
}
function extractTask(args, flags) {
  const positional = args.join(" ").trim();
  if (positional) return positional;
  const flag = flags.task;
  return typeof flag === "string" ? flag.trim() : "";
}
function flagRequiredString(flags, key2) {
  const v = flags[key2];
  if (v === void 0) return void 0;
  if (typeof v !== "string") throw new Error(`Flag --${key2} requires a value.`);
  if (v.trim() === "") throw new Error(`Flag --${key2} requires a value; got an empty one.`);
  return v;
}
function flagSetting(flags, key2) {
  const v = flags[key2];
  if (v === void 0) return void 0;
  if (typeof v !== "string") throw new Error(`Flag --${key2} requires a value.`);
  return v.trim() || void 0;
}
function flagPositiveInt(flags, key2) {
  const v = flagRequiredString(flags, key2);
  if (v === void 0) return void 0;
  if (!/^[1-9]\d*$/.test(v.trim())) {
    throw new Error(`Flag --${key2} requires a positive integer; got "${v}".`);
  }
  return Number(v.trim());
}

// src/companion.ts
if (import_node_process.default.platform === "win32") {
  console.error("harry's companion supports macOS and Linux only; Windows is not supported.");
  import_node_process.default.exit(1);
}
function printUsage() {
  console.log(
    [
      "Usage:",
      "  companion setup [--json] [agent flags]",
      "  companion review [--base <ref>] [--reasoning <low|medium|high|xhigh>]",
      "                   [--context <text|@file|@->] [--spec <text|@file|@->]",
      "                   [--architecture | --rereview <text|@file|@-> | --fix-check <text|@file|@->]",
      "                   [agent flags] [focus...]",
      '  companion ask "<prompt>" [--reasoning <low|medium|high|xhigh>] [--context <text|@file|@->] [--isolated]',
      "                [--only <second|third>] [agent flags]",
      "  agent flags: [--second <codex|gemini|claude>] [--second-model <name>]",
      "               [--third <codex|gemini|claude|none>] [--third-model <name>]",
      "  companion metrics --base <ref> --out <file> [--only <dir>]",
      "                    [--test-command <cmd>] [--coverage-command <cmd>]",
      "                    [--max-workers <n>] [--max-mutants <n>]",
      "  companion metrics --base <ref> --plan [--only <dir>]",
      "                    [--test-command <cmd>] [--coverage-command <cmd>]",
      "                    [--max-workers <n>] [--max-mutants <n>]",
      "  companion metrics --audit --out <dir> [--run-tests]",
      "  companion store [targetDir]",
      "  companion item-rows [targetDir]",
      "",
      "Commands:",
      "  setup       Check that the second and third agents can run",
      "  review      Review the branch or working tree (read-only)",
      "  ask         Ask a single prompt (read-only) and print the answer",
      "  metrics     Run the installed crapper, dryer and mutator; write a facts file",
      "  store       Print the main checkout's .local path, its index and its item files",
      "  item-rows   Print the current item-store shape, the items to migrate and their membership and nested-milestone rows",
      "",
      "agents:",
      "  The second agent (default codex) runs; when it is missing, fails, prints nothing or",
      "  passes 30 minutes, the third (default gemini) does. The same agent twice is tried once.",
      "  A model left empty is the CLI's own setting, or sonnet for claude.",
      "  --only runs one of the two with no fallback, as a debate voice.",
      "",
      "metrics with --base (a unit's changed files):",
      "  A JavaScript or TypeScript file is measured from the dir of the nearest package.json",
      "  at or above it with a `test` script: coverage and mutator run there, and --only names",
      "  it. When none has one, it is the nearest package.json, and without --test-command its",
      "  files are listed as not measured.",
      "  mutator runs only the mutation sites on lines <base>...HEAD added or modified.",
      "  Each file is first checked in a worker mutator builds: a file whose tests fail",
      "  there without a mutant, or that no test sees there, is listed as not measured",
      "  and never handed to mutator. The test files that fail once the file is broken are",
      "  the ones that load it. In a Node group with no --coverage-command, each of them runs",
      "  once more alone under NODE_V8_COVERAGE, and those that ran none of the file's functions",
      "  are dropped, unless none ran one or a run fails, prints no test count or runs no fewer",
      "  tests than the whole suite, which stops the runs. The rest cover it: when the command",
      "  with them appended passes, runs fewer tests than the whole suite and takes at most",
      "  half its time, each mutant runs them first and the whole suite only when they leave",
      "  it alive. Otherwise its mutants run the whole suite; the facts file says which, per",
      "  file. Failing files and test counts are read from node --test, vitest and pytest",
      "  output.",
      "  A test that imports a file by its package name (`@scope/pkg`), not a relative path,",
      "  loads the checkout's copy and never sees its mutants: a file only such tests reach is",
      "  listed as not measured, and a mutant only they would kill can read as a survivor.",
      "  --plan                  Print per group and file the sites on changed lines,",
      "                          mutator's workers and rounds for them (honouring",
      "                          --max-workers) and the check's runs, the cores and the load",
      "                          averages, then an Estimate: line of coverage runs, baselines",
      "                          (one per file) and test-command rounds (a check run counts",
      "                          as one round), assuming every checked file passes the check;",
      "                          in a Node group with no --coverage-command the check also",
      "                          runs each test file the broken file fails once alone, and",
      "                          Estimate: does not count those runs;",
      "                          with --max-mutants, for the sites the cap selects;",
      "                          run no test, write nothing",
      "  --only <dir>            Only the groups at this repo-relative dir ('.' is the root)",
      "  --test-command <cmd>    The shell command mutator runs for its baseline, in the group",
      "                          dir, and for every mutant, in that dir of a linked copy of the repo;",
      "                          test file paths are appended to it to run those files alone",
      "  --coverage-command <cmd> Replaces the coverage run: a shell command run in the group",
      "                          dir that leaves lcov.info under target/coverage/ or coverage/",
      "                          (both command flags need a single group dir; use --only)",
      "  --max-workers <n>       Passed to mutator: mutants of one file run at once",
      "  --max-mutants <n>       Run the first n changed-line sites by file, then line,",
      "                          finishing the last line; a file the check rejects takes",
      "                          none of n, and the files after the cap go unchecked, their",
      "                          sites listed as not selected; a file with no test command is",
      "                          listed as not measured wherever it falls",
      "",
      "metrics facts file:",
      "  With --base, a `Tools:` line under the `Base:` line gives dryer, crapper and",
      "  mutator one state each: `not installed`, `skipped` (no changed source file),",
      "  `failed`, or `ran`, then in parentheses what it left out, when anything:",
      "    dryer    nothing to count",
      "    crapper  groups: `groups failed`, `coverage failed`, `no coverage`",
      "    mutator  groups: `coverage failed`, `no coverage`; files: `files failed`,",
      "             `files not measured`",
      "  Its last line is `Exit: <code>`: 0 for a run that ended with the checkout as it",
      "  was, non-zero for one that left paths, listed above it under `## Checkout`.",
      "  A run that is interrupted or stops on an error writes no facts file."
    ].join("\n")
  );
}
async function main() {
  const { command, args, flags } = parseArgs(import_node_process.default.argv.slice(2));
  if (flags.help === true) {
    printUsage();
    return;
  }
  assertKnownFlags(command, flags);
  const slots = toSlots({
    second: flagEnum(flags, "second", AGENT_NAMES),
    secondModel: flagSetting(flags, "second-model"),
    third: flagEnum(flags, "third", [...AGENT_NAMES, "none"]),
    thirdModel: flagSetting(flags, "third-model")
  });
  switch (command) {
    case "setup": {
      await runSetup({
        slots,
        json: flags.json === true,
        timeoutMs: QUERY_TIMEOUT_MS
      });
      break;
    }
    case "review": {
      await runReview(import_node_process.default.cwd(), {
        slots,
        base: flagRequiredString(flags, "base"),
        reasoning: flagEnum(flags, "reasoning", REASONING_EFFORTS),
        context: flagRequiredString(flags, "context"),
        spec: flagRequiredString(flags, "spec"),
        architecture: flags.architecture === true,
        rereview: flagRequiredString(flags, "rereview"),
        fixCheck: flagRequiredString(flags, "fix-check"),
        focusText: args.join(" ")
      });
      break;
    }
    case "ask": {
      await runAsk(import_node_process.default.cwd(), {
        prompt: extractTask(args, flags),
        slots,
        only: flagEnum(flags, "only", ["second", "third"]),
        reasoning: flagEnum(flags, "reasoning", REASONING_EFFORTS),
        context: flagRequiredString(flags, "context"),
        isolated: flags.isolated === true
      });
      break;
    }
    case "metrics": {
      await runMetrics(import_node_process.default.cwd(), {
        base: flagRequiredString(flags, "base"),
        out: flagRequiredString(flags, "out"),
        audit: flags.audit === true,
        runTests: flags["run-tests"] === true,
        plan: flags.plan === true,
        only: flagRequiredString(flags, "only"),
        testCommand: flagRequiredString(flags, "test-command"),
        coverageCommand: flagRequiredString(flags, "coverage-command"),
        maxWorkers: flagPositiveInt(flags, "max-workers"),
        maxMutants: flagPositiveInt(flags, "max-mutants")
      });
      break;
    }
    case "store": {
      runStore(args[0] ?? import_node_process.default.cwd());
      break;
    }
    case "item-rows": {
      runItemRows(args[0] ?? import_node_process.default.cwd());
      break;
    }
    case "help":
    case "--help":
    case "-h":
      printUsage();
      break;
    default:
      console.error(`Unknown command: ${command}`);
      printUsage();
      import_node_process.default.exit(1);
  }
}
main().catch((err) => {
  console.error(`
Fatal error: ${err.message}`);
  if (import_node_process.default.env.DEBUG) console.error(err.stack);
  import_node_process.default.exit(1);
});
