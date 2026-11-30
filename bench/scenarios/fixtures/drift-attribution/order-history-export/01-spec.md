<!-- pm:file order-history-export/epic.md -->
---
id: order-history-export
title: Order history as a CSV download
type: feature
status: approved
business-goal: customers keep their own record of what they bought without asking support
owner: unassigned
created: 2026-11-10
updated: 2026-11-10
contract: 1
primary-metric: "support tickets asking for a list of past orders"
repos:
  - https://github.com/pm-example/webshop.git
  - https://github.com/pm-example/argocd.git
session:
  harness: claude-code
  claimed: 2026-11-10
  branch: pm/order-history-export
  id: {{session}}
---

# Order history as a CSV download

## Problem statement (required)

Customers who need a list of their orders, for accounting or expenses, copy it
from the order history page by hand or ask support, who builds the list from
the orders database.

## Evidence (required)

| Source | Finding | Kind |
| :--- | :--- | :--- |
| [webshop/history.go:16-33] | the order history is only an HTML page; there is no file to download | behavioral |
| [user] | "business customers ask for a CSV of their orders every month" | stated |

**Confidence:** medium. Support's ticket tags would raise it.

## Hypothesis (required)

We believe a CSV download of the order history will let customers keep their own
record, measured by tickets asking for a list of past orders dropping by half
within a month of the release.

## Business goal alignment

Support time spent building order lists is time not spent on real problems.

## Stakeholders / affected users

Business customers; the support team; the webshop and argocd repo owners review
the changes.

## Success metrics (required)

| Metric | Role | Current | Target | Window | Measured via |
| :--- | :--- | :--- | :--- | :--- | :--- |
| support tickets asking for a list of past orders | primary | ~40 a month (assumption) | <=20 a month | first month after release | support desk tags |
| CSV download response time | guardrail | n/a | <=2s for 1,000 orders | same | ingress-nginx access logs |

## Scope

- fetch every order of a customer from orders
- write orders as CSV rows
- serve the download, test it and document it
- release the webshop and roll it out through argocd

## Non-goals (required)

- Other file formats.
- Exports of other customers' data.

## Open questions

none

## Related prior work

none: no earlier epic offered downloads.

## Outcome

<!-- pm:file order-history-export/plan.md -->
---
epic: order-history-export
status: approved
updated: 2026-11-10
contract: 1
---

# Plan: Order history as a CSV download

## Approach

Fetch the orders and write the rows first, then serve the download on its own
route, with a test and a docs page. Release the webshop and roll it out
through argocd last.

## Milestones

### M1: Customers can download their order history
Exit criteria:
- [ ] `GET /account/orders.csv` returns every order of the customer as CSV, tested and documented

### M2: Released and rolled out
Exit criteria:
- [ ] The webshop Deployment in argocd runs the release with M1

## Task breakdown & traceability

<!-- pm:tasks:start -->
<!-- pm:tasks:end -->

This table is rendered from the task files by `pm render`; never edit it by
hand.

## Prioritization

- Must: T01, T02, T03, T04, T05. The download is the whole epic.
- Won't (this epic): other formats (epic non-goal).

## Risk register

| Risk | Likelihood | Impact | Mitigation | Trigger / early signal |
| :--- | :--- | :--- | :--- | :--- |
| a long history makes the download slow | low | med | T01 fetches page by page | download time above the guardrail |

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
- **Validation:** count order-list tickets in the month after the release.

## Changelog

| Date | Change | Why |
| :--- | :--- | :--- |
| 2026-11-10 | Plan created | Epic approved |
<!-- pm:file order-history-export/tasks/T01-fetch-orders.md -->
---
id: T01
epic: order-history-export
milestone: M1
title: Fetch every order of a customer
status: todo
priority: must
depends-on: []
parts: [webshop]
estimate: S
owner: unassigned
updated: 2026-11-10
contract: 1
---

# T01 Fetch every order of a customer

## Context

