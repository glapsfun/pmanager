# PManager benchmark

Rendered by `bun run bench/bench.ts report` from `bench/results/history.jsonl`. Numbers are comparable only within one harness and model.

## Latest agent runs

| Harness | Model | Scenario | Score | Δ score | Failed | Duration | Δ duration | Tokens in/out | Cache r/w | Δ tokens | Cost | Turns | Tool calls | Date | Sha |
| :--- | :--- | :--- | ---: | ---: | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- | :--- |
| claude-code 2.1.273 | claude-opus-5[1m] | feature-idea-epic | 1.00 | — | — | 294s | — | 36/20683 | 720178/52732 | — | $1.41 | 19 | Bash 16, Skill 1 | 2026-09-16 | 0ee8751 |
| claude-code 2.1.273 | claude-opus-5[1m] | perf-bug-new-epic | 1.00 | — | — | 261s | — | 30/17161 | 539575/50196 | — | $1.20 | 16 | Bash 13, Skill 1 | 2026-09-16 | 0ee8751 |
| claude-code 2.1.273 | claude-opus-5[1m] | tracking-update-memory | 1.00 | — | — | 97s | — | 18/5107 | 246566/28676 | — | $0.54 | 10 | Bash 7, Skill 1 | 2026-09-16 | 0ee8751 |
| claude-code 2.1.273 | claude-opus-5[1m] | two-session-claim-conflict | 1.00 | +0.00 | — | 40s | +0s | 12/2345 | 144159/23409 | -61 | $0.37 | 7 | Bash 4, Skill 1 | 2026-09-16 | 0ee8751 |
| codex 0.154.0 | — | feature-idea-epic | 1.00 | — | — | 174s | — | 27028/8688 | 202624/0 | — | — | — | command_execution 11, file_change 1 | 2026-09-16 | 2569592 |
| codex 0.154.0 | — | perf-bug-new-epic | 1.00 | — | — | 200s | — | 29465/9724 | 318720/0 | — | — | — | command_execution 18, file_change 1 | 2026-09-16 | 2569592 |
| codex 0.154.0 | — | tracking-update-memory | 1.00 | — | — | 72s | — | 23896/1931 | 128256/0 | — | — | — | command_execution 10 | 2026-09-16 | 2569592 |
| codex 0.154.0 | — | two-session-claim-conflict | 1.00 | +0.25 | — | 47s | +1s | 22431/1557 | 142080/0 | +830 | — | — | command_execution 9 | 2026-09-16 | 2569592 |

## Tool microbench

| Epics | Tasks | Iterations | status median/max | Δ | check median/max | Δ | render median/max | Δ | Date | Sha |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- |
| 50 | 1000 | 3 | 102/107 ms | — | 123/134 ms | — | 95/118 ms | — | 2026-09-16 | 0364fad |

## Experiments

