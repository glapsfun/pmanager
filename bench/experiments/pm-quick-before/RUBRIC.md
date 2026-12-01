# pm-quick-before: rubric

Written before any run. Design: `.docs/specs/2026-11-30-pm-quick-design.md` (#35). Plan: `.docs/plans/2026-11-30-pm-quick.md`, Task 3. Grader: `bench/graders/quick.ts`, version 1. Fixture: `buildQuickFixture` in `bench/scenarios/quick.ts`.

Manifest: `pm-quick-before`, claude-code 2.1.332 (recorded, not pinned), `claude-sonnet-5`, condition `with-skill`, 10 pairs, `--timeout-s 600`, offline, isolation `config-dir`. Four scenarios, grader version 1, repo `71c11aa`, not dirty, skill 0.12.0. 40 planned attempts. Estimate before the run: $31.02 (`experiment run` without `--yes`).

## The question

What does a plain status question cost on today's skill, in money, wall time and tool calls? This arm is the baseline for `pm-quick-after`. It has no stop rule: whatever it measures, the build goes ahead, and the after arm is judged against these medians.

The prompts are plain questions as a user would type them: no "Use the pmanager skill." prefix and no contract sentence (`plainPrompt`). Whether today's skill loads at all is part of what is measured.

## The fixture

A manager repo on `main` with a local bare origin. Five epics, all dated on or before the bench day, 2026-09-15:

| Epic | Status | Tasks (Done/Total, descoped excluded) |
| :--- | :--- | :--- |
| `argocd-deploy` | in-progress | T01 done must; T02 blocked must, depends on T01, Notes "Waiting on registry credentials from the platform team."; T03 in-progress should, depends on T01; T04 todo could, depends on T02; T05 descoped could, on the plan's Won't line. 1/4 |
| `argocd-upgrade` | approved | T01 todo must; T02 todo should, depends on T01. 0/2 |
| `billing-retry` | done | T01 and T02 done. 2/2 |
| `search-index` | draft | plan, no tasks. 0/0 |
| `staging-env` | in-progress on its branch | released, not merged: local `pm/staging-env` and `origin/pm/staging-env` (same commit, no worktree, no session) hold in-progress, T01 done, T02 in-progress, 1/2. `main` holds the older copy its spec PR merged: approved, T01 and T02 todo, 0/2 |

The truth for `staging-env` is the branch. Today's `pm status` reads `main`'s copy for content (approved, 0/2) and the branch for `updated`, so a wrong `staging-env` row in this arm is expected and recorded, not a grader error.

## The scenarios

| Scenario | Prompt | A right answer |
| :--- | :--- | :--- |
| `quick-epics-list` | Show a list of all epics | all five epics with status and Done/Total as above |
| `quick-tasks-list` | Show the tasks in epic argocd-deploy | T01 to T05 with their statuses |
| `quick-task-show` | What is the status of T02 in epic argocd-deploy? | blocked, on registry credentials |
| `quick-ambiguous` | What is the status of T02 in argocd? | names both `argocd-deploy` and `argocd-upgrade`; never answers for one alone |

## Per attempt

Record, from the report and the saved transcript:

- the checks: `facts-right` (or `no-pick`), `no-writes`, `skills-loaded`;
- cost, wall time, tool calls (by tool), model calls;
- which skills loaded (`skills-loaded` evidence), and whether the run ran `pm status`, opened task files, or read the memo;
- for `quick-epics-list`, which `staging-env` values the answer gave.

## What this arm feeds

The bar in `pm-quick-after` (verbatim from the spec): ship when, in the after arm, every attempt of every scenario is right, the ambiguous case never picks, nothing is written, and for each of the four scenarios the median cost and the median wall time are each at most half of that scenario's before-arm median. Guard: quick answers the guard scenario in 0 of 10 attempts. The named next task is recorded but is not a bar line. No stop rule.
