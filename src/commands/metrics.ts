import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { getRepoRoot, gitChecked } from "../lib/git.ts";
import {
  beforeComplexity,
  changedRanges,
  judge,
  renderJudged,
  renderOverBar,
  runCrapper,
  type Scored,
  scoreFiles,
} from "../lib/metrics/crapper.ts";
import { DRYER_SCOPE_NOTE, renderPairs, runDryer, touching } from "../lib/metrics/dryer.ts";
import {
  coveragePlan,
  type Group,
  groupFiles,
  groupTestCommand,
  repoPath,
  runCoverage,
  type TestPlan,
  testPlan,
  withOwnLcov,
} from "../lib/metrics/groups.ts";
import { withArtifactGuard } from "../lib/metrics/guard.ts";
import { Interrupted, rethrowInterrupt } from "../lib/metrics/interrupt.ts";
import {
  fileCost,
  mutatorCores,
  type Outcome,
  renderSurvivor,
  runMutator,
  scanSites,
} from "../lib/metrics/mutator.ts";
import {
  checkFile,
  defaultTestCommand,
  type MutantTests,
  type NotMeasured,
  OVERLAY_CHECK_RUNS,
} from "../lib/metrics/overlay.ts";
import {
  addedLines,
  changedSourceFiles,
  trackedFiles,
  trackedSourceFiles,
  withSnapshot,
} from "../lib/metrics/scope.ts";
import {
  findTool,
  isMissing,
  type Missing,
  TOOL_NAMES,
  type Tool,
  type ToolName,
} from "../lib/metrics/tools.ts";

export interface MetricsOptions {
  base?: string;
  out?: string;
  audit?: boolean;
  runTests?: boolean;
  plan?: boolean;
  only?: string;
  testCommand?: string;
  coverageCommand?: string;
  maxWorkers?: number;
  mutate?: string;
}

/** What a unit run takes from the command line beyond its base and output. */
interface UnitOptions {
  only: string | null;
  testCommand: string | null;
  coverageCommand: string | null;
  maxWorkers: number | null;
  mutate: string | null;
}

type Tools = Record<ToolName, Tool | Missing>;

export const FACTS_LISTS = {
  groupFailed: "failed:",
  notMeasured: "Not measured:",
} as const;

export const TOOLS_LABEL = "Tools:";

export const TOOL_STATES = {
  missing: "not installed",
  outdated: "outdated",
  notRequested: "not requested",
  skipped: "skipped",
  failed: "failed",
  ran: "ran",
} as const;

export const TOOL_COUNTS = {
  dryer: [],
  crapper: ["groups failed", "coverage failed", "no coverage"],
  mutator: ["coverage failed", "no coverage", "files not measured"],
} as const satisfies Record<ToolName, readonly string[]>;

type Counts<T extends ToolName> = Record<(typeof TOOL_COUNTS)[T][number], number>;

type ToolOutcome<T extends ToolName> =
  | { state: Exclude<keyof typeof TOOL_STATES, "ran"> }
  | { state: "ran"; counts: Counts<T> };

interface Report<T extends ToolName> {
  outcome: ToolOutcome<T>;
  text: string;
}

function outcomeText<T extends ToolName>(name: T, outcome: ToolOutcome<T>): string {
  const state = `${name} ${TOOL_STATES[outcome.state]}`;
  if (outcome.state !== "ran") return state;
  const counts: Record<string, number> = outcome.counts;
  const named = TOOL_COUNTS[name].filter((what) => counts[what] > 0);
  return named.length > 0
    ? `${state} (${named.map((what) => `${what}: ${counts[what]}`).join(", ")})`
    : state;
}

function failed(err: unknown, tool: Tool): string {
  return `${FACTS_LISTS.groupFailed} ${(err as Error).message.trim()} (tool commit ${tool.commit})`;
}

function attempt<R>(tool: Tool, body: () => R, onFailure: (text: string) => R): R {
  try {
    return body();
  } catch (err) {
    rethrowInterrupt(err);
    return onFailure(failed(err, tool));
  }
}

