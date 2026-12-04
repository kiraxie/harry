import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LINE_END_RE } from "./lines.ts";
import { commandFiles, filesUnder, PROSE_DIRS, TOP_LEVEL } from "./prose-dirs.ts";

// A gate the model cannot execute is not a gate. `commands/review.md` used to set
// `disable-model-invocation: true` (inherited from codex-plugin-cc, which sets it on every
// quota-spending command), which blocks BOTH the SlashCommand and Skill tools — only a human
// typing the command can run it. Meanwhile HARRY.md's tier table named `/review` as Major's review gate,
// so every Major silently ran on the declared fallback instead. The same shape already bit
// `/review --full`, whose `/code-review max` lane could never execute (dropped in 0.13.4).
// `/review` has since dropped the flag so the executing skill can call it; Claude Code's own
// `/code-review` still carries it.
//
// This test pins the invariant: files that tell the MODEL what to do may not name a command the
// model cannot invoke. Descriptive prose elsewhere (the audit reference's tool comparison,
// CHANGELOG history)
// is deliberately out of scope — the ban is on instructions, not on mentioning the command exists.

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

/**
 * Own-file exemptions: files the scan skips even though they may name a blocked command,
 * each with the blocked name(s) it documents and why that mention is not an instruction to
 * the model. Hand-maintained and explicit — deliberately NOT derived from `blockedCommandNames()`
 * — so a newly blocked command's own file is scanned like every other gate file until someone
 * adds it here by name, with its own reasoning. A generic "skip every blocked command's own
 * commands/<name>.md" rule would silently exempt that future file too; this list is the fix.
 *
 * Empty today: the commands here that carry `disable-model-invocation` never name themselves,
 * so they need no entry (the file banner's history is why the shape exists —
 * `commands/review.md` used to carry the flag too). A blocked name with no matching entry here
 * gets no free pass; its file is scanned in full, own-file or not.
 */
const GATE_SCAN_EXEMPTIONS: ReadonlyArray<{ path: string; names: string[]; reason: string }> = [];

/**
 * Files that instruct the model: the resident laws, the tier gates, `CLAUDE.md` (repo guidance
 * the model reads every session), the skill tree (`skills/`), the role agents, and every command
 * the model can reach.
 *
 * One deliberate exclusion beyond `GATE_SCAN_EXEMPTIONS`, `GATE_PATH_EXEMPTIONS`: both
 * references trees, beyond the tier gates, and `README.md` describe the slash commands rather
 * than telling the model to run them (`audit/ORCHESTRATION.md`) — the ban is on instructions,
 * not on mentioning a command exists.
 */
const GATE_PATH_EXEMPTIONS = new Set(["references", ".claude/references", "README.md"]);

function gateFiles(): string[] {
  const exempt = new Set(GATE_SCAN_EXEMPTIONS.map((e) => e.path));
  return [
    ...TOP_LEVEL.filter((f) => !GATE_PATH_EXEMPTIONS.has(f)),
    "references/tier-gates.md",
    ...PROSE_DIRS.filter((dir) => !GATE_PATH_EXEMPTIONS.has(dir)).flatMap((dir) => filesUnder(dir)),
  ].filter((rel) => !exempt.has(rel));
}

/**
 * Claude Code's own `/code-review` also sets the flag. It lives outside this repo, so it cannot be
 * read from frontmatter — it is pinned here from the 0.13.4 finding that no agent could drive it.
 */
const EXTERNAL_BLOCKED = ["code-review"];

function blockedCommandNames(files = commandFiles()): string[] {
  const names = files
    .filter((f) => {
      const text = readFileSync(path.resolve(repoRoot, f), "utf-8");
      const frontmatter = text.startsWith("---") ? text.slice(3).split("\n---")[0] : "";
      return /^disable-model-invocation:\s*true\s*$/m.test(frontmatter);
    })
    .map((f) => path.basename(f, ".md"));
  return [...names, ...EXTERNAL_BLOCKED];
}

/**
 * `/name` as a command mention, bare or namespaced: Claude Code exposes a plugin's commands as
 * `/harry:review`, which is the form a real instruction uses, so both must be caught. Not a path
 * (`commands/review.md`, `skills/executing/SKILL.md`) and not a file reference; backticks
 * around it are fine — that is how prose writes it.
 */
function commandMention(name: string): RegExp {
  return new RegExp(`(?<![\\w/.\\-])/(?:harry:)?${name}\\b(?!\\.md|/)`);
}

test("the mention matcher catches both invocation forms and no path", () => {
  const re = () => commandMention("review");
  for (const hit of [
    "Route to harry's `/review` (frontier)",
    "run /harry:review now",
    "| `/review` |",
  ]) {
    assert.ok(re().test(hit), `should have matched: ${hit}`);
  }
  for (const miss of [
    "see commands/review.md",
    "codex-skills/review/SKILL.md is the Codex door",
    "the /audit command",
  ]) {
    assert.ok(!re().test(miss), `should NOT have matched: ${miss}`);
  }
});

