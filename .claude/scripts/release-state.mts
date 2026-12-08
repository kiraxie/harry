#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

export const RELEASE_STATES = [
  "invalid-version",
  "invalid-target",
  "not-bumped",
  "bumped-not-tagged",
  "waiting-for-merge",
  "already-tagged",
  "version-mismatch-untracked",
] as const;

export type ReleaseState = (typeof RELEASE_STATES)[number];

export function parseVersion(v: string): { major: number; minor: number; patch: number } {
  const m = typeof v === "string" ? v.match(SEMVER_RE) : null;
  if (!m) {
    throw new Error(`not a valid x.y.z version: ${JSON.stringify(v)}`);
  }
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (const key of ["major", "minor", "patch"] as const) {
    if (pa[key] !== pb[key]) return pa[key] < pb[key] ? -1 : 1;
  }
  return 0;
}

export function detectState({
  latestTag,
  targetVersion,
  tagExists,
  bumpCommitExists,
  startHasBumpCommit = false,
  fieldHoldsTarget,
}: {
  latestTag: string | null;
  targetVersion: string;
  tagExists: boolean;
  bumpCommitExists: boolean;
  startHasBumpCommit?: boolean;
  fieldHoldsTarget: boolean;
}): ReleaseState {
  try {
    parseVersion(targetVersion);
  } catch {
    return "invalid-version";
  }
  if (tagExists) return "already-tagged";
  if (latestTag !== null && compareVersions(targetVersion, latestTag) <= 0) return "invalid-target";
  if (bumpCommitExists) return "bumped-not-tagged";
  if (fieldHoldsTarget) return "version-mismatch-untracked";
  if (startHasBumpCommit) return "waiting-for-merge";
  return "not-bumped";
}

function git(repoRoot: string, args: string[]): string {
  return execFileSync("git", args, { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] }).toString();
}

export function latestTag(repoRoot: string): string | null {
  const versions = git(repoRoot, ["tag", "-l", "v*"])
    .split("\n")
    .map((t) => t.trim().slice(1))
    .filter((v) => SEMVER_RE.test(v));
  if (versions.length === 0) return null;
  return versions.reduce((max, v) => (compareVersions(v, max) > 0 ? v : max));
}

export function gitTagExists(repoRoot: string, version: string): boolean {
  return git(repoRoot, ["tag", "-l", `v${version}`]).trim().length > 0;
}

export function bumpSubject(version: string): string {
  return `chore(release): bump version to ${version}`;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const bumpSubjectPattern = (versionPattern: string) =>
  new RegExp(
    `^${escapeRegExp(bumpSubject("\0")).replace("\0", () => versionPattern)}( \\(#\\d+\\))?$`,
  );

export function gitBumpCommitExists(repoRoot: string, version: string, ref = "HEAD"): boolean {
  const literal = bumpSubject(version);
  const subject = bumpSubjectPattern(escapeRegExp(version));
  return git(repoRoot, [
    "log",
    "-F",
    "--grep",
    literal,
    "--format=%s",
    "--end-of-options",
    ref,
    "--",
  ])
    .split("\n")
    .some((line) => subject.test(line));
}

export function fieldHoldsTarget(repoRoot: string, fields: string[], version: string): boolean {
  const token = new RegExp(`(?<![\\d.])${version.replaceAll(".", "\\.")}(?![\\d.])`);
  return fields.some((field) => token.test(readFileSync(resolve(repoRoot, field), "utf8")));
}

export const VERSION_BASES = ["bump", "breaking", "feat", "patch"] as const;
export const NEXT_VERSION_SENTINELS = ["none", "nothing"] as const;

export type VersionBasis = (typeof VERSION_BASES)[number];
type NextVersion = `${string} ${VersionBasis}` | (typeof NEXT_VERSION_SENTINELS)[number];

export function pendingBumpVersion(latest: string, subjects: string[]): string | null {
  const pattern = bumpSubjectPattern("(\\d+\\.\\d+\\.\\d+)");
  let found: string | null = null;
  for (const subject of subjects) {
    const version = subject.match(pattern)?.[1];
    if (version === undefined || compareVersions(version, latest) <= 0) continue;
    if (found === null || compareVersions(version, found) > 0) found = version;
  }
  return found;
}

const BREAKING_SUBJECT = /^\w+(\([^)]*\))?!:/;
const BREAKING_FOOTER = /^BREAKING[ -]CHANGE:/m;
const FEAT_SUBJECT = /^feat(\([^)]*\))?:/;