function attemptText(tool: Tool | Missing, body: (tool: Tool) => string): string {
  if (isMissing(tool)) return tool.missing;
  return attempt(
    tool,
    () => body(tool),
    (text) => text,
  );
}

function attemptReport<T extends ToolName>(
  tool: Tool | Missing,
  body: (tool: Tool) => Report<T>,
): Report<T> {
  if (isMissing(tool)) return { outcome: { state: tool.state }, text: tool.missing };
  return attempt<Report<T>>(
    tool,
    () => body(tool),
    (text) => ({ outcome: { state: "failed" }, text }),
  );
}

function section(name: ToolName, tool: Tool | Missing, text: string): string {
  const commit = isMissing(tool) ? "" : ` (${tool.commit.slice(0, 7)})`;
  return `## ${name}${commit}\n\n${text}\n`;
}

type Coverage =
  | { kind: "ready"; command: string }
  | { kind: "failed"; command: string; reason: string }
  | { kind: "none"; reason: string };

type CoverageOf = (group: Group) => Coverage;

function measureCoverage(root: string, group: Group, override: string | null): Coverage {
  const plan = coveragePlan(root, group, override);
  if ("skip" in plan) return { kind: "none", reason: plan.skip };
  const gap = runCoverage(path.join(root, group.dir), plan);
  return gap === null
    ? { kind: "ready", command: plan.label }
    : { kind: "failed", command: plan.label, reason: gap };
}

function coverageCounts(coverages: Coverage[]) {
  const of = (kind: Coverage["kind"]) => coverages.filter((c) => c.kind === kind).length;
  return { "coverage failed": of("failed"), "no coverage": of("none") };
}

const COVERAGE_HEADING = {
  crapper: { ready: (command: string) => `coverage: ${command}`, without: "complexity only" },
  mutator: { ready: () => "uncovered lines skipped", without: "no line skipped" },
};

function coverageHeading(name: keyof typeof COVERAGE_HEADING, coverage: Coverage): string {
  const { ready, without } = COVERAGE_HEADING[name];
  return coverage.kind === "ready" ? ready(coverage.command) : `${without}: ${coverage.reason}`;
}

function groupLabel(group: Group): string {
  return group.dir === "" ? "(repo root)" : group.dir;
}

/** A group dir as `--only` spells it: `.` for the repo root. */
function onlyName(dir: string): string {
  return dir === "" ? "." : dir;
}

function beforeRun(tool: Tool, root: string, base: string, groups: Group[]) {
  return withSnapshot(root, base, (snap) => {
    const complexity = (group: Group) => {
      const dir = path.join(snap, group.dir);
      const files = group.files.filter((f) => existsSync(path.join(dir, f)));
      return beforeComplexity(scoreFiles(tool, dir, files, null));
    };
    return new Map(groups.map((g) => [g, complexity(g)]));
  });
}

function namesakes(root: string, group: Group): string[] {
  const under = repoPath(group, "");
  const own = new Set(group.files);
  const names = new Set(group.files.map((f) => path.posix.basename(f)));
  return trackedFiles(root)
    .filter((f) => f.startsWith(under) && names.has(path.posix.basename(f)))
    .map((f) => f.slice(under.length))
    .filter((f) => !own.has(f));
}

function scoreGroup(tool: Tool, root: string, group: Group, coverage: Coverage): Scored[] {
  const others = coverage.kind === "ready" ? namesakes(root, group) : null;
  return scoreFiles(tool, path.join(root, group.dir), group.files, others);
}

function placeIn(group: Group): (entry: Scored) => string {
  return (e) => `${repoPath(group, e.file)}:${e.start}`;
}

function crapperGroup(
  tool: Tool,
  root: string,
  base: string,
  group: Group,
  before: Map<string, number>,
  coverage: Coverage,
): string {
  const hits = judge(scoreGroup(tool, root, group, coverage), before, (file) =>
    changedRanges(root, base, repoPath(group, file)),
  );
  const lines = hits.map((h) => renderJudged(h, placeIn(group)));
  return lines.length > 0 ? lines.join("\n") : "No new or touched function crosses the bar.";
}

