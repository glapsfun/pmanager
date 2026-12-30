# Tracking (update mode)

Runs when Phase 0 routes the request to **update**: task status changes,
new/changed/descoped tasks, plan revisions, or an epic approval on an
existing epic. Skip Phases 1–5; keep every change traceable.

## Resolve the target

Match the user's wording against `docs/pm/INDEX.md` (semantically — "the
performance work" matches `app-performance`). Ambiguous → ask which epic.
Then read that epic's plan.md and the affected task files before changing
anything — the docs on disk are the state of record, not your memory of
them, and the user may have hand-edited them since the last run.

Check who holds it first: the `pm status` row's session. This applies when
resuming an epic in a new conversation too. Your id (the ledger's `Session:`
line) or unclaimed: proceed. A row with no id (a claim made before session
ids) belongs to its harness: the same harness proceeds without `--session`.
Another session: tell the user who holds it and since when; adopt its id
with `--session <id>` only when the user confirms it is their own earlier
conversation. An unclaimed row with a `from:` line was read from that
branch, and the checkout's copy is older: run `pm claim <slug>` first, which
builds the epic's worktree from that branch, then read and edit it there.

## Apply the update

**Epic approval** ("the epic looks good", "approved" — consumes the
draft-awaiting-approval state a non-interactive run leaves behind):

1. If the approval came with corrections, revise the epic framing first.
2. Epic frontmatter: `status: draft → approved`, refresh `updated`; resolve
   any Open questions the user just answered.
3. Add a plan changelog row (`epic approved`) and run
   `pm render --epic <slug> --session <id>` (the INDEX row follows the
   frontmatter).
   When work starts on the first task, the same flow moves
   `approved → in-progress`.

**Task status** (`T02 is done`, `T03 is blocked on infra`):

1. Task frontmatter: `status`, `updated`; blockers also get a Notes line
   naming the blocker. In the same edit pass, append
   `- YYYY-MM-DD status <from> -> <to>` to the task's `## History`
   section, creating the section last in the file when it is missing. A
   done report that names what fixed an earlier failure ends that line
   with `; fixed by <what>`.
2. Run `pm render --epic <slug> --session <id>` (regenerates the plan task
   table and INDEX).
3. `done` claims: run `pm verify <slug> <id>` (pass the done claim's
   evidence paths as `--files`, never a failed attempt's evidence path:
   those logs record what went wrong, not what was delivered). Check off a
   criterion only when the evidence printed under it proves it; for
   `no evidence in scope` and `needs measurement` write
   `**unverified** — <label>: <why>` under Acceptance criteria so
   `pm check` accepts it. Read the `unattributed` block before deciding: it
   holds the evidence the matcher could not tie to a criterion. Never grep
   the repository or run the full test suite for a done claim; when the
   report lists tests as `touched in scope` or `references <file>`, run
   only those and cite the result as `[command] fact`. A `gaps:` line
   lowers confidence and is named in the write-back summary.

**Failed attempt** (`T03 attempt failed: tried ...; got ...; evidence at ...`):

1. Append `- YYYY-MM-DD attempt failed: tried <what>; got <result>; evidence <path>`
   to the task's `## History`. Status stays as it is, except that a `todo`
   task first moves to `in-progress`, with its own status line, since an
   attempt means work started.
2. This is not a done claim, so no `pm verify`. Render and check as usual.

**History format:** append-only, one line per event, oldest first, in
exactly the two forms above. The date is the day the planning session
recorded the report, not the day the work happened, so it is no measure of
duration. `->` is plain ASCII. Each field is a short summary with evidence
as a path or URL: never paste log output or environment values. Only
update mode writes History; `pm check` reports a line in neither form
(E-HIS-001) and a last status line that disagrees with the frontmatter
(W-HIS-002).

A report holding several events gets one line per event, in the order the
events happened. Each event is one line, never wrapped, however long. For a
`todo` task, its `status todo -> in-progress` line comes before its first
attempt line. When one request carries several reports, apply all their
edits first, then render and check once. A failed attempt followed by a
done report that names its fix reads:

```markdown
## History

- 2026-11-03 status todo -> in-progress
- 2026-11-03 attempt failed: tried <what>; got <result>; evidence <path>
- 2026-11-04 status in-progress -> done; fixed by <what>
```

**Scope changes** (add/split/descope tasks, shift a milestone):

1. Create/edit task files per `task.template.md` (INVEST still applies —
   an update is not an excuse for an untestable task).
2. Update the plan's MoSCoW section and add one changelog row
   (`date | change | why`); the task table is rendered. Descoped work moves
   to the `- Won't (this epic):` line with its reason (E-ST-002) and the
   task file's frontmatter is set to `status: descoped` — a recorded
   decision, not a deletion; descoped tasks are excluded from INDEX task
   counts and next-task ranking. Setting `descoped` appends its History
   status line like any other status change.
3. A change that breaks the epic's framing (new scope contradicts
   non-goals, metric no longer fits) → stop and say so: that's a new epic
   or an epic revision needing approval, not a quiet plan edit.

**Progress effects:**

- Last Must task done → remind the user the validation plan is now due
  (verification ≠ validation — the metric still has to be measured).
- All milestones' exit criteria met and validation measured → offer to set
  the epic `done`, recording the outcome (did the hypothesis hold?) in the
  epic — that outcome line is what future recalls learn from.

## Claim management and handoff

"release the X epic" → `pm release <slug> --session <id>`. It is refused
when another session owns the claim. Only `release --force`, on the user's
explicit say-so, overrides it, and the override is recorded.
"drop the idea" / "we won't do X" on a draft → `pm release <slug>
--session <id> --abandon`: the epic is marked abandoned, the branch stays.
"take over X" → `pm claim <slug> --takeover` only when `pm status` shows
`[stale]`; otherwise tell the user the owner must release. "pick up T03 of
X" / "brief for T03" → `pm handoff <slug> T03`, print it verbatim, write
nothing. Each ends with a one-line confirmation.

## Write-back (every update run)

Run log entry (`kind: update`), memo hand-written sections if something
durable was learned, `pm render --epic <slug> --session <id>`, `pm check
--epic <slug>` to exit 0, then the scoped commit and push of `pm/<slug>` per
`memory.md` (the single source for the command and its rules). Post a
compact status after: the `pm status` line for the epic, tasks by status,
current blockers, suggested next task (the first ready line
`pm next --epic <slug>` prints: milestone order, then priority, where a
task that unblocks must work counts as must).