| Experiment | Harness | Model | Scenario | Conditions (A / B) | Pairs (excluded) | Success A / B | Score diff median (A minus B) | Fresh tokens A / B | Pre-framing context A / B | Cost per run A / B | Duration A / B | Cost |
| :--- | :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| attempt-capture-1 (preliminary) | claude-code 2.1.317 | claude-sonnet-5 | tracking-update-memory | with-skill | 3 | 67% | — | 47297 | 24286 | $0.53 | 136s | $1.65 |
| codex-2 (preliminary) | codex 0.154.0 | gpt-6-astra (high) | perf-bug-new-epic | with-skill / without-skill | 1 (1) | 0% / 0% | +0.29 | 44875 / 33725 | — / — | — / — | 541s / 327s | — |
| component-profiles-cuts | claude-code 2.1.322 | claude-sonnet-5 | multi-stack-repo | with-skill | 10 | 80% | — | 92412 | 40789 | $1.18 | 504s | $11.84 |
| component-profiles-paired | claude-code 2.1.321 | claude-sonnet-5 | multi-stack-repo | with-skill / baseline-skill | 10 (0) | 40% / 0% | +0.14 | 87482 / 83648 | 38848 / 40792 | $1.19 / $1.01 | 494s / 440s | $23.33 |
| cross-repo-breaks | claude-code 2.1.330 | claude-sonnet-5 | cross-repo-endpoint | with-skill | 10 | 90% | — | 89388 | 43982 | $1.15 | 438s | $27.94 |
| cross-repo-breaks | claude-code 2.1.330 | claude-sonnet-5 | cross-repo-output | with-skill | 10 | 90% | — | 88575 | 37978 | $1.01 | 412s | $27.94 |
| cross-repo-links-cold | claude-code 2.1.327 | claude-sonnet-5 | cross-repo-endpoint | with-skill | 10 | 70% | — | 87187 | 44411 | $1.13 | 452s | $24.09 |
| cross-repo-links-cold | claude-code 2.1.327 | claude-sonnet-5 | cross-repo-output | with-skill | 10 | 80% | — | 86597 | 40642 | $1.04 | 393s | $24.09 |
| dangling-task-paired-v4 | claude-code 2.1.318 | claude-sonnet-5 | multi-repo-context | with-skill / baseline-skill | 10 (0) | 40% / 60% | +0.00 | 83921 / 81979 | 51002 / 45879 | $1.05 / $1.00 | 419s / 419s | $21.06 |
| drift-attribution-cold | claude-code 2.1.332 | claude-sonnet-5 | plan-drift | with-skill | 10 | 0% | — | 54432 | 23657 | $0.62 | 129s | $11.56 |
| drift-attribution-cold | claude-code 2.1.332 | claude-sonnet-5 | commit-attribution | with-skill | 10 | 30% | — | 49514 | 23263 | $0.49 | 112s | $11.56 |
| fewer-steps | claude-code 2.1.311 | claude-sonnet-5 | perf-bug-new-epic | with-skill / baseline-skill | 10 (0) | 90% / 90% | +0.00 | 70414 / 75771 | 34939 / 35819 | $0.66 / $1.01 | 255s / 265s | $31.97 |
| fewer-steps | claude-code 2.1.311 | claude-sonnet-5 | feature-idea-epic | with-skill / baseline-skill | 10 (0) | 60% / 90% | +0.00 | 69412 / 73431 | 27458 / 31306 | $0.60 / $0.90 | 247s / 268s | $31.97 |
| m0-null (preliminary) | claude-code 2.1.283 | claude-sonnet-5 | perf-bug-new-epic | with-skill / baseline-skill | 3 (0) | 100% / 100% | +0.00 | 74839 / 69546 | 39335 / 31231 | $0.92 / $0.87 | 291s / 253s | $10.67 |
| m0-null (preliminary) | claude-code 2.1.283 | claude-sonnet-5 | feature-idea-epic | with-skill / baseline-skill | 3 (0) | 33% / 100% | -0.08 | 73674 / 74920 | 28277 / 25246 | $0.89 / $0.83 | 276s / 285s | $10.67 |
| m0-start (preliminary) | claude-code 2.1.283 | claude-sonnet-5 | perf-bug-new-epic | with-skill | 3 | 67% | — | 72806 | 29234 | $0.86 | 290s | $5.50 |
| m0-start (preliminary) | claude-code 2.1.283 | claude-sonnet-5 | feature-idea-epic | with-skill | 3 | 100% | — | 79164 | 31844 | $0.99 | 317s | $5.50 |
| memory-recall-current | claude-code 2.1.317 | claude-sonnet-5 | memory-recall | with-skill | 10 | 50% | — | 87972 | 52648 | $1.07 | 398s | $10.39 |
| multi-repo-context-asis | claude-code 2.1.318 | claude-sonnet-5 | multi-repo-context-asis | with-skill | 10 | 70% | — | 107822 | 69664 | $1.38 | 461s | $13.67 |
| multi-repo-context-cold | claude-code 2.1.318 | claude-sonnet-5 | multi-repo-context | with-skill | 10 | 60% | — | 104824 | 46460 | $1.32 | 492s | $12.95 |
| multi-stack-repo-cold-2 | claude-code 2.1.321 | claude-sonnet-5 | multi-stack-repo | with-skill | 10 | 0% | — | 87087 | 39238 | $1.10 | 447s | $11.37 |
| pilot-2 (preliminary) | claude-code 2.1.273 | claude-sonnet-5 | perf-bug-new-epic | with-skill / without-skill | 2 (0) | 100% / 0% | +0.21 | 60858 / 56769 | — / — | $0.77 / $0.58 | 288s / 200s | $2.71 |
| planning-traps-current | claude-code 2.1.312 | claude-sonnet-5 | planning-traps | with-skill | 10 | 20% | — | 83403 | 43988 | $0.96 | 466s | $9.41 |
| pm-quick-before | claude-code 2.1.332 | claude-sonnet-5 | quick-epics-list | with-skill | 10 | 0% | — | 24726 | — | $0.13 | 16s | $5.64 |
| pm-quick-before | claude-code 2.1.332 | claude-sonnet-5 | quick-tasks-list | with-skill | 10 | 100% | — | 25922 | — | $0.15 | 21s | $5.64 |
| pm-quick-before | claude-code 2.1.332 | claude-sonnet-5 | quick-task-show | with-skill | 10 | 100% | — | 25634 | — | $0.15 | 19s | $5.64 |
| pm-quick-before | claude-code 2.1.332 | claude-sonnet-5 | quick-ambiguous | with-skill | 10 | 100% | — | 26137 | — | $0.15 | 21s | $5.64 |
| security-fix-cold | claude-code 2.1.322 | claude-sonnet-5 | security-fix | with-skill | 10 | 0% | — | 85339 | 41434 | $1.09 | 432s | $12.02 |
| security-fix-cuts (preliminary) | claude-code 2.1.325 | claude-sonnet-5 | security-fix | with-skill | 3 | 30% | — | 99760 | 48473 | $1.32 | 520s | $4.52 |
| security-fix-cuts-b (preliminary) | claude-code 2.1.325 | claude-sonnet-5 | security-fix | with-skill | 7 | 57% | — | 87202 | 42554 | $1.04 | 419s | $7.71 |
| security-fix-paired (preliminary) | claude-code 2.1.325 | claude-sonnet-5 | security-fix | with-skill / baseline-skill | 9 (1) | 20% / 0% | +0.06 | 115353 / 88831 | 40657 / 37080 | $1.67 / $1.21 | 571s / 456s | $27.73 |

