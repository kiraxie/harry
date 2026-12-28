# harry

A personal Claude Code plugin: the **Superpowers** workflow philosophy and **ponytail** laziness discipline, distilled into one resident ruleset around a single stance — **correctness and leaving no legacy outrank saving cost** — with a multi-model review/debate runtime.

Two halves:

- **Resident laws** (`HARRY.md`) — a short core deployed as a snapshot into your global instructions via an `@`-import, so it applies every session: instruction priority, the three tiers and their red lines, what to ask before acting, secrets, root cause, evidence before claims, clarifying first, code, and plain language for anything you have to read. Procedure lives in the pipeline skills and review judgment in the review standard, both loaded when used.
- **A `brainstorm → execute → finish` pipeline** — three skills, plus slash commands for review, debate, adversarial grilling interviews, and over-engineering/debt audits.

## The three-tier threshold

Every non-trivial task is classified; the tier decides how much process applies (full detail in `references/tier-gates.md`).

| Tier | Trigger | What runs |
|------|---------|-----------|
| **Trivial** | mechanical, no branching, no behavior change, one-glance revert — any file count | just do it + verify |
| **Standard** | the default: real logic or a behavior change that checks catch and a revert undoes, including an on-demand skill or reference edit that changes what a model is asked | compressed or full brainstorm, acceptance criteria, one test, the session builds + one independent review |
| **Major** | a red line, a failure hard to see or undo, or an edit to always-loaded agent instructions that changes what a model is asked | full brainstorm (scaled on promotion) → item `## Why / What` + numbered acceptance criteria → the session builds test-first → two review lanes (analyst + second reviewer) → finish |

Any red line (security/auth/money/delete/migration/external contract/cross-boundary contract) forces **Major** however small the diff.

## Prerequisites

- Node.js **>= 26**
- [Claude Code](https://claude.com/claude-code) **>= 2.1.271** (the plugin settings need it)
- For the agent commands (`review`, `ask`, `debate`, `rethink`): the CLIs of the agents you pick, on `PATH` and signed in; see **Second and third agents** below. By default those are `codex` and `agy` (Antigravity, for Gemini).
- Optional, for metrics: Python **>= 3.11** (crapper, dryer and mutator; see **Metrics** below).

## Install

**Claude Code only.** No clone, no build — `dist/` is committed and self-contained.

```text
/plugin marketplace add kiraxie/harry   # GitHub owner/repo
/plugin install harry@kiraxie           # <plugin>@<marketplace> — "harry, published by kiraxie"
/harry:sync                             # wire the resident laws + set up this project
```

harry's commands share the `/harry:` namespace. The one whose bare name collides
with a Claude Code built-in — `/harry:review` —
**must** be typed with the prefix, or the built-in runs instead; the rest
(`/harry:sync`, `/harry:ask`, `/harry:debate`, `/harry:debt`, `/harry:audit`, `/harry:grill`, `/harry:rethink`, `/harry:refactor`, `/harry:retro`, `/harry:leftovers`, `/harry:recap`, `/harry:triage`, `/harry:wait-what`, `/harry:next`)
accept the bare name when unambiguous.

`/harry:sync` does four things: deploys harry's resident laws (`HARRY.md`, which
ships with the plugin) as a snapshot to `~/.claude/harry/HARRY.md` and wires an
`@`-import to it into your global `~/.claude/CLAUDE.md` so they apply every
session (both under `$CLAUDE_CONFIG_DIR` instead when that is set); adds `.local/` and
`CLAUDE.local.md` to this project's `.gitignore`; offers to migrate
any legacy spec/plan docs into harry's format; and brings an existing item store
to the current item shape once, writing only the rows you accept and recording the
shape in `.local/STORE.md`. Run it once per project to set up,
and again any time the plugin updates or `HARRY.md` changes — the laws step is
idempotent, so re-runs elsewhere are no-ops. (`/harry:sync --remove` strips this
project's `.gitignore` lines; the global laws stay, and `pnpm run install-laws --remove`
strips the import block and harry's Explore override, leaving the deployed snapshot for
you to delete.) The laws
step also warns about entries in your global file that harry supersedes; it never edits
your own rules.

