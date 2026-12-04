# GitHub issues for feature tickets

Two machines develop harry in parallel, and `.local/` is gitignored, so each machine sees only
its own backlog. Feature tickets also live as GitHub issues, which both machines can read; every
other kind of backlog work stays in `.local/`.

Text this reference sends to an issue (a new issue's title and body, or a comment) is shown to the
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