export function ruleVersion(
  latest: string,
  messages: string[],
): { version: string; basis: Exclude<VersionBasis, "bump"> } {
  const { major, minor, patch } = parseVersion(latest);
  const breaking = messages.some((m) => BREAKING_SUBJECT.test(m) || BREAKING_FOOTER.test(m));
  if (breaking) {
    const version = major === 0 ? `0.${minor + 1}.0` : `${major + 1}.0.0`;
    return { version, basis: "breaking" };
  }
  if (messages.some((m) => FEAT_SUBJECT.test(m))) {
    return { version: `${major}.${minor + 1}.0`, basis: "feat" };
  }
  return { version: `${major}.${minor}.${patch + 1}`, basis: "patch" };
}

function commitMessages(repoRoot: string, range: string): string[] {
  return git(repoRoot, ["log", "-z", "--format=%B", "--end-of-options", range, "--"])
    .split("\0")
    .map((m) => m.trim())
    .filter((m) => m.length > 0);
}

export function nextVersion(repoRoot: string, start?: string): NextVersion {
  const latest = latestTag(repoRoot);
  if (latest === null) return "none";
  const onHead = commitMessages(repoRoot, `v${latest}..HEAD`);
  const onStart = start === undefined ? [] : commitMessages(repoRoot, `v${latest}..${start}`);
  const subjects = [...onHead, ...onStart].map((m) => m.split("\n", 1)[0]);
  const bumped = pendingBumpVersion(latest, subjects);
  if (bumped !== null) return `${bumped} bump`;
  if (onHead.length === 0) return "nothing";
  const { version, basis } = ruleVersion(latest, onHead);
  return `${version} ${basis}`;
}

const repoRootOfCwd = () => git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim();

export function run(
  targetVersion: string,
  fields: string[] = [],
  repoRoot?: string,
  start?: string,
): ReleaseState {
  if (typeof targetVersion !== "string" || !SEMVER_RE.test(targetVersion)) return "invalid-version";
  const root = repoRoot ?? repoRootOfCwd();
  return detectState({
    latestTag: latestTag(root),
    targetVersion,
    tagExists: gitTagExists(root, targetVersion),
    bumpCommitExists: gitBumpCommitExists(root, targetVersion),
    startHasBumpCommit: start !== undefined && gitBumpCommitExists(root, targetVersion, start),
    fieldHoldsTarget: fieldHoldsTarget(root, fields, targetVersion),
  });
}

function parseArgs(argv: string[]) {
  const [target, ...rest] = argv;
  const fields: string[] = [];
  let start: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (flag === "--field" && value !== undefined) fields.push(value);
    else if (flag === "--start" && start !== undefined) throw new Error("--start given twice");
    else if (flag === "--start" && value !== undefined) start = value;
    else {
      throw new Error(
        `unexpected argument: ${flag} (usage: <version> [--field <path>]... [--start <ref>] | latest-tag | next-version [--start <ref>])`,
      );
    }
    i++;
  }
  return { target, fields, start };
}

if (import.meta.main) {
  try {
    const argv = process.argv.slice(2);
    if (argv[0] === "latest-tag") {
      if (argv.length > 1) throw new Error("latest-tag takes no arguments");
      console.log(latestTag(repoRootOfCwd()) ?? "none");
    } else if (argv[0] === "next-version") {
      const rest = argv.slice(1);
      if (!(rest.length === 0 || (rest.length === 2 && rest[0] === "--start"))) {
        throw new Error("usage: next-version [--start <ref>]");
      }
      console.log(nextVersion(repoRootOfCwd(), rest[1]));
    } else {
      const { target, fields, start } = parseArgs(argv);
      console.log(run(target, fields, undefined, start));
    }
  } catch (err) {
    process.stderr.write(`release-state: ${(err as Error).message}\n`);
    process.exit(1);
  }
}
