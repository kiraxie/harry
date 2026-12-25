/**
 * Every spawn uses the absolute path `resolveOnPath` finds, never the bare name:
 * execvp would search the cwd.
 *
 * codex writes its whole session transcript to stderr (prompt echo, every
 * command's output) — hundreds of KB on a real run — so stderr goes to the run's
 * log, never to the caller; a failure prints only the log's error lines and names
 * the log.
 *
 * One run, one agent: a missing CLI, a non-zero exit, a run past the time limit or
 * an absent/empty answer each throw. Falling back is `agent-slots.ts`'s job.
 */

import {
  type ChildProcess,
  type SpawnSyncOptions,
  type SpawnSyncReturns,
  spawn,
  spawnSync,
} from "node:child_process";
import {
  closeSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";

import { AGENTS, type AgentName, blockedReason, type Launch, type LaunchInput } from "./agents.ts";
import { notFoundError, resolveOnPath } from "./path-search.ts";
import { narrowOutput, partialPathOf } from "./run-files.ts";

/** A non-zero exit never means the CLI is missing: it ran and failed on its own terms. */
export function cliMissing(res: { error?: Error; status: number | null }): boolean {
  return (res.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}

export type AgentQuery =
  | readonly ["codex", "--version"]
  | readonly ["codex", "login", "status"]
  | readonly ["gemini", "--version"]
  | readonly ["gemini", "models"]
  | readonly ["claude", "--version"]
  | readonly ["claude", "auth", "status"];

export function queryAgent(
  [agent, ...args]: AgentQuery,
  options: SpawnSyncOptions,
): SpawnSyncReturns<string | Buffer> {
  const { cli } = AGENTS[agent];
  const command = resolveOnPath(cli, options.env ?? process.env);
  if (command === null) {
    const error = notFoundError(`spawnSync ${cli}`, cli);
    return { pid: 0, output: [], stdout: "", stderr: "", status: null, signal: null, error };
  }
  return spawnSync(command, args, options);
}

interface AgentResult {
  timedOut: boolean;
  status: number | null;
  signal: NodeJS.Signals | null;
  error?: Error;
}

const FORWARDED_SIGNALS: readonly NodeJS.Signals[] = ["SIGTERM", "SIGINT", "SIGHUP"];

const KILL_GRACE_MS = 5_000;

/**
 * Asynchronous, unlike `spawnSync`, so the companion can act on a signal while
 * the agent runs: a SIGTERM, SIGINT or SIGHUP (e.g. a Bash tool timeout) is sent on
 * to it, and then re-raised on the companion, which dies by it as it would
 * unhandled — even when the send fails.
 *
 * DEBT: the signal, and the time limit's kill, reach the agent's own pid only. The
 * real codex CLI (an npm node launcher) forwards it to its native binary itself, but
 * anything an agent leaves running outside that chain survives. Upgrade path: spawn
 * the agent as its own process group and signal the group — at the cost of taking it
 * out of the terminal's foreground group, so Ctrl-C would reach it only through us.
 */
function spawnAgent(
  { bin, args, stdin }: Launch,
  options: {
    cwd: string;
    outFd: number | "ignore";
    logFd: number;
    timeoutMs: number;
    onStop?: () => void;
  },
): Promise<AgentResult> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    const forward = (signal: NodeJS.Signals): void => {
      try {
        child.kill(signal);
      } catch {
        // Undeliverable here: the agent is left running, but the companion must still
        // die by the signal rather than by an uncaught exception in this handler.
      }
      try {
        options.onStop?.();
      } catch {
        // The caller's cleanup failed; the companion must still die by the signal.
      }
      stopForwarding();
      // No listener is left, so the default action applies: the companion dies by it.
      process.kill(process.pid, signal);
    };
    const stopForwarding = (): void => {
      for (const s of FORWARDED_SIGNALS) process.off(s, forward);
    };
    for (const s of FORWARDED_SIGNALS) process.on(s, forward);
    try {
      child = spawn(bin, args, {
        cwd: options.cwd,
        stdio: ["pipe", options.outFd, options.logFd],
      });
    } catch (err) {
      stopForwarding();
      throw err;
    }

    let timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;
    const limitTimer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS);
    }, options.timeoutMs);

    let spawnError: Error | undefined;
    let stdinError: Error | undefined;
    child.on("error", (err) => {
      spawnError ??= err;
    });
    // An agent exiting before it reads its prompt makes this write fail (EPIPE).
    child.stdin?.on("error", (err) => {
      stdinError ??= err;
    });
    child.stdin?.end(stdin);
    // `close` follows a spawn error too, and comes after stdin's own error.
    child.on("close", (code, signal) => {
      clearTimeout(limitTimer);
      clearTimeout(killTimer);
      stopForwarding();
      resolve({
        timedOut,
        status: spawnError ? null : code,
        signal,
        error: spawnError ?? stdinError,
      });
    });
  });
}