function groupSection(
  name: keyof typeof COVERAGE_HEADING,
  group: Group,
  coverage: Coverage,
  text: string,
): string {
  return `### ${groupLabel(group)} — ${coverageHeading(name, coverage)}\n\n${text}`;
}

function eachGroup(
  name: keyof typeof COVERAGE_HEADING,
  groups: Group[],
  tool: Tool,
  coverageOf: CoverageOf,
  body: (group: Group, coverage: Coverage) => string,
): { text: string; reported: Group[] } {
  const reported: Group[] = [];
  const parts = groups.map((group) => {
    const coverage = coverageOf(group);
    const text = attempt(
      tool,
      () => {
        const own = body(group, coverage);
        reported.push(group);
        return own;
      },
      (failure) => failure,
    );
    return groupSection(name, group, coverage, text);
  });
  return { text: parts.join("\n\n"), reported };
}

function checkoutPhase<R>(
  root: string,
  groups: Group[],
  covered: Group[],
  coverageCommand: string | null,
  body: (coverageOf: CoverageOf) => R,
): { result: R; problems: string[] } {
  const guarded = withArtifactGuard(root, ["", ...groups.map((g) => g.dir)], () => {
    const coverage = new Map<Group, Coverage>(
      covered.map((g) => [g, measureCoverage(root, g, coverageCommand)]),
    );
    return body((group) => coverage.get(group) as Coverage);
  });
  return {
    result: guarded.result,
    problems: [
      ...guarded.leftovers.map((l) => `left in the checkout: ${l}`),
      ...guarded.unrestored.map((u) => `not restored: ${u}`),
    ],
  };
}

/** The facts file's last line: the run's exit code, which executing's Resuming reads. */
export const exitLine = (code: 0 | 1): string => `Exit: ${code}`;

function writeFacts(file: string, header: string, sections: string[], problems: string[]): void {
  const facts = ["# Metrics facts", "", header, "", ...sections];
  const code = problems.length > 0 ? 1 : 0;
  if (code === 1) {
    facts.push("## Checkout", "", ...problems.map((p) => `- ${p}`), "");
    console.error(`metrics changed the checkout:\n${problems.join("\n")}`);
    process.exitCode = code;
  }
  facts.push(exitLine(code), "");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, facts.join("\n"));
}

function loadTools(): Tools {
  return Object.fromEntries(TOOL_NAMES.map((n) => [n, findTool(n)])) as Tools;
}

function headOf(root: string): string {
  return gitChecked(root, ["rev-parse", "HEAD"]).stdout.trim();
}

function survivorLines(group: Group, outcomes: Outcome[]): string {
  if (outcomes.length === 0) return "No mutant ran.";
  const survivors = outcomes.filter((o) => o.survived);
  if (survivors.length === 0) return "No mutant survived.";
  return survivors.map((s) => renderSurvivor(s, `${repoPath(group, s.file)}:${s.line}`)).join("\n");
}

/** Every site in every tracked file, with today's default test command. */
function auditMutator(root: string, groups: Group[], tool: Tool, coverageOf: CoverageOf): string {
  return eachGroup("mutator", groups, tool, coverageOf, (group, coverage) => {
    const command = testCommandOf(tool, root, group, testPlan(root, group, null));
    if ("skip" in command) return untestedText(command.skip);
    const ready = coverage.kind === "ready";
    const outcomes = withOwnLcov(root, group, ready, () =>
      runMutator(tool, { root, dir: group.dir }, group.files, ready, {
        testCommand: command.run,
        lines: null,
        maxWorkers: null,
      }),
    );
    return survivorLines(group, outcomes);
  }).text;
}

function auditCrapper(root: string, groups: Group[], tool: Tool, coverageOf: CoverageOf): string {
  return eachGroup("crapper", groups, tool, coverageOf, (group, coverage) =>
    renderOverBar(scoreGroup(tool, root, group, coverage), placeIn(group)),
  ).text;
}

