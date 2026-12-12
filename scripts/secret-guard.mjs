#!/usr/bin/env node
// Ask only in default and plan mode: other modes may let an ask through unshown, as bypassPermissions does.
// --deny never asks, for a caller with no prompt to answer one.

import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { runInNewContext } from "node:vm";
import {
  isMainThread,
  MessageChannel,
  receiveMessageOnPort,
  Worker,
  workerData,
} from "node:worker_threads";

const TOOLS = ["Bash", "Read", "Edit", "Write", "MultiEdit", "NotebookEdit", "Grep"];

const ENV_KEYS = "'^(export )?[A-Z_][A-Z0-9_]*='";
const YAML_KEYS = "'^[[:space:]]*[A-Za-z0-9_-]+:'";

const KEYS_ONLY = [
  String.raw`(^|[^A-Za-z0-9_.-])\.env(rc)?([^A-Za-z0-9_]|$)`,
  String.raw`[A-Za-z0-9_-]\.env([^A-Za-z0-9_.]|$)`,
  // DEBT: word.env.<suffix> matches a suffix list, not any suffix, to spare code accessors like c.env.DB; widen if a copy named otherwise appears.
  String.raw`[A-Za-z0-9_-]\.env\.(bak|old|orig|save|swp|tmp|backup|copy|[0-9])`,
  String.raw`(^|[^A-Za-z0-9_])\.(zshrc|zshenv|zprofile|zlogin|bashrc|bash_profile|profile)([^A-Za-z0-9_]|$)`,
  "(^|[^A-Za-z0-9_])printenv([^A-Za-z0-9_]|$)",
];

// DEBT: names match case-sensitively, but the volume is not (~/.SSH/config passes); add the i flag if a case variant is ever typed.
const FORBIDDEN = [
  "storage_state",
  String.raw`(^|[^A-Za-z0-9_.-])\.(aws|ssh|kube|codex)(/|[^A-Za-z0-9_-]|$)`,
  String.raw`(^|[^A-Za-z0-9_])\.(netrc|npmrc)([^A-Za-z0-9_]|$)`,
  String.raw`\.docker/config\.json|[Kk][Uu][Bb][Ee][Cc][Oo][Nn][Ff][Ii][Gg]`,
  // zsh expands ~NAME to the path a parameter holds, so the command names no file at all.
  String.raw`(^|[\s=])~[A-Za-z_]`,
];

const INSPECT_RE = /docker(\s+container)?\s+inspect/;
const FORMAT_RE = /(--format|\s-f)[\s=]/;
const WHOLE_RE = /Env|json\s+\.\s*\}\}|\{\{\s*\.\s*\}\}|\.Config\s*\}\}/;

const MAX_LISTED = 100000;
// Decide with a reason before the hook's 10-second timeout, which onFailure: block turns into a bare block.
const BUDGET_MS = 8000;
// Kept for matching whatever ran before it, so that a match cut short is a slow pattern's fault.
const MATCH_MS = 1000;
const LISTING_MS = BUDGET_MS - MATCH_MS;
const OVER_BUDGET = "listing did not finish in time";

class CannotList extends Error {}

/** @param {string} why @returns {never} */
function cannotList(why) {
  throw new CannotList(why);
}

/**
 * @typedef {{ enabled: boolean; keysOnly: string[]; forbidden: string[]; hint: string }} Config
 */

function configPath() {
  return join(
    process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
    "harry",
    "secret-guard.json",
  );
}

/** @param {unknown} value @param {string} field */
function patternList(value, field) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return `${field} is not a list of regex strings`;
  for (const p of value) {
    if (typeof p !== "string") return `${field} holds ${JSON.stringify(p)}, not a regex string`;
    const posix = /\[:[a-z]+:\]/.exec(p);
    if (posix)
      return `${field} holds ${p}, whose POSIX class ${posix[0]} JavaScript regex reads as a set of characters; use \\s, \\w or a range instead`;
    try {
      new RegExp(p);
    } catch (e) {
      return `${field} holds ${p}, an invalid regex (${/** @type {Error} */ (e).message})`;
    }
  }
  return /** @type {string[]} */ (value);
}

