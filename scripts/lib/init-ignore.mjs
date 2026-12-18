// No marker block, no tool-name comment: it just checks each entry for an
// matching line anywhere in the file and appends whatever is missing, so a
// teammate reading .gitignore sees plain ignore rules, not harry branding.
// Trade-off (accepted): --remove deletes ANY line that matches one of
// harry's entries, even one the user typed in by hand — there is no marker to
// tell the two apart.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { safeWrite } from "./atomic-write.mjs";

const ENTRIES = [".local/", "CLAUDE.local.md"];
const entryOf = (/** @type {string} */ line) => line.trim().replace(/^\.local$/, ".local/");

export class UserError extends Error {}

/** @param {string} text @param {{ remove: boolean }} opts @returns {string} */
function applyBlock(text, { remove }) {
  const endsWithNewline = text.endsWith("\n");
  const lines = text.length === 0 ? [] : text.split("\n");
  const body = endsWithNewline ? lines.slice(0, -1) : lines;

  if (remove) {
    const kept = body.filter((l) => !ENTRIES.includes(entryOf(l)));
    if (kept.length === 0) return "";
    return `${kept.join("\n")}\n`;
  }

  const present = new Set(body.map(entryOf));
  const missing = ENTRIES.filter((e) => !present.has(e));
  if (missing.length === 0) return text;

  const trimmed = [...body];
  while (trimmed.length > 0 && trimmed[trimmed.length - 1] === "") {
    trimmed.pop();
  }
  const merged = trimmed.length > 0 ? [...trimmed, "", ...missing] : [...missing];
  return `${merged.join("\n")}\n`;
}

/** @param {string} targetDir @param {{ remove?: boolean }} [opts] @returns {{ path: string; changed: boolean }} */
export function run(targetDir, { remove = false } = {}) {
  // safeWrite makes a missing parent, which here is a typo'd target, not a dir to create.
  if (!statSync(targetDir, { throwIfNoEntry: false })?.isDirectory())
    throw new UserError(`not a directory: ${targetDir}`);
  const path = join(targetDir, ".gitignore");
  const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
  return { path, changed: safeWrite(path, applyBlock(existing, { remove })) };
}