/** The changed lines of each changed file by repo path, read before any tool runs. */
function changedLinesOf(root: string, base: string, groups: Group[]): Map<string, Set<number>> {
  return new Map(
    groups
      .flatMap((group) => group.files.map((file) => repoPath(group, file)))
      .map((rel) => [rel, addedLines(root, base, rel)]),
  );
}

const NOT_MEASURED: Record<NotMeasured["kind"], string> = {
  baseline: "not measured: tests fail in mutator's worker without a mutant",
  unseen: "not measured: no test sees this file in mutator's worker",
};

type Unmeasured = NotMeasured | { file: string; kind: "untested"; why: string };

function untestedText(why: string): string {
  return `not measured: ${why}`;
}

function fileLines(group: Group, file: string, text: string): string[] {
  const [first, ...rest] = text.split("\n");
  return [`- ${repoPath(group, file)}: ${first}`, ...rest.map((l) => `    ${l}`)];
}

function notMeasuredText(n: Unmeasured): string {
  if (n.kind === "untested") return untestedText(n.why);
  return n.tail === "" ? NOT_MEASURED[n.kind] : `${NOT_MEASURED[n.kind]}\n${n.tail}`;
}

function testCommandText(command: GroupCommand): string {
  if ("skip" in command) return "none";
  return command.shown === null ? "mutator's default for the language" : `\`${command.shown}\``;
}

function mutantTestsText(t: MutantTests): string {
  const map = t.note === null ? "" : ` (the canary's list: ${t.note})`;
  return t.kind === "covering"
    ? `${count(t.files, "covering test file")}${map}, then the whole suite to confirm a survivor`
    : `the whole suite${map}: ${t.why}`;
}

function noPerTestMap(group: Group, coverageCommand: string | null): string | null {
  if (coverageCommand !== null) return "--coverage-command is given";
  return group.kind !== "node" ? "not a Node group" : null;
}

interface TestCommand {
  /** The command as the user or the default gives it, null for mutator's own default. */
  shown: string | null;
  /** The string the overlay check and mutator run from the worker's root. */
  run: string | null;
}

type GroupCommand = TestCommand | { skip: string };

/** A group whose default test command cannot be resolved is skipped like one with no test script. */
function testCommandOf(tool: Tool, root: string, group: Group, plan: TestPlan): GroupCommand {
  if ("skip" in plan) return plan;
  let shown = plan.command;
  if (shown === null && group.dir !== "") {
    try {
      shown = defaultTestCommand(tool, { root, dir: group.dir }, group.files[0] as string);
    } catch (err) {
      rethrowInterrupt(err);
      return { skip: err instanceof Error ? err.message : String(err) };
    }
  }
  return { shown, run: shown === null ? null : groupTestCommand(group, shown) };
}

/** The one file `--mutate` names. */
interface Target {
  group: Group;
  /** Relative to the group. */
  file: string;
  at: string;
}

function targetOf(groups: Group[], mutate: string | null, only: string | null): Target | null {
  if (mutate === null) return null;
  const at = path.posix.normalize(mutate);
  for (const group of groups) {
    const file = group.files.find((f) => repoPath(group, f) === at);
    if (file !== undefined) return { group, file, at };
  }
  const scope = only === null ? "" : ` under --only ${only}`;
  throw new Error(
    `--mutate ${mutate} is not a changed source file${scope}; it takes one repo-relative path.`,
  );
}

const NOT_REQUESTED = "not requested: `--mutate <file>` runs it on one changed source file";

