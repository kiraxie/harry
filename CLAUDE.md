# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is

`harry` is a Claude Code **plugin** with two halves:

1. **Plugin content** (`HARRY.md`, `skills/`, `commands/`, `references/`) — the resident laws
   and `brainstorm → execute → finish` pipeline that ship to consumers. This is prose/markdown,
   not code.
2. **The `companion` runtime** (`src/` → bundled to `dist/companion.cjs`) — a TypeScript CLI that
   backs the `review` and `ask` slash commands by spawning the `codex` CLI, and `metrics`, which
   runs external quality tools. `src/` imports `scripts/lib/tools.mjs`,
   `scripts/lib/path-search.mjs` and `scripts/lib/metrics-artifacts.mjs`; nothing under
   `scripts/` imports `src/`.

`dist/companion.cjs` is **committed** — the plugin is self-contained for end users, no build step
required to install it. Rebuild `dist/` when changing `src/`, the `scripts/lib` modules it
imports, **or `package.json`'s version** —
the bundle inlines that version and nothing else from `package.json`, so every version bump
needs a rebuild (CI's dist drift gate fails otherwise).

## Commands

```sh
pnpm install                    # install deps
pnpm run build                  # bundle src/companion.ts -> dist/companion.cjs (esbuild)
pnpm test                       # node --test — runs tests/*.test.ts directly (Node >=26 native TS)
pnpm test tests/review-cli.test.ts     # run a single test file
pnpm run typecheck              # tsc --noEmit
pnpm run lint                   # biome check .
pnpm run format                 # biome format --write .
pnpm run install-laws           # scripts/install.mjs — wire HARRY.md into a global CLAUDE.md via @-import
pnpm run init-ignore            # scripts/init.mjs — add harry's .gitignore block to a project
pnpm run evals <validate|run|score> [options]   # scripts/run-evals.mts — behavioral evals
```

Node **>= 26** is required, deliberately — it is the floor for running `.test.ts` files directly
under `node --test` via native TypeScript stripping, with no ts-node/transpile step. This is a
conscious trade (newer-than-LTS floor, narrower contributor base) bought for a zero-build test/run
path; don't "fix" it by lowering the floor without restoring a transpile step for tests.

Use pnpm 12 natively (corepack, or a pnpm 12 install) — a pre-12 global pnpm hands off to 12 and
rewrites `pnpm-lock.yaml`'s package-manager document in the process, dirtying the lockfile.

**Metrics on this repo**: the test command is pinned, `pnpm run test:mutation`; the coverage
command is left at its default, which covers the full suite. Mutator runs the tests in a
worker overlay under the checkout's ignored `target/`, whose unchanged dirs are symlinks into
the checkout; git run there acts on the enclosing checkout, and the worker has no `dist/`. A
test started through a symlinked path loads the original files, so under the default command
mutator would list every changed file not measured. `test:mutation` runs every test file but
the few a worker cannot run, under `--preserve-symlinks-main` so they load the worker's
copies; `tests/mutation-command.test.ts` holds that exclusion list, each entry with its
reason, and the fixture copies that keep a worker run from writing into the checkout. A
mutant only an excluded test kills reads as a survivor. Only the entry test file keeps the
worker path; every module it imports resolves from its real path, the checkout's, so a helper
in `tests/` never builds a `src/` or `scripts/` path from its own `import.meta`: it takes the
path from the started test file (`process.argv[1]`) or has the test pass it in.
`tests/mutation-command.test.ts` scans the helpers for it.

**Lint and typecheck scope**: `biome.json` `files.includes` and `tsconfig.json` `include` are the
authority; `pnpm run lint` and `pnpm run typecheck` exit 0. Each module has one type source.
Maintainer-only scripts (the evals runner and its `scripts/lib/evals-*` modules,
`.claude/scripts/`) are `.mts`, run by Node's type stripping. For the evals modules `.mts` is
required, not a style choice: it is ESM by its extension, so the jailed post-session child never
has to read the `package.json` the jail denies.
The scripts that ship to consumers (`install`, `init` and their `scripts/lib`
helpers) stay `.mjs`, typed with JSDoc and checked through `checkJs`, so `/sync` needs no
type-stripping Node; a test keeps them off any `.mts` module.

**Behavioral evals** (`evals/`, `scripts/run-evals.mts`) measure whether the resident laws actually
change a model's first-response behavior — each case runs the same prompt twice, once with an empty
global `CLAUDE.md` (baseline) and once with `HARRY.md` inlined (candidate), and the delta is the
laws' effect. Run them after any material `HARRY.md` change. `validate` (schema-check the cases) and
`score` (grade a results file) are free; `run` is **real API spend** and requires a pinned `--model`.
The opt-in agentic jail (`EVALS_SANDBOX=1`) is for trusted, repo-authored cases only; untrusted cases
belong on an ephemeral machine (see `evals/README.md`).
Conditions, isolation, auth, trials, and the scoring model → `evals/README.md`.

## Cutting a release

`/release <version>` reads this section. It is repo-local (`.claude/commands/release.md`,
state script `.claude/scripts/release-state.mts`) and no plugin build loads it, as with
`/upgrade-deps` (`.claude/commands/upgrade-deps.md`).

- **Version fields**, bumped in lockstep: `package.json`, `.claude-plugin/plugin.json`,
  and the **nested** `plugins[harry].version` in
  `.claude-plugin/marketplace.json`. `tests/version-sync.test.ts` fails if any one of
  them disagrees.
- **Build**: `pnpm run build`, committing `dist/companion.cjs` — `build.mjs` inlines
  `package.json`'s version, so a version bump with no rebuild fails CI's drift gate.
- **CHANGELOG**: `CHANGELOG.md`.
- **Verify**: `pnpm test`, `pnpm run typecheck`, `pnpm run lint`.

Tags land on the squash commit on `main`, so a release spans two runs: one before the
merge, one after. Some older releases have a `CHANGELOG.md` entry and no tag; do not
backfill them — a tag reconstructed from CHANGELOG commits cannot be verified, and a
wrong tag is worse than a missing one. Audit gaps with `git tag --sort=v:refname`:
plain `git tag` sorts lexically, filing `v0.10.0` ahead of `v0.2.0`, so a `tail` of it
hides the newest tags.

## Runtime architecture (`src/`)

Single CLI entry point `src/companion.ts` parses `argv` and routes to `src/commands/*.ts`
(`review`, `ask`, `setup`, `metrics`). Bundled by `build.mjs`
(esbuild, CJS, Node built-ins kept external) into the one committed file `dist/companion.cjs`.

Both `ask` and `review` spawn the `codex` CLI as a separate, ephemeral, read-only
subprocess and read its output back. `ask` runs
`codex exec --ephemeral -s read-only --skip-git-repo-check -o <file> [-c model_reasoning_effort="<v>"] -`
with the prompt on stdin. `review` spawns `codex exec --ephemeral -s read-only` too,
with every file `references/review-rubric.md` declares as its standard and the context
built into its prompt, and writes findings to a file
rather than streaming a session turn. Not `codex exec review`: it answers in its own
review-comment format and ignores the form the prompt asks for. Neither passes a model — `~/.codex/config.toml`
decides which one runs. There is no fix backend or apply path in-runtime; both commands are
read-only, full stop. Two `review` modes build their own prompt around a
handed file: `--rereview` (executing's scoped re-review: the per-diff standard plus
`references/fix-check.md` **Three levels**, and the open findings) and `--fix-check`
(a fix check run by hand: `references/fix-check.md` in full, and the proposed
fixes).

`metrics` is the one command that is not read-only. It runs the project's tests in the
user's checkout and writes tool artifacts there; `src/lib/metrics/guard.ts` removes the tool
artifacts the run wrote and restores what existed, and `metrics` exits non-zero naming any
path git sees changed. It never installs a package. With `--base`, mutator runs only the
mutation sites on lines the unit added or modified; `--plan` is read-only and runs no test;
the session may pass the project's own full-suite commands and a cap. The flags and what
`--plan` prints are in `companion metrics --help`; how sites are selected is documented in
`src/lib/metrics/select.ts`, and how they are handed to mutator in
`src/lib/metrics/mutator.ts`. The
guard's lock, interrupt and recovery behavior is documented in `src/lib/metrics/guard.ts`
and `src/lib/metrics/interrupt.ts`.

`review` is read-only by construction: the spawned codex process runs in its own read-only
sandbox. `commands/review.md`'s `allowed-tools` only **pre-approves** the review invocation
(`node "${CLAUDE_PLUGIN_ROOT}/dist/companion.cjs" review`), read-only `git status`/`git diff`,
and `Read` — it does not block other tools, so the orchestrator side stays read-only by
instruction. Every command line in that doc starts with that exact invocation so it matches
the pattern (an unmatched one only costs a permission prompt). The frontmatter does not set
`disable-model-invocation`, so both the `SlashCommand` and `Skill` tools — and executing's
review step (`skills/executing/SKILL.md` **Review**) — can invoke it directly.

Everything in the repo is MIT except `.claude/references/skill-authoring.md`, which distills
parts of an Apache-2.0 source (`anthropics/skills`) — see `NOTICE`.

`upstream.json` pins harry's upstream sources by commit, lists retired ones under
`historical_sources` (attribution only, not synced), and is the authoritative record of
both; `.claude/references/upstream-sync.md` documents how to diff an upstream's newer
philosophy against harry's customized version when pulling in changes; onboarding a new
candidate is the repo-local `/distill` (`.claude/commands/distill.md`).

## Repo-local tooling (`.claude/`)

`.claude/` is the maintainer's repo-local surface, not plugin content: `.claude/commands/`
(`/release`, `/upgrade-deps`, `/distill`), `.claude/references/` (`upstream-sync.md`,
`skill-authoring.md`, `mattpocock-decisions.md`), `.claude/settings.json` (the session-start hook below) and
`.claude/scripts/`. The marketplace installs the whole tree, but
no plugin build loads these, so shipped prose must never cite them. `tests/prose-dirs.ts`
names both sides of that boundary, and every prose scan derives its corpus from it.

Beside `.claude/scripts/release-state.mts`, four scripts serve the maintainer's own
sessions. `.claude/scripts/issues-hook.mts` is the session-start hook (see **GitHub issues for
feature tickets**, below). `.claude/scripts/test-path.mts` prints PATH without `~/.claude/hooks/bin`, the
maintainer's git guard wrapper; `pnpm test` and `pnpm run test:mutation` run under that
PATH, so run a test through them, never a bare `node --test`.
`.claude/scripts/scratch-clone.mts` makes a throwaway clone of a commit under the unit's
`.local/tmp/<branch>/clones/` (`create <name> [--ref <commit>]`) and runs a command in it
(`run <name> -- <command>`). `.claude/scripts/item-edit.mts` adds a `## Progress` line, or
adds or removes a `## Follow-ups` line, in a `.local` item, the line on stdin.

Placement rule: a command or reference is repo-local when it serves only maintaining harry
itself — its own files, release, dependencies, or the authoring of its own skills and
commands (`upstream.json`, harry's version fields, `skill-authoring.md`); anything a consumer
repo's workflow uses ships. When writing or editing a skill or command, follow
`.claude/references/skill-authoring.md`.

## GitHub issues for feature tickets

Two machines develop harry in parallel, and `.local/` is gitignored, so each machine sees only
its own backlog. Feature tickets also live as GitHub issues, which both machines can read; every
other kind of backlog work stays in `.local/`.

Text this section sends to an issue (a new issue's title and body, or a comment) is shown to the
user in full first and sent only once they agree; the repo is public, so it is a short summary
with no item text, no review transcript and no local path.

- **What gets an issue.** A feature ticket: a change to what the plugin does for a consumer (the
  laws, skills, commands or companion) that is a unit of its own and comes from a human decision
  (a brainstorm, a `/grill`, a user request), or an item the user names. Bugs, refactors, test
  hygiene, dependency upgrades and releases stay local unless the user names them. A
  `## Follow-ups` line and an item a review finding raised stay local too, unless a brainstorm or
  the user takes the item up as a feature.
- **When it opens.** When an item becomes a feature ticket: it is created as one, at
  `status: backlog` or straight at `status: active` (a brainstorm writes its item active), or a
  brainstorm or the user takes an existing item up as one. Not when work on a backlog feature
  starts; it has its issue already. An `issue: pending` item gets its issue the same way. Run
  `gh issue create --label enhancement`; the body is problem, scope and acceptance criteria.
- **An issue that already exists.** An idea that matches an open issue gets a
  `gh issue comment`, only when it adds something new, shown first and posted only once the user
  agrees. No new issue, and the body is not edited.
- **Link.** The item's frontmatter gets `issue: <n>`, or `issue: pending` when `gh` could not be
  reached (tell the user). The issue and the item are linked by number only; neither copies the
  other.
- **Claim.** Whenever an item at `status: active` has an issue this unit has not claimed yet, read
  the issue's labels with `gh issue view <n> --json labels`. That is when the item goes to
  `status: active`, is created or promoted there, or gets its issue while it is active (a
  `pending` item included). If `in-progress` is there, stop and ask the user. Otherwise
  run `gh issue edit <n> --add-label in-progress`. Discarding the unit or sending it back to
  backlog runs `gh issue edit <n> --remove-label in-progress`. `/next` writes nothing; the claim
  is made then.
- **Close.** The squash commit message, or the PR body when a PR is used, carries a
  `Closes #<n>` line of its own in the body, with a blank line between it and any trailer, when
  the unit finishes the issue. When it does not, the line is `Refs #<n>` in the same place, and
  the unit also runs `gh issue edit <n> --remove-label in-progress`, since the issue stays open
  for another unit.
- **Session start.** `.claude/settings.json` runs `.claude/scripts/issues-hook.mts`. It lists the
  open issues labelled `enhancement`, each with the local item that links to it, and the items
  marked `issue: pending`; it is read-only and prints nothing when `gh` fails. It trusts the
  `enhancement` label because only someone with write access can apply a label, so nothing may
  apply it on an author's behalf: no issue template or form, no workflow, no bot. When the user picks
  an issue that has no local item, create that item with `issue: <n>`; give a `pending` item its
  issue as **When it opens** says.
- **On a second machine, once.** Pull, trust the project's hook when Claude Code asks, and run
  `gh auth status`.

## Plugin content (`HARRY.md`, `skills/`, `commands/`, `references/`)

`HARRY.md` is the resident law file. It holds only what a session must know before acting, under nine `##` headings; procedure lives in the skills and review judgment in `references/review-rubric.md` **Engineering judgment**. Prose cites a law as HARRY.md **Evidence**, and another file's section by its path and bold name — the forms are in `.claude/references/skill-authoring.md` **Citations**, and `tests/prose-refs.test.ts` checks each one. `scripts/install.mjs` (`pnpm run install-laws` / the plugin's
own `/sync` command) **deploys a snapshot** of it to `~/.claude/harry/HARRY.md` and `@`-imports that
deployed copy into a consumer's global `~/.claude/CLAUDE.md`, so it applies every session without
needing a keyword. The import points at the deployed snapshot, NOT the live plugin checkout: editing
`HARRY.md` (even uncommitted) does not change installed behavior until you re-run install-laws /
`/sync`, which re-deploys the snapshot and rewrites the import block (migrating any older
direct-repo-path import). "Release" = re-run sync.

The three pipeline skills (`skills/brainstorming`, `skills/executing`, `skills/finishing`)
auto-trigger (no slash command) and read the tier triggers in HARRY.md **Tiers** to decide
how much process a task gets. Brainstorming closes on numbered acceptance criteria
inside the item's `## Why / What`, and executing builds against them. `references/` holds on-demand tables/techniques the skills link to
(e.g. `tier-gates.md`, `red-green.md`, `review-rubric.md`) rather than inlining them, to keep the
skill files themselves short.

`agents/` holds three **role agents**: `scout` (recon, haiku/low, read-only tools),
`analyst` (independent judgment — review, architecture review, the debate's opus voice,
audit analysis — opus/high, no edit or spawn tools) and `referee` (fix check, fable/high,
no edit or spawn tools: checks a finding's fix at three levels before it is built, per
`references/fix-check.md`, on a different model from the reviewer that proposed it). The
session writes everything itself; it dispatches only these three (`skills/executing/SKILL.md` **Who writes**). The Agent
tool takes a model but no effort, so a fixed effort needs an agent file. CC namespaces
plugin agents, so they dispatch as `harry:scout`, `harry:analyst` and `harry:referee`.
`tests/agents.test.ts` enforces the invariants (alias models only, no edit or spawn tools;
`analyst` and `referee` keep Bash and are read-only by instruction).

The *auto-invoked* Explore path (vs. explicit `scout` dispatch) is captured on CC by an
opt-in user-level `~/.claude/agents/Explore.md` override that `/harry:sync --explore` installs
(marker-guarded so `--remove` never deletes a user's own). Note plugin agent changes need
`/reload-plugins` or a restart (not live like SKILL.md), and are discovered from a **real
install** (or `claude plugin update`), not a hand-edited plugin cache.

`/audit` (`commands/audit.md`) is a whole-codebase structure/architecture audit — a six-round,
iterative workflow distinct from the three pipeline skills above (it's user-invoked via slash
command, not tier-triggered). Its round-by-round methodology, JSON schema, and validator script
are too large to inline in one command file, so they live in `references/audit/`
(`references/audit/ORCHESTRATION.md` — the six-round orchestration `commands/audit.md`
points at — plus `references/audit/RECON.md`, `references/audit/DEEP-DIVE.md`,
`references/audit/SCAN-DIMENSIONS.md`, `references/audit/VALIDATION-AND-REPORTING.md`,
`references/audit/report-schema.json`, `references/audit/validate-findings.cjs`) — a
subdirectory of the shared `references/`, read by path from `commands/audit.md`, not
auto-discovered as anything on its own. Written as full
paths, not bare filenames: this is now the only hand-maintained copy of that list, and
`tests/prose-refs.test.ts` can only verify a path, so a bare filename here would go stale
silently on a rename.

`CLAUDE.local.md` is harry's own convention for project-specific rules that refine
`HARRY.md` for a single repo — not a task list. It is gitignored and must stay
**untracked**: git does not apply an ignore to a tracked path, so a tracked copy would ship
one repo's personal rules to everyone who clones.
Active in-flight work lives in the also-gitignored `.local/INDEX.md` `## In flight` section
instead.
