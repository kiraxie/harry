import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LINE_END_RE, lineAt } from "./lines.ts";
import { PROSE_DIRS } from "./prose-dirs.ts";

const testsDir = fileURLToPath(new URL(".", import.meta.url));
const OWNER = "section.ts";
const SELF = "slice-scan.test.ts";
const LOOKUP = /\b(?:lastIndexOf|indexOf)\(|\.search\(/;
const ALLOWED: { file: string; line: string; why: string }[] = [
  {
    file: "ask.test.ts",
    line: 'return argv[argv.indexOf("-o") + 1].replace(/\\.partial$/, "");',
    why: "argv lookup",
  },
  {
    file: "review-cli.test.ts",
    line: 'return argv[argv.indexOf("-o") + 1].replace(/\\.partial$/, "");',
    why: "argv lookup",
  },
  {
    file: "fake-codex-cli.mjs",
    line: 'const oIndex = argv.indexOf("-o");',
    why: "argv lookup",
  },
  {
    file: "fake-claude.ts",
    line: "const i = argv.indexOf(name);",
    why: "argv lookup",
  },
  {
    file: "audit-validator.test.ts",
    line: 'dims[dims.indexOf(dim)] = "duplication";',
    why: "array element edit, not text",
  },
  {
    file: "audit-validator.test.ts",
    line: 'dims.splice(dims.indexOf("low-value-tests"), 1);',
    why: "array element edit, not text",
  },
  {
    file: "redline-drift.test.ts",
    line: 'return line.slice(line.indexOf(":") + 1);',
    why: "single-line slice after a separator",
  },
  {
    file: "architecture-review-contract.test.ts",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the literal source line, as the test writes it.
    line: ".map((l) => l.slice(2, l.indexOf(` ${arrow} `)));",
    why: "single-line slice; lines are pre-filtered to contain the arrow",
  },
  {
    file: "run-evals.test.ts",
    line: 'const cols = dataRows.map((l) => l.indexOf("candidate"));',
    why: "column alignment within one line; rows are pre-filtered to contain it",
  },
  {
    file: "evals-jail.test.ts",
    line: "const start = lines.indexOf(opener);",
    why: "line-array lookup; a missing opener returns no paths and the caller's asserts fail",
  },
  {
    file: "metrics-harness.ts",
    line: "const argAfter = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };",
    why: "argv lookup",
  },
  {
    file: "metrics-harness.ts",
    line: 'const own = rest.slice(0, rest.indexOf("--"));',
    why: "argv lookup",
  },
  {
    file: "metrics-harness.ts",
    line: 'const split = rest.indexOf("--");',
    why: "argv lookup",
  },
  {
    file: "metrics-harness.ts",
    line: "const i = args.indexOf(flag);",
    why: "argv lookup",
  },
];

const scanned = (): string[] =>
  readdirSync(testsDir, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.[cm]?[jt]s$/.test(f) && f !== OWNER && f !== SELF)
    .sort();

const lines = (file: string): string[] =>
  readFileSync(path.join(testsDir, file), "utf-8")
    .split(LINE_END_RE)
    .map((l) => l.trim());

test("every indexOf, lastIndexOf or search in tests/ is on the allowlist", () => {
  const unlisted: string[] = [];
  for (const file of scanned())
    lines(file).forEach((line, i) => {
      if (LOOKUP.test(line) && !ALLOWED.some((a) => a.file === file && a.line === line))
        unlisted.push(`${file}:${i + 1}: ${line}`);
    });
  assert.deepEqual(
    unlisted,
    [],
    `slice or order-check by marker through tests/section.ts (section(), headingSection(), sectionLines(), inOrder()), or add an allowlist entry with its reason:\n${unlisted.join("\n")}`,
  );
});

type Literal = {
  kind: "regex" | "string";
  body: string;
  flags: string;
  at: number;
  end: number;
  group: number;
  arg: number;
};

const REGEX_BEFORE = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\breturn)\s*$/;

const endOf = (src: string, mark: string, from: number): number => {
  const at = src.indexOf(mark, from);
  return at === -1 ? src.length : at;
};

const scan = (
  src: string,
  from: number,
  found: Literal[],
  open: number[],
  commas: Map<number, number>,
  stopAt: number,
): number => {
  let i = from;
  while (i < src.length) {
    const c = src[i] as string;
    const group = open[open.length - 1] ?? -1;
    if (c === "/" && src[i + 1] === "/") i = endOf(src, "\n", i);
    else if (c === "/" && src[i + 1] === "*") i = endOf(src, "*/", i + 2) + 2;
    else if (c === '"' || c === "'") {
      let k = i + 1;
      while (k < src.length && src[k] !== c && src[k] !== "\n") k += src[k] === "\\" ? 2 : 1;
      found.push({
        kind: "string",
        body: src.slice(i + 1, k),
        flags: "",
        at: i,
        end: k + 1,
        group,
        arg: commas.get(group) ?? 0,
      });
      i = k + 1;
    } else if (c === "`") {
      let k = i + 1;
      while (k < src.length && src[k] !== "`") {
        if (src[k] === "\\") k += 2;
        else if (src[k] === "$" && src[k + 1] === "{") {
          open.push(k + 1);
          k = scan(src, k + 2, found, open, commas, open.length);
        } else k += 1;
      }
      found.push({
        kind: "string",
        body: src.slice(i + 1, k),
        flags: "",
        at: i,
        end: k + 1,
        group,
        arg: commas.get(group) ?? 0,
      });
      i = k + 1;
    } else if (c === "/" && REGEX_BEFORE.test(src.slice(Math.max(0, i - 12), i))) {
      let k = i + 1;
      let inClass = false;
      while (k < src.length && src[k] !== "\n" && (inClass || src[k] !== "/")) {
        if (src[k] === "\\") k += 1;
        else if (src[k] === "[") inClass = true;
        else if (src[k] === "]") inClass = false;
        k += 1;
      }
      const flags = /^[a-z]*/.exec(src.slice(k + 1))?.[0] ?? "";
      found.push({
        kind: "regex",
        body: src.slice(i + 1, k),
        flags,
        at: i,
        end: k + 1 + flags.length,
        group,
        arg: commas.get(group) ?? 0,
      });
      i = k + 1 + flags.length;
    } else if (c === "(" || c === "[" || c === "{") {
      open.push(i);
      i += 1;
    } else if (c === ",") {
      commas.set(group, (commas.get(group) ?? 0) + 1);
      i += 1;
    } else if (c === ")" || c === "]" || c === "}") {
      open.pop();
      i += 1;
      if (c === "}" && open.length < stopAt) return i;
    } else i += 1;
  }
  return i;
};

const literals = (src: string): Literal[] => {
  const found: Literal[] = [];
  scan(src, 0, found, [], new Map(), 0);
  return found;
};

const JOINS =
  /\(\?(?:[:=]|<[A-Za-z_$][\w$]*>)|[()|]|(?:\\s| |\[[ \\t]+\])(?:[*+?]|\{\d*,?\d*\})|(?<=\\n)[+*]/g;
const FLAGS = /^[dgimsuvy]*$/;

const plainClasses = (source: string): string =>
  source.replace(/\\\\|\\.|\[(?:\\.|[^\]\\])*\]/g, (m) =>
    m === "\\\\"
      ? ""
      : m.startsWith("\\") || /^\[[ \\t]+\]$/.test(m)
        ? m
        : !m.startsWith("[^") && /^\[(?:\\.|[^\\])*?\\n/.test(m)
          ? "\\n"
          : "C",
  );

const anchoredHash = (source: string, flags: string): boolean =>
  (flags.includes("m") ? /(?:\\n|\^)+#/ : /\\n\^*#/).test(plainClasses(source).replace(JOINS, ""));

const skipSpace = (src: string, at: number): number => {
  let j = at;
  while (j > 0 && /\s/.test(src[j - 1] as string)) j -= 1;
  return j;
};

const callBefore = (src: string, at: number): { call: string | undefined; raw: boolean } => {
  let j = skipSpace(src, at);
  const raw = src.slice(Math.max(0, j - 10), j) === "String.raw";
  if (raw) j = skipSpace(src, j - 10);
  return { call: /\b(split|RegExp)\($/.exec(src.slice(Math.max(0, j - 8), j))?.[1], raw };
};

const headingReads = (src: string): { line: number; text: string }[] => {
  const all = literals(src);
  return all.flatMap((lit) => {
    const body = lit.body;
    const { call, raw } = callBefore(src, lit.at);
    const flags = all
      .filter((l) => l.group === lit.group && l.arg === 1 && l.at > lit.at && FLAGS.test(l.body))
      .map((l) => l.body)
      .join("");
    const source = lit.kind === "string" && !raw ? body.replace(/\\\\/g, "\\") : body;
    const reads =
      (lit.kind === "regex" && anchoredHash(body, lit.flags)) ||
      (call === "RegExp" && anchoredHash(source, flags)) ||
      /^(?:\\n)?#+ $/.test(body) ||
      (call === "split" &&
        (lit.kind === "regex"
          ? /^#+(?: |\\s|\{)/.test(body.replace(JOINS, ""))
          : /^(?:\\n)?#+ /.test(body)));
    return reads ? [{ line: lineAt(src, lit.at), text: src.slice(lit.at, lit.end) }] : [];
  });
};

const HEADING_READS = [
  'assert.doesNotMatch(before, /\\n### /, "no section before the groups");',
  'const before = raw.split("\\n## Every test", 1)[0] ?? "";',
  "Array.from(laws.matchAll(/^## (.+)$/gm), (m) => m[1]);",
  "raw.split(/\\n(?=## )/);",
  'new RegExp("^## (.+)$", "gm");',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  'new RegExp(`^## ${h}$`, "m");',
  "[...raw.matchAll(/(?:^|\\n)## (.+)/g)];",
  'const ends = [text.indexOf(" - ", from + 2), text.indexOf("## ", from)];',
  "/^## Major \\/ red line$/gm.test(raw);",
  'text.indexOf("\\n### ");',
  'raw.split("## Output")[1];',
  "[...text.matchAll(/^(#+) (.*)$/gm)];",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  'const re = new RegExp(\n  `^## ${name}\\\\s*$([\\\\s\\\\S]*?)(?=^#{1,2} )`,\n  "gm",\n);',
  "text.split(/(?:\\n|^)## /);",
  "text.match(/\\n## .*/g);",
  "text.match(/\\n##? /g);",
  "/^\\s*## .*$/gm.test(text);",
  "text.split(/\\n(?=^## )/m);",
  'RegExp("^## (.*)$", "gm");',
  'section(text, rel, start, "\\n## ");',
  "[...t.matchAll(/^(?<h>#+) (.*)$/gm)];",
  "t.split(/\\n(?<h>#+) /);",
  "text.split(/(?=## )/);",
  "raw.split(/(?=#{2} )/);",
  "t.split(/\\n *## /);",
  "t.split(/(?<=\\n)## /);",
  "return /\\n## /.test(t);",
  "/[/]\\n## /.test(t);",
  'const s = "a\\"b"; t.split("\\n## ");',
  'const s = `a\\`b`; t.split("\\n## ");',
  'const a = "unterminated\nt.split("\\n## ");',
  'x = /unterminated\nt.split("## Output");',
  "/^ {0,3}## /m.test(t);",
  "/^[ \\t]*## /m.test(t);",
  "t.split(/\\n+## /);",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  'const m = `got ${text.split("\\n## ")[1]}`;',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  "const m = `${t.match(/^## (.+)$/gm)}`;",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  'const m = `${s.replace(/`/g, "")}`; text.split("\\n## ");',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  "const t = `${f({ a: 1 }, t.match(/^## (.+)$/gm))}`;",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  'new RegExp(`^## ${h.replace("x", "y")}$`, "m");',
  'new RegExp("^## " + name, "gm");',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  'new RegExp(String.raw`^## ${n}$`, "m");',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  'new RegExp(\n  String.raw`^## ${n}$`,\n  "m",\n);',
  'new RegExp("^## " + name + "$", "m");',
  "t.split(/(?=##\\s)/);",
  "assert.match(out, /\\n## Focus\\n/);",
  'new RegExp("^## " + n, multi ? "m" : "");',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  "const m = `${/\\n## /.test(t)}`;",
  "{ /\\n## /.test(t) }",
  "const r = [/\\n## /, /x/];",
  "text.match(/\\n## .*/gm);",
  `t.split(${" ".repeat(50)}"## Output");`,
  `new RegExp(${" ".repeat(50)}String.raw\`^## x\`, "m");`,
  'new RegExp(String.raw `^## x`, "m");',
  'new RegExp("\\\\n## ");',
  "/\\[x\\]\\n## [A-Z]/.test(t);",
  "/[\\r\\n]## /.test(t);",
  "t.split(/[\\r\\n]+## /);",
];
const NOT_HEADING_READS = [
  'const docs = { "x.md": "## Steps\\n## Review\\n" };',
  'const s = section(plain(X), X, "## Output", "### Assessment");',
  'const [path, fragment] = url.split("#");',
  "headingSection(raw(HARRY), HARRY, /^## Code$/);",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  "const re = new RegExp(`^## ${heading}$`);",
  "if (!/`## Plan`|^## Plan\\b/.test(line)) return;",
  'const isProse = (l: string): boolean => l.length >= PROSE_LINE_MIN && !l.startsWith("#");',
  "const BLOCK_START = /^\\s*(?:$|#|[-*] |\\d+\\. |[a-z]\\. |\\||```|<!--)/;",
  "const STEP2 = /^## \\d+\\. Architecture review/;",
  "// x = /\\n## /;\nconst x = 1;",
  '/* text.split("\\n## ") */',
  'const half = total / 2; const s = "#x\\n## y";',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  'const t = `a ${b.map((c) => `${c}/`)} d`; const u = "## y";',
  "const parts = url.split(/#/);",
  'new RegExp("^## " + sep + "more");',
  'new RegExp("^## " + name); g("m");',
  'foo(new RegExp("^## " + name), "m");',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  'new RegExp(`^## ${x}${"m"}$`);',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  'const m = `${total / 2}`; const s = "## y";',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
  'const t = `${"#".repeat(level)} heading`;',
  "t.split(/^## /);",
  "t.split(/[\\n#]/);",
  "/[^#\\n]+/m.test(t);",
  "/\\\\n## /.test(t);",
  'new RegExp("\\\\\\\\n## ");',
  "new RegExp(String.raw`\\\\n## `);",
  "new RegExp(String.raw `\\\\n## `);",
  'new RegExp("^## " + n + "m", "g");',
  "/[\\\\n]## /.test(t);",
  "/[^\\n]## /.test(t);",
];

test("the heading scan catches each known shape and nothing else", () => {
  assert.deepEqual(
    HEADING_READS.filter((src) => headingReads(src).length === 0),
    [],
    "a known heading read now passes the scan",
  );
  assert.deepEqual(
    NOT_HEADING_READS.filter((src) => headingReads(src).length > 0),
    [],
    "the scan now flags code that reads no heading",
  );
});

const HEADING_ALLOWED: { file: string; text: string; why: string }[] = [
  {
    file: "ask.test.ts",
    text: "/## Background[^\\n]*\\n\\nfrom a file\\n\\n## Prompt\\n\\nq\\n$/",
    why: "the exact prompt ask sends codex, not a markdown document",
  },
  {
    file: "ask.test.ts",
    text: "/## Background[^\\n]*\\n\\nfrom stdin\\n\\n## Prompt/",
    why: "the exact prompt ask sends codex, not a markdown document",
  },
];

const ownReads = (): { file: string; line: number; text: string }[] =>
  scanned().flatMap((file) =>
    headingReads(readFileSync(path.join(testsDir, file), "utf-8")).map((r) => ({ file, ...r })),
  );

test("no test in tests/ reads headings on its own", () => {
  const own = ownReads()
    .filter((r) => !HEADING_ALLOWED.some((a) => a.file === r.file && a.text === r.text))
    .map((r) => `${r.file}:${r.line}: ${r.text}`);
  assert.deepEqual(own, [], `read headings through tests/section.ts outline():\n${own.join("\n")}`);
});

const staleEntries = (
  allowed: { file: string; text: string }[],
  reads: { file: string; text: string }[],
): string[] =>
  allowed
    .filter((a) => reads.filter((r) => r.file === a.file && r.text === a.text).length !== 1)
    .map((a) => `${a.file}: ${a.text}`);

test("every heading-read allowlist entry matches exactly one read", () => {
  const read = { file: "x.test.ts", text: "/\\n## /" };
  assert.deepEqual(
    staleEntries([read], [read, read]),
    ["x.test.ts: /\\n## /"],
    "an entry matching two reads now passes",
  );
  assert.deepEqual(
    staleEntries([read], []),
    ["x.test.ts: /\\n## /"],
    "an entry matching no read now passes",
  );
  assert.deepEqual(
    staleEntries(HEADING_ALLOWED, ownReads()),
    [],
    "remove a stale heading-read entry",
  );
});

test("every allowlist entry matches exactly one line in its file", () => {
  const files = scanned();
  const off = ALLOWED.map((a) => ({
    a,
    n: files.includes(a.file) ? lines(a.file).filter((l) => l === a.line).length : 0,
  })).filter(({ n }) => n !== 1);
  assert.deepEqual(
    off.map(({ a, n }) => `${a.file}: ${a.line} (matches ${n} lines)`),
    [],
    "remove a stale entry; give a repeated line its own reason or route it through tests/section.ts",
  );
});

const SPAN_OWNER = "citations.ts";
const CODE_SPAN = /`(?:[([.]|\\[wWdDsS])/;

const codeSpanReads = (src: string): { line: number; text: string }[] =>
  literals(src)
    .filter((lit) => {
      if (lit.kind === "regex") return CODE_SPAN.test(lit.body);
      const { call, raw } = callBefore(src, lit.at);
      return call === "RegExp" && CODE_SPAN.test(raw ? lit.body : lit.body.replace(/\\\\/g, "\\"));
    })
    .map((lit) => ({
      line: lineAt(src, lit.at),
      text: src.slice(lit.at, lit.end),
    }));

test("the code-span scan catches a read of a span's content and nothing else", () => {
  assert.deepEqual(
    [
      "const m = /`([^`]+)`/g;",
      "line.match(/`[a-z-]+`/);",
      "text.matchAll(/`\\S+`/g);",
      "text.matchAll(/`.+?`/g);",
      "text.matchAll(/`\\w[\\w-]*`/g);",
      'new RegExp("`([^`]+)`");',
      "new RegExp(String.raw`\\`([^\\`]+)\\``);",
      'new RegExp("`\\\\S+`", "g");',
    ].filter((src) => codeSpanReads(src).length === 0),
    [],
    "a known code-span read now passes the scan",
  );
  assert.deepEqual(
    [
      "assert.match(text, /`low-value-tests`/);",
      "assert.match(text, /`\\.claude\\/`/);",
      'new RegExp("`low-value-tests`");',
      'const s = "`([^`]+)`";',
      "new RegExp(String.raw`\\`\\\\S+\\``);",
    ].filter((src) => codeSpanReads(src).length > 0),
    [],
    "the scan now flags a regex that reads no code span's content",
  );
});

const CODE_SPAN_ALLOWED: { file: string; text: string; why: string }[] = [
  {
    file: "metrics-crapper.test.ts",
    text: "/^- (new|touched) `(\\w+)`/gm",
    why: "the metrics facts file's crapper line, not prose",
  },
  {
    file: "metrics-crapper.test.ts",
    text: "/`rose`.*CC 3 → 5/",
    why: "the metrics facts file's crapper line, not prose",
  },
  {
    file: "metrics-crapper.test.ts",
    text: "/^- (\\S+) `(.+)` → `(.+)`/gm",
    why: "the metrics facts file's mutator line, not prose",
  },
  {
    file: "install-tools.test.ts",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the entry quotes a template literal's source verbatim
    text: '`\\`${name}\\`[^.;]*\\\\(${module.replace(".", "\\\\.")}\\\\)`',
    why: "a mutator name in SCHEDULE_READ_AT's TypeScript doc comment, not prose",
  },
  {
    file: "slice-scan.test.ts",
    text: "/`(?:[([.]|\\\\[wWdDsS])/",
    why: "the code-span scan's own pattern",
  },
  {
    file: "audit-dimension-slugs.test.ts",
    text: "/^\\*\\*Slug:\\*\\* `([^`]+)`$/",
    why: "the Slug line's exact form is the contract under test",
  },
  {
    file: "release-state.test.ts",
    text: "/`([^`]*<version>[^`]*)`/",
    why: "the commit subject release.md writes, compared with the script's",
  },
  {
    file: "release-state.test.ts",
    text: "/`((?:git )?grep [^`]*)`/g",
    why: "the grep commands release.md runs, compared with the script's token boundary",
  },
  {
    file: "release-state.test.ts",
    text: "/`([a-z-]+)`/g",
    why: "the state names release.md lists, compared with the script's",
  },
  {
    file: "release-state.test.ts",
    text: "/`([a-z]+)`/g",
    why: "the next-version outputs release.md's step 4 lists, compared with the script's",
  },
  {
    file: "session-writes.test.ts",
    text: "/`(mech|writer|security)`/",
    why: "three retired role names in a code span; it reads no span's content",
  },
];

const spanReads = (): { file: string; line: number; text: string }[] =>
  [...scanned(), OWNER, SELF]
    .filter((file) => file !== SPAN_OWNER)
    .flatMap((file) =>
      codeSpanReads(readFileSync(path.join(testsDir, file), "utf-8")).map((r) => ({
        file,
        ...r,
      })),
    );

test("no test in tests/ reads code spans on its own", () => {
  const own = spanReads()
    .filter((r) => !CODE_SPAN_ALLOWED.some((a) => a.file === r.file && a.text === r.text))
    .map((r) => `${r.file}:${r.line}: ${r.text}`);
  assert.deepEqual(
    own,
    [],
    `read code spans through tests/citations.ts readProse(), or add an allowlist entry with its reason:\n${own.join("\n")}`,
  );
});

test("every code-span allowlist entry matches exactly one read", () => {
  assert.deepEqual(staleEntries(CODE_SPAN_ALLOWED, spanReads()), [], "remove a stale entry");
});

const ROOT_NAMES = /\b(?:repoRoot|REPO_ROOT)\b/;

const namesProseDir = (body: string): boolean =>
  PROSE_DIRS.some((dir) => body === dir || body.startsWith(`${dir}/`));

const spanEnd = (
  src: string,
  ends: Map<number, number>,
  from: number,
  stop: (c: string, depth: number) => boolean,
): number => {
  let depth = 0;
  let i = from;
  while (i < src.length) {
    const end = ends.get(i);
    if (end !== undefined) {
      i = end;
      continue;
    }
    const c = src[i] as string;
    if ("([{".includes(c)) depth += 1;
    else if (")]}".includes(c)) depth -= 1;
    if (stop(c, depth)) return i;
    i += 1;
  }
  return i;
};

const dirWalks = (src: string): { line: number; text: string }[] => {
  const lits = literals(src);
  const ends = new Map(lits.map((l) => [l.at, l.end]));
  const names = (from: number, to: number): boolean =>
    ROOT_NAMES.test(src.slice(from, to)) ||
    lits.some((l) => l.at > from && l.end <= to && l.kind === "string" && namesProseDir(l.body));
  const aliasNames = (id: string): boolean =>
    [
      ...src.matchAll(
        new RegExp(`\\bconst\\s+${id.replace(/\$/g, "\\$")}\\s*(?::[^=]+)?=\\s*`, "g"),
      ),
    ].some((d) => {
      const from = d.index + d[0].length;
      return names(
        from,
        spanEnd(
          src,
          ends,
          from,
          (c, depth) => depth < 0 || (depth === 0 && (c === ";" || c === "\n")),
        ),
      );
    });
  return [...src.matchAll(/\breaddirSync\(/g)].flatMap((m) => {
    const open = m.index + m[0].length - 1;
    const close = spanEnd(src, ends, open, (_, depth) => depth === 0);
    let code = src.slice(open, close);
    for (const l of lits.filter((l) => l.at > open && l.end <= close))
      code = code.slice(0, l.at - open) + " ".repeat(l.end - l.at) + code.slice(l.end - open);
    const walks =
      names(open, close) || [...new Set(code.match(/[A-Za-z_$][\w$]*/g))].some(aliasNames);
    return walks ? [{ line: lineAt(src, m.index), text: src.slice(m.index, close + 1) }] : [];
  });
};

test("the dir-walk scan flags a walk of the repo root or a prose dir and nothing else", () => {
  assert.deepEqual(
    [
      'readdirSync(path.join(repoRoot, "commands"));',
      "fs.readdirSync(path.join(REPO_ROOT, dir));",
      'readdirSync("agents");',
      'const ccDir = path.join(repoRoot, "agents");\nreaddirSync(ccDir);',
      'function f() {\n  return readdirSync(dir);\n}\nconst dir = path.join(root, "references/audit");',
      'const ccDir: string = path.join(repoRoot, "agents");\nreaddirSync(ccDir);',
      'const ccDir =\n  process.env.X ?? path.join(repoRoot, "agents");\nreaddirSync(ccDir);',
      'const ccDir = path.join(\n  repoRoot,\n  "agents",\n);\nreaddirSync(ccDir);',
    ].filter((src) => dirWalks(src).length === 0),
    [],
    "a known walk now passes the scan",
  );
  assert.deepEqual(
    [
      "readdirSync(markers);",
      "readdirSync(dir, { recursive: true });",
      "const markers = mkdtempSync(x);\nreaddirSync(markers);",
      'const dir = path.join(repoRoot, "x");\nreaddirSync(path.join(tmp, "dir"));',
    ].filter((src) => dirWalks(src).length > 0),
    [],
    "the scan now flags a walk of no prose dir",
  );
});

const DIR_WALK_ALLOWED: { file: string; text: string; why: string }[] = [];

const ownWalks = (): { file: string; line: number; text: string }[] =>
  scanned().flatMap((file) =>
    dirWalks(readFileSync(path.join(testsDir, file), "utf-8")).map((w) => ({ file, ...w })),
  );

test("no test in tests/ walks the repo root or a prose dir on disk", () => {
  const own = ownWalks()
    .filter((w) => !DIR_WALK_ALLOWED.some((a) => a.file === w.file && a.text === w.text))
    .map((w) => `${w.file}:${w.line}: ${w.text}`);
  assert.deepEqual(
    own,
    [],
    `take the files from tests/prose-dirs.ts (WORKING_FILES, PROSE_DIR_FILES, MARKDOWN_CORPUS), or add an allowlist entry with its reason:\n${own.join("\n")}`,
  );
});

test("every dir-walk allowlist entry matches exactly one walk", () => {
  assert.deepEqual(staleEntries(DIR_WALK_ALLOWED, ownWalks()), [], "remove a stale entry");
});

const ITEM_OWNER = "citations.ts";
const ITEM_LEAD =
  /(?<![[\\])(?:\^|\\n)+(?:-|\\\*|\\\+|\[[-*+\\]+\]|(?:\\d|\[0-9\]|\d)\+?(?:\\\.|\[[.)\\]+\]))(?: |\\s)?(?:\\\*\\\*|\\\*\{2\})/;
const TOKEN = /\\[\s\S]|\[(?:\\[\s\S]|[^\]\\])*\]|[\s\S]/g;
const GROUP_PREFIX = /^\?(?::|<[A-Za-z_$][\w$]*>|<?[=!])/;
const BRANCH_CAP = 64;

const innermostGroup = (tokens: string[]): [number, number] | null => {
  const close = tokens.indexOf(")");
  for (let open = close - 1; open >= 0; open -= 1) if (tokens[open] === "(") return [open, close];
  return null;
};

const splitBranches = (body: string): string[] => {
  const out = [""];
  for (const t of body.match(TOKEN) ?? []) {
    if (t === "|") out.push("");
    else out[out.length - 1] += t;
  }
  return out;
};

// JOINS runs a group's branches together, so groups are unwrapped innermost first, one variant per branch.
const branches = (source: string): string[] => {
  let out = [source];
  for (let changed = true; changed && out.length <= BRANCH_CAP; ) {
    changed = false;
    out = out.flatMap((v) => {
      const tokens = v.match(TOKEN) ?? [];
      const group = innermostGroup(tokens);
      if (!group) return [v];
      changed = true;
      const [open, close] = group;
      const before = tokens.slice(0, open).join("");
      const after = tokens.slice(close + 1).join("");
      const body = tokens
        .slice(open + 1, close)
        .join("")
        .replace(GROUP_PREFIX, "");
      return splitBranches(body).map((b) => before + b + after);
    });
  }
  return out;
};

const leadsItem = (source: string): boolean =>
  branches(source).some((v) => ITEM_LEAD.test(v.replace(JOINS, "")));

const itemLeadReads = (src: string): { line: number; text: string }[] =>
  literals(src)
    .filter((lit) => {
      if (lit.kind === "regex") return leadsItem(lit.body);
      const { call, raw } = callBefore(src, lit.at);
      return call === "RegExp" && leadsItem(raw ? lit.body : lit.body.replace(/\\\\/g, "\\"));
    })
    .map((lit) => ({ line: lineAt(src, lit.at), text: src.slice(lit.at, lit.end) }));

test("the item-lead scan catches each known shape and nothing else", () => {
  assert.deepEqual(
    [
      "text.matchAll(/^- \\*\\*(.+?)\\*\\*/gm);",
      "text.match(/^\\d+\\. \\*\\*/gm);",
      "text.match(/^\\s*-\\s+\\*\\*/gm);",
      "/^- \\*\\*(\\w+)\\*\\* — /.exec(l);",
      "/^6\\. \\*\\*Write the item\\*\\*/;",
      "/^- \\*\\*(.+?)[.:]?\\*\\*[.:]?/.exec(b);",
      "text.split(/\\n- \\*\\*/);",
      "/^[-*] \\*\\*/m.test(t);",
      "/^\\* \\*\\*/m.test(t);",
      "/^ *- \\*\\*/m.test(t);",
      "/^\\d\\. \\*{2}/.test(t);",
      "/(?:^|\\n)- \\*\\*/.test(t);",
      "/^[0-9]+[.)] \\*\\*/m.test(t);",
      "/^(?:-|\\d+\\.) \\*\\*(.+?)\\*\\*/gm;",
      "/^(?:\\d+\\.|-)\\s+\\*\\*/gm;",
      "/^[-*+] \\*\\*/m;",
      "/^\\+ \\*\\*/m;",
      "/^(-|\\d+\\.) \\*\\*/m;",
      "/^(?<m>-|\\d+\\.) \\*\\*/m;",
      "/^(\\d+[.|]) \\*\\*/;",
      "/^(?:\\||-) \\*\\*/;",
      "/^(?:-|(\\d+)\\.) \\*\\*/;",
      "/^(-|(\\d+)\\.) \\*\\*(.+?)\\*\\*/;",
      "/^(?:(?:x)|-) \\*\\*/;",
      'new RegExp("^(?:-|\\\\d+\\\\.) \\\\*\\\\*", "m");',
      'new RegExp("^- \\\\*\\\\*" + name, "m");',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under scan, as a test would write it.
      'new RegExp(String.raw`^- \\*\\*${name}`, "m");',
    ].filter((src) => itemLeadReads(src).length === 0),
    [],
    "a known item-lead read now passes the scan",
  );
  assert.deepEqual(
    [
      "/^\\*\\*Slug:\\*\\* `([^`]+)`$/.exec(s);",
      "assert.match(t, /\\*\\*Major\\*\\*/);",
      "/^- \\[x\\]/.test(t);",
      "/^\\d+\\. /.test(t);",
      'const s = "^- \\\\*\\\\*";',
      "/[^- ]\\*\\*/.test(t);",
      "/\\\\n- \\*\\*/.test(t);",
      "/^-- \\*\\*/.test(t);",
      "/^(?:a\\|- \\*\\*)/.test(t);",
    ].filter((src) => itemLeadReads(src).length > 0),
    [],
    "the scan now flags a regex that reads no list item's bold lead",
  );
});

const ITEM_ALLOWED: { file: string; text: string; why: string }[] = [];

const itemReads = (): { file: string; line: number; text: string }[] =>
  [...scanned(), OWNER, SELF]
    .filter((file) => file !== ITEM_OWNER)
    .flatMap((file) =>
      itemLeadReads(readFileSync(path.join(testsDir, file), "utf-8")).map((r) => ({
        file,
        ...r,
      })),
    );

test("no test in tests/ reads bold-labelled list items on its own", () => {
  const own = itemReads()
    .filter((r) => !ITEM_ALLOWED.some((a) => a.file === r.file && a.text === r.text))
    .map((r) => `${r.file}:${r.line}: ${r.text}`);
  assert.deepEqual(
    own,
    [],
    `read bold-labelled list items through tests/citations.ts labelledItems(), or add an allowlist entry with its reason:\n${own.join("\n")}`,
  );
});

test("every item-lead allowlist entry matches exactly one read", () => {
  assert.deepEqual(staleEntries(ITEM_ALLOWED, itemReads()), [], "remove a stale entry");
});
