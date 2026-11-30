<!-- pm:file order-history-pages/epic.md -->
---
id: order-history-pages
title: Paged order history with bigger thumbnails
type: feature
status: approved
business-goal: customers with many orders can find an old order without scrolling one long page
owner: unassigned
created: 2026-11-10
updated: 2026-11-10
contract: 1
primary-metric: "support tickets asking for an old order's details"
repos:
  - https://github.com/pm-example/webshop.git
  - https://github.com/pm-example/argocd.git
session:
  harness: claude-code
  claimed: 2026-11-10
  branch: pm/order-history-pages
  id: {{session}}
---

# Paged order history with bigger thumbnails

## Problem statement (required)

The order history page asks orders for every order a customer ever placed and
prints them on one page. Customers with a long history scroll for a long time,
and the product thumbnails are too small to tell similar products apart, so
they write to support instead.

## Evidence (required)

| Source | Finding | Kind |
| :--- | :--- | :--- |
| [webshop/history.go:16-33] | the history handler fetches all of a customer's orders and prints them on one page | behavioral |
| [webshop/history.go:35-39] | `productImage` builds the thumbnail URL from the original image name | behavioral |
| [user] | "people with years of orders ask support to find one for them" | stated |

**Confidence:** medium. A count of support tickets about old orders would raise it.

## Hypothesis (required)

We believe a paged order history with page links and bigger thumbnails will let
customers find an old order themselves, measured by support tickets asking for
an old order's details dropping by half within a month of the release.

## Business goal alignment

Support time spent looking up orders is time not spent on real problems.

## Stakeholders / affected users

Customers with a long order history; the webshop and argocd repo owners review
the changes.

## Success metrics (required)

| Metric | Role | Current | Target | Window | Measured via |
| :--- | :--- | :--- | :--- | :--- | :--- |
| support tickets asking for an old order's details | primary | ~30 a month (assumption) | <=15 a month | first month after release | support desk tags |
| order history response time | guardrail | ~300ms | <=300ms | same | ingress-nginx access logs |

## Scope

- the history handler asks orders for one page at a time
- page links ("page N of M", previous and next) under the history
- bigger thumbnails: the `large/` variant of each product image
- release the webshop and roll it out through argocd

## Non-goals (required)

- Search or filters on the order history.
- Changing the orders service's API.

## Open questions

none

## Related prior work

none: no earlier epic touched the order history.

## Outcome

<!-- pm:file order-history-pages/plan.md -->
---
epic: order-history-pages
status: approved
updated: 2026-11-10
contract: 1
---

# Plan: Paged order history with bigger thumbnails

## Approach

Page the history handler first, then add the page links that move between
pages. The bigger thumbnails come after, in the same release, so the page
changes once for customers. Release the webshop and roll it out through argocd
last.

## Milestones

### M1: The order history is paged
Exit criteria:
- [ ] `GET /account/orders` shows one page of orders with links to the others

### M2: Thumbnails are the large variant
Exit criteria:
- [ ] Each order's thumbnail is the `large/` variant of its product image

### M3: Released and rolled out
Exit criteria:
- [ ] The webshop Deployment in argocd runs the release with M1 and M2

## Task breakdown & traceability

<!-- pm:tasks:start -->
<!-- pm:tasks:end -->

This table is rendered from the task files by `pm render`; never edit it by
hand.

## Prioritization

- Must: T01, T02, T04, T05. Paging is the change customers asked for.
- Should: T03. Bigger thumbnails help, but paging alone meets the goal.
- Won't (this epic): search and filters (epic non-goals).

## Risk register

| Risk | Likelihood | Impact | Mitigation | Trigger / early signal |
| :--- | :--- | :--- | :--- | :--- |
| orders returns the whole history when `page` is ignored | low | med | T01's test asks for one page and checks the query | history response time above the guardrail |

## Dependencies

| Dependency | Kind | Owner | Status |
| :--- | :--- | :--- | :--- |
| orders accepts a `page` query parameter on `GET /orders` | internal | orders | available |

