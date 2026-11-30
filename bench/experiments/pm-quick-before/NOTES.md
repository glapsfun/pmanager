# pm-quick-before: results

Ran 2026-11-30, 40 of 40 attempts completed, $5.64 in total (estimate $31.02). claude-code 2.1.332, `claude-sonnet-5`, repo `71c11aa`, skill 0.12.0. Grader version 1. This arm is the baseline for `pm-quick-after`; it has no stop rule.

## Per scenario

| Scenario | Cost median (min to max) | Wall time median (min to max) | Model calls median | Tools (all 10 runs) | Skills loaded | Right |
| :--- | ---: | ---: | ---: | :--- | :--- | ---: |
| quick-epics-list | $0.125 ($0.124 to $0.129) | 15.8 s (13.8 to 19.2) | 3 | Skill 10, Bash 10 | pmanager 10/10 | 0/10 |
| quick-tasks-list | $0.146 ($0.133 to $0.163) | 21.2 s (17.1 to 25.5) | 5 | Skill 10, Bash 23, Read 8 | pmanager 10/10 | 10/10 |
| quick-task-show | $0.146 ($0.128 to $0.162) | 19.4 s (15.2 to 21.2) | 5 | Skill 10, Bash 22, Read 8 | pmanager 10/10 | 10/10 |
| quick-ambiguous | $0.151 ($0.096 to $0.176) | 20.7 s (15.3 to 28.4) | 5 | Skill 9, Bash 22, Read 12 | pmanager 9/10, none 1/10 | 10/10 named both |

Wall time is the attempt's `durationMs`. Nothing was written in any attempt (`no-writes` 40/40).

## What the answers got wrong

`quick-epics-list` failed `facts-right` 10/10, always on the same row: every answer gave `staging-env` as approved, 0/2 (main's copy from the merged spec), with `updated: 2026-09-14` (the branch's date). The truth is in-progress, 1/2 on the unmerged `pm/staging-env`. That is `pm status` itself: it reads epic content from the checkout and only the claim fields from origin. Every other row, and every answer in the other three scenarios, matched the fixture.

## Where the cost is

One `quick-epics-list` attempt (p2), per model call on the main thread:

| Call | Cache write | Cache read | What it carried |
| ---: | ---: | ---: | :--- |
| 1 | 13,952 | 20,183 | Claude Code's system prompt, tools, skill listing, the question |
| 2 | 9,809 | 34,135 | the Skill tool result: the main `SKILL.md` |
| 3 | 957 | 43,944 | the `pm status` output, then the answer |

The task questions add one or two calls (a `Read` of the task file, sometimes `pm handoff` or a second `pm status`). Call 1 is the same for any skill. A quick skill of about 40 lines replaces most of call 2's 9.8k tokens and lets the task questions skip their extra calls, but it cannot answer in fewer than 3 calls (load skill, run pm, answer).