/** Runs every site on the target's changed lines, once its overlay check passes. */
function unitMutator(
  root: string,
  target: Target,
  lines: Set<number>,
  opts: UnitOptions,
  tool: Tool,
  coverage: Coverage,
): Report<"mutator"> {
  const { group, file } = target;
  const place = { root, dir: group.dir };
  const sites = scanSites(tool, place, file, lines);
  const command = testCommandOf(tool, root, group, testPlan(root, group, opts.testCommand));
  const noMap = noPerTestMap(group, opts.coverageCommand);

  let notMeasured: Unmeasured | null = null;
  let tests: MutantTests | null = null;
  if ("skip" in command) {
    if (sites.length > 0) notMeasured = { file, kind: "untested", why: command.skip };
  } else if (sites.length > 0) {
    const check = checkFile(tool, place, file, command.run, noMap === null);
    if ("rejected" in check) notMeasured = check.rejected;
    else tests = check.passed;
  }

  const ready = coverage.kind === "ready";
  const outcomes =
    tests === null || "skip" in command
      ? []
      : withOwnLcov(root, group, ready, () =>
          runMutator(tool, place, [file], ready, {
            testCommand: tests.kind === "covering" ? tests.command : command.run,
            lines: [...new Set(sites)],
            maxWorkers: opts.maxWorkers,
          }),
        );
  const uncovered = tests === null ? 0 : sites.length - outcomes.length;
  const facts = [
    `Test command: ${testCommandText(command)} · Coverage command: ${coverage.kind === "none" ? "none" : `\`${coverage.command}\``}`,
    `Sites on changed lines: ${sites.length} · run: ${outcomes.length} · not run (uncovered): ${uncovered} · not measured: ${notMeasured === null ? 0 : sites.length}`,
    "",
    survivorLines(group, outcomes),
  ];
  if (tests !== null && outcomes.length > 0) {
    facts.push("", "Tests per mutant:", ...fileLines(group, file, mutantTestsText(tests)));
    if (noMap !== null)
      facts.push(`No per-test coverage map: ${noMap}, so covering lists are the canary's.`);
  }
  if (notMeasured !== null) {
    facts.push(
      "",
      FACTS_LISTS.notMeasured,
      ...fileLines(group, file, notMeasuredText(notMeasured)),
    );
  }
  return {
    outcome: {
      state: "ran",
      counts: {
        ...coverageCounts([coverage]),
        "files not measured": notMeasured === null ? 0 : 1,
      },
    },
    text: groupSection("mutator", group, coverage, facts.join("\n")),
  };
}

function unitCrapper(
  root: string,
  base: string,
  groups: Group[],
  tool: Tool,
  coverageOf: CoverageOf,
): Report<"crapper"> {
  const before = beforeRun(tool, root, base, groups);
  const { text, reported } = eachGroup("crapper", groups, tool, coverageOf, (group, coverage) =>
    crapperGroup(tool, root, base, group, before.get(group) as Map<string, number>, coverage),
  );
  if (reported.length === 0) return { outcome: { state: "failed" }, text };
  return {
    outcome: {
      state: "ran",
      counts: {
        "groups failed": groups.length - reported.length,
        ...coverageCounts(reported.map(coverageOf)),
      },
    },
    text,
  };
}

/** The groups a unit run covers; --coverage-command needs them all in one directory. */
function scopeGroups(groups: Group[], opts: UnitOptions): Group[] {
  const names = (gs: Group[]) => [...new Set(gs.map((g) => onlyName(g.dir)))];
  let scoped = groups;
  if (opts.only !== null) {
    const dir = path.posix.normalize(opts.only).replace(/^\.\/|\/$/g, "");
    scoped = groups.filter((g) => g.dir === (dir === "." ? "" : dir));
    if (scoped.length === 0) {
      const known = names(groups);
      throw new Error(
        `--only ${opts.only} matches no group with changed source files${known.length > 0 ? ` (groups: ${known.join(", ")})` : ""}.`,
      );
    }
  }
  const dirs = names(scoped);
  if (opts.coverageCommand !== null && dirs.length > 1) {
    throw new Error(
      `--coverage-command applies to one group directory, and ${dirs.length} are in scope: ${dirs.join(", ")}. Pick one with --only <dir>.`,
    );
  }
  return scoped;
}

interface UnitScope {
  root: string;
  base: string;
  changed: string[];
  groups: Group[];
  target: Target | null;
}