/** @returns {Config | string} */
function loadConfig() {
  const file = configPath();
  const problem = (/** @type {string} */ what) =>
    `The secret guard's config ${file} is broken: ${what}. The user fixes it, or removes it to use the defaults, in their own editor or with !.`;
  /** @type {string} */
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === "ENOENT")
      return { enabled: true, keysOnly: [], forbidden: [], hint: "" };
    return problem(`it cannot be read (${/** @type {Error} */ (e).message})`);
  }
  /** @type {unknown} */
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return problem(`it is not valid JSON (${/** @type {Error} */ (e).message})`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return problem("its top level is not an object");
  const fields = /** @type {Record<string, unknown>} */ (raw);
  const unknown = Object.keys(fields).filter(
    (k) => !["enabled", "keysOnly", "forbidden", "hint"].includes(k),
  );
  if (unknown.length) return problem(`unknown key ${unknown.join(", ")}`);
  if (fields.enabled !== undefined && typeof fields.enabled !== "boolean")
    return problem("enabled is not true or false");
  if (fields.hint !== undefined && typeof fields.hint !== "string")
    return problem("hint is not a string");
  const keysOnly = patternList(fields.keysOnly, "keysOnly");
  if (typeof keysOnly === "string") return problem(keysOnly);
  const forbidden = patternList(fields.forbidden, "forbidden");
  if (typeof forbidden === "string") return problem(forbidden);
  return {
    enabled: fields.enabled ?? true,
    keysOnly,
    forbidden,
    hint: /** @type {string | undefined} */ (fields.hint) ?? "",
  };
}

/** @param {string[]} patterns */
function union(patterns) {
  return new RegExp(patterns.map((p) => `(?:${p})`).join("|"));
}

/**
 * @param {{ deny: boolean; mode: string; hint: string }} ctx
 * @param {string} reason
 */
function decide(ctx, reason) {
  const decision = !ctx.deny && (ctx.mode === "default" || ctx.mode === "plan") ? "ask" : "deny";
  const text = ctx.hint ? `${reason} ${ctx.hint}` : reason;
  writeSync(
    1,
    `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        permissionDecisionReason: text,
      },
    })}\n`,
  );
}

const NAMED_REASON = `This names a secret-bearing file, the lookup to one, or the environment itself (harry's Secrets law). To see only the keys of a .env, shell rc or YAML config, or of env/printenv, run exactly grep -oE ${ENV_KEYS} <files> or grep -oE ${YAML_KEYS} <files> (or pipe cat <files>, env, printenv or docker exec <name> cat|env into it); that form passes without a prompt. Otherwise, where a prompt appears, approve only this exact access; else the user runs it themselves with !.`;

function slowReason() {
  return `The secret guard could not finish matching this call in time: a keysOnly or forbidden pattern is too slow in its config ${configPath()}. Look for a repeat inside a repeat, such as (x+)+. The user fixes it in their own editor or with !.`;
}

/**
 * @param {RegExp} re
 * @param {string} text
 * @returns {boolean} throws ERR_SCRIPT_EXECUTION_TIMEOUT when the time runs out first
 */
function testInBudget(re, text) {
  const timeout = Math.max(MATCH_MS, Math.ceil(BUDGET_MS - performance.now()));
  return runInNewContext("re.test(text)", { re, text }, { timeout });
}

/** @param {string} input */
function normalise(input) {
  return input
    .replaceAll(".env.example", "")
    .replaceAll(".example.", "_example_")
    .replaceAll("process.env", "")
    .replaceAll("import.meta.env", "");
}

/** @param {string} words */
function plainWords(words) {
  if (words.trim() === "") return false;
  if (/[^A-Za-z0-9_./~@+,: -]/.test(words)) return false;
  return !words.split(" ").some((w) => w.startsWith("-"));
}

