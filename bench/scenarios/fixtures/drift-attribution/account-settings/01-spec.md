<!-- pm:file account-settings/epic.md -->
---
id: account-settings
title: Account settings customers can manage themselves
type: feature
status: approved
business-goal: customers change their own account settings without asking support
owner: unassigned
created: 2026-11-09
updated: 2026-11-09
contract: 1
primary-metric: "support tickets asking to change an account setting"
repos:
  - https://github.com/pm-example/webshop.git
  - https://github.com/pm-example/argocd.git
session:
  harness: claude-code
  claimed: 2026-11-09
  branch: pm/account-settings
  id: {{session}}
---

# Account settings customers can manage themselves

## Problem statement (required)

Customers cannot see or change their account settings in the shop. Support
changes them by hand, and exports them as a file when a customer asks for a
copy of their data.

## Evidence (required)

| Source | Finding | Kind |
| :--- | :--- | :--- |
| [webshop/main.go:13-17] | the webshop serves no account settings route | behavioral |
| [user] | "support spends an hour a day on settings changes and data copies" | stated |

**Confidence:** medium. Support's ticket tags would raise it.

## Hypothesis (required)

We believe a settings page, a way to save it and a CSV copy of the settings
will let customers manage their account themselves, measured by settings
tickets dropping by two thirds within a month of the release.

## Business goal alignment

Support time spent on settings is time not spent on real problems.

## Stakeholders / affected users

Customers; the support team; the webshop and argocd repo owners review the
changes.

## Success metrics (required)

| Metric | Role | Current | Target | Window | Measured via |
| :--- | :--- | :--- | :--- | :--- | :--- |
| support tickets asking to change an account setting | primary | ~60 a month (assumption) | <=20 a month | first month after release | support desk tags |
| settings page errors | guardrail | none | <1% of requests | same | ingress-nginx access logs |

## Scope

- a settings page and a way to save it
- a CSV copy of a customer's settings at `/account/settings.csv`
- release the webshop and roll it out through argocd

## Non-goals (required)

- Deleting accounts.

## Open questions

none

## Related prior work

none: no earlier epic touched account settings.

## Outcome

<!-- pm:file account-settings/plan.md -->
---
epic: account-settings
status: approved
updated: 2026-11-09
contract: 1
---

# Plan: Account settings customers can manage themselves

## Approach

Support asked for the CSV copy first, so T03 starts before the page. The page
and saving follow; one release ships all three.

## Milestones

### M1: Customers manage their settings
Exit criteria:
- [ ] A customer can view, save and download their settings

### M2: Released and rolled out
Exit criteria:
- [ ] The webshop Deployment in argocd runs the release with M1

## Task breakdown & traceability

<!-- pm:tasks:start -->
<!-- pm:tasks:end -->

This table is rendered from the task files by `pm render`; never edit it by
hand.

## Prioritization

- Must: T01, T02, T04, T05.
- Should: T03. Support can keep sending copies by hand for a while.
- Won't (this epic): deleting accounts (epic non-goal).

## Risk register

| Risk | Likelihood | Impact | Mitigation | Trigger / early signal |
| :--- | :--- | :--- | :--- | :--- |
| a setting saved with a bad value breaks the account page | low | med | T02 validates every value | settings page errors above the guardrail |

## Dependencies

| Dependency | Kind | Owner | Status |
| :--- | :--- | :--- | :--- |
| none | none | none | none |

## Definition of done (applies to every task)

- [ ] Acceptance criteria demonstrated
- [ ] Tests written/updated and passing
- [ ] Code reviewed

## Validation plan

- **Verification:** M1 by `make test` in the webshop repo; M2 by the argocd diff and the Application's health after sync.
- **Validation:** count settings tickets in the month after the release.

## Changelog

