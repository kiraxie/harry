# Claim → Evidence — the claim/evidence map for HARRY.md **Evidence**

**Core principle: evidence before claims, always.** No completion claim without fresh
verification evidence — run the command, read the output (exit code, failure count), *then*
claim. If you haven't run the verification in this message, you cannot claim it passes; for
tests, the map's Tests pass row also accepts a recorded run of the exact tree.

## The map

| Claim | Required evidence | Not sufficient |
|-------|-------------------|----------------|
| Tests pass | Test command output: 0 failures, in this message; or the latest `## Progress` `suite at` line for HEAD's sha, with exit 0, while `git status --porcelain` prints nothing | A previous run with no such line; a line for another commit, or a dirty tree; "should pass" |
| Linter clean | Linter output: 0 errors | A partial check; extrapolation |
| Build succeeds | Build command: exit 0 | Linter passing; "logs look good" |
| Bug fixed | Test the original symptom: it passes | Code changed, assumed fixed |
| Regression test works | Full red-green cycle verified (write → fail → fix → pass) | Test passes once |
| Agent / subagent done | Check the **VCS diff** — the actual changes | The agent's word ("success") |
| Requirements met | Line-by-line checklist against the spec | Tests passing |
| An external fact (an API's behavior, a version, what a spec says) | The owning source, read this session: official docs, the library's source, the spec, or running it | A blog post or answer site; memory; a remembered version number |

## Rationalizations

| Excuse | Reality |
|--------|---------|
| "Should work now" | Run the verification. |
| "I'm confident" | Confidence ≠ evidence. |
| "Just this once" | No exceptions. |
| "Linter passed" | Linter ≠ compiler. |
| "Agent said success" | Verify independently — read the diff. |
| "I remember how that API works" | Memory is not evidence — read the source that owns it. |
| "Partial check is enough" | Partial proves nothing. |
| "I'll commit now and verify after" | The commit / push / PR *is* the claim — verify before it lands, not after. |
