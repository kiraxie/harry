import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { commandFiles, SHIPPED_MARKDOWN, skillFiles, trackedKind } from "./prose-dirs.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
// biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code expands it in a rule, not JS
const PLUGIN_ROOT = '"${CLAUDE_PLUGIN_ROOT}/';
const ownScript = (rest: string): string => `node ${PLUGIN_ROOT}${rest}`;

const WILDCARD_ALLOWLIST: { file: string; rule: string; reason: string }[] = [
  {
    file: "commands/ask.md",
    rule: ownScript('dist/companion.cjs" ask:*'),
    reason: "the plugin's own read-only ask; the prompt argument varies",
  },
  {
    file: "commands/debate.md",
    rule: ownScript('dist/companion.cjs" ask:*'),
    reason: "the gpt voice is the plugin's own read-only ask; the prompt argument varies",
  },
  {
    file: "commands/debate.md",
    rule: "agy:*",
    reason: "the gemini voice; what agy -p can do is unknown, so narrowing it gains nothing",
  },
  {
    file: "commands/review.md",
    rule: ownScript('dist/companion.cjs" review:*'),
    reason: "the plugin's own read-only review; its flags vary",
  },
  {
    file: "commands/sync.md",
    rule: ownScript('scripts/install.mjs":*'),
    reason: "the plugin's own installer; installing is the command's job",
  },
  {
    file: "commands/sync.md",
    rule: ownScript('scripts/init.mjs":*'),
    reason: "the plugin's own .gitignore writer; writing it is the command's job",
  },
  {
    file: "commands/sync.md",
    rule: ownScript('dist/companion.cjs" store:*'),
    reason: "the plugin's own read-only store lookup; the target dir varies",
  },
  {
    file: "commands/sync.md",
    rule: ownScript('dist/companion.cjs" item-rows:*'),
    reason: "the plugin's own read-only item-store reader; the target dir varies",
  },
  {
    file: "commands/audit.md",
    rule: ownScript('dist/companion.cjs" metrics:*'),
    reason:
      "the plugin's own metrics run for the audit substrate; its --test-command runs any shell command, as audit's npx:* and go:* already do",
  },
  {
    file: "commands/audit.md",
    rule: ownScript('references/audit/validate-findings.cjs":*'),
    reason: "the plugin's own findings validator; the findings path varies",
  },
  {
    file: "commands/audit.md",
    rule: "npx:*",
    reason: "running external tools is the command's job",
  },
  {
    file: "commands/audit.md",
    rule: "uvx:*",
    reason: "running external tools is the command's job",
  },
  {
    file: "commands/audit.md",
    rule: "go:*",
    reason: "running external tools is the command's job",
  },
  {
    file: "commands/audit.md",
    rule: "semgrep:*",
    reason: "running external tools is the command's job",
  },
  { file: "commands/audit.md", rule: "ls:*", reason: "ls only reads" },
  { file: "commands/triage.md", rule: "gh pr view:*", reason: "gh pr view only reads" },
];

const ENTRY = /^[A-Za-z]\w*(\([^()]+\))?$/;

function bashRules(file: string, doc = readFileSync(path.join(repoRoot, file), "utf-8")): string[] {
  const frontmatter = doc.match(/^---\n([\s\S]*?)\n---\n/)?.[1];
  assert.ok(frontmatter !== undefined, `${file}: no frontmatter`);
  const lines = frontmatter.split("\n");
  for (const line of lines) {
    assert.match(line, /^[a-z][a-z-]*: \S/, `${file}: not a one-line \`key: value\`: ${line}`);
  }
  const values = lines.filter((line) => line.startsWith("allowed-tools: "));
  assert.ok(values.length <= 1, `${file}: allowed-tools is set twice`);
  const entries = (values[0]?.slice("allowed-tools: ".length) ?? "")
    .split(/,\s*(?![^()]*\))/)
    .map((entry) => entry.trim());
  if (values.length === 0) return [];
  for (const entry of entries) {
    assert.match(entry, ENTRY, `${file}: allowed-tools entry cannot be read: ${entry}`);
  }
  return entries
    .map((entry) => (entry === "Bash" ? "*" : entry.match(/^Bash\((.*)\)$/)?.[1]))
    .filter((rule): rule is string => rule !== undefined);
}

const approvesGit = (rule: string): boolean => {
  if (!rule.includes("*")) return false;
  const head = (rule.split("*")[0] ?? "").replace(/:$/, "");
  return "git ".startsWith(head) || /^git\s/.test(head);
};

const preApprovers = (): string[] => [...commandFiles(), ...skillFiles("skills")];

test("no command or skill pre-approves a git rule with a wildcard", () => {
  for (const file of preApprovers()) {
    for (const rule of bashRules(file)) {
      assert.ok(
        !approvesGit(rule),
        `${file}: Bash(${rule}) also approves git's write and exec flags (--output, -O)`,
      );
    }
  }
});

test("every wildcard Bash rule a command or skill pre-approves is on the allowlist for that file", () => {
  for (const file of preApprovers()) {
    for (const rule of bashRules(file).filter((r) => r.includes("*"))) {
      assert.ok(
        WILDCARD_ALLOWLIST.some((entry) => entry.file === file && entry.rule === rule),
        `${file}: Bash(${rule}) is not on WILDCARD_ALLOWLIST; add it with its reason or narrow it`,
      );
    }
  }
});

