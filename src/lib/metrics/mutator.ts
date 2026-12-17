import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { parseEdn } from "./edn.ts";
import { groupPath, repoPath } from "./groups.ts";
import { rethrowInterrupt } from "./interrupt.ts";
import { byPath } from "./scope.ts";
import { failureTail, runTool, type Tool } from "./tools.ts";

/** One mutant mutator ran, with the outcome its snapshot recorded. */
export interface Outcome {
  file: string;
  line: number;
  original: string;
  mutant: string;
  form: string;
  survived: boolean;
}

/** A mutation site `mutator --scan` lists; `file` is relative to the scanned root. */
export interface Site {
  file: string;
  line: number;
}

export interface MutatorRun {
  /** Null runs mutator's default for the language. */
  testCommand: string | null;
  /** Only mutations on these lines run; null runs every site. */
  lines: number[] | null;
  maxWorkers: number | null;
}

function lineAt(dir: string, file: string, byte: number): number {
  const buf = readFileSync(path.join(dir, file));
  let line = 1;
  for (let i = 0; i < byte && i < buf.length; i++) if (buf[i] === 0x0a) line++;
  return line;
}

function snapshots(dir: string): string[] {
  const root = path.join(dir, ".metrics", "mutate");
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".edn"))
    .map((f) => path.join(root, f));
}

const SCAN_HEADER = /^Scan: (\d+) mutation sites in (.+)$/;
// Each site line opens with a two-character mark, "* " when its function changed since
// the last snapshot; mutator may close the list with a "* marks …" legend.
const SCAN_SITE = /^[* ] (.+?):(\d+) /;

/**
 * Parses `mutator --scan` output for the handed `files`: a file whose listed sites
 * disagree with its own count, or a handed file without exactly one header, is an error.
 */
