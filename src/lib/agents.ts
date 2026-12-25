import { realpathSync } from "node:fs";

import { geminiSandboxProfile } from "./gemini-sandbox.ts";
import { getRepoDirs } from "./git.ts";
import { resolveOnPath } from "./path-search.ts";

export const AGENT_NAMES = ["codex", "gemini", "claude"] as const;
export type AgentName = (typeof AGENT_NAMES)[number];

export type ReasoningEffort = "low" | "medium" | "high" | "xhigh";

export const REASONING_EFFORTS: readonly ReasoningEffort[] = ["low", "medium", "high", "xhigh"];

export interface LaunchInput {
  cwd: string;
  prompt: string;
  outputPath: string;
  model?: string;
  reasoning?: ReasoningEffort;
  skipGitRepoCheck?: boolean;
  /** Dirs outside `cwd` the agent may read: only claude is held to its cwd. */
  readDirs?: readonly string[];
}

export interface Launch {
  bin: string;
  args: string[];
  stdin: string;
}

export class AgentBlockedError extends Error {}

interface Agent {
  cli: string;
  runs: string;
  missing: string;
  /** False when the prompt has to carry the change itself. */
  runsCommands: boolean;
  answersOn: "file" | "stdout";
  /** codex's log is its transcript, so only an error-shaped line may leave it. */
  logIsTranscript: boolean;
  reasoningIgnored?: string;
  /** The model harry passes when none is set; absent, the CLI's own setting decides. */
  defaultModel?: string;
  launch: (cli: string, input: LaunchInput) => Launch;
}

function launchCodex(cli: string, input: LaunchInput): Launch {
  const args = ["exec", "--ephemeral", "-s", "read-only"];
  if (input.skipGitRepoCheck) args.push("--skip-git-repo-check");
  args.push("-o", input.outputPath);
  if (input.model) args.push("-m", input.model);
  if (input.reasoning) args.push("-c", `model_reasoning_effort="${input.reasoning}"`);
  args.push("-");
  return { bin: cli, args, stdin: input.prompt };
}

const GEMINI_SETTINGS = JSON.stringify({
  enableTerminalSandbox: false,
  permissions: { allow: ["command(*)", "read_file(*)"], deny: ["write_file(*)"] },
});

/** The absolute path of `sandbox-exec`, or the reason Gemini cannot be held read-only here. */
export function geminiSandbox(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string {
  if (platform !== "darwin") {
    throw new AgentBlockedError(
      "Gemini runs on macOS only: agy has no read-only mode, and harry holds it with macOS's sandbox-exec.",
    );
  }
  const sandbox = resolveOnPath("sandbox-exec", env);
  if (sandbox === null) {
    throw new AgentBlockedError(
      "sandbox-exec was not found on PATH, so Gemini was not started: agy has no read-only mode of its own.",
    );
  }
  return sandbox;
}

/** Why the agent must not start here, whether or not its CLI is installed. */
export function blockedReason(agent: AgentName): string | null {
  if (agent !== "gemini") return null;
  try {
    geminiSandbox(process.platform, process.env);
    return null;
  } catch (err) {
    if (err instanceof AgentBlockedError) return err.message;
    throw err;
  }
}

function launchGemini(cli: string, input: LaunchInput): Launch {
  const sandbox = geminiSandbox(process.platform, process.env);
  const profile = geminiSandboxProfile({
    agy: realpathSync(cli),
    sandboxExec: realpathSync(sandbox),
    protectedDirs: [input.cwd, ...getRepoDirs(input.cwd)].map((dir) => realpathSync(dir)),
  });
  const args = ["-p", profile, cli, "--settings", GEMINI_SETTINGS];
  // macOS refuses a sandbox inside a sandbox, so agy's own must be off or every command
  // it runs fails, and its default mode, auto, forces it on. harry's stops the edits.
  args.push("--mode", "accept-edits");
  if (input.model) args.push("--model", input.model);
  // agy takes its prompt from argv only: it does not read stdin.
  args.push("-p", input.prompt);
  return { bin: sandbox, args, stdin: "" };
}

function launchClaude(cli: string, input: LaunchInput): Launch {
  const args = [
    "-p",
    "--model",
    input.model ?? AGENTS.claude.defaultModel ?? "",
    "--restricted",
    "--safe-mode",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--tools",
    "Read,Grep,Glob",
  ];
  if (input.reasoning) args.push("--effort", input.reasoning);
  if (input.readDirs?.length) args.push("--add-dir", ...input.readDirs);
  return { bin: cli, args, stdin: input.prompt };
}

export const AGENTS: Record<AgentName, Agent> = {
  codex: {
    cli: "codex",
    runs: "codex exec",
    missing: "The Codex CLI was not found on PATH. Install it and run `codex login`, then retry.",
    runsCommands: true,
    answersOn: "file",
    logIsTranscript: true,
    launch: launchCodex,
  },
  gemini: {
    cli: "agy",
    runs: "agy -p",
    missing:
      "The Antigravity CLI (agy) was not found on PATH. Install it and sign in by running `agy` once, then retry.",
    runsCommands: true,
    answersOn: "stdout",
    logIsTranscript: false,
    reasoningIgnored:
      "--reasoning has no effect on Gemini: the effort is part of its model name (gemini-4-neon-high).",
    launch: launchGemini,
  },
  claude: {
    cli: "claude",
    runs: "claude -p",
    missing:
      "The Claude Code CLI was not found on PATH. Install it and run `claude auth login`, then retry.",
    runsCommands: false,
    answersOn: "stdout",
    logIsTranscript: false,
    defaultModel: "sonnet",
    launch: launchClaude,
  },
};
