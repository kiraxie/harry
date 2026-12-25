import type { AgentName } from "./agents.ts";
import { failureReason } from "./run-agent.ts";

/** Past the slowest answer seen (over 18 minutes); a run still going then is stuck. */
export const AGENT_TIME_LIMIT_MS = 30 * 60 * 1000;

export interface Slot {
  agent: AgentName;
  model?: string;
}

export interface Slots {
  second: Slot;
  third: Slot | null;
}

const DEFAULT_SECOND: AgentName = "codex";
const DEFAULT_THIRD: AgentName = "gemini";

export interface AgentSettings {
  second?: AgentName;
  secondModel?: string;
  third?: AgentName | "none";
  thirdModel?: string;
}

export function toSlots(settings: AgentSettings): Slots {
  const third = settings.third ?? DEFAULT_THIRD;
  return {
    second: { agent: settings.second ?? DEFAULT_SECOND, model: settings.secondModel },
    third: third === "none" ? null : { agent: third, model: settings.thirdModel },
  };
}

/** The slots to try, in order. The same agent twice would fail the same way twice. */
export function fallbackOrder({ second, third }: Slots): Slot[] {
  return third === null || third.agent === second.agent ? [second] : [second, third];
}

export const ANSWERED_BY = "Answered by";

export async function runInOrder(
  slots: readonly Slot[],
  attempt: (slot: Slot) => Promise<string>,
): Promise<string> {
  const failures: string[] = [];
  let last: unknown;
  for (const [i, slot] of slots.entries()) {
    try {
      const answer = await attempt(slot);
      const before = failures.length > 0 ? ` (${failures.join("; ")})` : "";
      process.stderr.write(`${ANSWERED_BY} ${slot.agent}${before}\n`);
      return answer;
    } catch (err) {
      last = err;
      failures.push(`${slot.agent} failed: ${failureReason(err)}`);
      const next = slots[i + 1];
      if (next) process.stderr.write(`${failures.at(-1)}\nTrying ${next.agent}…\n`);
    }
  }
  if (failures.length === 1) throw last;
  throw new Error(`No agent finished the run: ${failures.join("; ")}`);
}
