import path from "node:path";

import { type Group, repoPath } from "./groups.ts";
import { rethrowInterrupt } from "./interrupt.ts";
import { type Site, scanChanged } from "./mutator.ts";
import { byPath } from "./scope.ts";
import type { Tool } from "./tools.ts";

/** Changed lines per repo-relative file. */
export type ChangedLines = Map<string, Set<number>>;

/**
 * The check of one file of `group` before mutator may run it (the overlay check, in
 * a unit run): what it passes on when mutator's worker can measure it, else the
 * record of why not.
 */
export type Check<R, P> = (group: Group, file: string) => { rejected: R } | { passed: P };

/**
 * The record of a file no test command can run, null for any other. It is known without a
 * check, so the cap hides none of these files.
 */
export type Refuse<R> = (group: Group, file: string) => R | null;

/** One changed-line site and the group it belongs to. */
export interface Entry {
  group: Group;
  /** The site's file by repo path. */
  at: string;
  site: Site;
}

/** What the walk decides for one group's changed-line sites. */
export interface Walk<R, P> {
  /** Every site on a changed line, by repo path, then line. */
  sites: Site[];
  /**
   * The sites that run: every site of a file the check passed, or under --max-mutants
   * the first n of them, finishing the last line.
   */
  selected: Site[];
  /** The sites of the files refused, or rejected by the check. */
  unmeasured: Site[];
  /** The sites the cap left out, in files never checked or that passed. */
  notSelected: Site[];
  /** The record for each file refused, or rejected by the check, in walk order. */
  notMeasured: R[];
  /** What the check passed on for each file it passed, by group-relative file. */
  passed: Map<string, P>;
}

/**
 * Runs `body` for `group`, naming the group's dir in front of any error it throws:
 * an error while sites are selected fails every group's section at once, under no
 * group heading. A repo-root group's errors stay as they are.
 */
function inGroup<T>(group: Group, body: () => T): T {
  try {
    return body();
  } catch (err) {
    rethrowInterrupt(err);
    if (group.dir === "") throw err;
    throw new Error(`${group.dir}: ${(err as Error).message}`);
  }
}

/**
 * Splits the unit's changed-line sites across groups: scans each group, sorts every
 * site by repo path, then line, and walks them (`walkSites`). A scan or check error
 * names its group (`inGroup`).
 */
export function selectSites<R, P>(
  tool: Tool,
  root: string,
  groups: Group[],
  changed: ChangedLines,
  maxMutants: number | null,
  refuse: Refuse<R>,
  check: Check<R, P>,
): Map<Group, Walk<R, P>> {
  const entries = groups.flatMap((group) => {
    const own = new Map(
      group.files.map((f) => [f, changed.get(repoPath(group, f)) ?? new Set<number>()]),
    );
    const sites = inGroup(group, () => scanChanged(tool, path.join(root, group.dir), own));
    return sites.map((site) => ({ group, at: repoPath(group, site.file), site }));
  });
  entries.sort((a, b) => byPath(a.at, b.at) || a.site.line - b.site.line);
  const named: Check<R, P> = (group, file) => inGroup(group, () => check(group, file));
  return walkSites(groups, entries, maxMutants, refuse, named);
}

/**
 * Walks `entries`, sorted by repo path, then line, deciding each site's disposition
 * in its group's walk. A file is checked (the overlay check, in a unit run) when the
 * walk first reaches it, once per repo path: a rejected file's sites are unmeasured
 * and take none of the cap; a passing file's sites are selected. Under `maxMutants`
 * it selects no more once n are selected, finishing the last line reached whole,
 * since mutator selects by line; every later site is recorded not selected and its
 * file never checked. A refused file is never checked either: wherever it stands, its
 * sites are unmeasured and take none of the cap. A check that errors throws.
 */
export function walkSites<R, P>(
  groups: Group[],
  entries: Entry[],
  maxMutants: number | null,
  refuse: Refuse<R>,
  check: Check<R, P>,
): Map<Group, Walk<R, P>> {
  const out = new Map<Group, Walk<R, P>>(
    groups.map((g) => [
      g,
      {
        sites: [],
        selected: [],
        unmeasured: [],
        notSelected: [],
        notMeasured: [],
        passed: new Map(),
      },
    ]),
  );
  const rejected = new Map<string, boolean>();
  // The line the last selected site sits on; under the cap only its other sites still run.
  let lastAt: string | null = null;
  let lastLine = 0;
  let taken = 0;
  for (const e of entries) {
    const walk = out.get(e.group) as Walk<R, P>;
    walk.sites.push(e.site);
    if (!rejected.has(e.at)) {
      const refused = refuse(e.group, e.site.file);
      if (refused !== null) {
        rejected.set(e.at, true);
        walk.notMeasured.push(refused);
      }
    }
    if (rejected.get(e.at)) {
      walk.unmeasured.push(e.site);
      continue;
    }
    const onLastLine = lastAt === e.at && lastLine === e.site.line;
    if (maxMutants !== null && taken >= maxMutants && !onLastLine) {
      walk.notSelected.push(e.site);
      continue;
    }
    if (!rejected.has(e.at)) {
      const verdict = check(e.group, e.site.file);
      rejected.set(e.at, "rejected" in verdict);
      if ("rejected" in verdict) {
        walk.notMeasured.push(verdict.rejected);
        walk.unmeasured.push(e.site);
        continue;
      }
      walk.passed.set(e.site.file, verdict.passed);
    }
    walk.selected.push(e.site);
    taken++;
    lastAt = e.at;
    lastLine = e.site.line;
  }
  return out;
}