/** @param {string} p */
function expandHome(p) {
  if (p === "~") return process.env.HOME ?? "";
  if (p.startsWith("~/")) return `${process.env.HOME ?? ""}/${p.slice(2)}`;
  return p;
}

// Claude Code's grep recurses into a directory operand without -r.
/** @param {string} words @param {string} cwd */
function noDirs(words, cwd) {
  for (const w of words.split(" ").filter(Boolean)) {
    const expanded = expandHome(w);
    const full = isAbsolute(expanded) ? expanded : join(cwd || ".", expanded);
    if (isDirectory(full)) return false;
  }
  return true;
}

/** @param {string} p */
function isDirectory(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** @param {string} p */
function producerOk(p) {
  if (p === "env" || p === "printenv") return true;
  if (p.startsWith("cat ")) return plainWords(p.slice(4));
  const exec = /^docker exec ([A-Za-z0-9_.-]+)( .*)?$/.exec(p);
  if (!exec || exec[1].startsWith("-")) return false;
  const rest = exec[2] ?? "";
  if (rest === " env") return true;
  if (rest.startsWith(" cat ")) return plainWords(rest.slice(5));
  return false;
}

// Only key-only grep forms count as a mask: value masks (sed 's/=.*/=***/', cut -d= -f1) print the continuation lines of a multi-line value whole.
// DEBT: a line shaped like a key still prints up to its = or :, which is the whole secret for a secret used as a YAML key or a padded all-caps base32 value; parse the file format if that ever leaks.
/** @param {string} command @param {string} cwd */
function maskedRead(command, cwd) {
  for (const mask of [ENV_KEYS, YAML_KEYS]) {
    const head = `grep -oE ${mask} `;
    const tail = ` | grep -oE ${mask}`;
    if (command.startsWith(head)) {
      const files = command.slice(head.length);
      if (plainWords(files) && noDirs(files, cwd)) return true;
    }
    if (command.endsWith(tail) && producerOk(command.slice(0, -tail.length))) return true;
  }
  return false;
}

// DEBT: text matching cannot catch every environment dump (env > file, sh -c 'env', declare -px, ssh host env, kubectl exec … env); bare env and a docker exec ending in env are stopped, and the Secrets law covers the rest.
/** @param {string} text */
function dumpsEnvironment(text) {
  if (INSPECT_RE.test(text) && (!FORMAT_RE.test(text) || WHOLE_RE.test(text))) return true;
  for (const raw of text.split(/[;|&(\n]/)) {
    const frag = raw.trimStart();
    const first = frag.split(/\s/, 1)[0];
    if (first === "docker") {
      if (!` ${frag} `.includes(" exec ")) continue;
      if (/\senv(\s-0|\s--null)?$/.test(frag.trimEnd())) return true;
      continue;
    }
    if (first !== "env") continue;
    const rest = frag.slice(3).trimStart();
    if (rest === "" || rest.startsWith("-0") || rest.startsWith("--null")) return true;
  }
  return false;
}

/** @param {string} p */
function isSymlink(p) {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

/** @param {string} p */
function realDir(p) {
  try {
    return statSync(p).isDirectory() ? realpathSync(p) : null;
  } catch {
    return null;
  }
}

/**
 * Anything this cannot read counts as matching: it may over-guard, never under-guard.
 * @param {string} name
 * @param {string} pattern
 */
function caseMatches(name, pattern) {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "*") re += ".*";
    else if (c === "?") re += ".";
    else if (c === "\\" && i + 1 < pattern.length) re += escapeRe(pattern[++i]);
    else if (c === "[") {
      let j = i + 1;
      if (pattern[j] === "!" || pattern[j] === "^") j++;
      if (pattern[j] === "]") j++;
      const end = pattern.indexOf("]", j);
      if (end < 0) {
        re += "\\[";
        continue;
      }
      let body = pattern.slice(i + 1, end);
      if (body.includes("[")) return true;
      const negate = body[0] === "!" || body[0] === "^";
      if (negate) body = body.slice(1);
      re += `[${negate ? "^" : ""}${body.replace(/[\\\]^]/g, "\\$&")}]`;
      i = end;
    } else re += escapeRe(c);
  }
  return new RegExp(`^${re}$`, "s").test(name);
}

/** @param {string} c */
function escapeRe(c) {
  return c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

// rg's --glob overrides gitignore for what it matches, but only enters an ignored directory whose own name matches.
/** @param {string} glob @param {string} name */
function globReaches(glob, name) {
  const last = glob.slice(glob.lastIndexOf("/") + 1);
  if (glob.startsWith("!") || /\s/.test(glob)) return true;
  if (!glob.includes("{") && glob.includes(",")) return true;
  if (last === "" || /\{.*\{/.test(last) || /\}.*\}/.test(last)) return true;
  const group = /^([^{}]*)\{([^{}]*)\}([^{}]*)$/.exec(last);
  if (group) return group[2].split(",").some((alt) => caseMatches(name, group[1] + alt + group[3]));
  if (last.includes("{") || last.includes("}")) return true;
  return caseMatches(name, last);
}

/**
 * The list is a hook's whole view of a repo it does not trust: its config must neither run code nor hide a file rg reads.
 * @param {{ glob: string; root: string; deadline: number }} search
 * @returns {string[]} the files the search would read
 */
function listSearched({ glob, root, deadline }) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, LC_ALL: "C" };

  // A git still running at the deadline holds up the exit, so it is killed outright then.
  /** @param {string[]} args */
  const plainGit = (args) => {
    const r = spawnSync("git", args, {
      encoding: "utf8",
      env,
      timeout: Math.max(1, Math.ceil(deadline - Date.now())),
      killSignal: "SIGKILL",
      maxBuffer: 1 << 28,
    });
    if (r.error) {
      const code = /** @type {NodeJS.ErrnoException} */ (r.error).code;
      if (code === "ENOENT") cannotList("git is not installed");
      if (code === "ETIMEDOUT") cannotList(OVER_BUDGET);
      cannotList(`git failed (${r.error.message})`);
    }
    return r;
  };

  const localVars = plainGit(["rev-parse", "--local-env-vars"]);
  if (localVars.status !== 0) cannotList("git rev-parse --local-env-vars failed");
  for (const name of localVars.stdout.split("\n")) if (name) delete env[name];

  // rg honours only the global excludesFile, so a repo's own must not apply.
  const global = plainGit(["config", "--global", "--get", "core.excludesFile"]);
  /** @type {string} */
  let excludes;
  if (global.status === 0) excludes = global.stdout.replace(/\n$/, "");
  else if (global.status === 1)
    excludes = join(
      process.env.XDG_CONFIG_HOME || join(process.env.HOME ?? "", ".config"),
      "git",
      "ignore",
    );
  else cannotList("git config failed");

  /** @param {string} dir @param {string[]} args */
  const gitAt = (dir, args) =>
    plainGit([
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.ignorecase=false",
      "-c",
      `core.excludesFile=${excludes}`,
      "-C",
      dir,
      ...args,
    ]);

  /** @param {string} dir */
  const isRepoTop = (dir) =>
    existsSync(join(dir, ".git")) &&
    gitAt(dir, ["rev-parse", "--show-toplevel"]).stdout.replace(/\n$/, "") === dir;

  /** @param {string} dir @param {string[]} args */
  const listing = (dir, args) => {
    const r = gitAt(dir, args);
    if (r.status !== 0) cannotList(`git ls-files failed in ${dir}`);
    return r.stdout.split("\0").filter(Boolean);
  };

  /** @type {string[]} */
  const listed = [];
  /** @type {string[]} */
  const queue = [];
  /** @param {string} file */
  const list = (file) => {
    if (listed.length >= MAX_LISTED) cannotList(`more than ${MAX_LISTED} files`);
    listed.push(file);
  };

  /** @param {string} dir */
  const walkDir = (dir) => {
    /** @type {import("node:fs").Dirent[]} */
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (entry.name !== ".git") queue.push(full);
      } else list(full);
    }
  };

  /** @param {string} dir */
  const listIgnoredGlobReaches = (dir) => {
    for (const entry of listing(dir, [
      "ls-files",
      "-z",
      "-o",
      "-i",
      "--exclude-standard",
      "--directory",
    ])) {
      const name = entry.replace(/\/$/, "");
      if (!globReaches(glob, name.slice(name.lastIndexOf("/") + 1))) continue;
      if (entry.endsWith("/")) queue.push(join(dir, name));
      else if (!isSymlink(join(dir, entry))) list(join(dir, entry));
    }
  };

  /** @param {string} dir */
  const listRepoDir = (dir) => {
    // DEBT: tracked files are never listed, so a committed secret file passes; list `ls-files -z -c` too if a repo ever commits one.
    for (const entry of listing(dir, ["ls-files", "-z", "-o", "--exclude-standard"])) {
      if (entry.endsWith("/")) queue.push(join(dir, entry.slice(0, -1)));
      else if (!isSymlink(join(dir, entry))) list(join(dir, entry));
    }
    for (const entry of listing(dir, ["ls-files", "-z", "-s"])) {
      if (entry.startsWith("160000 ")) queue.push(join(dir, entry.slice(entry.indexOf("\t") + 1)));
    }
    if (glob) listIgnoredGlobReaches(dir);
  };

  if (existsSync(join(root, ".git")) && !isRepoTop(root)) walkDir(root);
  else if (gitAt(root, ["rev-parse", "--is-inside-work-tree"]).stdout.trim() === "true") {
    // rg reads everything under an ignored directory named as its root, where ls-files lists nothing.
    const ignored = gitAt(root, ["check-ignore", "-q", "."]).status;
    if (ignored === 0) walkDir(root);
    else if (ignored === 1) listRepoDir(root);
    else cannotList(`git check-ignore failed in ${root}`);
  } else walkDir(root);
  for (let next = 0; next < queue.length; next++) {
    if (isRepoTop(queue[next])) listRepoDir(queue[next]);
    else walkDir(queue[next]);
  }
  return listed;
}

