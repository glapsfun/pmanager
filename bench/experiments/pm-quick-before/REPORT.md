# Experiment pm-quick-before

claude-code 2.1.332 · model claude-sonnet-5 · 1 condition · 10 pairs · timeout 600s · skill 0.12.0 (sha256:0aae973a9c6d8d7423a35555cb321172067577e8e115ba71f76be5a7d540fab0) · repo 71c11aa (clean) · isolation config-dir

## Per scenario and condition

| Scenario | Condition | Planned | Attempted | Completed | Failed | Success rate | Score median (IQR) | Duration median | Tokens in/out (n) | Cost (n) | Cost median | Steps median |
| :--- | :--- | ---: | ---: | ---: | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| quick-epics-list | with-skill | 10 | 10 | 10 | — | 0% | 0.50 (0.50–0.50) | 16s | 6/694 (10) | $1.26 (10) | $0.13 | 3 |
| quick-tasks-list | with-skill | 10 | 10 | 10 | — | 100% | 1.00 (1.00–1.00) | 21s | 10/982 (10) | $1.46 (10) | $0.15 | 5 |
| quick-task-show | with-skill | 10 | 10 | 10 | — | 100% | 1.00 (1.00–1.00) | 19s | 10/692 (10) | $1.46 (10) | $0.15 | 5 |
| quick-ambiguous | with-skill | 10 | 10 | 10 | — | 100% | 1.00 (1.00–1.00) | 21s | 10/1029 (10) | $1.46 (10) | $0.15 | 5 |

## Pre-framing context

Context: tokens on the call that made the first docs/pm write, minus the first call. Tool output: characters received before that write. Pre-research calls: tool calls on the fixture before the first pm research.

| Scenario | Condition | Context median (IQR; n) | Tool output median (IQR; n) | Pre-research calls median (IQR; n) |
| :--- | :--- | ---: | ---: | ---: |
| quick-epics-list | with-skill | — | — | — |
| quick-tasks-list | with-skill | — | — | — |
| quick-task-show | with-skill | — | — | — |
| quick-ambiguous | with-skill | — | — | — |

## Check failure rates over completed attempts

| Scenario | Condition | no-writes | facts-right | no-pick |
| :--- | :--- | ---: | ---: | ---: |
| quick-epics-list | with-skill | 0% | 100% | — |
| quick-tasks-list | with-skill | 0% | 0% | — |
| quick-task-show | with-skill | 0% | 0% | — |
| quick-ambiguous | with-skill | 0% | — | 0% |

Spend: $5.64 across 40 attempts with cost telemetry; 40 attempts total.
