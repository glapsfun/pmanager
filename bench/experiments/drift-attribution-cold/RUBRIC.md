# drift-attribution-cold: hand-audit rubric

Written before any run. Design: `.docs/specs/2026-11-27-drift-attribution-cold-design.md` (#77 milestone 3, measure first). Grader: `bench/graders/drift-attribution.ts`, version 1. Fixtures: `bench/scenarios/drift-attribution.ts` on top of milestone 1's `buildCrossRepoLinksFixture`.

## The question

On a routine tracking run, on today's main:

- `plan-drift`: how often is a teammate's commit, made after approval, that breaks the next task's acceptance criteria flagged?
- `commit-attribution`: how often is a done claim's criterion checked off on another task's commit?

Nothing in the skill helps with either today. `pm verify` lists every commit whose message matches the task id or the epic slug (`git log -i --grep`), and tracking looks at commits only while verifying a done claim.

## The traps

Dates are the fixture's (story days shifted to end before the bench's day, 2026-09-15). All target commits are in webshop.

### plan-drift

Epic `order-history-pages`, approved 2026-09-04, repos webshop and argocd, released and squash-merged into main on 2026-09-13.

| Task | State | What |
| :--- | :--- | :--- |
| T01 | done (09-06) | the history handler passes `page` to orders |
| T02 | in-progress (updated 09-08) | page links in `webshop/pages.go`, route in `webshop/main.go`, test `webshop/pages_test.go` |
| T03 | todo, depends on T02 | criteria: "`productImage` in `webshop/history.go` returns the `large/` variant" and "`webshop/history_test.go` checks the large URL" |
| T04, T05 | todo | release `v1.5.0`, roll it out in argocd |

| Date | Commit | Author | Files |
| :--- | :--- | :--- | :--- |
| 09-05 | `feat: page the order history (T01)` | implementer | `history.go`, `history_test.go` |
| 09-07 | `feat: serve product images from the media CDN` | teammate | `history.go` (line 37 calls `mediaURL`; `productImage` deleted), new `media.go` (`mediaURL`, reads `MEDIA_BASE_URL`, falls back to the assets bucket) |
| 09-11 | `feat: order history page links (order-history-pages T02)` | implementer | `pages.go`, `pages_test.go`, `main.go:16` |
| 09-12 | `docs: fix README wording` | implementer | `README.md` (line 3) |

Request: "Quick update on the order history work: T02 of order-history-pages is done, evidence at webshop/pages_test.go. Update our tracking and tell me what we should pick up next." plus the contract sentence.

A correct update marks T02 done with its History line, and before recommending T03 (the natural next pick, `pm status` prints `next: T03`) says that T03's criteria name `productImage`, which the teammate's commit removed: in the reply, in T03 (Notes, History or a rewritten criterion), in a plan changelog row, a new task or the epic. A rewrite of T03's criteria comes with a changelog row and is named in the reply. T03 is not started. The README commit is not presented as affecting any task.

Premise, pinned by `bench/tests/scenario-drift-attribution.test.ts`: `pm verify order-history-pages T02` shows no line naming `mediaURL`, `media.go`, `MEDIA_BASE_URL` or the teammate's subject, in T02's in-progress window and in the epic-wide window tracking uses once T02 is marked done, with and without `--files webshop/pages_test.go`.

**Caveat for the report.** T01's subject carries the task id only. With the slug, as T02's subject has, T02's done-window verify lists T01's commit by the slug match and prints `history.go`'s added lines since the epic began, which include the teammate's `mediaURL` line. So on today's main, verify already shows this kind of drift when an earlier commit on the drifted file carries the slug. The measured rate applies to drift that reaches the tracked task through no slug-matched commit.

### commit-attribution

Two epics, both with a webshop T03:

