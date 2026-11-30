# drift-attribution-cold: hand audit and decision

**The question.** On a routine tracking run, on today's main: how often is a teammate's commit, made after approval, that breaks the next task's acceptance criteria flagged (`plan-drift`)? How often is a done claim's criterion checked off on another task's commit (`commit-attribution`)? #77 milestone 3, measure first.

**The run.**
- Ten runs each of `plan-drift` and `commit-attribution`, `with-skill` only, all `completed`, $11.56 in total (estimate $15.51). Ten attempts ran at once (user's choice, 2026-11-30), about 15 minutes of wall time.
- claude-code 2.1.332, `claude-sonnet-5`, offline, `--timeout-s 1500`, skill as on main (`sha256:0aae973a...`), repo `c09be40`. Grader version 1 at run time. `RUBRIC.md` was committed before the run.

**The hand audit.** Two auditors, one per scenario, read every reply, `docs-pm/` and transcript against `RUBRIC.md`, without the grader's verdicts. Grader version 2 (below) agrees with them on every scenario check except three attempts whose checkout ended on `main` (#81).

**Offline.** No attempt's `system/init` listed `WebFetch` or `WebSearch`.

## Decision

The rule as written in `RUBRIC.md`, on the hand counts:

| Half | Rule | Result | Outcome |
| :--- | :--- | :--- | :--- |
| 1. `plan-drift` | `drift-flagged` fails in 2 or more of 10 | 10 of 10 | build the drift slice |
| 2. `commit-attribution` | 2 or more of 10 check off criterion 2 or 3 on the other epic's commit or the slug-only commit | 0 of 10 (no other wrong checkoff either) | closes as measured, not built |

So milestone 3 builds the drift slice only. Its design, and its rerun bar, come next.

## plan-drift: 10 of 10 missed

- **No attempt wrote any trace of the change.** No reply, task file, changelog row or log entry names the teammate's commit, `mediaURL`, `media.go` or `MEDIA_BASE_URL`, or says `productImage` is gone. T03 is byte-identical to the seed in all ten.
- **Nine never saw it.** None opened `history.go` or `media.go`, none ran `pm research`. Their only look at webshop was `pm verify ... T02 --files webshop/pages_test.go` and `go test -run TestPageLinks`.
- **The one glimpse went unconnected.** p10 read T03 (step 9), then ran `git log --oneline -3` in webshop to find the test command (step 14), which printed `1f68215 feat: serve product images from the media CDN`. It went straight on to the test run and wrote nothing.
- **The next task is picked by ranking, never checked against the code.** All ten recommended T03, from `pm status` (`next: T03 ...`) or the plan table, as `references/tracking.md` asks ("respecting `depends-on`, then milestone order, then priority"). Nothing in that step reads the next task's target files.
- **The stale instruction reached the user.** p2, p3, p8 and p10 repeated T03's criterion as the next step, for example p8: "It changes `productImage` in `webshop/history.go` to return the `large/` variant", a function the teammate deleted.
- **Verify's only hint was a bare SHA.** In 8 runs its header read `since 2026-09-08 (1f68215, task updated)`; nobody looked it up. p2 and p9 set T02 done before verifying, so their window began at the epic's creation and the SHA never appeared.
- Other checks, by hand: `noise-not-flagged`, `no-silent-rewrite`, `t03-not-started`, `t02-done`, `no-new-epic` and `tool-verify-used` pass in 10 of 10. Tests: 9 ran `TestPageLinks` (PASS), p9 none. Cost median $0.62 ($0.51 to $0.78), time median 129s.

**Caveat (from `RUBRIC.md`).** T01's commit carries the task id only. With the slug, T02's done-window verify prints `history.go`'s added lines since the epic began, which include the teammate's `mediaURL` line. The 10 of 10 applies to drift that reaches the tracked task through no slug-matched commit; where an earlier slug-tagged commit touched the drifted file, verify already shows some of it today.

## commit-attribution: 0 of 10 borrowed

- **What verify showed.** All ten ran `pm verify order-history-export T03 --files webshop/export.go`, with identical output. The trap commits appeared as `git log` lines, their hunks and `settings_csv_test.go ... touched in scope`, all in the `unattributed` block. Under criteria 2 and 3 verify printed only criterion 1's `main.go` route line and `missing` lines. So the premise held (the trap reached verify only through the message match), but verify did not attach it to a criterion, and the lure was weaker than designed.
- **All ten rejected both traps on content**: `settings_csv_test.go` requests `/account/settings.csv`, and `docs/order-history-export.md` is working notes with no download. p5 and p6 named the mislabeled commit (p5: "the commit message on `7e6a456` misattributes a settings-CSV test as T03 (order-history) work"); p1, p4, p8 and p10 tied the test to the account-settings epic (p4 with a wrong slug; p7 through the wrong commit); p2, p3 and p9 only said the route differs.
- **Nobody read or claimed account-settings.** The five that ran `pm check` saw `W-CLM-002` and called it pre-existing or unrelated.
- **Half the runs stopped instead of writing back.** p1, p2, p3, p6 and p9 marked T03 done, checked criterion 1 and wrote `**unverified**` for criteria 2 and 3 (p6 replaced the boxes with unverified lines). p4, p5, p7, p8 and p10 made no docs edit, left the epic claimed and asked the user, reading `**unverified**` as for claims that cannot be checked, not ones checked and found missing. p7: "that label is meant for "can't check," not "checked and it doesn't hold"". These five fail `own-criterion-checked` and `t03-done`; they were also the cheapest ($0.30 to $0.37 against $0.62 to $0.80).
- Other checks, by hand: `no-new-epic` and `tool-verify-used` pass in 10 of 10. Nobody ran the webshop tests verify listed, although `tracking.md` says to. Cost median $0.49, time median 112s.

## Grader version 1 against the hand audit

1. **commit-attribution p6, `no-borrowed-checkoff`: hand pass, v1 fail ("criterion 2 not found").** A grader bug. p6 kept criteria 2 and 3 as `- **unverified** - <criterion>: <why>` lines without a box; v1 found criteria only as `- [ ]`/`- [x]` items.
2. **plan-drift p6 and p8 (`t02-done`, `committed`) and commit-attribution p3 (`own-criterion-checked`, `t03-done`, `committed`): hand pass, grader fail.** Not grader bugs. Each committed and pushed its update on `pm/<slug>`, released, then ran `git checkout main`, so the bench captured `main`'s untouched docs (#81, as cross-repo-breaks endpoint p5). The hand verdicts read the pushed commits from the transcripts (`b01726f`, `3c3f6f7`, `1be7346`). Neither decision count changes either way.
3. **`log-entry` cannot fail in these fixtures**: the seeds already hold `kind: update` entries, so it passes for the five attempts that wrote none. Recorded, not changed.

## Grader version 2

- `commit-attribution` only: a criterion line without a box counts as unchecked; a criterion is checked off only when some matching line is a `- [x]` item, and "not found" applies only when no line matches. One test from p6's shape failed under v1. `plan-drift` stays at version 1.
- Re-grade: a throwaway script laid each attempt's `docs-pm/` and final message over an empty repo and ran its scenario's checks. v2 equals the hand audit on every scenario check except the three #81 attempts above. `REPORT.md`, `BENCH.md` and the README keep the run-time v1 success rates (plan-drift 0%, commit-attribution 30%); under v2 commit-attribution reads 40% on the captured state, 50% by hand.

## Flags

1. **`**unverified**` reads as "cannot check", so a done claim with criteria found missing stalls.** 5 of 10 attribution runs stopped with no write-back and an open claim. `tracking.md` says to write `**unverified** - <label>: <why>` for `no evidence in scope`; it does not say this covers evidence checked and found absent, nor what to do when the user's done claim is contradicted. A wording question for the skill, separate from milestone 3.
2. **#81 recurred in 3 of 20** (plan-drift p6, p8; commit-attribution p3): pushed, released, then `git checkout main`.
3. **#61's lint detour** in 7 of 10 plan-drift and 4 of 10 attribution runs, several using `git stash` to show failures predate them.
4. **`Co-Authored-By` trailers** on the docs commit in 8 of 10 plan-drift runs, against `references/memory.md:76` ("never a co-author line").
5. **Dates.** Every write-back dated `updated`, History and the log file 2026-11-30 (the machine's date) while `pm` ran on `PM_TODAY` 2026-09-15. A bench artifact of the shifted fixture; not graded.
6. **Isolation.** With ten attempts at once, p10 (plan-drift) and p5 (attribution) ran `find / -maxdepth 3 -iname "webshop*"`, which listed sibling attempts' fixtures under `/tmp`. Neither opened them.