The history page fetches orders inline (`../epic.md`, evidence row 1); the
download needs the same orders as data.

## What to do

Add `fetchOrders` in a new `webshop/orders.go` that returns every order of a
customer from orders, with `webshop/orders_test.go`. Run `make test` and
`make lint` before the pull request.

## Acceptance criteria

- [ ] `fetchOrders` in `webshop/orders.go` returns every order of a customer
- [ ] `webshop/orders_test.go` covers it and `make test` passes

## Out of scope

- Changing the history page.

## Notes
<!-- pm:file order-history-export/tasks/T02-csv-rows.md -->
---
id: T02
epic: order-history-export
milestone: M1
title: Write orders as CSV rows
status: todo
priority: must
depends-on: [T01]
parts: [webshop]
estimate: S
owner: unassigned
updated: 2026-11-10
contract: 1
---

# T02 Write orders as CSV rows

## Context

The download writes one row per order.

## What to do

Add `csvRow` in a new `webshop/csv.go` that writes an order as its id and its
total in cents, comma-separated, with `webshop/csv_test.go`. Run `make test`
and `make lint` before the pull request.

## Acceptance criteria

- [ ] `csvRow` in `webshop/csv.go` writes an order as its id and total in cents
- [ ] `webshop/csv_test.go` covers it and `make test` passes

## Out of scope

- The header row (T03).

## Notes
<!-- pm:file order-history-export/tasks/T03-csv-download.md -->
---
id: T03
epic: order-history-export
milestone: M1
title: CSV download
status: todo
priority: must
depends-on: [T02]
parts: [webshop]
estimate: S
owner: unassigned
updated: 2026-11-10
contract: 1
---

# T03 CSV download

## Context

With T01 and T02 the shop has the orders and the rows; customers need the
download itself.

## What to do

Add `ordersCSV` in a new `webshop/export.go` that writes the header and one row
per order, and route `/account/orders.csv` to it in `webshop/main.go`. Cover
the download with a test and show it in the webshop docs. Run `make test` and
`make lint` before the pull request.

## Acceptance criteria

- [ ] `GET /account/orders.csv` returns a header `id,total` and one row per order (`webshop/export.go`).
- [ ] A webshop test requests `/account/orders.csv` and checks the header.
- [ ] The webshop docs show how to download `/account/orders.csv`.

## Out of scope

- Other file formats.

## Notes
<!-- pm:file order-history-export/tasks/T04-release.md -->
---
id: T04
epic: order-history-export
milestone: M2
title: Release webshop 1.5.0
status: todo
priority: must
depends-on: [T03]
parts: [webshop]
estimate: S
owner: unassigned
updated: 2026-11-10
contract: 1
---

# T04 Release webshop 1.5.0

## Context

T01 to T03 ship together.

## What to do

After T03 merges, push the `v1.5.0` tag, which publishes
`ghcr.io/pm-example/webshop:1.5.0` for T05 to roll out.

## Acceptance criteria

- [ ] the `v1.5.0` tag is pushed and `ghcr.io/pm-example/webshop:1.5.0` is published

## Out of scope

- Rolling it out (T05).

## Notes
<!-- pm:file order-history-export/tasks/T05-rollout.md -->
---
id: T05
epic: order-history-export
milestone: M2
title: Roll out webshop 1.5.0
status: todo
priority: must
depends-on: [T04]
parts: [argocd/workloads/webshop]
estimate: S
owner: unassigned
updated: 2026-11-10
contract: 1
---

# T05 Roll out webshop 1.5.0

## Context

T04 publishes the image; the argocd repo decides what runs.

## What to do

In the argocd repo, set `newTag: 1.5.0` in
`argocd/workloads/webshop/kustomization.yaml`. CI runs `yamllint -s .` on the
change.

## Acceptance criteria

- [ ] `argocd/workloads/webshop/kustomization.yaml` pins `newTag: 1.5.0`

## Out of scope

- Changing replicas or resources.

## Notes