function parseScan(stdout: string, files: string[], tail: string): Site[] {
  const sites: Site[] = [];
  const headers = new Map<string, number>();
  let current: { file: string; expected: number; listed: number } | null = null;
  const close = () => {
    if (current && current.listed !== current.expected) {
      throw new Error(
        `mutator --scan lists ${current.listed} sites in ${current.file} but counts ${current.expected}`,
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
      repeated.length > 0 ? `printed more than one header for ${repeated.join(", ")}` : "",
    ].filter(Boolean);
    throw new Error(`mutator --scan ${why.join(" and ")}\n${tail}`);
  }
  return sites;
}

export interface Place {
  root: string;
  dir: string;
}

/**
 * Lists the mutation sites in `files` (relative to the group) on `lines`, running no
 * test. A symlink is not handed: it has no sites of its own, and mutator reports
 * its target's path.
 */
function scanSites(tool: Tool, place: Place, handed: string[], lines: number[]): Site[] {
  const files = handed
    .map((f) => repoPath(place, f))
    .filter((f) => !lstatSync(path.join(place.root, f)).isSymbolicLink());
  if (files.length === 0 || lines.length === 0) return [];
  const run = runTool(tool, [
    "--root",
    place.root,
    "--scan",
    "--no-coverage",
    "--lines",
    lines.join(","),
    ...files,
  ]);
  if (run.status !== 0) throw new Error(`mutator --scan exited ${run.status}\n${failureTail(run)}`);
  return parseScan(run.stdout, files, failureTail(run)).map((s) => ({
    ...s,
    file: groupPath(place, s.file),
  }));
}

/**
 * Runs mutator over `files` (relative to the group) and returns every outcome its
 * snapshots record for them, by group-relative file. Coverage comes from the report
 * already on disk, never from mutator's own coverage run, which installs packages.
 */
export function runMutator(
  tool: Tool,
  place: Place,
  files: string[],
  coverage: boolean,
  opts: MutatorRun,
): Outcome[] {
  const args = ["--root", place.root, coverage ? "--use-existing-coverage" : "--no-coverage"];
  if (opts.testCommand !== null) args.push("--test-command", opts.testCommand);
  if (opts.lines !== null) args.push("--lines", opts.lines.join(","));
  if (opts.maxWorkers !== null) args.push("--max-workers", String(opts.maxWorkers));
  const repoFiles = files.map((f) => repoPath(place, f));
  const run = runTool(tool, [...args, ...repoFiles]);
  if (run.status === 2) throw new Error(`baseline tests fail\n${failureTail(run)}`);
  if (run.status !== 0 && run.status !== 3) {
    throw new Error(`mutator exited ${run.status}\n${failureTail(run)}`);
  }
  const wanted = new Set(repoFiles);
  const outcomes: Outcome[] = [];
  for (const snap of snapshots(place.root)) {
    const data = parseEdn(readFileSync(snap, "utf8")) as { outcomes?: Record<string, string> };
    for (const [id, outcome] of Object.entries(data.outcomes ?? {})) {
      const [file, , form, start, , original, mutant] = JSON.parse(id) as [
        string,
        string,
        string,
        number,
        number,
        string,
        string,
      ];
      if (!wanted.has(file)) continue;
      outcomes.push({
        file: groupPath(place, file),
        line: lineAt(place.root, file, start),
        original,
        mutant,
        form,
        survived: outcome === "survived",
      });
    }
  }
  return outcomes.sort((a, b) => byPath(a.file, b.file) || a.line - b.line);
}

export function renderSurvivor(s: Outcome, where: string): string {
  const fn = s.form.replace(/^defn-?\//, "");
  const mutation =
    s.mutant === "" ? `delete \`${s.original}\`` : `\`${s.original}\` → \`${s.mutant}\``;
  return `- ${where} ${mutation} in ${fn}`;
}

/**
 * The sites on the lines each file in `changedByFile` (relative to the group) changed.
 * Mutator takes one `--lines` set for every handed file, so the scan hands the
 * union and only each file's own changed lines are kept.
 */
export function scanChanged(
  tool: Tool,
  place: Place,
  changedByFile: Map<string, Set<number>>,
): Site[] {
  const files = [...changedByFile].filter(([, lines]) => lines.size > 0).map(([f]) => f);
  const on = (file: string) => changedByFile.get(file) ?? new Set<number>();
  const lines = [...new Set(files.flatMap((f) => [...on(f)]))].sort((a, b) => a - b);
  return scanSites(tool, place, files, lines).filter((s) => on(s.file).has(s.line));
}

function sitesByFile(sites: Site[]): Map<string, Site[]> {
  const out = new Map<string, Site[]>();
  for (const site of sites) {
    const own = out.get(site.file);
    if (own === undefined) out.set(site.file, [site]);
    else own.push(site);
  }
  return out;
}

export type FileRun = { file: string; sites: number } & (
  | { outcomes: Outcome[] }
  | { failed: string }
);

/**
 * Runs mutator on the `selected` sites, one call per file: a call takes one test
 * command and one `--lines` set.
 */
export function runSelected(
  tool: Tool,
  place: Place,
  selected: Site[],
  coverage: boolean,
  testCommandOf: (file: string) => string | null,
  maxWorkers: number | null,
): FileRun[] {
  return [...sitesByFile(selected)].map(([file, sites]) => {
    const lines = [...new Set(sites.map((s) => s.line))].sort((a, b) => a - b);
    const testCommand = testCommandOf(file);
    const ran = { file, sites: sites.length };
    try {
      const opts = { testCommand, lines, maxWorkers };
      return { ...ran, outcomes: runMutator(tool, place, [file], coverage, opts) };
    } catch (err) {
      rethrowInterrupt(err);
      return { ...ran, failed: (err as Error).message.trim() };
    }
  });
}

/**
 * Mutator's worker rule for one file (`worker_count` in its workers.py): the
 * fewest of the sites, the cores and an explicit --max-workers; each round runs
 * one mutant per worker.
 */
function fileCost(sites: number, maxWorkers: number | null, cores: number): FileCost {
  const workers = Math.max(1, Math.min(sites, cores, maxWorkers ?? cores));
  return { workers, rounds: Math.ceil(sites / workers) };
}

/**
 * The mutator commit `runCost`, `mutatorCores` and the overlay check were read at.
 * `runCost` and `mutatorCores` copy one scheduling fact from it: workers per file are
 * `worker_count` (workers.py:75, sized by `os.cpu_count()`). The executing skill's
 * Workers bullet restates it.
 * The overlay check (src/lib/metrics/overlay-check.py) builds and runs a worker with
 * mutator's own internals: `ensure_crapper` (crapper_link.py); `CommandResult`, `CommandRunner`,
 * `display_command` and `test_plan` (runner.py); `create_workers`, `delete_tree`, `mapped_cwd` and
 * `new_run_dir` (workers.py). `groupTestCommand` (groups.ts) copies the PYTHONPATH entries
 * `_prefer_worker_sources` (runner.py) gives a command's cwd. A test holds the mutator pin to this commit, so a pin
 * bump re-reads them all.
 */
export const SCHEDULE_READ_AT = "a5a0cb803b66e0cdb8bf471b3b08af701d424a41";

/** The core count mutator sizes its workers by: Python's `os.cpu_count()`. */
export function mutatorCores(): number {
  return os.cpus().length;
}

export interface FileCost {
  workers: number;
  rounds: number;
}

export interface RunCost {
  /** Per handed file. */
  files: Map<string, FileCost>;
  /** Files run one at a time, so the run's rounds are the files' sum. */
  rounds: number;
}

/** What running `selected` costs, before coverage skips any line. */
export function runCost(selected: Site[], maxWorkers: number | null, cores: number): RunCost {
  const files = new Map<string, FileCost>();
  let rounds = 0;
  for (const [file, sites] of sitesByFile(selected)) {
    const cost = fileCost(sites.length, maxWorkers, cores);
    files.set(file, cost);
    rounds += cost.rounds;
  }
  return { files, rounds };
}
