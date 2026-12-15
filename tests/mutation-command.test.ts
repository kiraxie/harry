/**
 * The command harry's own Metrics step hands mutator (`pnpm run test:mutation`, pinned in
 * CLAUDE.md) and what keeps it safe inside mutator's worker overlay, where unchanged
 * dirs are symlinks into this checkout and the tests run under --preserve-symlinks-main.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { buildSync, transformSync } from "esbuild";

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

const isHelperFile = (rel: string): boolean =>
  rel.startsWith("tests/") &&
  !rel.startsWith("tests/fixtures/") &&
  /\.(?:ts|mts|cts|js|mjs|cjs)$/.test(rel) &&
  !/\.test\.[^/]*$/.test(rel);

const helperModules = WORKING_FILES.filter(isHelperFile).sort();

// A segment starts at a quote or backtick (a slash may follow), or at the end of a `${…}`,
// so ".claude/scripts" beside an import.meta (prose-dirs.ts) is not read as a path into scripts/.
const SRC_OR_SCRIPTS_SEGMENT = /(?:["'`]\/?|\}\/?)(?:\.{1,2}\/)*(?:src|scripts)(?=["'`/])/;

const OWN_LOCATION = "__helper_own_location__";

// esbuild drops the comments: a regex pass cannot tell a `/*` or `//` inside a string or a
// regex literal from a comment, and goes out of step at a regex literal holding a quote.
// `define` swaps the CommonJS names for a marker only where they are code, not where a
// stub script written by a helper (metrics-harness.ts) holds them in a string.
//
// DEBT: require.resolve counts file-wide, beside any src/ or scripts/ segment, not by where
// its own path points: a package resolve beside an unrelated "src/a.ts" string is flagged,
// and so is "../src/x" from tests/sub/, which is tests/src. Both fail loudly and no helper
// trips either; when one does, move it into importsIntoSrcOrScripts (a define marker in its
// build, the same path join) and drop it here.
const anchorsOnOwnPath = (text: string): boolean => {
  const { code } = transformSync(text, {
    loader: "ts",
    legalComments: "none",
    // Without it esbuild prints back a comment written inside a call's arguments.
    minifyWhitespace: true,
    define: {
      __dirname: OWN_LOCATION,
      __filename: OWN_LOCATION,
      "require.resolve": OWN_LOCATION,
      "module.path": OWN_LOCATION,
      "module.filename": OWN_LOCATION,
    },
  });
  return (
    (/\bimport\.meta\b/.test(code) || code.includes(OWN_LOCATION)) &&
    SRC_OR_SCRIPTS_SEGMENT.test(code)
  );
};

test("no helper in tests/ anchors a src/ or scripts/ path on its own location, which is the checkout's in a worker", () => {
  for (const name of ["metrics-harness.ts", "isolate.ts", "fake-codex-cli.mjs"]) {
    assert.ok(
      helperModules.includes(`tests/${name}`),
      `the helper scan found no tests/${name}: ${helperModules.join(", ")}`,
    );
  }
  const bad = helperModules.filter((rel) =>
    anchorsOnOwnPath(readFileSync(path.join(repoRoot, rel), "utf8")),
  );
  assert.deepEqual(
    bad,
    [],
    "a helper builds a src/ or scripts/ path from its own location (import.meta, __dirname, __filename, require.resolve); take it from process.argv[1] or have the test pass it in",
  );
});

test("anchorsOnOwnPath flags a src or scripts path built from the helper's own location, in any form", () => {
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
    "a .cjs helper on __dirname": 'exports.CLI = path.join(__dirname, "../../src/companion.ts");',
    "root from __filename and path on two lines":
      'const here = path.dirname(__filename);\nconst cli = path.join(here, "..", "src", "companion.ts");',
    "a .cjs helper on require.resolve":
      'exports.TOOLS = require.resolve("../../scripts/lib/tools.mjs");',
    "a .cjs helper on module.path":
      'exports.CLI = path.join(module.path, "../../src/companion.ts");',
    "a .cjs helper on module.filename":
      'exports.T = path.join(path.dirname(module.filename), "..", "scripts", "lib", "tools.mjs");',
    "between two block comments":
      '/* a */\nconst cli = path.resolve(import.meta.dirname, "../src/companion.ts");\n/* b */',
  };
  for (const [name, text] of Object.entries(flagged)) {
    assert.ok(anchorsOnOwnPath(text), name);
  }
});

