#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { getStoreDir } from "../../src/lib/git.ts";
import { resolveOnPath } from "../../src/lib/path-search.ts";

type Issue = { number: number; title: string; labels: { name: string }[] };

const MAX_LINES = 20;
const TITLE_MAX = 100;
const GH_TIMEOUT_MS = 5000;

const flat = (text: string): string => text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();

// Anyone can open an issue on a public repo and a title is read into the session, so only a
// label (which needs write access) lets an issue in, and a title is cut to one plain line.
const oneLine = (title: string): string => flat(title).slice(0, TITLE_MAX).trimEnd();

function readItems(itemsDir: string): { linked: Map<string, string>; pending: string[] } {
  const linked = new Map<string, string>();
  const pending: string[] = [];
  let files: string[] = [];
  try {
    files = readdirSync(itemsDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  for (const file of files) {
    if (!file.endsWith(".md")) continue;
    const slug = file.slice(0, -".md".length);
    const front = readFileSync(path.join(itemsDir, file), "utf8").match(/^---\n([\s\S]*?)\n---/);
    const issue = front?.[1]?.match(/^issue:[ \t]*(\S+)[ \t]*$/m)?.[1];
    if (issue === "pending") pending.push(slug);
    else if (issue !== undefined) linked.set(issue, slug);
  }
  return { linked, pending };
}

function render(): string | null {
  const command = resolveOnPath("gh", process.env);
  if (command === null) return null;
  const gh = spawnSync(
    command,
    ["issue", "list", "--state", "open", "--label", "enhancement", "--json", "number,title,labels"],
    { encoding: "utf8", timeout: GH_TIMEOUT_MS },
  );
  if (gh.status !== 0) return null;
  let issues: Issue[];
  try {
    issues = JSON.parse(gh.stdout) as Issue[];
  } catch {
    return null;
  }
  const { linked, pending } = readItems(path.join(getStoreDir(process.cwd()), "items"));

  const rows = issues.map((issue) => {
    const claimed = issue.labels.some((l) => l.name === "in-progress") ? " [in-progress]" : "";
    const slug = linked.get(String(issue.number));
    return `#${issue.number} ${oneLine(issue.title)}${claimed} -> ${slug ? `item: ${slug}` : "no local item"}`;
  });
  const pendingLine = pending.length
    ? [`Items waiting for an issue (issue: pending): ${pending.join(", ")}`]
    : [];
  const room = MAX_LINES - 1 - pendingLine.length;
  const shown =
    rows.length > room
      ? [...rows.slice(0, room - 1), `... and ${rows.length - (room - 1)} more`]
      : rows;
  return [
    `Open feature issues (GitHub):${rows.length === 0 ? " none" : ""}`,
    ...shown,
    ...pendingLine,
  ].join("\n");
}

// A gh that is missing, logged out, slow or garbled is routine, so it is silent; any other failure
// is a bug in the hook or the store, and silence would hide it from both machines.
try {
  const out = render();
  if (out !== null) console.log(out);
} catch (err) {
  console.error(`issues-hook: ${flat(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
}