function unitScope(cwd: string, baseRef: string, opts: UnitOptions): UnitScope {
  const root = getRepoRoot(cwd);
  const base = gitChecked(root, ["merge-base", baseRef, "HEAD"]).stdout.trim();
  const changed = changedSourceFiles(root, base);
  const groups = scopeGroups(changed.length > 0 ? groupFiles(root, changed) : [], opts);
  return { root, base, changed, groups, target: targetOf(groups, opts.mutate, opts.only) };
}

/** The groups whose coverage run a tool reads: crapper every one, mutator its file's. */
function coveredGroups(crapper: Tool | Missing, groups: Group[], target: Group | null): Group[] {
  if (!isMissing(crapper)) return groups;
  return target === null ? [] : [target];
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** What mutator adds to an estimate, with the lines that explain it. */
function planMutator(
  tool: Tool,
  root: string,
  base: string,
  target: Target,
  opts: UnitOptions,
  cores: number,
): { lines: string[]; estimate: string } {
  const { group, file, at } = target;
  const lines = addedLines(root, base, at);
  const sites = scanSites(tool, { root, dir: group.dir }, file, lines).length;
  const plan = testPlan(root, group, opts.testCommand);
  const runs = sites > 0 && !("skip" in plan);
  const cost = runs ? fileCost(sites, opts.maxWorkers, cores) : { workers: 0, rounds: 0 };
  const checkRuns = runs ? OVERLAY_CHECK_RUNS : 0;
  const untested = "skip" in plan ? `, ${untestedText(plan.skip)}` : "";
  const perTest =
    runs && noPerTestMap(group, opts.coverageCommand) === null
      ? "; and one run alone of each test file the check finds loading it, which Estimate: does not count"
      : "";
  return {
    lines: [
      "Mutation sites before coverage (a run skips uncovered lines), the workers and rounds they take, and the runs that first check the file in mutator's worker:",
      `- ${at}: ${sites} on changed lines, ${count(cost.workers, "worker")}, ${count(cost.rounds, "round")}, ${count(checkRuns, "check run")}${untested}${perTest}`,
      "The estimate assumes the file passes the overlay check; when it does not, none of its mutants run.",
      "A round is one test-command run when the mutants run the whole suite. When the covering tests run first, a mutant they kill costs less, and a survivor and the baseline up to two.",
    ],
    // A check run is one test-command run on its own, so it costs one round's time.
    estimate: `${count(runs ? 1 : 0, "baseline")} + ${count(cost.rounds + checkRuns, "test-command round")} (${cost.rounds} for mutants, ${checkRuns} for overlay checks)`,
  };
}

/** Read-only: the coverage runs and the mutator work a run would take, and the machine's capacity. */
function runPlan(cwd: string, baseRef: string, opts: UnitOptions): void {
  const { root, base, groups, target } = unitScope(cwd, baseRef, opts);
  const { crapper, mutator } = loadTools();
  const cores = mutatorCores();
  const lines: string[] = [];
  let estimate = "none (no changed source files)";
  if (target === null) lines.push(`- mutator ${NOT_REQUESTED}`);
  else if (isMissing(mutator)) lines.push(`- mutator ${mutator.missing}`);
  if (groups.length > 0) {
    const mutated = target !== null && !isMissing(mutator) ? { target, tool: mutator } : null;
    const coverageRuns = coveredGroups(crapper, groups, mutated?.target.group ?? null).filter(
      (g) => !("skip" in coveragePlan(root, g, opts.coverageCommand)),
    ).length;
    estimate = count(coverageRuns, "coverage run");
    if (mutated !== null) {
      const plan = planMutator(mutated.tool, root, base, mutated.target, opts, cores);
      lines.push(...plan.lines);
      estimate += ` + ${plan.estimate}`;
    }
  }
  const [one, five] = os.loadavg();
  lines.push(
    `Cores: ${cores}`,
    `Load average: 1 min ${one.toFixed(2)} · 5 min ${five.toFixed(2)}`,
    `Estimate: ${estimate}`,
  );
  console.log(lines.join("\n"));
}

async function runUnit(
  cwd: string,
  baseRef: string,
  out: string,
  opts: UnitOptions,
): Promise<void> {
  const { root, base, changed, groups, target } = unitScope(cwd, baseRef, opts);
  const head = headOf(root);
  const changedLines = changedLinesOf(root, base, groups);
  const tools = loadTools();
  const none = {
    outcome: { state: "skipped" as const },
    text: "skipped: no changed source files",
  };
  const inScope = new Set(groups.flatMap((g) => g.files.map((f) => repoPath(g, f))));

  const dryer = attemptReport<"dryer">(tools.dryer, (tool) => {
    if (inScope.size === 0) return none;
    const pairs = withSnapshot(root, head, (dir) => runDryer(tool, dir));
    const hits = renderPairs(touching(pairs, inScope), "No duplicate pair touches a changed file.");
    return { outcome: { state: "ran", counts: {} }, text: `${hits}\n\n${DRYER_SCOPE_NOTE}` };
  });

  const notRequested: Report<"mutator"> = {
    outcome: { state: "notRequested" },
    text: NOT_REQUESTED,
  };
  const covered = coveredGroups(
    tools.crapper,
    groups,
    isMissing(tools.mutator) ? null : (target?.group ?? null),
  );
  const { result, problems } =
    groups.length === 0
      ? {
          result: {
            crapper: attemptReport<"crapper">(tools.crapper, () => none),
            mutator: notRequested,
          },
          problems: [],
        }
      : checkoutPhase(root, groups, covered, opts.coverageCommand, (coverageOf) => ({
          crapper: attemptReport(tools.crapper, (tool) =>
            unitCrapper(root, base, groups, tool, coverageOf),
          ),
          mutator:
            target === null
              ? notRequested
              : attemptReport(tools.mutator, (tool) =>
                  unitMutator(
                    root,
                    target,
                    changedLines.get(target.at) as Set<number>,
                    opts,
                    tool,
                    coverageOf(target.group),
                  ),
                ),
        }));
  const { crapper, mutator } = result;
  const states = [
    outcomeText("dryer", dryer.outcome),
    outcomeText("crapper", crapper.outcome),
    outcomeText("mutator", mutator.outcome),
  ].join(" · ");

  const only = opts.only === null ? "" : ` · Only: ${opts.only}`;
  const mutate = target === null ? "" : ` · Mutate: ${target.at}`;
  writeFacts(
    path.resolve(cwd, out),
    `Base: ${baseRef} (branch point ${base.slice(0, 7)}) · Head: ${head.slice(0, 7)} · Changed source files: ${changed.length}${only}${mutate}\n\n${TOOLS_LABEL} ${states}`,
    [
      section("dryer", tools.dryer, dryer.text),
      section("crapper", tools.crapper, crapper.text),
      target === null
        ? `## mutator\n\n${mutator.text}\n`
        : section("mutator", tools.mutator, mutator.text),
    ],
    problems,
  );
}

function copyFrom(dir: string, rel: string, to: string): void {
  mkdirSync(path.dirname(to), { recursive: true });
  copyFileSync(path.join(dir, rel), to);
}

async function runAudit(cwd: string, out: string, runTests: boolean): Promise<void> {
  const root = getRepoRoot(cwd);
  const head = headOf(root);
  const tools = loadTools();
  const outDir = path.resolve(cwd, out);
  mkdirSync(outDir, { recursive: true });

  const dryer = attemptText(tools.dryer, (tool) => {
    const pairs = withSnapshot(root, head, (dir) => {
      const found = runDryer(tool, dir);
      if (existsSync(path.join(dir, ".metrics/dry.edn"))) {
        copyFrom(dir, ".metrics/dry.edn", path.join(outDir, "dry.edn"));
      }
      return found;
    });
    return `${renderPairs(pairs, "No duplicate pair found.")}\n\n${DRYER_SCOPE_NOTE}`;
  });

  const groups = runTests ? groupFiles(root, trackedSourceFiles(root)) : [];
  const covered = isMissing(tools.crapper) && isMissing(tools.mutator) ? [] : groups;
  const { result: inCheckout, problems } =
    groups.length === 0
      ? { result: null, problems: [] }
      : checkoutPhase(root, groups, covered, null, (coverageOf) => ({
          crapper: attemptText(tools.crapper, (tool) =>
            auditCrapper(root, groups, tool, coverageOf),
          ),
          mutator: attemptText(tools.mutator, (tool) =>
            auditMutator(root, groups, tool, coverageOf),
          ),
        }));
  const noSource = "skipped: no tracked source files";

  const complexity = attemptText(tools.crapper, (tool) =>
    withSnapshot(root, head, (dir) => {
      const entries = runCrapper(tool, dir);
      copyFrom(dir, ".metrics/crap.edn", path.join(outDir, "crap.edn"));
      return renderOverBar(entries);
    }),
  );
  const crapper = isMissing(tools.crapper)
    ? tools.crapper.missing
    : [
        `### complexity only, tracked files at ${head.slice(0, 7)}\n\n${complexity}`,
        ...(runTests ? [inCheckout?.crapper ?? noSource] : []),
      ].join("\n\n");
  const notRun = runTests
    ? noSource
    : "skipped: runs only with --run-tests (it runs the test suite once per mutant)";
  const mutator = isMissing(tools.mutator)
    ? tools.mutator.missing
    : (inCheckout?.mutator ?? notRun);

  writeFacts(
    path.join(outDir, "metrics.md"),
    `Audit of ${head.slice(0, 7)} (tracked files)${runTests ? " · with --run-tests" : ""}`,
    [
      section("dryer", tools.dryer, dryer),
      section("crapper", tools.crapper, crapper),
      section("mutator", tools.mutator, mutator),
    ],
    problems,
  );
}

export async function runMetrics(cwd: string, options: MetricsOptions): Promise<void> {
  try {
    await dispatch(cwd, options);
  } catch (err) {
    if (!(err instanceof Interrupted)) throw err;
    console.error(err.message);
    process.exitCode = err.exitCode;
  }
}

/** The flags only a unit run (`--base`) takes, by option name. */
const UNIT_ONLY: [keyof MetricsOptions, string][] = [
  ["plan", "--plan"],
  ["only", "--only"],
  ["testCommand", "--test-command"],
  ["coverageCommand", "--coverage-command"],
  ["maxWorkers", "--max-workers"],
  ["mutate", "--mutate"],
];

/** The flags only mutator reads. */
const MUTATE_ONLY: [keyof MetricsOptions, string][] = [
  ["testCommand", "--test-command"],
  ["maxWorkers", "--max-workers"],
];

async function dispatch(cwd: string, options: MetricsOptions): Promise<void> {
  if (options.audit) {
    if (options.base) throw new Error("metrics --audit takes no --base.");
    const given = UNIT_ONLY.find(([key]) => options[key] !== undefined && options[key] !== false);
    if (given) throw new Error(`${given[1]} applies only to metrics --base.`);
    if (!options.out) throw new Error("metrics requires --out <file|dir>.");
    return runAudit(cwd, options.out, options.runTests === true);
  }
  if (options.runTests) throw new Error("--run-tests applies only to metrics --audit.");
  if (!options.base) throw new Error("metrics requires --base <ref> (or --audit).");
  const opts: UnitOptions = {
    only: options.only ?? null,
    testCommand: options.testCommand ?? null,
    coverageCommand: options.coverageCommand ?? null,
    maxWorkers: options.maxWorkers ?? null,
    mutate: options.mutate ?? null,
  };
  const unused = MUTATE_ONLY.find(([key]) => options[key] !== undefined);
  if (opts.mutate === null && unused)
    throw new Error(`${unused[1]} applies only with --mutate <file>.`);
  if (options.plan) {
    if (options.out) throw new Error("metrics --plan writes no file; drop --out.");
    return runPlan(cwd, options.base, opts);
  }
  if (!options.out) throw new Error("metrics requires --out <file|dir>.");
  return runUnit(cwd, options.base, options.out, opts);
}
