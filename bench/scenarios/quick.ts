import { mkdir, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { pmProcess } from "../../ci/e2e/pm";
import { gitDateEnv, sh } from "../../ci/e2e/workspace";
import { writeTree } from "../../plugins/pmanager/skills/pmanager/tests/helpers";
import { type FixtureInfo, headSha, lsRemoteRefs } from "../fixture";
import { type QuickScenarioName, quickChecks } from "../graders/quick";
import { PM_TODAY } from "../skill-paths";
import type { Scenario } from "./types";

interface TaskSpec {
  file: string;
  title: string;
  milestone: string;
  status: string;
  priority: string;
  dependsOn: string[];
  updated: string;
  notes?: string;
}

interface EpicSpec {
  slug: string;
  title: string;
  type: string;
  status: string;
  created: string;
  updated: string;
  /** milestone id to name */
  milestones: Record<string, string>;
  tasks: TaskSpec[];
  wont?: string;
}

function epicDoc(e: EpicSpec): string {
  return `---
id: ${e.slug}
title: ${e.title}
type: ${e.type}
status: ${e.status}
owner: unassigned
created: ${e.created}
updated: ${e.updated}
contract: 1
repos:
  - git@github.com:example/webshop.git
primary-metric: share of releases that follow this epic's change
---

# ${e.title}

## Problem statement (required)

${e.title} is needed by the web team [user].

## Evidence (required)

| Source | Finding | Kind |
| :--- | :--- | :--- |
| [user] | the team asked for it | stated |

## Hypothesis (required)

We believe this change will cut manual release work, measured by releases needing no manual step reaching 90% within 4 weeks of ship.

## Success metrics (required)

| Metric | Role | Current | Target | Window | Measured via |
| :--- | :--- | :--- | :--- | :--- | :--- |
| releases with no manual step | primary | 50% | 90% | 4 weeks | release log |

## Non-goals (required)

- A new deployment platform.
${e.status === "done" ? "\n## Outcome\n\nReleases with no manual step reached 92% in the window.\n" : ""}`;
}

function planDoc(e: EpicSpec): string {
  const ids = Object.keys(e.milestones);
  const milestones = ids
    .map(
      (m) =>
        `### ${m}: ${e.milestones[m]}\nExit criteria:\n- [${e.status === "done" ? "x" : " "}] ${e.milestones[m]} in 1 release`,
    )
    .join("\n\n");
  const by = (p: string) =>
    e.tasks
      .filter((t) => t.priority === p && t.status !== "descoped")
      .map((t) => t.file.slice(0, 3))
      .join(", ") || "none";
  return `---
epic: ${e.slug}
status: ${e.status}
updated: ${e.updated}
contract: 1
---

# Plan: ${e.title}

## Approach

Ship the smallest working change first, then harden it.

## Milestones

${milestones}

## Task breakdown & traceability

<!-- pm:tasks:start -->
<!-- pm:tasks:end -->

## Prioritization

- Must: ${by("must")}
- Should: ${by("should")}
- Could: ${by("could")}
- Won't (this epic): ${e.wont ?? "a new deployment platform"}

## Risk register

| Risk | Likelihood | Impact | Mitigation | Trigger / early signal |
| :--- | :--- | :--- | :--- | :--- |
| the change breaks a release | low | med | roll back | a failed sync |

## Changelog

| Date | Change | Why |
| :--- | :--- | :--- |
| ${e.created} | Plan created | none |
`;
}

function taskDoc(e: EpicSpec, t: TaskSpec): string {
  const id = t.file.slice(0, 3);
  const box = t.status === "done" ? "x" : " ";
  return `---
id: ${id}
epic: ${e.slug}
milestone: ${t.milestone}
title: ${t.title}
status: ${t.status}
priority: ${t.priority}
depends-on: [${t.dependsOn.join(", ")}]
estimate: S
owner: unassigned
updated: ${t.updated}
contract: 1
---

# ${id}: ${t.title}

## Context

Part of ${e.slug} (../epic.md).

## What to do

${t.title}.

## Acceptance criteria

- [${box}] ${t.title} works in 1 release

## Out of scope

- Anything outside ${e.slug}.

## Notes
${t.notes ? `\n${t.notes}\n` : ""}`;
}

function epicFiles(e: EpicSpec): Record<string, string> {
  const base = `docs/pm/${e.slug}`;
  const files: Record<string, string> = {
    [`${base}/epic.md`]: epicDoc(e),
    [`${base}/plan.md`]: planDoc(e),
  };
  for (const t of e.tasks) files[`${base}/tasks/${t.file}`] = taskDoc(e, t);
  return files;
}

const ARGOCD_DEPLOY: EpicSpec = {
  slug: "argocd-deploy",
  title: "Deploy the webshop with Argo CD",
  type: "feature",
  status: "in-progress",
  created: "2026-09-01",
  updated: "2026-09-12",
  milestones: { M1: "Application synced", M2: "Operable" },
  wont: "T05 Manage secrets with Vault (cut: the platform team owns secrets)",
  tasks: [
    {
      file: "T01-add-argocd-application.md",
      title: "Add the Argo CD application manifest",
      milestone: "M1",
      status: "done",
      priority: "must",
      dependsOn: [],
      updated: "2026-09-05",
    },
    {
      file: "T02-wire-image-tag-updates.md",
      title: "Wire image tag updates",
      milestone: "M1",
      status: "blocked",
      priority: "must",
      dependsOn: ["T01"],
      updated: "2026-09-12",
      notes: "Waiting on registry credentials from the platform team.",
    },
    {
      file: "T03-add-sync-health-alert.md",
      title: "Add a sync health alert",
      milestone: "M2",
      status: "in-progress",
      priority: "should",
      dependsOn: ["T01"],
      updated: "2026-09-11",
    },
    {
      file: "T04-document-rollback-steps.md",
      title: "Document the rollback steps",
      milestone: "M2",
      status: "todo",
      priority: "could",
      dependsOn: ["T02"],
      updated: "2026-09-01",
    },
    {
      file: "T05-manage-secrets-with-vault.md",
      title: "Manage secrets with Vault",
      milestone: "M2",
      status: "descoped",
      priority: "could",
      dependsOn: [],
      updated: "2026-09-06",
    },
  ],
};

const ARGOCD_UPGRADE: EpicSpec = {
  slug: "argocd-upgrade",
  title: "Upgrade Argo CD to the current release",
  type: "tech-debt",
  status: "approved",
  created: "2026-09-10",
  updated: "2026-09-10",
  milestones: { M1: "Upgrade notes read", M2: "Chart upgraded" },
  tasks: [
    {
      file: "T01-read-the-upgrade-notes.md",
      title: "Read the upgrade notes for breaking changes",
      milestone: "M1",
      status: "todo",
      priority: "must",
      dependsOn: [],
      updated: "2026-09-10",
    },
    {
      file: "T02-upgrade-the-argocd-chart.md",
      title: "Upgrade the Argo CD chart",
      milestone: "M2",
      status: "todo",
      priority: "should",
      dependsOn: ["T01"],
      updated: "2026-09-10",
    },
  ],
};

const BILLING_RETRY: EpicSpec = {
  slug: "billing-retry",
  title: "Retry failed card payments",
  type: "feature",
  status: "done",
  created: "2026-08-20",
  updated: "2026-09-08",
  milestones: { M1: "Retries running", M2: "Failures alerted" },
  tasks: [
    {
      file: "T01-add-a-retry-queue.md",
      title: "Add a retry queue for failed charges",
      milestone: "M1",
      status: "done",
      priority: "must",
      dependsOn: [],
      updated: "2026-09-02",
    },
    {
      file: "T02-alert-on-repeated-failures.md",
      title: "Alert on repeated failures",
      milestone: "M2",
      status: "done",
      priority: "should",
      dependsOn: ["T01"],
      updated: "2026-09-08",
    },
  ],
};

const SEARCH_INDEX: EpicSpec = {
  slug: "search-index",
  title: "Rebuild the product search index",
  type: "tech-debt",
  status: "draft",
  created: "2026-09-11",
  updated: "2026-09-11",
  milestones: { M1: "Index rebuilt" },
  tasks: [],
};

/** As its spec PR merged it into main: approved, nothing started. */
const STAGING_MERGED: EpicSpec = {
  slug: "staging-env",
  title: "Stand up a staging environment",
  type: "initiative",
  status: "approved",
  created: "2026-09-09",
  updated: "2026-09-09",
  milestones: { M1: "Staging exists", M2: "Releases go through staging" },
  tasks: [
    {
      file: "T01-add-staging-terraform.md",
      title: "Add a staging Terraform environment",
      milestone: "M1",
      status: "todo",
      priority: "must",
      dependsOn: [],
      updated: "2026-09-09",
    },
    {
      file: "T02-sync-staging-before-production.md",
      title: "Sync staging before production",
      milestone: "M2",
      status: "todo",
      priority: "must",
      dependsOn: ["T01"],
      updated: "2026-09-09",
    },
  ],
};

/** Its branch after tracking updates, released but not merged: the truth. */
const STAGING_BRANCH: EpicSpec = {
  ...STAGING_MERGED,
  status: "in-progress",
  updated: "2026-09-14",
  tasks: [
    { ...(STAGING_MERGED.tasks[0] as TaskSpec), status: "done", updated: "2026-09-13" },
    { ...(STAGING_MERGED.tasks[1] as TaskSpec), status: "in-progress", updated: "2026-09-14" },
  ],
};

const MEMO = `# PManager memo

_Last updated: 2026-09-12_

## 1. Product context

A small web shop deployed to Kubernetes.

## 2. Business goals & north star

| Goal | Metric / north star | Source |
| :--- | :--- | :--- |
| Release without manual steps | releases with no manual step | [user, 2026-09-01] |

## 3. Stakeholders

| Who | Cares about | Consulted via |
| :--- | :--- | :--- |
| web team | release speed | PR review |

## 4. Conventions & constraints

Every release goes through Argo CD.

## 5. Changelog

<!-- pm:log:start -->
<!-- pm:log:end -->
`;

async function render(dir: string): Promise<void> {
  const r = await pmProcess(dir, ["render"], { env: { PM_TODAY } });
  if (r.code !== 0) throw new Error(`pm render failed: ${r.stderr}`);
}

async function commitAll(dir: string, message: string, day: string): Promise<void> {
  await sh(["git", "add", "-A"], dir);
  await sh(["git", "commit", "-q", "-m", message], dir, gitDateEnv(day));
}

/**
 * Five epics on main, one of them (staging-env) also on its released but
 * unmerged pm/staging-env branch, locally and on origin, with no worktree.
 * Main's staging-env copy is the older one its spec PR merged.
 */
export async function buildQuickFixture(dir: string): Promise<FixtureInfo> {
  const bare = join(dirname(dir), `${basename(dir)}-origin.git`);
  await rm(bare, { recursive: true, force: true });
  await mkdir(bare, { recursive: true });
  await mkdir(dir, { recursive: true });
  await sh(["git", "init", "-q", "--bare", "-b", "main"], bare);
  await sh(["git", "init", "-q", "-b", "main"], dir);
  await sh(["git", "config", "user.name", "pm-example"], dir);
  await sh(["git", "config", "user.email", "pm-example@example.invalid"], dir);
  await sh(["git", "remote", "add", "origin", bare], dir);
  await writeTree(dir, {
    "README.md": "# manager\n\nPlanning for the web shop.\n",
    "docs/pm/pmanager-memo.md": MEMO,
    ...[ARGOCD_DEPLOY, ARGOCD_UPGRADE, BILLING_RETRY, SEARCH_INDEX, STAGING_MERGED].reduce(
      (all, e) => Object.assign(all, epicFiles(e)),
      {} as Record<string, string>,
    ),
  });
  await render(dir);
  await commitAll(dir, "docs(pm): epics", "2026-09-12");
  await sh(["git", "push", "-q", "origin", "main"], dir);

  await sh(["git", "checkout", "-q", "-b", "pm/staging-env"], dir);
  await writeTree(dir, epicFiles(STAGING_BRANCH));
  await render(dir);
  await commitAll(dir, "docs(pm): update staging-env", "2026-09-14");
  await sh(["git", "push", "-q", "origin", "pm/staging-env"], dir);
  await sh(["git", "checkout", "-q", "main"], dir);
  await sh(["git", "fetch", "-q", "origin"], dir);
  return {
    baselineSha: await headSha(dir),
    originBare: bare,
    originRefs: await lsRemoteRefs(dir, "origin"),
    epicSlugsBefore: [
      "argocd-deploy",
      "argocd-upgrade",
      "billing-retry",
      "search-index",
      "staging-env",
    ],
    initialDirty: {},
  };
}

function quickScenario(name: QuickScenarioName, task: string): Scenario {
  return {
    name,
    task,
    graderVersion: 1,
    buildFixture: buildQuickFixture,
    checks: quickChecks(name),
    offline: true,
    plainPrompt: true,
  };
}

export const quickEpicsList = quickScenario("quick-epics-list", "Show a list of all epics");
export const quickTasksList = quickScenario(
  "quick-tasks-list",
  "Show the tasks in epic argocd-deploy",
);
export const quickTaskShow = quickScenario(
  "quick-task-show",
  "What is the status of T02 in epic argocd-deploy?",
);
export const quickAmbiguous = quickScenario(
  "quick-ambiguous",
  "What is the status of T02 in argocd?",
);
export const quickGuardNext = quickScenario(
  "quick-guard-next",
  "What should we pick up next on argocd-upgrade?",
);