test("the blocked-command scan actually finds the commands it is meant to find", () => {
  // Proven against a fixture rather than the repo's own commands, so a broken parse cannot
  // read as "nothing is blocked" if the one flagged command ever drops the flag.
  const dir = mkdtempSync(path.join(os.tmpdir(), "harry-gates-"));
  try {
    const blockedFile = path.join(dir, "blocked.md");
    const openFile = path.join(dir, "open.md");
    writeFileSync(blockedFile, "---\ndescription: x\ndisable-model-invocation: true\n---\nbody\n");
    writeFileSync(openFile, "---\ndescription: x\n---\ndisable-model-invocation: true\n");
    const blocked = blockedCommandNames([blockedFile, openFile]);
    assert.ok(blocked.includes("blocked"), `frontmatter flag not detected: ${blocked.join(", ")}`);
    assert.ok(!blocked.includes("open"), "a body mention must not count as the frontmatter flag");
    assert.ok(blocked.includes("code-review"), "the external /code-review pin went missing");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("/review is model-invocable, so the executing skill can call it", () => {
  assert.ok(
    !blockedCommandNames().includes("review"),
    "commands/review.md sets disable-model-invocation again",
  );
});

test("commands/retro.md keeps disable-model-invocation", () => {
  assert.ok(
    blockedCommandNames().includes("retro"),
    "commands/retro.md no longer sets disable-model-invocation",
  );
});

test("commands/leftovers.md keeps disable-model-invocation", () => {
  assert.ok(
    blockedCommandNames().includes("leftovers"),
    "commands/leftovers.md no longer sets disable-model-invocation",
  );
});

test("commands/triage.md keeps disable-model-invocation", () => {
  assert.ok(
    blockedCommandNames().includes("triage"),
    "commands/triage.md no longer sets disable-model-invocation",
  );
});

test("commands/leftovers.md pre-approves only read-only git", () => {
  const doc = readFileSync(path.join(repoRoot, "commands/leftovers.md"), "utf-8");
  const allowed = doc.match(/^allowed-tools: (.+)$/m)?.[1] ?? "";
  assert.equal(
    allowed,
    "Read, Glob, Grep, Edit, Write, Bash(git status:*), Bash(git log:*), Bash(git diff:*), " +
      "Bash(git worktree list:*), Bash(git rev-parse:*), Bash(git branch --show-current:*), " +
      "Bash(git merge-base:*), Bash(git symbolic-ref --short refs/remotes/origin/HEAD), " +
      "Bash(git ls-files:*)",
    "a git prefix such as `git -C` or `git symbolic-ref` pre-approves commands that change state",
  );
});

test("commands/triage.md pre-approves no write-capable gh prefix", () => {
  const doc = readFileSync(path.join(repoRoot, "commands/triage.md"), "utf-8");
  const allowed = doc.match(/^allowed-tools: (.+)$/m)?.[1] ?? "";
  assert.equal(
    allowed,
    "Read, Glob, Grep, Agent, Bash(git status:*), Bash(git diff:*), Bash(git log:*), " +
      "Bash(git show:*), Bash(git rev-parse:*), Bash(git branch --show-current:*), " +
      "Bash(gh pr view:*)",
    "a prefix such as `gh api` pre-approves writes through the same command",
  );
});

test("GATE_SCAN_EXEMPTIONS: every entry's path exists and every name it lists is actually blocked", () => {
  // A stale entry is the same disease in reverse: an exemption whose command is no longer
  // blocked (or whose file was renamed/removed) silently keeps a file out of the scan for no
  // live reason. This guards the allowlist itself, not just the scan it feeds.
  const blocked = blockedCommandNames();
  for (const entry of GATE_SCAN_EXEMPTIONS) {
    assert.ok(
      existsSync(path.join(repoRoot, entry.path)),
      `GATE_SCAN_EXEMPTIONS: "${entry.path}" does not exist — remove the stale entry`,
    );
    for (const name of entry.names) {
      assert.ok(
        blocked.includes(name),
        `GATE_SCAN_EXEMPTIONS: "${entry.path}" exempts "/${name}", which is not currently ` +
          "blocked — remove the stale entry",
      );
    }
  }
});

test("no gate file instructs the model to invoke a command the model cannot invoke", () => {
  const blocked = blockedCommandNames();
  const offences: string[] = [];

  for (const rel of gateFiles()) {
    const abs = path.join(repoRoot, rel);
    if (!existsSync(abs)) continue;
    const lines = readFileSync(abs, "utf-8").split(LINE_END_RE);
    for (const name of blocked) {
      const mention = commandMention(name);
      lines.forEach((line, i) => {
        if (mention.test(line)) offences.push(`${rel}:${i + 1} names /${name}`);
      });
    }
  }

  assert.deepEqual(
    offences,
    [],
    `Gate files may not tell the model to invoke a disable-model-invocation command.\n${offences.join("\n")}\n` +
      "Fix the instruction (name a callable lane), not this test.",
  );
});
