import { readFileSync } from "node:fs";
import path from "node:path";

import { parseEdn } from "./edn.ts";
import { diffHunks } from "./scope.ts";
import { failureTail, runTool, runToolPython, type Tool } from "./tools.ts";

export interface CrapEntry {
  name: string;
  namespace: string;
  complexity: number;
  coverage: number | null;
  crap: number | null;
}

export interface Scored extends CrapEntry {
  file: string;
  start: number;
  end: number;
}

export const CRAP_LIMIT = 10;

const key = (s: Scored) => `${s.file}\0${s.namespace}\0${s.name}`;

export function runCrapper(tool: Tool, root: string): CrapEntry[] {
  const run = runTool(tool, ["--no-coverage", "--root", root]);
  if (run.status !== 0) throw new Error(`crapper exited ${run.status}\n${failureTail(run)}`);
  const text = readFileSync(path.join(root, ".metrics", "crap.edn"), "utf8");
  const snap = parseEdn(text) as { entries?: CrapEntry[] };
  if (!Array.isArray(snap?.entries)) throw new Error("crap.edn has no :entries vector");
  return snap.entries;
}

/**
 * The crapper commit SCORE_SCRIPT's imports were read at: `load_bundle`, `normalize_path`
 * and the bundle's `lcov`, `bind_sources` and `percent_for` (coverage.py), `make_entry`
 * (crap.py), `language_of` (discover.py) and `functions_in_file` (languages). A test holds
 * the crapper pin to it, so a pin bump re-reads them.
 */
export const SCORER_READ_AT = "6fd92c4c9bcc56efb64a2f8743d5a2993bcfd42d";

const SCORE_SCRIPT = `
import json, sys
from pathlib import Path
from crapper.coverage import load_bundle, normalize_path
from crapper.crap import make_entry
from crapper.discover import language_of
from crapper.languages import functions_in_file
mode, root = sys.argv[1], Path(sys.argv[2]).resolve()
split = sys.argv.index("--", 3)
files = sys.argv[3:split]
known = [*files, *sys.argv[split + 1:]]
def segments(name):
    return tuple(part for part in normalize_path(name).split("/") if part)
by_segments = {segments(rel): (root / rel).resolve() for rel in known}
def owner_of(report_key):
    named = (root / normalize_path(report_key)).resolve()
    if named.is_file():
        return named
    parts = segments(report_key)
    ends = (by_segments.get(parts[n:]) for n in range(len(parts)))
    return next((p for p in ends if p is not None), None)
bundle = load_bundle(root) if mode == "coverage" else None
owned = {}
if bundle is not None:
    bundle.bind_sources(known)
    for report_key, lines in bundle.lcov.items():
        owned.setdefault(owner_of(report_key), {})[report_key] = lines
unowned = owned.pop(None, {})
out = []
for rel in files:
    p = (root / rel).resolve()
    lang = language_of(p)
    if lang is None:
        continue
    if bundle is not None:
        bundle.lcov = owned.get(p, unowned)
    source = p.read_text(encoding="utf-8", errors="replace")
    for f in functions_in_file(lang, source, p.relative_to(root).as_posix(), str(root)):
        e = make_entry(f, None if bundle is None else bundle.percent_for(f) or 0.0)
        out.append({"file": rel, "namespace": e.namespace, "name": e.name, "start": f.start_line, "end": f.end_line, "complexity": e.complexity, "coverage": e.coverage, "crap": e.crap})
print(json.dumps(out))
`;

/**
 * Scores `files` (relative to `root`), on complexity alone when `namesakes` is null, else with
 * the coverage report on disk. Crapper matches a file to a report key by path suffix, with or
 * without `src/`, so a file could take another's coverage: here a key belongs to the file it
 * names, else to the longest known path it ends with, and only a key with no owner is left to
 * crapper. `namesakes` are the other files sharing a base name, the only ones a suffix can confuse.
 */
// DEBT: every path rides argv; pass them on stdin when an audit nears ARG_MAX (1 MB on macOS).
export function scoreFiles(
  tool: Tool,
  root: string,
  files: string[],
  namesakes: string[] | null,
): Scored[] {
  if (files.length === 0) return [];
  const mode = namesakes === null ? "complexity" : "coverage";
  const args = ["-c", SCORE_SCRIPT, mode, root, ...files, "--", ...(namesakes ?? [])];
  const run = runToolPython(tool, args);
  if (run.status !== 0) throw new Error(`crapper exited ${run.status}\n${failureTail(run)}`);
  return JSON.parse(run.stdout) as Scored[];
}

/** New-side line ranges `git diff -U0` reports for one file; a pure deletion after line n is [n, n+1]. */
export function changedRanges(repo: string, base: string, file: string): [number, number][] {
  return diffHunks(repo, base, file).map(([start, count]) =>
    count === 0 ? [start, start + 1] : [start, start + count - 1],
  );
}

function touches(s: Scored, ranges: [number, number][]): boolean {
  return ranges.some(([a, b]) => a <= s.end && b >= s.start);
}

export interface Judged {
  kind: "new" | "touched";
  entry: Scored;
  before?: number;
}

/** CRAP when scored, else complexity: CRAP >= CC, so CC is its lower bound. */
function crapFloor(e: CrapEntry): number {
  return e.crap ?? e.complexity;
}

function worstFirst(a: CrapEntry, b: CrapEntry): number {
  return crapFloor(b) - crapFloor(a);
}

export function judge(
  after: Scored[],
  before: Map<string, number>,
  rangesOf: (file: string) => [number, number][],
): Judged[] {
  const out: Judged[] = [];
  for (const entry of after) {
    const old = before.get(key(entry));
    if (old === undefined) {
      if (crapFloor(entry) >= CRAP_LIMIT) out.push({ kind: "new", entry });
      continue;
    }
    if (!touches(entry, rangesOf(entry.file))) continue;
    if (entry.complexity > old || crapFloor(entry) >= CRAP_LIMIT) {
      out.push({ kind: "touched", entry, before: old });
    }
  }
  return out.sort((a, b) => worstFirst(a.entry, b.entry));
}

export function beforeComplexity(entries: Scored[]): Map<string, number> {
  return new Map(entries.map((e) => [key(e), e.complexity]));
}

function scored(e: CrapEntry): string {
  return e.crap === null
    ? `CRAP ≥ ${e.complexity} (complexity only)`
    : `coverage ${(e.coverage ?? 0).toFixed(1)}%, CRAP ${e.crap.toFixed(1)}`;
}

export function renderJudged(j: Judged, where: (entry: Scored) => string): string {
  const e = j.entry;
  const cc = j.before === undefined ? `CC ${e.complexity}` : `CC ${j.before} → ${e.complexity}`;
  return `- ${j.kind} \`${e.name}\` (${e.namespace}) ${where(e)} — ${cc}, ${scored(e)}`;
}

export function renderOverBar<E extends CrapEntry>(
  entries: E[],
  where?: (entry: E) => string,
): string {
  const over = entries.filter((e) => crapFloor(e) >= CRAP_LIMIT).sort(worstFirst);
  if (over.length === 0) return "No function crosses the bar.";
  return over
    .map((e) => {
      const at = where ? ` ${where(e)}` : "";
      return `- \`${e.name}\` (${e.namespace})${at} — CC ${e.complexity}, ${scored(e)}`;
    })
    .join("\n");
}