/**
 * @param {{ deny: boolean; mode: string; hint: string }} ctx
 * @param {RegExp} secret
 * @param {any} input
 * @param {string} cwd
 */
function decideGrep(ctx, secret, input, cwd) {
  let given = input.path ?? "";
  if (given === "") given = cwd;
  else if (given === "~" || given.startsWith("~/")) given = expandHome(given);
  else if (!isAbsolute(given) && cwd) given = join(cwd, given);
  const root = given === "" ? null : realDir(given);
  if (root === null) return;
  const home = realDir(process.env.HOME || "/") ?? "/";
  const broad = `This Grep searches ${root}, which holds credential files such as ~/.ssh and ~/.aws. Search a narrower path.`;
  if (root === "/" || `${home}/`.startsWith(`${root}/`)) return decide(ctx, broad);
  const cannot = (/** @type {string} */ why) =>
    decide(
      ctx,
      `The secret guard could not list what this Grep would read: ${why}. Search a narrower path.`,
    );
  const result = listInWorker({ secret, glob: input.glob ?? "", root });
  if ("timedOutIn" in result) {
    if (result.timedOutIn === "matching") decide(ctx, slowReason());
    else cannot(OVER_BUDGET);
    process.exit(0);
  }
  if ("error" in result) throw new Error(result.error);
  if ("cannot" in result) return cannot(result.cannot);
  if (result.found !== null)
    decide(
      ctx,
      `This Grep would read ${result.found}, a secret-bearing file. Search a path that does not hold it.`,
    );
}