const FAILURE_TAIL_LINES = 40;

/**
 * What a failure prints in place of error lines when the log's tail has none.
 * The doors quote it verbatim, so it names no tail size that could drift.
 */
export const NO_ERROR_LINE = "No error line at the end of the agent's log.";

export class AgentRunError extends Error {
  /** Why it failed in the agent's own words, when it gave any. */
  readonly said?: string;

  constructor(message: string, said?: string) {
    super(message);
    this.name = "AgentRunError";
    this.said = said;
  }
}

/** Why a run failed, on one line: `ask`'s stdout contract is marker, blank line, reason. */
export function failureReason(err: unknown): string {
  const reason =
    err instanceof AgentRunError
      ? (err.said ?? err.message.replace(/\.$/, ""))
      : err instanceof Error
        ? err.message
        : String(err);
  return reason.replace(/\s+/g, " ").trim();
}

/**
 * The log's last {@link FAILURE_TAIL_LINES} lines — where codex puts its closing
 * `ERROR:` line. A lone CR ends a line too: a line redrawn in place must not
 * carry what follows its CR onto an error line.
 */
function logTail(logPath: string): string[] {
  const lines = readFileSync(logPath, "utf8").split(/\r\n|\n|\r/);
  if (lines.at(-1) === "") lines.pop();
  return lines.slice(-FAILURE_TAIL_LINES);
}

const MAX_LINE_BYTES = 1000;

const TRUNCATED = "…[truncated]";