The laws are a **snapshot**, not a live reference to the plugin checkout: after
updating the plugin (or editing `HARRY.md`), re-run `/harry:sync` (or
`pnpm run install-laws`) to re-deploy and resync. "Release" = re-run sync.

Contributors, after changing `src/` or the `scripts/lib` modules it imports:
`pnpm install && pnpm run build`.

## Commands

`review`, `ask`, `debate`, and `rethink` run through the agents you pick (**Second and third
agents** below), on your own subscription for each. The rest are Claude-native or local scripts.

| Command | What it does |
|---------|--------------|
| `/harry:review [--base <ref>] [--architecture] [--reasoning <effort>] [--context <text\|@file\|@->]` | Read-only code review by the second agent — working tree, a branch against its default, or a diff against `--base`; `--architecture` runs the architecture review by hand, out of session |
| `/harry:ask "<prompt>" [--reasoning <effort>] [--context <text\|@file\|@->]` | One read-only prompt to the second agent |
| `/harry:debate "<topic>"` | Opus and your second and third agents deliberate over 2 rounds; Claude synthesizes |
| `/harry:debt` | Re-judge deferred decisions and open backlog items (`DEBT:` markers + item deferrals + backlog entries) into a triaged ledger |
| `/harry:audit [--run-tests]` | Whole-repo structural/architecture health-check — 6 rounds, iterative, incl. over-engineering hunting; `--run-tests` adds coverage and mutation testing from the metrics tools |
| `/harry:grill <topic>` | Adversarial interview that stress-tests a plan, decision, or idea — every decision settled, deferred, or surfaced; closes on a residue manifest |
| `/harry:rethink <subsystem>` | Rethink a subsystem from scratch — an independent design from your brief alone, compared with the current design, then a direction and an incremental path |
| `/harry:refactor <audit findings \| items>` | Carry out picked refactors without changing behavior — each item confirmed, an approved guard-test list proven to catch a break, then built through the pipeline |
| `/harry:sync [--tools] [--remove] [--force]` | Set up or resync harry here — wire the resident laws, add the `.gitignore` lines, migrate legacy spec/plan docs and the item store; `--tools` installs the metrics tools |
| `/harry:retro` | Look back on the current session for what in the agent's environment slowed or misled it; ranked proposals, the kept ones filed as backlog items. Typed by you only — the model never starts it |
| `/harry:leftovers` | Before you close a session, list what it left undone — open questions, deferred work, `DEBT:` markers with no ceiling — and the git state it leaves (uncommitted changes, unpushed commits, worktrees); the leftovers you keep are recorded. Typed by you only — the model never starts it |
| `/harry:recap` | After a break, recap what the current unit built or fixed, where the work stands, the decisions waiting on you and the next step — from the conversation when there is one, plus the item and git; writes nothing. Typed by you only — the model never starts it |
| `/harry:triage [PR number] [review file...]` | After running several reviews of one change, merge them into one deduplicated table — each finding ruled real or not, rated, given a disposition and a fix — with every ruling and fix second-checked by the referee; writes nothing. Typed by you only — the model never starts it |
| `/harry:wait-what` | Re-explain harry's previous message once, in plainer words — one-shot, not a mode |
| `/harry:next [slug]` | Pick the next unit from `.local/INDEX.md`, or brief a named one — in flight, blocked, done or clear to start, and its tier; writes nothing |

`--context` reads `@file` from a file and `@-` from stdin; any other text is literal. Text that must begin with a literal `@` has no escape: pass it through `@-` or a file.

Cheap-first smoke test: `/harry:ask` → `/harry:review`/`/harry:debate`.

## Secret guard

harry ships a `PreToolUse` hook, on by default, that keeps credentials out of the
transcript. It guards Bash, Read, Edit, Write, MultiEdit, NotebookEdit and Grep calls. A
call that names one of these files, or dumps the environment (`env`, `printenv`,
`docker inspect`), is asked about in default and plan mode and denied in every other mode:

- Files whose keys may be read: `.env` and its variants, `*.env`, `.envrc`, shell rc
  files. Reading only the keys passes without a prompt:

  ```bash
  grep -oE '^(export )?[A-Z_][A-Z0-9_]*=' .env
  ```

  A value mask such as `sed 's/=.*/=***/'` does not pass: it prints a multi-line value,
  such as a PEM key, whole.