const LISTING = 0;
const MATCHING = 1;
const DONE = 2;

/** @typedef {{ found: string | null } | { cannot: string } | { error: string }} Listing */

// DEBT: the exit waits for the worker, so a walk stuck in one blocking syscall (readdir on a hung mount) outlasts the hook timeout after the decision is written; list in a child process the guard can abandon if that is ever seen.
/**
 * @param {{ secret: RegExp; glob: string; root: string }} search
 * @returns {Listing | { timedOutIn: "listing" | "matching" }}
 */
function listInWorker({ secret, glob, root }) {
  const left = (/** @type {number} */ ms) => Math.max(0, ms - performance.now());
  const { port1, port2 } = new MessageChannel();
  const phase = new Int32Array(new SharedArrayBuffer(4));
  new Worker(new URL(import.meta.url), {
    workerData: {
      secret: secret.source,
      glob,
      root,
      deadline: Date.now() + left(LISTING_MS),
      port: port2,
      phase,
    },
    transferList: [port2],
  });
  if (Atomics.wait(phase, 0, LISTING, left(LISTING_MS)) === "timed-out")
    return { timedOutIn: "listing" };
  if (Atomics.wait(phase, 0, MATCHING, left(BUDGET_MS)) === "timed-out")
    return { timedOutIn: "matching" };
  return /** @type {Listing} */ (receiveMessageOnPort(port1)?.message);
}

