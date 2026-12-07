---
description: Whole-codebase structure & architecture-fitness audit — a multi-round, multi-language (TypeScript/JavaScript, Go, Python) workflow that finds design-pattern mismatches, missed reuse / hoist candidates (same-intent code that drifted apart), layering violations, dead code, coupling/circular dependencies, error-handling & observability gaps, structural test-coverage holes, and low-value tests. This is the macro/structural counterpart to a diff-level code review — reach for it for the whole repo or a whole subsystem, not a single change.
argument-hint: '[path...] [--output <dir>] [--run-tests]'
allowed-tools: Read, Write, Glob, Grep, Agent, AskUserQuestion, Bash(npx:*), Bash(uvx:*), Bash(go:*), Bash(semgrep:*), Bash(node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" metrics:*), Bash(node "${CLAUDE_PLUGIN_ROOT}/references/audit/validate-findings.cjs":*), Bash(ls:*)
---

# Code Audit

Raw slash-command arguments (optional target path(s), `--output <dir>`, and
`--run-tests`):
`$ARGUMENTS`

## Orchestration lives in a reference file

The full six-round audit orchestration — the auditor's role, the falsifiability
discipline and core principles, the setup / output-directory rules, the
iteration / `run-<N>` semantics, and the six-round flow with its pointers into
the rest of `references/audit/` — lives in
**`${CLAUDE_PLUGIN_ROOT}/references/audit/ORCHESTRATION.md`**.

**Read that file now and follow it.** The invocation surface is
`$ARGUMENTS` above (target path(s), an optional `--output <dir>`, and an optional
`--run-tests` for the metrics adapter in Round 1), and this
command's `allowed-tools` frontmatter is the tool universe you operate within, plus plain
git reads, which need no rule.

## Plugin scripts

The audit runs two of the plugin's own scripts. The reference files name each one without
its command line; keep the `node "${CLAUDE_PLUGIN_ROOT}/…"` part exactly as written here,
the quoted path included, fill in the placeholder and add only the flags the reference
names:

- **Metrics adapter.** `node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" metrics --audit --out <output dir>/substrate/metrics`
- **Findings validator.** `node "${CLAUDE_PLUGIN_ROOT}/references/audit/validate-findings.cjs" <output dir>/findings.json`