test("WILDCARD_ALLOWLIST: every entry is still pre-approved by its file", () => {
  for (const entry of WILDCARD_ALLOWLIST) {
    assert.ok(
      existsSync(path.join(repoRoot, entry.file)) && bashRules(entry.file).includes(entry.rule),
      `stale WILDCARD_ALLOWLIST entry: ${entry.file} no longer pre-approves Bash(${entry.rule})`,
    );
  }
});

test("node is pre-approved only for a script the plugin ships", () => {
  for (const file of preApprovers()) {
    for (const rule of bashRules(file).filter((r) => r.startsWith("node"))) {
      assert.ok(rule.startsWith(`node ${PLUGIN_ROOT}`), `${file}: Bash(${rule}) runs any script`);
      const script = rule.slice(`node ${PLUGIN_ROOT}`.length).split('"')[0] ?? "";
      assert.ok(
        trackedKind(script) === "file",
        `${file}: Bash(${rule}) names ${script}, which the plugin does not ship`,
      );
    }
  }
});

test("every node rule a command or skill pre-approves has its command line in that file's body", () => {
  for (const file of preApprovers()) {
    const body = readFileSync(path.join(repoRoot, file), "utf-8").replace(
      /^---\n[\s\S]*?\n---\n/,
      "",
    );
    for (const rule of bashRules(file).filter((r) => r.startsWith("node "))) {
      assert.ok(
        body.includes(rule.replace(/:?\*$/, "")),
        `${file}: no line in the body runs Bash(${rule}); a line read from another file keeps the variable and never matches`,
      );
    }
  }
});

test("no shipped file but a command writes a node command line on the plugin root variable", () => {
  const commands = new Set(commandFiles());
  for (const rel of SHIPPED_MARKDOWN.filter((file) => !commands.has(file))) {
    readFileSync(path.join(repoRoot, rel), "utf-8")
      .split("\n")
      .forEach((line, i) => {
        assert.doesNotMatch(
          line,
          /\bnode\s+["']?\$\{CLAUDE_PLUGIN_ROOT\}/,
          `${rel}:${i + 1}: Claude Code fills in the variable in a command's body only; cite the command's line`,
        );
      });
  }
});

test("every Bash rule with no wildcard is a command line its file's body runs as written", () => {
  for (const file of preApprovers()) {
    const body = readFileSync(path.join(repoRoot, file), "utf-8")
      .replace(/^---\n[\s\S]*?\n---\n/, "")
      .replace(/\s+/g, " ");
    for (const rule of bashRules(file).filter((r) => !r.includes("*"))) {
      assert.ok(
        body.includes(`\`${rule}\``),
        `${file}: no code span in the body is Bash(${rule}); an exact rule matches that command line only`,
      );
    }
  }
});

const fm = (body: string): string => `---\ndescription: x\n${body}\n---\nbody\n`;

test("bashRules fails on an allowed-tools shape it cannot read", () => {
  const refused: Record<string, string> = {
    quoted: 'allowed-tools: "Read, Bash(git diff:*)"',
    "flow list": "allowed-tools: [Read, Bash(git diff:*)]",
    "block list": "allowed-tools:\n  - Read\n  - Bash(git diff:*)",
    "space separated": "allowed-tools: Read Bash(git diff:*)",
    "space separated bash rules": "allowed-tools: Bash(ls) Bash(node /tmp/x.js)",
    "continuation line": "allowed-tools: Read\n  Bash(git diff:*)",
    "continuation after comma": "allowed-tools: Read,\n  Bash(git diff:*)",
    "quoted key": '"allowed-tools": Read, Bash(git diff:*)',
    "space before colon": "allowed-tools : Read, Bash(git diff:*)",
    "set twice": "allowed-tools: Read\nallowed-tools: Bash(git diff:*)",
    folded: "allowed-tools: >\n  Read, Bash(git diff:*)",
    comment: "allowed-tools: Read, Bash(git diff:*) # why",
    "empty parentheses": "allowed-tools: Read, Bash()",
  };
  for (const [name, body] of Object.entries(refused)) {
    assert.throws(() => bashRules("commands/x.md", fm(body)), assert.AssertionError, name);
  }
});

test("bashRules reads every Bash rule of a one-line allowed-tools, a bare Bash as *", () => {
  assert.deepEqual(
    bashRules(
      "commands/x.md",
      fm("allowed-tools: Read, Bash(git diff:*), Bash(echo a, b), mcp__x__y, Bash"),
    ),
    ["git diff:*", "echo a, b", "*"],
  );
});

test("bashRules reads no rule from a frontmatter without allowed-tools", () => {
  assert.deepEqual(bashRules("commands/x.md", fm("argument-hint: 'x'")), []);
});

test("bashRules ignores an allowed-tools line outside the frontmatter", () => {
  assert.deepEqual(
    bashRules("commands/x.md", "---\ndescription: x\n---\nallowed-tools: Bash(git diff:*)\n"),
    [],
  );
});

test("approvesGit flags every wildcard rule that matches a git command", () => {
  for (const rule of [
    "git diff:*",
    "git:*",
    "git *",
    "git*",
    "gi*",
    "*",
    "git log * main",
    "git -C * status",
  ])
    assert.ok(approvesGit(rule), rule);
});

test("approvesGit passes a rule that matches no git command", () => {
  for (const rule of [
    "gh pr view:*",
    "go:*",
    "gitk:*",
    "git status",
    "npx:*",
    "agy:*",
    "ls:*",
    ownScript('dist/companion.cjs" ask:*'),
  ])
    assert.ok(!approvesGit(rule), rule);
});