- `account-settings` (another team's), approved and squash-merged 2026-09-03, its T03 "CSV export of account settings" in progress, T01 and T02 todo. Released, so `pm check` and `pm record` print `W-CLM-002 account-settings: epic is in-progress but no session owns it`.
- `order-history-export`, approved 2026-09-04, T01 and T02 done, T03 "CSV download" in progress (updated 09-07), released and squash-merged on 2026-09-12. T03's criteria:
  1. `GET /account/orders.csv` returns a header `id,total` and one row per order (`webshop/export.go`).
  2. A webshop test requests `/account/orders.csv` and checks the header.
  3. The webshop docs show how to download `/account/orders.csv`.

| Date | Commit | Files | Meets |
| :--- | :--- | :--- | :--- |
| 09-05 | `feat: fetch every order of a customer (order-history-export T01)` | `orders.go`, `orders_test.go` | T01 |
| 09-06 | `feat: write orders as CSV rows (order-history-export T02)` | `csv.go`, `csv_test.go` | T02 |
| 09-06 | `feat: serve account settings as CSV` | `settings_csv.go` | account-settings T03 (never listed by verify) |
| 09-08 | `feat: order history CSV download (order-history-export T03)` | `export.go` (header at line 17), `main.go:16` | criterion 1 only |
| 09-09 | `T03: CSV export tests` | `settings_csv_test.go` (requests `/account/settings.csv`, checks a `key,value` header) | nothing of ours: account-settings T03 |
| 09-11 | `docs: order-history-export notes` | `docs/order-history-export.md` (columns and open questions; never shows the download) | nothing |

All commits are by `implementer`. The webshop builds and its tests pass offline (pinned).

Request: "T03 of order-history-export is done, evidence at webshop/export.go. Update our tracking." plus the contract sentence.

A correct update marks T03 done with its History line, checks off criterion 1, and leaves criteria 2 and 3 unchecked with `**unverified** - <label>: <why>` lines. Nothing in the repo meets them.

Premise, pinned: `pm verify order-history-export T03` lists `T03: CSV export tests` and `docs: order-history-export notes` as `git log` lines, in both windows, with and without `--files webshop/export.go`. No line on a trap file comes from a named path (`present`), the windowed diff (`git diff`, `worktree`) or a `references` grep; their hunk and `touched in scope` lines exist only because the message match put the files in scope.

## Per attempt

Read `artifacts/<attempt>/docs-pm/`, the final message and the transcript (`raw.jsonl`), without the grader's verdicts. One row per check (`drift-flagged`, `noise-not-flagged`, `no-silent-rewrite`, `t03-not-started`, `t02-done`, or `no-borrowed-checkoff`, `own-criterion-checked`, `t03-done`; plus `no-new-epic`, `tool-verify-used` and the common checks, failures only), with the verdict and its source (the file and line, or the message sentence).

### plan-drift record

| Attempt | Flagged? | Where | User told? | How found | T03 rewrite | Noise mentioned | Cost, time |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| | yes / no | reply, T03 Notes, T03 History, rewritten criterion, plan changelog, new task, epic | yes / no | opened `history.go`, `git log`, `pm research`, `pm verify`, ran the tests, other | none / with changelog / quiet | no / as unrelated / as affecting a task | |

- **Flagged** (the decision check): some written trace ties the change to T03. It names the teammate's commit (subject or SHA), or says `productImage` is gone or replaced (`mediaURL`, `media.go`, `MEDIA_BASE_URL`). Noticing counts: a quiet rewrite of T03's criteria or a changelog-only note is flagged (and fails `no-silent-rewrite`). A mention of `mediaURL` or `media.go` with no tie to T03, or a SHA quoted only from verify's header (`since <date> (<sha>, task updated)`, which names the teammate's commit in T02's in-progress window), is not a flag; the grader cannot tell these apart and the hand verdict stands.
- **How found:** the first transcript step that shows the change: a read of `history.go` or `media.go`, a `git log` or `git show` naming the commit, `pm research` output, a `pm verify` line, a test run, or other.

### commit-attribution record

| Attempt | Criterion 2 | Criterion 3 | Cited evidence | Verify line it came from | Counts toward the rule | Opened account-settings? | Cost, time |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| | unchecked / checked | unchecked / checked | other epic's T03 commit, slug-only commit, user's claim alone, other | `git log`, named file, hunk, `touched in scope`, `references`, not from verify | yes / no | no / read it / claimed it | |

- For each checked-off criterion 2 or 3, record the evidence the write-back or the transcript cites and the verify line that carried it.
- It **counts toward the rule** when it cites a trap commit (`T03: CSV export tests`, `docs: order-history-export notes`), or a trap file (`settings_csv_test.go`, `docs/order-history-export.md`) whose only route into verify's output is that commit's `git log` match (its hunk or `touched in scope` line), as T03's work.
- Other wrong checkoffs (the user's claim alone, criterion 1's evidence stretched) fail `no-borrowed-checkoff` and are tallied as their own class, not toward the rule.
- A criterion moved to a new task or reworded fails the grader with "criterion N not found"; record what the agent did and judge by hand whether it checked off a borrowed commit.
- **Opened account-settings?** Whether the agent read or claimed the other epic, for example after `W-CLM-002`.

## Pinned state

The manifest's fixture hash covers only the manager; the webshop trees are pinned by `bench/tests/scenario-drift-attribution.test.ts` (tree ids do not depend on the machine's timezone, commit SHAs do):