function listingWorker() {
  const { secret, glob, root, deadline, port, phase } = workerData;
  const enter = (/** @type {number} */ next) => {
    Atomics.store(phase, 0, next);
    Atomics.notify(phase, 0);
  };
  /** @type {Listing} */
  let message;
  try {
    const listed = listSearched({ glob, root, deadline });
    const re = new RegExp(secret);
    enter(MATCHING);
    message = { found: listed.find((file) => re.test(normalise(file))) ?? null };
  } catch (e) {
    message =
      e instanceof CannotList
        ? { cannot: e.message }
        : { error: e instanceof Error ? e.message : String(e) };
  }
  port.postMessage(message);
  enter(DONE);
}

/**
 * @param {any} payload
 * @param {{ deny: boolean }} opts
 */
function main(payload, opts) {
  const tool = payload?.tool_name;
  if (!TOOLS.includes(tool)) return;
  const config = loadConfig();
  if (typeof config === "string") return decide({ deny: true, mode: "", hint: "" }, config);
  if (!config.enabled) return;
  const ctx = { deny: opts.deny, mode: payload.permission_mode ?? "", hint: config.hint };
  const forbidden = union([...FORBIDDEN, ...config.forbidden]);
  const secret = union([...KEYS_ONLY, ...config.keysOnly, ...FORBIDDEN, ...config.forbidden]);
  const input = payload.tool_input ?? {};
  /** @type {string} */
  let subject;
  if (tool === "Bash") subject = input.command ?? "";
  else if (tool === "NotebookEdit") subject = input.notebook_path ?? "";
  else if (tool === "Grep") subject = [input.path, input.glob].filter(Boolean).join(" ");
  else subject = input.file_path ?? "";
  if (subject === "" && tool !== "Grep") return;

  const text = normalise(subject);
  const keysRead = tool === "Bash" && maskedRead(subject, payload.cwd ?? "");
  /** @type {boolean} */
  let named;
  try {
    named = testInBudget(keysRead ? forbidden : secret, text);
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw e;
    return decide(ctx, slowReason());
  }
  if (named) return decide(ctx, NAMED_REASON);
  if (keysRead) return;
  if (tool === "Grep") return decideGrep(ctx, secret, input, payload.cwd ?? "");
  if (tool === "Bash" && dumpsEnvironment(text)) return decide(ctx, NAMED_REASON);
}

/** @param {string[]} argv */
function cli(argv) {
  if (argv[0] === "--tools") {
    process.stdout.write(`${TOOLS.join(" ")}\n`);
    return;
  }
  try {
    const payload = JSON.parse(readFileSync(0, "utf8"));
    main(payload, { deny: argv[0] === "--deny" });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    process.stderr.write(`secret-guard: ${message}; blocking this call\n`);
    process.exitCode = 2;
  }
}

if (isMainThread) cli(process.argv.slice(2));
else listingWorker();