// Walks whole code points, so the cut never splits one.
export function capLogLine(line: string): string {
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

/**
 * An error-shaped log line: codex's closing `ERROR:`, a pre-run `Error: …`, or
 * clap's `error: …`. Exact prefixes at column 0 of the raw line only — anything
 * looser (an indented `error:` in a JSON or YAML file codex echoed) lets the
 * transcript, which echoes files the model read, `.env` included, back out.
 */
const ERROR_LINE_RE = /^(?:ERROR|Error|error):/;

/**
 * Every control character except tab: C0, DEL and C1. Stripped from a printed
 * line so no terminal escape (ANSI/OSC, 7- or 8-bit) reaches the caller.
 */
const CONTROL_RE = /[^\P{Cc}\t]/gu;

const printable = (line: string): string => line.replace(CONTROL_RE, "").trimEnd();

function tailErrorLines(logPath: string): string[] {
  return logTail(logPath)
    .filter((l) => ERROR_LINE_RE.test(l))
    .map(printable)
    .map(capLogLine);
}

/**
 * Only error lines: the rest of the tail is transcript, and the caller's
 * stderr lands in its own transcript.
 */
function reportErrors(errors: readonly string[], logPath: string): void {
  const lines = errors.length > 0 ? errors : [NO_ERROR_LINE];
  process.stderr.write(`${lines.join("\n")}\nLog: ${logPath}\n`);
}

/** What an agent whose log is no transcript said last: claude prints its error on stdout. */
function lastWords(paths: readonly string[]): string | undefined {
  const lines = paths.flatMap((path) => logTail(path).map(printable).filter(Boolean));
  const line = lines.filter((l) => ERROR_LINE_RE.test(l)).at(-1) ?? lines.at(-1);
  return line === undefined ? undefined : capLogLine(line);
}

/** Puts what a failed run answered ahead of its log, so no file is left that reads as an answer. */
function moveIntoLog(partialPath: string, logPath: string): void {
  const written = readFileSync(partialPath);
  if (written.length > 0) {
    const newline = written.at(-1) === 0x0a ? "" : "\n";
    writeFileSync(logPath, Buffer.concat([written, Buffer.from(newline), readFileSync(logPath)]));
  }
  rmSync(partialPath);
}

export interface AgentRunInput extends LaunchInput {
  agent: AgentName;
  logPath: string;
  outputNoun: string;
  timeoutMs: number;
  // Called only when a forwarded signal stops the agent, and synchronously: the
  // companion re-raises the signal right after, so async work never finishes.
  onStop?: () => void;
}

function prepareLaunch(opts: AgentRunInput): Launch {
  const agent = AGENTS[opts.agent];
  const blocked = blockedReason(opts.agent);
  if (blocked) throw new AgentRunError(blocked);
  const cli = resolveOnPath(agent.cli, process.env);
  if (cli === null) throw new AgentRunError(agent.missing);
  return agent.launch(cli, { ...opts, outputPath: partialPathOf(opts.outputPath) });
}

export async function runAgent(opts: AgentRunInput): Promise<string> {
  const agent = AGENTS[opts.agent];
  let launch: Launch;
  try {
    launch = prepareLaunch(opts);
  } catch (err) {
    // The agent never ran, so the reserved log is empty and nothing names it.
    rmSync(opts.logPath, { force: true });
    throw err;
  }
  if (opts.reasoning && agent.reasoningIgnored) {
    process.stderr.write(`${agent.reasoningIgnored}\n`);
  }

  // Appending: an agent still writing when moveIntoLog rewrites the log must not
  // overwrite what was put there.
  const logFd = openSync(opts.logPath, "a", 0o600);
  // A file, not a pipe: a process the agent leaves running would hold a pipe open and
  // keep the run waiting past its time limit.
  const partialPath = partialPathOf(opts.outputPath);
  let partialFd: number | undefined;
  let res: AgentResult;
  try {
    partialFd = openSync(partialPath, "wx", 0o600);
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
      },
    });
  } catch (err) {
    // Thrown only when the agent never started, so both files are empty.
    for (const path of [opts.logPath, partialPath]) rmSync(path, { force: true });
    throw err;
  } finally {
    closeSync(logFd);
    if (partialFd !== undefined) closeSync(partialFd);
  }
  if (
    !res.timedOut &&
    !res.error &&
    res.status === 0 &&
    readFileSync(partialPath, "utf8").trim() !== ""
  ) {
    // Loud: a run whose output may stay readable by others does not succeed.
    narrowOutput(partialPath);
    renameSync(partialPath, opts.outputPath);
    const output = readFileSync(opts.outputPath, "utf8");
    // Ends with a newline so a marker the caller writes to stderr after it starts its own line.
    return output.endsWith("\n") ? output : `${output}\n`;
  }

  // Read before the move: codex's unfinished answer can quote files, so no line of it
  // may be taken for an error line of its log.
  const codexErrors = agent.logIsTranscript ? tailErrorLines(opts.logPath) : null;
  const said = codexErrors ? undefined : lastWords([partialPath, opts.logPath]);
  moveIntoLog(partialPath, opts.logPath);
  if (cliMissing(res)) {
    rmSync(opts.logPath, { force: true });
    throw new AgentRunError(agent.missing);
  }
  // An agent that ran and exited non-zero failed on its own terms: an EPIPE from
  // it exiting before reading its prompt (clap rejecting argv) is only a symptom,
  // so that case takes the exit path below, where its error line is reported.
  const spawnFailed = !res.timedOut && res.error && (res.status === null || res.status === 0);
  if (spawnFailed && statSync(opts.logPath).size === 0) {
    rmSync(opts.logPath);
    throw res.error;
  }

  reportErrors(codexErrors ?? tailErrorLines(opts.logPath), opts.logPath);
  if (res.timedOut) {
    const minutes = Math.round(opts.timeoutMs / 60_000);
    throw new AgentRunError(`${agent.runs} was stopped after ${minutes} minutes with no answer.`);
  }
  if (spawnFailed) throw res.error;
  if (res.status !== 0) {
    const how = res.status === null ? `signal ${res.signal}` : `exit ${res.status}`;
    throw new AgentRunError(
      `${agent.runs} failed (${how})${said ? `: ${said}` : "."}`,
      // Only the log's tail: earlier an `ERROR:` line is output of a command codex ran.
      codexErrors ? codexErrors.filter((l) => l.startsWith("ERROR:")).at(-1) : said,
    );
  }
  throw new AgentRunError(
    agent.answersOn === "file"
      ? `${agent.runs} exited 0 but wrote no ${opts.outputNoun} to ${opts.outputPath}.`
      : `${agent.runs} exited 0 but printed no ${opts.outputNoun}${said ? `: ${said}` : "."}`,
  );
}