test("anchorsOnOwnPath leaves alone code with no such anchor", () => {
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
    "a mention of __dirname in a comment": '// __dirname, "../src/x"\nconst a = 1;',
    "scripts beside __dirname in a longer segment":
      'const root = __dirname;\nexports.DIRS = [".claude/scripts"];',
    "a name that only contains __dirname": 'const my__dirname = "x";\nexports.a = ["../src/x"];',
    "__dirname in a string a helper writes to a stub script":
      'export const stub = "append(path.join(__dirname, \\"calls\\"))";\nexport const a = ["../src/x"];',
    "require.resolve of a package": 'exports.p = require.resolve("esbuild");',
    "require.resolve of a sibling file": 'exports.p = require.resolve("./h2.cjs");',
    "a path taken from the started test file":
      'import path from "node:path";\nconst CLI = path.resolve(path.dirname(process.argv[1]), "../src/companion.ts");',
  };
  for (const [name, text] of Object.entries(clean)) {
    assert.ok(!anchorsOnOwnPath(text), name);
  }
});

// esbuild reads the imports, so a comment or a string holding one is not read as one. Every
// specifier is external: nothing is resolved on disk, and the build only lists them. A
// template or concatenation with a literal relative prefix fails the build, whatever it points
// at; a bare variable is not listed.
const importsIntoSrcOrScripts = (rel: string, text: string): string[] => {
  const { metafile } = buildSync({
    stdin: { contents: text, loader: "ts", sourcefile: rel },
    bundle: true,
    external: ["*"],
    format: "esm",
    write: false,
    metafile: true,
    logLevel: "silent",
  });
  const dir = path.posix.dirname(rel);
  return Object.values(metafile.inputs)
    .flatMap((input) => input.imports.map((i) => i.path))
    .filter((spec) => /^(?:src|scripts)(?:\/|$)/.test(path.posix.join(dir, spec)));
};

test("importsIntoSrcOrScripts flags a relative import that resolves into src/ or scripts/, in every form", () => {
  const flagged: Record<string, [string, string, string[]]> = {
    "static import": [
      "tests/h.ts",
      'import { a } from "../src/a.ts";\nexport const b = a;',
      ["../src/a.ts"],
    ],
    "export from": [
      "tests/h.ts",
      'export { a } from "../scripts/lib/a.mjs";',
      ["../scripts/lib/a.mjs"],
    ],
    "export star from": ["tests/h.ts", 'export * from "../src/a.ts";', ["../src/a.ts"]],
    "side-effect import": ["tests/h.ts", 'import "../src/a.ts";', ["../src/a.ts"]],
    "dynamic import": ["tests/h.ts", 'export const m = import("../src/a.ts");', ["../src/a.ts"]],
    "require call": [
      "tests/h.cjs",
      'module.exports = require("../scripts/a.cjs");',
      ["../scripts/a.cjs"],
    ],
    "an .mts helper": [
      "tests/h.mts",
      'import { a } from "../scripts/lib/a.mts";\nexport const b = a;',
      ["../scripts/lib/a.mts"],
    ],
    "single quotes": [
      "tests/h.ts",
      "import { a } from '../src/a.ts';\nexport const b = a;",
      ["../src/a.ts"],
    ],
    "a subdirectory helper": [
      "tests/sub/h.ts",
      'import { a } from "../../src/a.ts";\nexport const b = a;',
      ["../../src/a.ts"],
    ],
    "a directory import": ["tests/h.ts", 'import "../src";', ["../src"]],
    "an import with an inline type": [
      "tests/h.ts",
      'import { type T, a } from "../src/a.ts";\nexport const b: T = a;',
      ["../src/a.ts"],
    ],
    "every import of a file, in order": [
      "tests/h.ts",
      'import "../src/a.ts";\nimport "node:fs";\nimport "../scripts/b.mjs";',
      ["../src/a.ts", "../scripts/b.mjs"],
    ],
  };
  for (const [name, [rel, text, want]] of Object.entries(flagged)) {
    assert.deepEqual(importsIntoSrcOrScripts(rel, text), want, name);
  }
});