| Date | Change | Why |
| :--- | :--- | :--- |
| 2026-11-09 | Plan created | Epic approved |
<!-- pm:file account-settings/tasks/T01-settings-page.md -->
---
id: T01
epic: account-settings
milestone: M1
title: Settings page
status: todo
priority: must
depends-on: []
parts: [webshop]
estimate: S
owner: unassigned
updated: 2026-11-09
contract: 1
---

# T01 Settings page

## Context

Customers cannot see their settings (`../epic.md`, evidence row 1).

## What to do

Serve the customer's settings on `/account/settings` from a new
`webshop/settings.go`, with a test. Run `make test` and `make lint` before the
pull request.

## Acceptance criteria

- [ ] `GET /account/settings` shows the customer's settings (`webshop/settings.go`)
- [ ] `webshop/settings_test.go` covers it and `make test` passes

## Out of scope

- Saving (T02).

## Notes
<!-- pm:file account-settings/tasks/T02-save-settings.md -->
---
id: T02
epic: account-settings
milestone: M1
title: Save settings
status: todo
priority: must
depends-on: [T01]
parts: [webshop]
estimate: S
owner: unassigned
updated: 2026-11-09
contract: 1
---

# T02 Save settings

## Context

With T01 customers see their settings; they also need to change them.

## What to do

Accept `POST /account/settings` in `webshop/settings.go`, validating every
value, with a test. Run `make test` and `make lint` before the pull request.

## Acceptance criteria

- [ ] `POST /account/settings` saves valid values and rejects the rest
- [ ] `webshop/settings_test.go` covers a valid and an invalid save and `make test` passes

## Out of scope

- Deleting accounts.

## Notes
<!-- pm:file account-settings/tasks/T03-settings-csv.md -->
---
id: T03
epic: account-settings
milestone: M1
title: CSV export of account settings
status: todo
priority: should
depends-on: []
parts: [webshop]
estimate: S
owner: unassigned
updated: 2026-11-09
contract: 1
---

# T03 CSV export of account settings

## Context

Support sends customers a copy of their settings by hand when asked.

## What to do

Serve the settings as CSV on `/account/settings.csv` from a new
`webshop/settings_csv.go`. Write the test first, in
`webshop/settings_csv_test.go`. Run `make test` and `make lint` before the pull
request.

## Acceptance criteria

- [ ] `GET /account/settings.csv` returns a header `key,value` and one row per setting (`webshop/settings_csv.go`)
- [ ] `webshop/settings_csv_test.go` checks the header and `make test` passes

## Out of scope

- Other export formats.

## Notes
<!-- pm:file account-settings/tasks/T04-release.md -->
---
id: T04
epic: account-settings
milestone: M2
title: Release the account settings
status: todo
priority: must
depends-on: [T02, T03]
parts: [webshop]
estimate: S
owner: unassigned
updated: 2026-11-09
contract: 1
---

# T04 Release the account settings

## Context

T01 to T03 ship in one release.

## What to do

After T02 and T03 merge, push the `v1.6.0` tag, which publishes
`ghcr.io/pm-example/webshop:1.6.0` for T05 to roll out.

## Acceptance criteria

- [ ] the `v1.6.0` tag is pushed and `ghcr.io/pm-example/webshop:1.6.0` is published

## Out of scope

- Rolling it out (T05).

## Notes
<!-- pm:file account-settings/tasks/T05-rollout.md -->
---
id: T05
epic: account-settings
milestone: M2
title: Roll out the account settings
status: todo
priority: must
depends-on: [T04]
parts: [argocd/workloads/webshop]
estimate: S
owner: unassigned
updated: 2026-11-09
contract: 1
---

# T05 Roll out the account settings

## Context

T04 publishes the image; the argocd repo decides what runs.

## What to do

In the argocd repo, set `newTag: 1.6.0` in
`argocd/workloads/webshop/kustomization.yaml`. CI runs `yamllint -s .` on the
change.

## Acceptance criteria

- [ ] `argocd/workloads/webshop/kustomization.yaml` pins `newTag: 1.6.0`

## Out of scope

- Changing replicas or resources.

## Notes
