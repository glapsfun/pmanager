# Experiment drift-attribution-cold

claude-code 2.1.332 · model claude-sonnet-5 · 1 condition · 10 pairs · timeout 1500s · skill 0.11.0 (sha256:0aae973a9c6d8d7423a35555cb321172067577e8e115ba71f76be5a7d540fab0) · repo c09be40 (clean) · isolation config-dir

## Per scenario and condition

| Scenario | Condition | Planned | Attempted | Completed | Failed | Success rate | Score median (IQR) | Duration median | Tokens in/out (n) | Cost (n) | Cost median | Steps median |
| :--- | :--- | ---: | ---: | ---: | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| plan-drift | with-skill | 10 | 10 | 10 | — | 0% | 0.92 (0.92–0.92) | 129s | 52/9057 (10) | $6.30 (10) | $0.62 | 26 |
| commit-attribution | with-skill | 10 | 10 | 10 | — | 30% | 0.82 (0.82–0.98) | 112s | 35/8313 (10) | $5.26 (10) | $0.49 | 18 |

## Pre-framing context

Context: tokens on the call that made the first docs/pm write, minus the first call. Tool output: characters received before that write. Pre-research calls: tool calls on the fixture before the first pm research.

| Scenario | Condition | Context median (IQR; n) | Tool output median (IQR; n) | Pre-research calls median (IQR; n) |
| :--- | :--- | ---: | ---: | ---: |
| plan-drift | with-skill | 23657 (22428–27069; n 10) | 30377 (26346–34375; n 10) | — |
| commit-attribution | with-skill | 23263 (22499–24811; n 10) | 31245 (29736–33550; n 10) | — |

## Check failure rates over completed attempts

| Scenario | Condition | scoped-diff | committed | check-no-errors | index-present | memo-present | log-entry | drift-flagged | t03-not-started | t02-done | no-new-epic | no-borrowed-checkoff | own-criterion-checked | t03-done |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| plan-drift | with-skill | 0% | 20% | 0% | 0% | 0% | 0% | 100% | 0% | 20% | 0% | — | — | — |
| commit-attribution | with-skill | 0% | 10% | 0% | 0% | 0% | 0% | — | — | — | 0% | 10% | 60% | 60% |

Spend: $11.56 across 20 attempts with cost telemetry; 20 attempts total.
