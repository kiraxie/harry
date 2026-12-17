import path from "node:path";

import { pluginRoot } from "../plugin-root.ts";
import { repoPath } from "./groups.ts";
import type { Place } from "./mutator.ts";
import { failureTail, runToolPython, type Tool, type ToolRun } from "./tools.ts";

/**
 * The overlay check: whether mutator's worker can measure a file at all, and which
 * tests its mutants run. It runs as the cap selects sites (src/lib/metrics/select.ts),
 * wired in by src/commands/metrics.ts. Once mutator checks the first itself, only the
 * NotMeasured verdict goes: the covering tests are still read from the canary run.
 */

/** A file mutator's worker cannot measure, so mutator never runs it. */
export interface NotMeasured {
  file: string;
  /** `baseline`: the tests fail in the worker without a mutant; `unseen`: no test sees the file there. */
  kind: "baseline" | "unseen";
  /** The worker baseline's output tail; empty for an unseen file. */
  tail: string;
}

/**
 * What each mutant of a measured file runs. `covering`: `command` runs the `files`
 * test files that reach it, then the whole suite. `whole`: the test command alone.
 */
export type MutantTests =
  | { kind: "covering"; command: string; files: number; note: string | null }
  | { kind: "whole"; why: string; note: string | null };

export type FileCheck = { rejected: NotMeasured } | { passed: MutantTests };

/**
 * The check's runs of the whole test command per file at most: the worker baseline, the
 * canary, the covering tests. A per-test map adds a run alone of each test file the canary fails.
 */
export const OVERLAY_CHECK_RUNS = 3;

const OVERLAY_VERDICTS = { baseline: ["pass", "fail"], canary: ["pass", "fail"] } as const;

/**
 * Checks `file` (relative to the group) in one worker that mutator's own code builds
 * (src/lib/metrics/overlay-check.py): a red worker baseline, or a canary that
 * breaks the file and leaves the tests green, means mutator's outcomes for it
 * would be false kills or false survivors. Else the tests its mutants run.
 * A check that exits non-zero or prints no verdict throws, as a mutator failure does.
 */
export function checkFile(
  tool: Tool,
  place: Place,
  file: string,
  testCommand: string | null,
  perTest: boolean,
): FileCheck {
  const { run, answer } = runOverlay(tool, [
    place.root,
    repoPath(place, file),
    testCommand ?? "",
    place.dir,
    perTest ? "map" : "",
  ]);
  const check = parseAnswer(answer, file);
  if (check === null) {
    throw new Error(
      `overlay check of ${file} exited ${run.status} with no verdict\n${failureTail(run)}`,
    );
  }
  return check;
}

/**
 * Mutator's default test command for `file` (relative to the group) with the group dir as
 * its root: rooted at the toplevel, mutator would find a marker above the package.
 */
export function defaultTestCommand(tool: Tool, place: Place, file: string): string {
  const { run, answer } = runOverlay(tool, [
    "default",
    place.root,
    repoPath(place, file),
    place.dir,
  ]);
  const command = (answer as { command?: unknown } | null)?.command;
  if (typeof command !== "string") {
    throw new Error(
      `the default test command of ${file} exited ${run.status} with none\n${failureTail(run)}`,
    );
  }
  return command;
}

function runOverlay(tool: Tool, args: string[]): { run: ToolRun; answer: unknown } {
  const script = path.join(pluginRoot(), "src", "lib", "metrics", "overlay-check.py");
  const run = runToolPython(tool, [script, ...args]);
  if (run.status !== 0) return { run, answer: null };
  try {
    return { run, answer: JSON.parse(run.stdout.trim().split("\n").at(-1) ?? "") };
  } catch {
    return { run, answer: null };
  }
}

function parseAnswer(answer: unknown, file: string): FileCheck | null {
  const v = answer as Record<string, unknown> | null;
  if (
    v === null ||
    typeof v !== "object" ||
    !OVERLAY_VERDICTS.baseline.some((b) => b === v.baseline) ||
    !OVERLAY_VERDICTS.canary.some((c) => c === v.canary) ||
    typeof v.tail !== "string"
  ) {
    return null;
  }
  if (v.baseline === "fail") return { rejected: { file, kind: "baseline", tail: v.tail } };
  if (v.canary === "pass") return { rejected: { file, kind: "unseen", tail: "" } };
  const passed = parseTests(v.tests);
  return passed === null ? null : { passed };
}

function parseTests(value: unknown): MutantTests | null {
  const t = value as Record<string, unknown> | null | undefined;
  const note = typeof t?.note === "string" ? t.note : null;
  if (typeof t?.why === "string") return { kind: "whole", why: t.why, note };
  if (typeof t?.command === "string" && Array.isArray(t.files)) {
    return { kind: "covering", command: t.command, files: t.files.length, note };
  }
  return null;
}