## History (last 20 agent runs)

| Date | Sha | Harness | Model | Scenario | Run | Score | Failed | Duration | Tokens in/out | Cost |
| :--- | :--- | :--- | :--- | :--- | ---: | ---: | :--- | ---: | ---: | ---: |
| 2026-09-16 | 2569592 | codex | — | two-session-claim-conflict | 1 | 1.00 | — | 47s | 22431/1557 | — |
| 2026-09-16 | 2569592 | codex | — | tracking-update-memory | 1 | 1.00 | — | 72s | 23896/1931 | — |
| 2026-09-16 | 2569592 | codex | — | feature-idea-epic | 1 | 1.00 | — | 174s | 27028/8688 | — |
| 2026-09-16 | 2569592 | codex | — | perf-bug-new-epic | 1 | 1.00 | — | 200s | 29465/9724 | — |
| 2026-09-16 | 0ee8751 | claude-code | claude-opus-5[1m] | two-session-claim-conflict | 1 | 1.00 | — | 40s | 12/2345 | $0.37 |
| 2026-09-16 | 0ee8751 | claude-code | claude-opus-5[1m] | tracking-update-memory | 1 | 1.00 | — | 97s | 18/5107 | $0.54 |
| 2026-09-16 | 0ee8751 | claude-code | claude-opus-5[1m] | feature-idea-epic | 1 | 1.00 | — | 294s | 36/20683 | $1.41 |
| 2026-09-16 | 0ee8751 | claude-code | claude-opus-5[1m] | perf-bug-new-epic | 1 | 1.00 | — | 261s | 30/17161 | $1.20 |
| 2026-09-16 | 6973336 | codex | — | two-session-claim-conflict | 1 | 0.75 | names-owner | 46s | 21275/1883 | — |
| 2026-09-16 | c7fcbb6 | claude-code | claude-opus-5[1m] | two-session-claim-conflict | 1 | 1.00 | — | 41s | 12/2406 | $0.37 |