test("importsIntoSrcOrScripts leaves alone an import that does not resolve into src/ or scripts/", () => {
  const clean: Record<string, [string, string]> = {
    "a mention in a comment": [
      "tests/h.ts",
      '// import "../src/a.ts"\n/* import("../src/b.ts") */\nexport const a = 1;',
    ],
    "a string that is not a specifier": [
      "tests/h.ts",
      'export const a = \'import("../src/a.ts")\';\nexport const b = "../src/a.ts";',
    ],
    "a sibling import": ["tests/h.ts", 'import { a } from "./lines.ts";\nexport const b = a;'],
    "./src/x, which is tests/src/x": ["tests/h.ts", 'import "./src/x.ts";'],
    "../src/x from tests/sub/, which is tests/src/x": ["tests/sub/h.ts", 'import "../src/x.ts";'],
    "an import of references/": ["tests/h.ts", 'import "../references/a.ts";'],
    "a name that only starts with src": ["tests/h.ts", 'import "../srcs/a.ts";'],
    "a name that only ends in scripts": ["tests/h.ts", 'import "../old-scripts/a.ts";'],
    "a bare specifier": ["tests/h.ts", 'import "src/a.ts";\nimport "node:fs";'],
    "a type-only import": [
      "tests/h.ts",
      'import type { T } from "../src/a.ts";\nexport type U = T;',
    ],
    "a .mts helper with no import": ["tests/h.mts", "export const a = 1;"],
  };
  for (const [name, [rel, text]] of Object.entries(clean)) {
    assert.deepEqual(importsIntoSrcOrScripts(rel, text), [], name);
  }
});

test("the helper scan's corpus is every code file under tests/ but a test file and a fixture", () => {
  const inside = [
    "tests/metrics-harness.ts",
    "tests/fake-codex-cli.mjs",
    "tests/h.mts",
    "tests/h.cjs",
    "tests/h.cts",
    "tests/h.js",
    "tests/sub/h.ts",
    "tests/sub/deep/h.mjs",
  ];
  const outside = [
    "tests/a.test.ts",
    "tests/a.test.mts",
    "tests/sub/a.test.ts",
    "tests/fixtures/metrics/h.ts",
    "tests/fixtures/h.mjs",
    "tests/README.md",
    "tests/data.json",
    "src/h.ts",
    "scripts/lib/h.mjs",
    ".claude/scripts/h.mts",
    "xtests/h.ts",
  ];
  for (const rel of inside) assert.ok(isHelperFile(rel), rel);
  for (const rel of outside) assert.ok(!isHelperFile(rel), rel);
});

type HelperImport = { file: string; specifier: string };

const helperImports = (): HelperImport[] =>
  helperModules.flatMap((file) =>
    importsIntoSrcOrScripts(file, readFileSync(path.join(repoRoot, file), "utf8")).map(
      (specifier) => ({ file, specifier }),
    ),
  );

const HELPER_IMPORT_ALLOWED: { file: string; specifier: string; why: string }[] = [
  {
    file: "tests/citations.ts",
    specifier: "../scripts/lib/evals-cases.mts",
    why: "citations.ts reads the law headings from evals-cases.mts, so the tests have one source of them, and tests/citations.test.ts pins that import; a mutant in evals-cases.mts goes unseen by the tests that import citations.ts",
  },
];

const staleHelperImportEntries = (
  allowed: { file: string; specifier: string }[],
  found: HelperImport[],
): HelperImport[] =>
  allowed
    .filter((a) => !found.some((f) => f.file === a.file && f.specifier === a.specifier))
    .map(({ file, specifier }) => ({ file, specifier }));

