import path from "node:path";

import { pluginRoot } from "../plugin-root.ts";
import { failureTail, runToolPython, type Tool } from "./tools.ts";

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
  | { kind: "covering"; command: string; files: number }
  | { kind: "whole"; why: string };

export type FileCheck = { rejected: NotMeasured } | { passed: MutantTests };

/** The check's runs per file at most: the worker baseline, the canary, the covering tests. */
export const OVERLAY_CHECK_RUNS = 3;

const OVERLAY_VERDICTS = { baseline: ["pass", "fail"], canary: ["pass", "fail"] } as const;

/**
 * Checks `file` (relative to `dir`) in one worker that mutator's own code builds
 * (src/lib/metrics/overlay-check.py): a red worker baseline, or a canary that
 * breaks the file and leaves the tests green, means mutator's outcomes for it
 * would be false kills or false survivors. Else the tests its mutants run.
 * A check that exits non-zero or prints no verdict throws, as a mutator failure does.
 */
export function checkFile(
  tool: Tool,
  dir: string,
  file: string,
  testCommand: string | null,
): FileCheck {
  const script = path.join(pluginRoot(), "src", "lib", "metrics", "overlay-check.py");
  const run = runToolPython(tool, [script, dir, file, testCommand ?? ""]);
  const answer = run.status === 0 ? parseAnswer(run.stdout, file) : null;
  if (answer === null) {
    throw new Error(
      `overlay check of ${file} exited ${run.status} with no verdict\n${failureTail(run)}`,
    );
  }
  return answer;
}

function parseAnswer(stdout: string, file: string): FileCheck | null {
  const last = stdout.trim().split("\n").at(-1) ?? "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(last);
  } catch {
    return null;
  }
  const v = parsed as Record<string, unknown> | null;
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
  if (typeof t?.why === "string") return { kind: "whole", why: t.why };
  if (typeof t?.command === "string" && Array.isArray(t.files)) {
    return { kind: "covering", command: t.command, files: t.files.length };
  }
  return null;
}