- Files never read, not even their keys: `~/.ssh`, `~/.aws`, `~/.kube`, `~/.codex`,
  `.netrc`, `.npmrc`, `~/.docker/config.json`, kubeconfigs, `storage_state` files.

A Grep is judged by the untracked and ignored files ripgrep would read under its path; a
secret file committed to the repo is not caught. The guard matches the text of a call, so
it stops accidental reads, not a model set on getting around it.

The guard fails closed. When a config pattern is too slow to finish within 8 seconds (often
a repeat inside a repeat, such as `(x+)+`), or a Grep's files cannot be listed within 7
seconds, the call is asked about or denied by mode, as above, with the reason. A broken
config file, a crash or a hook timeout always blocks it. The guard runs on `node`: if
Claude Code's hooks cannot find `node` on their `PATH`, every guarded call is blocked and
`enabled: false` cannot help, so disable the harry plugin until they can.

If the plugin's own `scripts/secret-guard.mjs` is missing, as when a development checkout
is switched to an older commit while sessions run, the hook runs the copy `/harry:sync`
writes to `~/.claude/harry/secret-guard.mjs` (under `$CLAUDE_CONFIG_DIR` when that is
set). That copy is only as new as your last sync. If neither file exists, every guarded
call is blocked: switch the checkout back yourself with `!`, then run `/harry:sync`.

**Config.** Optional, at `~/.claude/harry/secret-guard.json` (under `$CLAUDE_CONFIG_DIR`
when that is set). Every key is optional; an unknown key is an error. Patterns are
JavaScript regexes, matched case-sensitively; a POSIX class such as `[[:space:]]` is an
error, so write `\s` instead.

| Key | Meaning |
|---|---|
| `enabled` | `false` turns the guard off. Default `true`. |
| `keysOnly` | Extra regexes for files whose keys may be read with the grep form above. |
| `forbidden` | Extra regexes for files never read, not even their keys. |
| `hint` | Text added to every block reason, such as the masked tool your project offers. |

```json
{ "keysOnly": ["myapp\\.ya?ml"], "hint": "In myapp, use bin/prod, which masks secrets." }
```

**Codex.** Not supported yet. `/harry:sync` writes a copy of the guard to
`~/.claude/harry/secret-guard.mjs` (under `$CLAUDE_CONFIG_DIR` when that is set), a path
that does not change with each plugin version, but its use as a Codex hook has not been
verified.

## Second and third agents

Four settings choose who gives the second opinion. Change them with
`/plugin configure harry@kiraxie`, then restart Claude Code.

| Setting | Values | Default |
|---------|--------|---------|
| `second_agent` | `codex`, `gemini`, `claude` | `codex` |
| `second_model` | a model name of that CLI | empty |
| `third_agent` | `codex`, `gemini`, `claude`, `none` | `gemini` |
| `third_model` | a model name of that CLI | empty |

The second agent runs `review`, `ask` and `rethink`. When it is not installed, fails, is out
of quota, gives no answer or runs past 30 minutes, the third one takes over, and the result
says who answered and why the first did not. `debate` is Opus plus both, with no takeover:
a voice that fails is reported missing.

| Agent | CLI and sign-in | Empty model means | How it is held read-only |
|-------|-----------------|-------------------|--------------------------|
| `codex` | `codex`, `codex login` | the model in `~/.codex/config.toml` | Codex's own read-only sandbox |
| `gemini` | `agy`, run it once and sign in | the model picked in `agy` | macOS's `sandbox-exec`, so it **runs on macOS only** |
| `claude` | `claude`, `claude auth login` | `sonnet` | file reading and search tools only, no commands |

- Gemini's CLI can write only the system temp dirs and its own data under
  `~/.gemini/antigravity-cli`. The commands it runs can write only the temp dirs, and have no
  network: `git push`, `curl` and `gh` fail there. One gap is left: such a command could
  restart or disable a macOS background job you already have loaded, so do not point Gemini
  at code you do not trust.
- Gemini's effort is part of the model name (`gemini-4-neon-high`), so `--reasoning` has no
  effect on it.
- Claude runs on your own Claude login and usage limits. It cannot run `git diff`, so a review
  hands it the diff, and it lists the checks that need a command as not run.