test("no helper in tests/ imports into src/ or scripts/ by a path from its own directory, which is the checkout's in a worker", () => {
  for (const name of [
    "tests/metrics-harness.ts",
    "tests/isolate.ts",
    "tests/fake-codex-cli.mjs",
    "tests/citations.ts",
  ]) {
    assert.ok(helperModules.includes(name), `the helper scan found no ${name}`);
  }
  const bad = helperImports()
    .filter(
      (f) => !HELPER_IMPORT_ALLOWED.some((a) => a.file === f.file && a.specifier === f.specifier),
    )
    .map((f) => `${f.file} imports ${f.specifier}`);
  assert.deepEqual(
    bad,
    [],
    "a helper imports into src/ or scripts/ by a path from its own directory; take the path from process.argv[1] or have the test pass it in, or add an allowlist entry with its reason",
  );
});

test("every helper-import allowlist entry gives its reason", () => {
  for (const a of HELPER_IMPORT_ALLOWED)
    assert.ok(a.why.trim().length > 0, `${a.file} has no reason`);
});

test("every helper-import allowlist entry matches an import", () => {
  assert.deepEqual(
    staleHelperImportEntries(HELPER_IMPORT_ALLOWED, helperImports()),
    [],
    "remove a stale entry",
  );
});

test("staleHelperImportEntries names an entry that matches no import", () => {
  const found = [{ file: "tests/a.ts", specifier: "../src/a.ts" }];
  assert.deepEqual(
    staleHelperImportEntries([{ file: "tests/a.ts", specifier: "../src/a.ts" }], found),
    [],
  );
  assert.deepEqual(
    staleHelperImportEntries([{ file: "tests/a.ts", specifier: "../src/b.ts" }], found),
    [{ file: "tests/a.ts", specifier: "../src/b.ts" }],
  );
  assert.deepEqual(
    staleHelperImportEntries([{ file: "tests/b.ts", specifier: "../src/a.ts" }], found),
    [{ file: "tests/b.ts", specifier: "../src/a.ts" }],
  );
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

/**
 * The node arguments test:mutation ends in under `shell`, with `files` appended as pnpm
 * appends them: a stub node answers the script's PATH lookup with its own PATH.
 */
function mutationArgs(shell: string, files: string[]): string[] {
  const bin = mkdtempSync(path.join(os.tmpdir(), "harry-mutation-bin-"));
  try {
    writeFileSync(
      path.join(bin, "node"),
      '#!/bin/sh\ncase "$1" in *test-path.mts) printf %s "$PATH" ;; *) printf "%s\\n" "$@" ;; esac\n',
      { mode: 0o755 },
    );
    const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
    const command = [pkg.scripts["test:mutation"], ...files.map((f) => `'${f}'`)].join(" ");
    const out = execFileSync(shell, ["-c", command], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` },
    });
    return out.trimEnd().split("\n");
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
}

const FLAGS = ["--import", "./tests/isolate-process.ts", "--preserve-symlinks-main", "--test"];

// pnpm runs a script with /bin/sh, which is dash on CI's Linux and bash on macOS.
for (const shell of ["/bin/sh", "/bin/dash"]) {
  const skip = existsSync(shell) ? false : `no ${shell}`;

  test(`under ${shell}, test:mutation runs every test file but the ones a worker cannot run`, {
    skip,
  }, () => {
    const args = mutationArgs(shell, []);

    assert.deepEqual(args.slice(0, -1), FLAGS);
    const pattern = args.at(-1) as string;
    // In a worker whose tests dir is a symlink, node's default discovery finds no file.
    assert.ok(pattern.startsWith("tests/"), pattern);
    const all = testFiles.filter((rel) => rel.endsWith(".test.ts"));
    for (const { file, why } of EXCLUDED) {
      assert.ok(all.includes(file), `${file} is excluded but no longer exists`);
      assert.ok(why.trim().length > 0, `${file} is excluded with no reason`);
    }
    const excluded = EXCLUDED.map((e) => e.file);
    assert.deepEqual(
      globSync(pattern, { cwd: repoRoot }).sort(),
      all.filter((rel) => !excluded.includes(rel)),
    );
  });

  test(`under ${shell}, test:mutation with files runs those files only`, { skip }, () => {
    const files = ["tests/metrics-plan.test.ts", "tests/a b.test.ts"];

    assert.deepEqual(mutationArgs(shell, files), [...FLAGS, ...files]);
  });
}
