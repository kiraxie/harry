/**
 * The stdout contract `/debate` depends on: success prints the answer file
 * verbatim; ANY failure prints `# Ask Failed`, a blank line and one reason line,
 * and exits non-zero — a consumer relaying stdout verbatim must never be able
 * to pass a failure off as an answer.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AGENT_TIME_LIMIT_MS,
  fallbackOrder,
  runInOrder,
  type Slot,
  type Slots,
} from "../lib/agent-slots.ts";
import type { ReasoningEffort } from "../lib/agents.ts";
import { resolveTextFlag } from "../lib/context.ts";
import { failureReason, runAgent } from "../lib/run-agent.ts";
import { pruneRunFiles, reserveRunFiles } from "../lib/run-files.ts";
import { ensureDir, resolveStateDir } from "../lib/state.ts";

export interface AskOptions {
  prompt: string;
  slots: Slots;
  /** One voice of a debate: this slot alone, with no fallback. */
  only?: keyof Slots;
  reasoning?: ReasoningEffort;
  context?: string;
  isolated?: boolean;
}

const ASK_FAILED_MARKER = "# Ask Failed";

const ASK_PREFIX = "ask";

const ASK_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Opens every ask prompt. Each agent is a coding harness running in
 * the user's cwd, so without this the model treats a question as a task and
 * wanders the repo; `/debate` needs one independent voice answering from what it
 * was given.
 */
export const ASK_PREAMBLE = [
  "You are one independent voice being consulted on a question.",
  "Answer from this prompt and any Background given below.",
  "Do not explore the working directory or run commands unless the prompt explicitly asks about files in it.",
  "Be concrete and decisive; state your key assumptions and the strongest counter-argument to your own position.",
].join(" ");

function buildAskPrompt(prompt: string, context: string | undefined): string {
  if (!context) return `${ASK_PREAMBLE}\n\n${prompt}\n`;
  return `${ASK_PREAMBLE}\n\n## Background (settled facts from the working session)\n\n${context}\n\n## Prompt\n\n${prompt}\n`;
}

function slotsToRun({ slots, only }: AskOptions): Slot[] {
  if (only === undefined) return fallbackOrder(slots);
  const slot = slots[only];
  if (slot === null) throw new Error(`ask: the ${only} agent is set to none`);
  return [slot];
}

function removeIsolatedDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    process.stderr.write(
      `ask: could not remove ${dir}: ${err instanceof Error ? err.message : String(err)}\n`,
    );
  }
}

async function ask(cwd: string, options: AskOptions): Promise<void> {
  const prompt = options.prompt.trim();
  if (!prompt) throw new Error("ask: empty prompt");
  const slots = slotsToRun(options);

  // Strict: a model silently missing its facts would answer a different question.
  const context = resolveTextFlag(cwd, "--context", options.context);

  // Every run leaves an answer .md and a transcript .log (up to ~1 MB); runs
  // older than a week are pruned first so asks/ does not grow without bound.
  const dir = join(resolveStateDir(cwd), "asks");
  ensureDir(dir);
  pruneRunFiles(dir, ASK_PREFIX, ASK_RETENTION_MS);

  // DEBT: a SIGKILL, or a signal outside run-agent's forwarding window (before it
  // starts or after the agent exits), skips both cleanups and leaves the empty dir in
  // tmpdir; nothing holds data there, so the OS tmp cleaner is the ceiling. Upgrade
  // if leftovers pile up: sweep stale empty harry-ask-* dirs at the start of a run,
  // as pruneRunFiles does for run files.
  const agentCwd = options.isolated ? mkdtempSync(join(tmpdir(), "harry-ask-")) : cwd;
  const isolated = agentCwd !== cwd;
  let log = "";
  let answer: string;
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
        onStop: isolated ? () => removeIsolatedDir(agentCwd) : undefined,
      });
    });
  } finally {
    if (isolated) removeIsolatedDir(agentCwd);
  }
  process.stdout.write(answer);
  process.stderr.write(`Log: ${log}\n`);
}

/**
 * Reports its own failures and sets a non-zero exit instead of throwing, so the
 * reason reaches stderr once. `Fatal error:` (companion's top-level handler) stays
 * reserved for argument errors caught before ask runs, as the doors document.
 */
export async function runAsk(cwd: string, options: AskOptions): Promise<void> {
  try {
    await ask(cwd, options);
  } catch (err) {
    const reason = failureReason(err);
    process.stdout.write(`${ASK_FAILED_MARKER}\n\n${reason}\n`);
    process.stderr.write(`Ask failed: ${reason}\n`);
    process.exitCode = 1;
  }
}
