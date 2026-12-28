import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { parseEdn } from "./edn.ts";
import { groupPath, repoPath } from "./groups.ts";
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

/** The line of each site `mutator --scan` lists in `file`, checked against its own count. */
function parseScan(stdout: string, file: string, tail: string): number[] {
  const sites: number[] = [];
  const counts: number[] = [];
  for (const line of stdout.split("\n")) {
    const header = SCAN_HEADER.exec(line);
    if (header?.[2] === file) counts.push(Number(header[1]));
    const site = SCAN_SITE.exec(line);
    if (site?.[1] === file) sites.push(Number(site[2]));
  }
  if (counts.length !== 1) {
    const headers = counts.length === 0 ? "no header" : "more than one header";
    throw new Error(`mutator --scan printed ${headers} for ${file}\n${tail}`);
  }
  if (sites.length !== counts[0]) {
    throw new Error(
      `mutator --scan lists ${sites.length} sites in ${file} but counts ${counts[0]}`,
    );
  }
  return sites;
}

export interface Place {
  root: string;
  dir: string;
}

/**
 * The line of each mutation site in `file` (relative to the group) on `lines`, running no
 * test. A symlink is not handed: it has no sites of its own, and mutator reports
 * its target's path.
 */
export function scanSites(tool: Tool, place: Place, file: string, lines: Set<number>): number[] {
  const at = repoPath(place, file);
  if (lines.size === 0 || lstatSync(path.join(place.root, at)).isSymbolicLink()) return [];
  const on = [...lines].sort((a, b) => a - b).join(",");
  const args = ["--root", place.root, "--scan", "--no-coverage", "--lines", on, at];
  const run = runTool(tool, args);
  if (run.status !== 0) throw new Error(`mutator --scan exited ${run.status}\n${failureTail(run)}`);
  return parseScan(run.stdout, at, failureTail(run)).sort((a, b) => a - b);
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

export interface FileCost {
  workers: number;
  rounds: number;
}

/**
 * Mutator's worker rule for one file (`worker_count` in its workers.py): the
 * fewest of the sites, the cores and an explicit --max-workers; each round runs
 * one mutant per worker.
 */
export function fileCost(sites: number, maxWorkers: number | null, cores: number): FileCost {
  const workers = Math.max(1, Math.min(sites, cores, maxWorkers ?? cores));
  return { workers, rounds: Math.ceil(sites / workers) };
}

/**
 * The mutator commit `fileCost`, `mutatorCores` and the overlay check were read at.
 * `fileCost` and `mutatorCores` copy one scheduling fact from it: workers per file are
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
