import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LINE_END_RE } from "./lines.ts";
import { commandFiles } from "./prose-dirs.ts";

// The model an agent runs on is the user's: a plugin setting, or the CLI's own
// configuration when that is empty. The doors are the prose a consumer acts on, and
// a model id there reads as a claim about what harry sends. This guard keeps them
// from regrowing one — the same drift the old per-lane pins had, when a door kept
// naming `gpt-5.6-sol` long after an account could not reach it.
//
// Out of scope, on purpose: upstream.json records history, not what harry sends.
//
// One exception: a line may name a model while saying it is NOT usable — an
// honest note about an account that cannot reach a model is not a claim.

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

/** Any `gpt-` or `gemini-<major>[.<minor>][-<name>]` id — suffix-less ids (`gpt-5.5`) are claims too. */
const MODEL_ID_RE = /\b(?:gpt|gemini)[- ]\d+(?:\.\d+)?(?:[- ][a-z]+)?/gi;

const UNAVAILABILITY_MARKERS = [/not supported/i, /\b400\b/, /why not/i, /reject/i];

const excused = (line: string): boolean => UNAVAILABILITY_MARKERS.some((m) => m.test(line));

test("no door claims a model harry sends", () => {
  const files = commandFiles();
  assert.ok(files.length >= 8, `expected the door corpus, found ${files.length} files`);

  const claims: string[] = [];
  for (const rel of files) {
    readFileSync(path.join(repoRoot, rel), "utf-8")
      .split(LINE_END_RE)
      .forEach((line, i) => {
        for (const id of line.match(MODEL_ID_RE) ?? []) {
          if (!excused(line)) claims.push(`${rel}:${i + 1} names ${id}`);
        }
      });
  }
  assert.deepEqual(
    claims,
    [],
    "a door names a model as if harry sent it; the user's settings decide",
  );
});

test("the scan sees a model id and the exception is narrow", () => {
  // Non-vacuity: the pattern must match the shape a stale claim takes, and the
  // unavailability exception must not excuse that claim.
  const staleClaim = "- design-challenge review, `gpt-5.6-sol`.";
  const honestNote = "**Why not `gpt-5.6-sol`:** it is not supported on a ChatGPT account.";
  assert.deepEqual(staleClaim.match(MODEL_ID_RE), ["gpt-5.6-sol"]);
  // A suffix-less id is still a claim, and a suffixed one matches whole.
  assert.deepEqual("- the gpt voice runs `gpt-5.5`.".match(MODEL_ID_RE), ["gpt-5.5"]);
  assert.deepEqual("uses gpt-5.6-luna here".match(MODEL_ID_RE), ["gpt-5.6-luna"]);
  assert.deepEqual('--model "Gemini 4 Argon (High)"'.match(MODEL_ID_RE), ["Gemini 4 Argon"]);
  assert.equal(excused(staleClaim), false, "a stale claim must NOT be excused");
  assert.equal(excused(honestNote), true, "the documented rejection must be excused");
});
