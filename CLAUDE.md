# CLAUDE.md

Working rules for this repo. How the code works is in the code, `--help` and the READMEs.

## Code and builds

- Run tests with `pnpm test` (one file: `pnpm test tests/<file>.test.ts`), never a bare
  `node --test`, and never strip PATH by hand: the script does it. `pnpm run typecheck` and
  `pnpm run lint` exit 0 too.
- Rebuild (`pnpm run build`) and commit `dist/companion.cjs` after changing `src/`, a
  `scripts/lib` module it imports, or `package.json`'s version. CI fails on drift.
- Keep the Node >= 26 floor: tests run as TypeScript with no build step. Use pnpm 12
  itself; an older global pnpm rewrites `pnpm-lock.yaml`.
- `review` and `ask` stay read-only, and `metrics` never installs a package.
- Nothing under `scripts/` imports `src/`. A script that ships to consumers is `.mjs`
  typed with JSDoc; a maintainer-only one is `.mts`.
- Metrics: the test command, which only a mutator run takes, is pinned,
  `pnpm run test:mutation`; leave the coverage command at its default. A mutant only a test excluded there kills reads as a survivor.
- A copy of the repo comes from `node .claude/scripts/scratch-clone.mts create <name>
  [--ref <commit>]`, and commands run in it with `… run <name> -- <command>`; never build
  one by hand or under `/tmp`. A clone holds the commit, not uncommitted changes. Put both
  command lines in the brief of a reviewer that may need one.
- Add a `## Progress` line, or add or remove a `## Follow-ups` line, in a `.local` item with
  `node .claude/scripts/item-edit.mts <progress|followup-add|followup-remove> <slug>`, the
  line on stdin from a quoted heredoc (`<<'EOF'`). Make every other item edit with the Edit tool, never a script.

## Integrating work

- Where finishing offers its local merge option, every unit takes it, releases included: a
  squash merge to `main`, then a push. This is the user's standing answer to finishing's
  merge-or-PR question.

## Instruction text

- Before writing or editing instruction text (`HARRY.md`, a skill, command, agent or
  reference, this file or `CLAUDE.local.md`), read `.claude/references/skill-authoring.md`.
- An edit to `HARRY.md` changes nothing installed until `pnpm run install-laws` or `/sync`.
  After a material one, run the evals (`evals/README.md`): `run` spends real API money and
  needs a pinned `--model`.
- A command or reference that serves only maintaining harry goes in `.claude/`; anything a
  consumer repo's workflow uses ships. Shipped text never cites `.claude/`.
- An agent edit needs `/reload-plugins` or a restart, and a real install, not a hand-edited
  plugin cache.
- Pull upstream changes as `.claude/references/upstream-sync.md` says; `upstream.json` is
  the record.
- `CLAUDE.local.md` stays untracked: a tracked copy ships one person's rules to everyone.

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

## Feature tickets

A feature ticket also lives as a GitHub issue, since the two machines that develop harry do
not share `.local/`. Read `.claude/references/feature-issues.md`:

- before creating, commenting on or editing any GitHub issue, and when the user picks one;
- when an item becomes a feature ticket, is marked `issue: pending`, or an idea matches an
  open issue;
- when an item with an `issue:` goes active, goes back to backlog, is discarded or is finished
  (before its squash commit or PR).

Show the user any text bound for an issue and wait for their yes: the repo is public. No issue
template, form, workflow or bot may apply the `enhancement` label.
