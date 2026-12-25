import type { Slot, Slots } from "../lib/agent-slots.ts";
import { AGENTS, type AgentName, blockedReason } from "../lib/agents.ts";
import { type AgentQuery, cliMissing, queryAgent } from "../lib/run-agent.ts";
import { CLIENT_NAME, PLUGIN_VERSION } from "../lib/version.ts";

export interface SetupOptions {
  slots: Slots;
  json?: boolean;
  cwd?: string;
  /** For each query of an agent's CLI. */
  timeoutMs: number;
}

interface AgentState {
  agent: AgentName;
  model: string | null;
  usable: boolean;
  version: string | null;
  detail: string;
  fix: string | null;
}

interface Call {
  timedOut: boolean;
  missing: boolean;
  status: number | null;
  lines: string[];
}

interface Probe {
  version: AgentQuery;
  versionLine: RegExp;
  login: AgentQuery;
  /** Picks the login line out of the output; absent when that output is not a status. */
  loginLine?: RegExp;
  fix: string;
}

const PROBES: Record<AgentName, Probe> = {
  codex: {
    version: ["codex", "--version"],
    versionLine: /^codex-cli\s+(\S+)/,
    login: ["codex", "login", "status"],
    loginLine: /\b(?:Not logged in|Logged in)\b/i,
    fix: "Run `codex login`.",
  },
  gemini: {
    version: ["gemini", "--version"],
    versionLine: /^(\d+\.\S+)/,
    login: ["gemini", "models"],
    fix: "Run `agy` once and sign in.",
  },
  claude: {
    version: ["claude", "--version"],
    versionLine: /^(\d+\.\S+)/,
    login: ["claude", "auth", "status"],
    fix: "Run `claude auth login`.",
  },
};

export const QUERY_TIMEOUT_MS = 30_000;

function call(cwd: string, query: AgentQuery, timeout: number): Call {
  const res = queryAgent(query, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
  });
  if (cliMissing(res)) return { missing: true, timedOut: false, status: null, lines: [] };
  const timedOut = (res.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  if (res.error && !timedOut) throw res.error;
  const lines = `${String(res.stderr ?? "")}\n${String(res.stdout ?? "")}`
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
  return { missing: false, timedOut, status: res.status, lines };
}

function inspect(cwd: string, { agent, model }: Slot, timeoutMs: number): AgentState {
  const probe = PROBES[agent];
  const state = (rest: Omit<AgentState, "agent" | "model">): AgentState => ({
    agent,
    model: model ?? null,
    ...rest,
  });
  const name = (query: AgentQuery): string => [AGENTS[agent].cli, ...query.slice(1)].join(" ");

  const hung = (query: AgentQuery, version: string | null): AgentState =>
    state({
      usable: false,
      version,
      detail: `${name(query)} gave no answer in ${Math.round(timeoutMs / 1000)} seconds.`,
      fix: "Check the network, then retry.",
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
    const detail = `${name(probe.version)} failed (exit ${versionCall.status}): ${versionCall.lines.at(-1) ?? ""}`;
    return state({ usable: false, version: null, detail, fix: "Reinstall the CLI." });
  }
  // Matched by content, not position: a CLI can print a startup warning first.
  const version =
    versionCall.lines.map((l) => probe.versionLine.exec(l)?.[1]).find(Boolean) ?? null;

  const loginCall = call(cwd, probe.login, timeoutMs);
  if (loginCall.timedOut) return hung(probe.login, version);
  // The exit code decides; the line is only the human-readable detail.
  const usable = loginCall.status === 0;
  const said = loginCall.lines.find((l) => probe.loginLine?.test(l));
  const detail = said ?? (usable ? "Signed in" : `${name(probe.login)} exited ${loginCall.status}`);
  return state({ usable, version, detail, fix: usable ? null : probe.fix });
}

function describe(title: string, state: AgentState | null): string[] {
  if (state === null) return [`### ${title}: none`, "", "No fallback, and no third debate voice."];
  const { cli, defaultModel } = AGENTS[state.agent];
  return [
    `### ${title}: ${state.agent}`,
    "",
    `**Usable:** ${state.usable ? "yes" : "no"}`,
    `**CLI:** ${cli} ${state.version ?? "(version unknown)"}`,
    `**Model:** ${state.model ?? defaultModel ?? `${cli}'s own setting`}`,
    `**Detail:** ${state.detail}`,
    ...(state.fix ? [`**Fix:** ${state.fix}`] : []),
  ];
}

export async function runSetup({
  slots,
  json,
  cwd = process.cwd(),
  timeoutMs,
}: SetupOptions): Promise<void> {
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
      ...describe("Third agent", third),
    ].join("\n"),
  );
}
