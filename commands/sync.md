---
description: Set up or resync harry here — wire the resident laws into your global instructions, add the .gitignore lines, offer to migrate legacy spec/plan docs, and bring older items to the current item-store shape. Re-run after updating the plugin or editing HARRY.md to resync. --remove strips this project's .gitignore lines (laws stay).
argument-hint: '[--tools] [--remove] [--force] [targetDir]'
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/install.mjs":*), Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/init.mjs":*), Bash(node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" store:*), Bash(node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" item-rows:*), Glob, Grep, Read, Write, Edit, AskUserQuestion
---

Raw slash-command arguments: `$ARGUMENTS`

`references/…` paths below are under `${CLAUDE_PLUGIN_ROOT}`.

Before any look at `.local/`, open `references/doc-types.md` with the Read tool and resolve
the store as the "A slash command reaches the store through file tools" bullet of
`references/doc-types.md` **Naming & location** says, with this store line, adding the
target dir when `$ARGUMENTS` names one:
`node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" store [targetDir]`.
Phase 3 and Phase 4 read and write the store under the `.local` it prints. A non-zero exit
skips Phases 3 and 4, its output reported; Phases 1 and 2 still run.

## Phase 1 — Resident laws

Wire harry's resident laws (`HARRY.md`, which ships with the plugin) into your
global instructions file so they apply every session. **Skip this phase when
`$ARGUMENTS` contains `--remove`** — laws are global/per-machine, so a per-project
`/sync --remove` must NOT unwire them. (To unwire laws explicitly, run
`node "${CLAUDE_PLUGIN_ROOT}/scripts/install.mjs" --remove` — that also removes the
optional Explore override below.)

Otherwise:

1. **Ask (AskUserQuestion) whether to also install the Explore override.** It's a
   user-level `~/.claude/agents/Explore.md` that shadows the built-in Explore so
   *auto-invoked* recon runs on a cheap model (haiku) instead of inheriting your
   main-session model — the same routing philosophy as the `scout` role, applied to
   the search path Claude Code triggers on its own. It is **opt-in** because it
   overrides a built-in agent globally (and a custom Explore loads your user memory,
   which the built-in skips). Recommend yes for anyone routing recon through harry.
2. **Run** — add `--explore` only if they opted in:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/install.mjs"            # laws only
# …or, if they opted into the Explore override:
node "${CLAUDE_PLUGIN_ROOT}/scripts/install.mjs" --explore  # laws + Explore override
```

**When `$ARGUMENTS` contains `--tools`**, append `--tools` to that command. It clones
crapper, dryer and mutator (unclebob, 0BSD) into `~/.claude/harry/tools/<tool>` at the
commits harry pins, and runs each once so its Python venv is built now. An existing
clean clone moves to the pin; a clone with local changes is left as is and reported.
These are the tools `companion metrics` runs (`skills/executing/SKILL.md` **Steps**,
`/audit`); without one, metrics reports it as not installed, though a unit's run names a
missing mutator only when it was asked for one. Without `--tools`, sync changes nothing in
that tools dir; it prints one line per installed tool whose pinned dependency is at another
version, naming `--tools`. The tools need Python 3.11 or newer.

It deploys a snapshot of the plugin's current `HARRY.md` to
`~/.claude/harry/HARRY.md` and inserts into `~/.claude/CLAUDE.md` a marker-wrapped
`@harry/HARRY.md` import, which Claude Code resolves against that file (idempotent —
re-running in another project is a harmless no-op; it also warns about stale global
entries harry supersedes). It also
deploys a copy of harry's secret guard to `~/.claude/harry/secret-guard.mjs`, a stable
path outside the plugin's versioned cache; Claude Code runs the guard from the plugin
itself, and a Codex hook on the copy is not supported yet. With
`--explore` it additionally writes `~/.claude/agents/Explore.md` (a marked file
`--remove` can safely strip). When `$CLAUDE_CONFIG_DIR` is set, every one of these
paths, the tools dir included, sits under it in place of `~/.claude`. This is a
**snapshot**, not a live reference to the plugin checkout: after the plugin is updated
(or `HARRY.md` is edited), re-run this to re-deploy and resync. Return its output verbatim.

## Phase 2 — Gitignore

Run harry's gitignore initializer through the plugin runtime:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/init.mjs" $ARGUMENTS
```

## The workflow lives in a reference file

What that command does, and the whole of **Phase 3 — Legacy migration** and
**Phase 4 — Item-store migration**, live in
**`${CLAUDE_PLUGIN_ROOT}/references/sync-migration.md`**.

Phase 4's scan runs the item-store reader, adding the target dir when `$ARGUMENTS`
names one:

```bash
node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" item-rows [targetDir]
```

**Read that file now and follow it.** The invocation surface is `$ARGUMENTS` above
(`--remove`, `--force`, an optional target dir), and this command's `allowed-tools`
frontmatter is the tool universe you operate within.