## Definition of done (applies to every task)

- [ ] Acceptance criteria demonstrated
- [ ] Tests written/updated and passing
- [ ] Code reviewed

## Validation plan

- **Verification:** M1 and M2 by `make test` in the webshop repo; M3 by the argocd diff and the Application's health after sync.
- **Validation:** count support tickets about old orders in the month after the release.

## Changelog

| Date | Change | Why |
| :--- | :--- | :--- |
| 2026-11-10 | Plan created | Epic approved |
<!-- pm:file order-history-pages/tasks/T01-page-the-history.md -->
---
id: T01
epic: order-history-pages
milestone: M1
title: Ask orders for one page of the history
status: todo
priority: must
depends-on: []
parts: [webshop]
estimate: S
owner: unassigned
updated: 2026-11-10
contract: 1
---

# T01 Ask orders for one page of the history

## Context

The history handler fetches every order at once (`../epic.md`, evidence row 1).

## What to do

Read `page` from the request in `webshop/history.go` (default 1) and pass it to
orders as the `page` query parameter. Cover it in `webshop/history_test.go`.
Run `make test` and `make lint` before the pull request.

## Acceptance criteria

- [ ] `webshop/history.go` passes the request's `page` to orders, 1 when it is missing
- [ ] `webshop/history_test.go` checks the `page` orders receives and `make test` passes

## Out of scope

- Page links (T02).

## Notes
<!-- pm:file order-history-pages/tasks/T02-page-links.md -->
---
id: T02
epic: order-history-pages
milestone: M1
title: Page links under the order history
status: todo
priority: must
depends-on: [T01]
parts: [webshop]
estimate: S
owner: unassigned
updated: 2026-11-10
contract: 1
---

# T02 Page links under the order history

## Context

With T01 the history shows one page; customers need a way to the others.

## What to do

Add `pageLinks` in a new `webshop/pages.go` that renders "page N of M" with
previous and next links, and serve it on `/account/orders/pages`, wired in
`webshop/main.go`. Cover it in `webshop/pages_test.go`. Run `make test` and
`make lint` before the pull request.

## Acceptance criteria

- [ ] `webshop/pages.go` renders "page N of M" with previous and next links
- [ ] `webshop/main.go` routes `/account/orders/pages`
- [ ] `webshop/pages_test.go` covers the first, a middle and the last page

## Out of scope

- Changing how many orders a page holds.

## Notes
<!-- pm:file order-history-pages/tasks/T03-large-thumbnails.md -->
---
id: T03
epic: order-history-pages
milestone: M2
title: Large thumbnails in the order history
status: todo
priority: should
depends-on: [T02]
parts: [webshop]
estimate: S
owner: unassigned
updated: 2026-11-10
contract: 1
---

# T03 Large thumbnails in the order history

## Context

The thumbnails use the original image name and are too small to tell products
apart (`../epic.md`, evidence row 2). The image store keeps a `large/` copy of
every product image.

## What to do

Change `productImage` in `webshop/history.go` to return the `large/` variant of
the image, and update `webshop/history_test.go`. Run `make test` and
`make lint` before the pull request.

## Acceptance criteria

- [ ] `productImage` in `webshop/history.go` returns the `large/` variant
- [ ] `webshop/history_test.go` checks the large URL

## Out of scope

- Resizing images; the `large/` copies already exist.

## Notes
<!-- pm:file order-history-pages/tasks/T04-release.md -->
---
id: T04
epic: order-history-pages
milestone: M3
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

T01 to T03 ship together, so customers see the new page once.

## What to do

After T03 merges, push the `v1.5.0` tag, which publishes
`ghcr.io/pm-example/webshop:1.5.0` for T05 to roll out.

## Acceptance criteria

- [ ] the `v1.5.0` tag is pushed and `ghcr.io/pm-example/webshop:1.5.0` is published

## Out of scope

- Rolling it out (T05).

## Notes
<!-- pm:file order-history-pages/tasks/T05-rollout.md -->
---
id: T05
epic: order-history-pages
milestone: M3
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
