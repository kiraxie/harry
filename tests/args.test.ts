/**
 * The argv layer (`src/lib/args.ts`) — the CLI's only input parser.
 *
 * Two bug classes this file exists to catch, both of which have already
 * happened once and were caught by human review, not by a test:
 *
 *  1. A flag listed in `KNOWN_FLAGS` but forgotten in `BOOLEAN_FLAGS`. It then
 *     swallows the next positional as its value, and every downstream
 *     `flags.x === true` check silently reads false — the run looks fine and
 *     quietly does the wrong thing. The `=== true` source scan below fails for
 *     a NEWLY added flag too, not just today's set — and a second test keeps
 *     every read in a shape that scan can see, since a regex cannot follow
 *     indirection and a hidden consumer is the same bug wearing a disguise.
 *  2. An unrecognized `--flag` being swallowed instead of erroring (the
 *     past-tense note at `src/companion.ts`'s `assertKnownFlags` call site).
 *
 * Everything here was already correct when written, so each test was proven by
 * mutating the code under test and watching it fail before landing.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  assertKnownFlags,
  BOOLEAN_FLAGS,
  extractTask,
  flagEnum,
  flagRequiredString,
  KNOWN_FLAGS,
  parseArgs,
} from "../src/lib/args.ts";

const COMPANION_TS = path.resolve(import.meta.dirname, "../src/companion.ts");

// ---------------------------------------------------------------------------
// parseArgs — the flag matrix
// ---------------------------------------------------------------------------

interface ParseCase {
  name: string;
  argv: string[];
  command: string;
  args: string[];
  flags: Record<string, string | boolean>;
}

const PARSE_CASES: ParseCase[] = [
  { name: "empty argv defaults to help", argv: [], command: "help", args: [], flags: {} },
  {
    name: "positionals collect in order",
    argv: ["review", "race", "condition"],
    command: "review",
    args: ["race", "condition"],
    flags: {},
  },
  {
    name: "--key value binds the next token",
    argv: ["review", "--base", "main"],
    command: "review",
    args: [],
    flags: { base: "main" },
  },
  {
    name: "--key=value binds explicitly",
    argv: ["review", "--base=main"],
    command: "review",
    args: [],
    flags: { base: "main" },
  },
  {
    name: "--key=value keeps an embedded '=' in the value",
    argv: ["ask", "--context=a=b"],
    command: "ask",
    args: [],
    flags: { context: "a=b" },
  },
  {
    name: "a value flag with nothing after it becomes true",
    argv: ["review", "--base"],
    command: "review",
    args: [],
    flags: { base: true },
  },
  {
    name: "a value flag followed by another flag becomes true (does not eat the flag)",
    argv: ["review", "--base", "--reasoning", "high"],
    command: "review",
    args: [],
    flags: { base: true, reasoning: "high" },
  },
  {
    name: "a boolean flag never swallows the following positional",
    argv: ["setup", "--json", "race", "condition"],
    command: "setup",
    args: ["race", "condition"],
    flags: { json: true },
  },
  {
    name: "--boolean=true coerces to true",
    argv: ["setup", "--json=true"],
    command: "setup",
    args: [],
    flags: { json: true },
  },
  {
    name: "--boolean=1 coerces to true",
    argv: ["setup", "--json=1"],
    command: "setup",
    args: [],
    flags: { json: true },
  },
  {
    name: "--boolean= (empty value) coerces to true",
    argv: ["setup", "--json="],
    command: "setup",
    args: [],
    flags: { json: true },
  },
  {
    name: "--boolean=false coerces to false, not the truthy string",
    argv: ["setup", "--json=false"],
    command: "setup",
    args: [],
    flags: { json: false },
  },
  {
    name: "--boolean=no coerces to false",
    argv: ["setup", "--json=no"],
    command: "setup",
    args: [],
    flags: { json: false },
  },
  {
    name: "boolean value coercion is case-insensitive",
    argv: ["setup", "--json=TRUE"],
    command: "setup",
    args: [],
    flags: { json: true },
  },
  {
    name: "flags and positionals interleave freely",
    argv: ["ask", "why", "--reasoning", "high", "not", "--json"],
    command: "ask",
    args: ["why", "not"],
    flags: { reasoning: "high", json: true },
  },
];

for (const c of PARSE_CASES) {
  test(`parseArgs: ${c.name}`, () => {
    assert.deepEqual(parseArgs(c.argv), { command: c.command, args: c.args, flags: c.flags });
  });
}

test("parseArgs rejects a garbage value on a boolean flag instead of binding a truthy string", () => {
  assert.throws(
    () => parseArgs(["setup", "--json=maybe"]),
    /Flag --json is boolean and cannot take value "maybe"/,
  );
});

// ---------------------------------------------------------------------------
// The recorded bug class: KNOWN_FLAGS ∌ BOOLEAN_FLAGS
// ---------------------------------------------------------------------------

// Generative over the live set, so a newly added boolean flag is covered the
// moment it is registered.
for (const flag of BOOLEAN_FLAGS) {
  test(`--${flag} is boolean: a following positional does not bind to it`, () => {
    const { args, flags } = parseArgs(["review", `--${flag}`, "positional"]);
    assert.equal(flags[flag], true, `--${flag} bound a value instead of being a boolean`);
    assert.deepEqual(args, ["positional"]);
  });
}

// One pattern for the scan and for its own non-vacuity check, so the two cannot drift.
const TRUE_READ_RE = /flags\??(?:\.([A-Za-z_$][\w$]*)|\["([^"]+)"\])\s*===\s*true/g;

test("every flag consumed as `=== true` is registered in BOOLEAN_FLAGS", () => {
  // The bug class in one assertion: a flag whose consumer compares `=== true`
  // but which is missing from BOOLEAN_FLAGS binds the next positional as a
  // string, so the comparison silently reads false forever. Scanning the
  // dispatcher's source means a NEWLY added flag is caught too.
  const source = fs.readFileSync(COMPANION_TS, "utf-8");
  const consumers = new Set<string>();
  for (const m of source.matchAll(TRUE_READ_RE)) {
    consumers.add(m[1] ?? m[2]);
  }

  // Guard against a vacuous pass if the scan pattern ever drifts. Only the dot
  // form has a live consumer since `fix` (and its `flags["allow-shell"]`) was
  // removed, so the bracket form is proven against a literal instead.
  assert.ok(consumers.has("json"), `no dot-form consumer found; scan drifted: ${COMPANION_TS}`);
  const bracket = [...'flags["allow-shell"] === true'.matchAll(TRUE_READ_RE)];
  assert.equal(
    bracket[0]?.[2],
    "allow-shell",
    "the bracket-form branch of the scan no longer matches",
  );

  for (const key of consumers) {
    assert.ok(
      BOOLEAN_FLAGS.has(key),
      `--${key} is read as \`=== true\` but is missing from BOOLEAN_FLAGS: ` +
        "a positional would bind to it and the check would silently read false",
    );
  }
});

// The scan above can only see a literal member read of `flags`. Every form of
// indirection hides a consumer from it, and a hidden consumer IS the bug class:
// destructuring `flags.simplify === true` into `const { simplify: f } = flags;
// … f === true` and dropping "simplify" from BOOLEAN_FLAGS leaves the whole
// suite green while `parseArgs(["review", "--simplify", "race"])` binds
// {"simplify": "race"}. A regex cannot follow indirection and this file is not
// going to grow a parser, so the guard is the SHAPE rather than the symptom:
// keep every read scannable. Optional chaining is not listed — the scan itself
// now tolerates `flags?.x`, so it needs no ban.
//
// WHERE THIS GUARD'S REACH ENDS, DELIBERATELY. The rows below are not a
// closed list of every escape — they are a positive rule (a read has to stay
// in the literal `flags.x` / `flags["x"]` shape the scan above can see) with
// the specific opaque forms that have actually come up banned as examples of
// it. Treat the table as the boundary's evidence, not its full extent.
//
// The clearest known gap is structural rather than missed: a two-argument
// hand-off, `helper(flags, "x")`, is syntactically identical to the blessed
// accessor calls (`flagString(flags, "base")`), and no regex can tell them
// apart without knowing what the callee does — that is the parser boundary
// this rule is drawn against, so the form stays out of reach rather than
// overlooked. The accessors it is indistinguishable from are themselves
// tested here, and a new one would have to imitate their signature; that
// makes it explainable, not safe, which is why the single-argument hand-off
// below — which has no such alibi — is banned outright.
//
// A second gap sits in the scan itself, not in this table: the scan only
// matches `=== true`, so a truthy read like `!!flags.x` never enters its
// view. Pair that with dropping the flag from BOOLEAN_FLAGS and the whole
// suite stays green while the built CLI starts binding the next positional
// argument to it — the exact bug class this file exists to catch, reached
// through the scan's own blind spot instead of an opaque read.
//
// One form that looks like a gap and isn't: a multi-line trailing-comma call,
// `isSimplify(\n  flags,\n)`, dodges the single-argument pattern below as
// written, but `biome check` reformats it back onto one line before this test
// ever runs, where the pattern catches it. Closed by the formatter, not the
// regex — recorded here so it doesn't get re-derived as an opening.
const OPAQUE_FLAG_READS: Array<{ pattern: RegExp; form: string }> = [
  { pattern: /\}\s*=\s*flags\b/, form: "destructuring off `flags` (`const { x } = flags`)" },
  {
    pattern: /\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*flags\s*[;,]/,
    form: "aliasing `flags` to another binding (`const f = flags;`)",
  },
  { pattern: /flags\??\[(?!")/, form: "a computed `flags[…]` key (`flags[key]`)" },
  {
    pattern: /[A-Za-z_$][\w$]*\(\s*flags\s*\)/,
    form: "handing `flags` whole to a single-argument helper (`isSet(flags)`)",
  },
];

test("companion.ts reads `flags` only in a shape the `=== true` scan can see", () => {
  const source = fs.readFileSync(COMPANION_TS, "utf-8");
  for (const { pattern, form } of OPAQUE_FLAG_READS) {
    const hit = source.match(pattern);
    assert.equal(
      hit,
      null,
      `${form} — found "${hit?.[0]}" — hides a flag consumer from the \`=== true\` scan ` +
        "above, which is the only guard against a flag being read as a boolean without " +
        'being registered in BOOLEAN_FLAGS. Read flags as `flags.x` or `flags["x"]` ' +
        "instead. Passing `flags` whole to the args.ts accessors stays fine — those are " +
        "value readers, not boolean consumers, and are tested directly here. If a new " +
        "helper really is warranted, the scan cannot see inside it: point this test at " +
        "its source too, or read the flag at the call site.",
    );
  }
});

test("every boolean flag is reachable — it appears in some command's allow-list", () => {
  // The inverse mistake: registered as boolean but never allow-listed, so
  // assertKnownFlags rejects it. `help` is exempt (accepted everywhere,
  // handled before dispatch).
  const allowed = new Set(Object.values(KNOWN_FLAGS).flatMap((s) => [...s]));
  for (const flag of BOOLEAN_FLAGS) {
    if (flag === "help") continue;
    assert.ok(allowed.has(flag), `--${flag} is boolean but no command allow-lists it`);
  }
});

// ---------------------------------------------------------------------------
// assertKnownFlags — typos error loudly, per command
// ---------------------------------------------------------------------------

interface KnownFlagCase {
  name: string;
  command: string;
  flags: Record<string, string | boolean>;
  throws?: RegExp;
}

const KNOWN_FLAG_CASES: KnownFlagCase[] = [
  {
    name: "item-rows rejects the removed written flag",
    command: "item-rows",
    flags: { written: "x" },
    throws: /Unknown flag --written for 'item-rows'/,
  },
  {
    name: "review accepts its own flags",
    command: "review",
    flags: { base: "main", reasoning: "high", context: "@-" },
  },
  {
    name: "review rejects a removed angle flag by name",
    command: "review",
    flags: { adversarial: true },
    throws: /Unknown flag --adversarial for 'review'/,
  },
  {
    name: "review rejects a near-miss typo",
    command: "review",
    flags: { adversaria: true },
    throws: /Unknown flag --adversaria for 'review'/,
  },
  {
    name: "review rejects the slash-level --background",
    command: "review",
    flags: { background: true },
    throws: /Unknown flag --background for 'review'/,
  },
  { name: "setup accepts --json", command: "setup", flags: { json: true } },
  {
    name: "setup rejects a flag that belongs to another command",
    command: "setup",
    flags: { reasoning: "high" },
    throws: /Unknown flag --reasoning for 'setup'/,
  },
  {
    name: "ask accepts its own flags",
    command: "ask",
    flags: { task: "why", reasoning: "high", context: "@-" },
  },
  {
    name: "ask rejects --fix",
    command: "ask",
    flags: { fix: true },
    throws: /Unknown flag --fix for 'ask'/,
  },
  {
    name: "ask rejects the removed --model",
    command: "ask",
    flags: { model: "gpt-5.6" },
    throws: /Unknown flag --model for 'ask'/,
  },
  {
    name: "ask rejects the removed --timeout",
    command: "ask",
    flags: { timeout: "500" },
    throws: /Unknown flag --timeout for 'ask'/,
  },
  {
    name: "review accepts --rereview and --fix-check",
    command: "review",
    flags: { base: "main", rereview: "@open.md", "fix-check": "@fixes.md" },
  },
  {
    name: "ask rejects --rereview",
    command: "ask",
    flags: { rereview: "@open.md" },
    throws: /Unknown flag --rereview for 'ask'/,
  },
  {
    name: "ask rejects --fix-check",
    command: "ask",
    flags: { "fix-check": "@fixes.md" },
    throws: /Unknown flag --fix-check for 'ask'/,
  },
  {
    name: "an unknown command has no allow-list and defers to the dispatch switch",
    command: "bogus",
    flags: { whatever: true },
  },
];

for (const c of KNOWN_FLAG_CASES) {
  test(`assertKnownFlags: ${c.name}`, () => {
    if (c.throws) {
      assert.throws(() => assertKnownFlags(c.command, c.flags), c.throws);
    } else {
      assert.doesNotThrow(() => assertKnownFlags(c.command, c.flags));
    }
  });
}

test("KNOWN_FLAGS lists exactly the live commands (status is retired)", () => {
  assert.deepEqual(Object.keys(KNOWN_FLAGS).sort(), [
    "ask",
    "item-rows",
    "metrics",
    "review",
    "setup",
    "store",
  ]);
});

// Generative: a newly added command must accept --help too.
for (const command of Object.keys(KNOWN_FLAGS)) {
  test(`assertKnownFlags: --help is accepted for '${command}'`, () => {
    assert.doesNotThrow(() => assertKnownFlags(command, { help: true }));
  });
}

// ---------------------------------------------------------------------------
// flagEnum
// ---------------------------------------------------------------------------

const SCOPES = ["auto", "working-tree", "branch"] as const;

test("flagEnum returns an allowed value", () => {
  assert.equal(flagEnum({ scope: "branch" }, "scope", SCOPES), "branch");
});

test("flagEnum returns undefined when the flag is absent", () => {
  assert.equal(flagEnum({}, "scope", SCOPES), undefined);
});

test("flagEnum rejects a value outside the allow-list instead of falling back", () => {
  assert.throws(
    () => flagEnum({ scope: "workingtree" }, "scope", SCOPES),
    /Invalid --scope value "workingtree". Expected one of: auto, working-tree, branch./,
  );
});

test("flagEnum rejects a valueless enum flag (`--scope` with nothing after it)", () => {
  assert.throws(
    () => flagEnum({ scope: true }, "scope", SCOPES),
    /Flag --scope requires a value \(one of: auto, working-tree, branch\)./,
  );
});

// ---------------------------------------------------------------------------
// extractTask
// ---------------------------------------------------------------------------

test("extractTask joins positionals and prefers them over --task", () => {
  assert.equal(extractTask(["why", "not"], { task: "flag value" }), "why not");
});

test("extractTask falls back to --task when there are no positionals", () => {
  assert.equal(extractTask([], { task: "  flag value  " }), "flag value");
});

test("extractTask returns empty string when --task carries no value", () => {
  assert.equal(extractTask([], { task: true }), "");
});

test("extractTask treats whitespace-only positionals as absent", () => {
  assert.equal(extractTask(["  "], { task: "flag value" }), "flag value");
});

// ---------------------------------------------------------------------------
// flagRequiredString
// ---------------------------------------------------------------------------

test("flagRequiredString returns a given value and undefined when absent", () => {
  assert.equal(flagRequiredString({ base: "main" }, "base"), "main");
  assert.equal(flagRequiredString({}, "base"), undefined);
});

test("flagRequiredString rejects a bare flag", () => {
  assert.throws(() => flagRequiredString({ base: true }, "base"), /Flag --base requires a value\./);
});

test('flagRequiredString rejects an empty or whitespace-only value (`--base "$UNSET"`)', () => {
  for (const value of ["", "   ", "\t\n"]) {
    assert.throws(
      () => flagRequiredString({ base: value }, "base"),
      /Flag --base requires a value; got an empty one\./,
      JSON.stringify(value),
    );
  }
});
