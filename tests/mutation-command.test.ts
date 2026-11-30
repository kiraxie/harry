/**
 * The command harry's own Metrics step hands mutator (`pnpm run test:mutation`, pinned in
 * CLAUDE.md) and what keeps it safe inside mutator's worker overlay, where unchanged
 * dirs are symlinks into this checkout and the tests run under --preserve-symlinks-main.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { transformSync } from "esbuild";

import { WORKING_FILES } from "./prose-dirs.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const testFiles = WORKING_FILES.filter((rel) => /^tests\/[^/]+\.ts$/.test(rel)).sort();

test("mutator's worker dirs are ignored, so a scan of untracked files never lists them", () => {
  const probe = "target/mutation-workers/run-1/worker-0/tests";
  // -v names the rule's source: a global excludes file or .git/info/exclude holding
  // `target` would otherwise pass this with the repo's own line gone.
  const res = execFileSync("git", ["check-ignore", "--no-index", "-v", probe], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  assert.match(res.trim(), /^\.gitignore:\d+:[^\t]+\t/, "the rule must come from .gitignore");
  assert.ok(res.trim().endsWith(`\t${probe}`), res);
});

/** Each `cpSync(...)` or `cp(...)` call's argument text, by file and line. */
const cpSyncCalls = (rel: string, text: string): { at: string; args: string }[] => {
  const calls: { at: string; args: string }[] = [];
  for (const m of text.matchAll(/\bcp(?:Sync)?\(/g)) {
    const open = m.index + m[0].length - 1;
    let depth = 0;
    let end = open;
    for (; end < text.length; end++) {
      if (text[end] === "(") depth++;
      else if (text[end] === ")" && --depth === 0) break;
    }
    const line = text.slice(0, m.index).split("\n").length;
    calls.push({ at: `${rel}:${line}`, args: text.slice(open + 1, end) });
  }
  return calls;
};

test("every recursive cpSync in tests/ dereferences symlinks, so a fixture copied in a worker is a copy", () => {
  const calls = testFiles.flatMap((rel) =>
    cpSyncCalls(rel, readFileSync(path.join(repoRoot, rel), "utf8")),
  );
  assert.ok(
    calls.some((c) => /recursive:\s*true/.test(c.args)),
    "the scan found no recursive cpSync",
  );
  const bare = calls
    .filter((c) => /recursive:\s*true/.test(c.args) && !/dereference:\s*true/.test(c.args))
    .map((c) => c.at);
  assert.deepEqual(bare, [], "a recursive cpSync without dereference: true");
});

test("cpSyncCalls reads cpSync and cp calls across lines and nested parens", () => {
  // Built, so the scan above does not read this fixture as a call.
  const text = `x;\n${"cp"}Sync(path.join(a, "b"), c, {\n  recursive: true,\n});\nawait fs.${"cp"}(a, b, { recursive: true });\nrcp(x);\n`;
  assert.deepEqual(cpSyncCalls("t.ts", text), [
    { at: "t.ts:2", args: 'path.join(a, "b"), c, {\n  recursive: true,\n}' },
    { at: "t.ts:5", args: "a, b, { recursive: true }" },
  ]);
});

const helperModules = WORKING_FILES.filter(
  (rel) => /^tests\/[^/]+\.(?:ts|mjs)$/.test(rel) && !rel.endsWith(".test.ts"),
).sort();

// A segment starts at a quote or backtick (a slash may follow), or at the end of a `${…}`,
// so ".claude/scripts" beside an import.meta (prose-dirs.ts) is not read as a path into scripts/.
const SRC_OR_SCRIPTS_SEGMENT = /(?:["'`]\/?|\}\/?)(?:\.{1,2}\/)*(?:src|scripts)(?=["'`/])/;

// esbuild drops the comments: a regex pass cannot tell a `/*` or `//` inside a string or a
// regex literal from a comment, and goes out of step at a regex literal holding a quote.
const anchorsOnOwnMeta = (text: string): boolean => {
  const { code } = transformSync(text, {
    loader: "ts",
    legalComments: "none",
    // Without it esbuild prints back a comment written inside a call's arguments.
    minifyWhitespace: true,
  });
  return /\bimport\.meta\b/.test(code) && SRC_OR_SCRIPTS_SEGMENT.test(code);
};

test("no helper in tests/ anchors a src/ or scripts/ path on its own import.meta, which is the checkout's in a worker", () => {
  for (const name of ["metrics-harness.ts", "load-script.ts", "fake-codex-cli.mjs"]) {
    assert.ok(
      helperModules.includes(`tests/${name}`),
      `the helper scan found no tests/${name}: ${helperModules.join(", ")}`,
    );
  }
  const bad = helperModules.filter((rel) =>
    anchorsOnOwnMeta(readFileSync(path.join(repoRoot, rel), "utf8")),
  );
  assert.deepEqual(
    bad,
    [],
    "a helper builds a src/ or scripts/ path from its own import.meta; take it from process.argv[1] or have the test pass it in",
  );
});

test("anchorsOnOwnMeta flags a src or scripts path built from import.meta, in any form", () => {
  const flagged = {
    "one line": 'export const CLI = path.resolve(import.meta.dirname, "../src/companion.ts");',
    "root and path on two lines":
      'const here = import.meta.dirname;\nconst cli = path.join(here, "..", "src", "companion.ts");',
    "template literal": `const cli = \`\${import.meta.dirname}/../scripts/lib/tools.mjs\`;`,
    "template literal after a separator template": `const c = \`\${import.meta.dirname}\${path.sep}..\${path.sep}src\`;`,
    "single quotes": "new URL('../src/companion.ts', import.meta.url);",
    "template literal from its start": `path.resolve(import.meta.dirname, \`../src/\${name}.ts\`);`,
    "url form": 'new URL("../scripts/lib/tools.mjs", import.meta.url);',
    "concatenation with a leading slash":
      'const CLI = import.meta.dirname + "/../src/companion.ts";',
    "a segment that is only a leading slash and src":
      'path.join(import.meta.dirname, "..", "/src/companion.ts");',
    "a glob string holding /* */": 'globSync("../src/**/*.ts", { cwd: import.meta.dirname });',
    "a glob string before a later docblock":
      'globSync("src/*.ts", { cwd: path.join(import.meta.dirname, "..") });\n/** doc */',
    "a glob in a template": `export const files = globSync(\`\${import.meta.dirname}/../src/**/*.ts\`);`,
    "a double quote inside a single-quoted path": `new URL('../src/a"b.ts', import.meta.url);`,
    "a template after a regex holding backticks": `const fence = /^\`{3}/;\nexport const files = globSync(\`\${import.meta.dirname}/../src/**/*.ts\`);`,
    "after a url string on the same line":
      'const u = "http://x", cli = path.resolve(import.meta.dirname, "../src/companion.ts");',
    "between two block comments":
      '/* a */\nconst cli = path.resolve(import.meta.dirname, "../src/companion.ts");\n/* b */',
  };
  for (const [name, text] of Object.entries(flagged)) {
    assert.ok(anchorsOnOwnMeta(text), name);
  }
});

test("anchorsOnOwnMeta leaves alone code with no such anchor", () => {
  const clean = {
    "mention in comments": [
      '// import.meta.dirname, "../src/x" is the checkout in a worker',
      '/* import.meta.dirname, "../src/x"',
      '   "scripts" */',
      "const a = 1;",
    ].join("\n"),
    "mention in a trailing comment": 'const a = 1; // import.meta.dirname, "../src/x"',
    "an anchor into references/": 'new URL("../references/a.json", import.meta.url);',
    "scripts beside import.meta in a longer segment":
      'const root = import.meta.dirname;\nexport const DIRS = [".claude/scripts"];',
    "a name that only starts with src or scripts":
      'const root = import.meta.dirname;\nconst a = ["srcs", "scripts-old"];',
    "names that merely end in src or scripts":
      'const root = import.meta.dirname;\nconst a = ["xsrc", "_scripts/"];',
    "a comment inside a call's arguments":
      'const u = new URL(/* see "../src" */ "./a.json", import.meta.url);',
    "a legal comment": '/*! import.meta.dirname, "../src/x" */\nconst a = 1;',
    "a path taken from the started test file":
      'import path from "node:path";\nconst CLI = path.resolve(path.dirname(process.argv[1]), "../src/companion.ts");',
  };
  for (const [name, text] of Object.entries(clean)) {
    assert.ok(!anchorsOnOwnMeta(text), name);
  }
});

/**
 * The test files mutator's worker cannot run, each with why. Decided by running each file
 * in mutator-built workers inside a git clone, for a file in src/ and one in scripts/lib/:
 * only these failed there.
 *
 * DEBT: test:mutation stands in for the full suite, so a mutant only one of these files
 * kills reads as a survivor. Once mutator's own overlay runs the full suite in a worker,
 * drop the test:mutation script, its pin in CLAUDE.md and this list, and let Metrics run
 * the default test command.
 */
const EXCLUDED: { file: string; why: string }[] = [
  {
    file: "tests/build.test.ts",
    why: "bundles src/ with esbuild, which follows the worker's symlinks back into the checkout",
  },
  { file: "tests/prose-refs.test.ts", why: "reads dist/companion.cjs; a worker has no dist/" },
  { file: "tests/version-sync.test.ts", why: "reads dist/companion.cjs; a worker has no dist/" },
];

test("test:mutation runs every test file but the ones a worker cannot run", () => {
  const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
  const script: string = pkg.scripts["test:mutation"] ?? "";
  // The literal tests/ prefix matters: in a worker whose tests dir is a symlink, node's
  // default discovery finds no file.
  const m = script.match(
    /^PATH="\$\(node \.claude\/scripts\/test-path\.mts\)" node --preserve-symlinks-main --test '(tests\/!\(([^()']+)\)\.test\.ts)'$/,
  );
  assert.ok(m, `test:mutation is not the expected glob: ${script}`);
  const [, pattern, alternation] = m;
  const all = testFiles.filter((rel) => rel.endsWith(".test.ts"));
  for (const { file, why } of EXCLUDED) {
    assert.ok(all.includes(file), `${file} is excluded but no longer exists`);
    assert.ok(why.trim().length > 0, `${file} is excluded with no reason`);
  }
  const excluded = EXCLUDED.map((e) => e.file).sort();
  assert.deepEqual(
    alternation
      .split("|")
      .map((name) => `tests/${name}.test.ts`)
      .sort(),
    excluded,
  );
  assert.deepEqual(
    globSync(pattern, { cwd: repoRoot }).sort(),
    all.filter((rel) => !excluded.includes(rel)),
  );
});