- Every agent can read the files in the repository, ones holding secrets included.

To check both agents, run the companion's `setup` with the agents you picked, from a clone of
this repo or the installed plugin's directory:

```bash
node dist/companion.cjs setup --second gemini --third claude
```

## Metrics

Review and `/audit` judge duplication, complexity and test strength by reading code, and
that judgment varies run to run. Three tools by Robert C. Martin give the same answer
every time:

- **crapper** — CRAP per function: complexity × how much of it no test runs.
- **dryer** — function pairs with the same structure under different names.
- **mutator** — mutation testing: small edits (`>` to `>=`) the tests do not catch.

`/harry:sync --tools` clones them into `~/.claude/harry/tools/`, or
`$CLAUDE_CONFIG_DIR/harry/tools/` when that is set, at the commits harry pins; a release
moves the pins. They are optional: without them, everything else works and the metrics
output says a tool it would have run is not installed. A tool whose pinned parser has moved reads as
outdated until you run `/harry:sync --tools` again.

When installed, the executing skill runs `companion metrics` while the review reads. It scores
the unit's changed files with crapper and dryer, writes a facts file, and the reviewer must
answer every line in it with a finding or a reason it is not one. Nothing is a merge gate.
Mutator is slow, so it runs only on request, on one changed file at a time: name the file,
or say yes when the skill suggests one because the reviewer broke that file by hand and the
tests missed it twice. Metrics runs the project's tests for coverage, and for mutation
testing when asked, removes the tools' output, and fails loudly if a file git sees is left changed (ignored caches a test run makes, such as
`.pytest_cache/`, are left as they are). `/audit` uses the same tools over the
whole tracked tree; `--run-tests` adds coverage and mutation testing there.

## Skills

These auto-trigger (no slash command); they are the pipeline:

- **brainstorming** — turn an idea into an approved item `## Why / What` (SCQA) via the grilling interview (`references/grilling.md`), closing on a residue manifest and the numbered acceptance criteria approved with it (gate: no code before approval). A Major/contested decision can escalate to `/debate`.
- **executing** — build against the acceptance criteria, recording progress per AC ID. The session writes the code; the tier sets the tests and the review (one `analyst` lane for Standard, plus a second reviewer lane for Major). Before a finding's fix is built, the `referee` checks it at the finding's site, in the data flow, and in the system.
- **finishing** — verify green, run an architecture review when the change altered an API, DB schema, public interface or module/service boundary, ask merge-vs-PR, then verify the merged result and push it (a local merge pushes its base when a remote exists) before any cleanup, list work the session raised and left open, turn follow-ups into backlog items, archive the item, clean up the branch and any worktrees, end on the confirmed base (CI as evidence when pushed; the merged-result suite when there is no remote), and offer repo-specific lessons for `CLAUDE.local.md`.

## Layout

```text
HARRY.md            resident laws (loaded via @)
skills/             brainstorming · executing · finishing
commands/           review · ask · debate · debt · sync · audit · grill · rethink · refactor · retro · leftovers · recap · triage · wait-what · next
references/         on-demand tables + techniques (tier gates, claim→evidence, red-green, ...)
src/ + dist/        companion CLI — ask/review via the codex, agy and claude CLIs, metrics (bundled via build.mjs)
scripts/            install.mjs · init.mjs · lib/markers.mjs · lib/stale-entries.mjs · lib/tools.mjs · lib/path-search.mjs · lib/atomic-write.mjs
.claude-plugin/     Claude Code plugin manifest
.claude/            repo-local maintainer tooling, not loaded by the plugin: commands (release · upgrade-deps · distill) · references · scripts
upstream.json       tracks the pinned upstreams by commit (see .claude/references/upstream-sync.md)
```

## Upstream

harry distills principles from other skill and plugin repos. `upstream.json` pins each
upstream it tracks by commit, and `.claude/references/upstream-sync.md` records each
source's provenance, the historical influences that are not pinned, and how to diff an
upstream's newer philosophy against harry's customized version. License attribution for
adapted text is in [`NOTICE`](NOTICE).

## License

MIT. Parts of `.claude/references/skill-authoring.md` are distilled from an
Apache-2.0 source (`anthropics/skills`); see [`NOTICE`](NOTICE).