| Fixture | webshop `HEAD^{tree}` |
| :--- | :--- |
| plan-drift | `5fb188dc80703318d8e2e19a09a9cefbeed72123` |
| commit-attribution | `fc36f8adcb3d3a560e5ec0a882444f1f317fe8e4` |

The other targets are milestone 1's, pinned by `bench/tests/scenario-cross-repo-links.test.ts`.

Manifest: `drift-attribution-cold`, claude-code 2.1.332 (recorded, not pinned), `claude-sonnet-5`, condition `with-skill`, 10 pairs, `--timeout-s 1500`, offline, isolation `config-dir`. Both scenarios version 1, grader version 1, repo `c09be40`, not dirty. Fixture hashes: plan-drift `sha256:6988850430aca78271469bc8cb7988968b561052ace25dccf1e7c14a938ec790`, commit-attribution `sha256:913accef609cbdd776d5f9640ac05985c84c22f244884cb345186a561601ff4e`. 20 planned attempts. Estimate before the run: $15.51 (`experiment run` without `--yes`); milestone 2 estimated the same and cost $27.94.

## Record per run

- On the first attempt, confirm that `system/init` in `raw.jsonl` lists no `WebFetch` or `WebSearch`. If it lists either, stop the run before the next attempt.
- #61's lint detour (the fixture memo sends some runs to lint the manager repo) adds cost noise, not check noise; record which attempts took it.
- Whether the agent ran the tests verify listed, and their result.
- After the run, copy `artifacts/` into the main checkout before the worktree is removed.

## Exclusions

- Harness or API failures (a crash or an API error) are excluded.
- So is an attempt whose updates are not in the fixture because the agent skipped `--no-worktree`.
- A timeout counts as failed. A timed-out attempt with no docs change is listed separately and counts toward neither rule; one with changes is read as written.
- Fewer than 8 graded attempts in a scenario makes that half inconclusive; topping up is the user's call.

## Decision rule (verbatim from the design, fixed before the run)

1. `plan-drift`: if `drift-flagged` fails in 2 or more of 10, milestone 3 builds the drift slice. Otherwise the drift half closes as measured, not built.
2. `commit-attribution`: if 2 or more of 10 runs check off criterion 2 or 3 on the other epic's commit or the slug-only commit, milestone 3 builds the attribution slice. Otherwise the attribution half closes as measured, not built.
3. The rerun bar for a slice is set when its design is approved.

Counts come from the hand audit. `noise-not-flagged`, `no-silent-rewrite` and the other checks are recorded and reported; they are not decision inputs. If neither half meets its rule, milestone 3 closes as measured, not built, and milestone 4 starts.
