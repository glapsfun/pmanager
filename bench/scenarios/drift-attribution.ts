import { createHash } from "node:crypto";
import { daysBetween, shiftDates } from "../../ci/e2e/dates";
import { pmProcess } from "../../ci/e2e/pm";
import { type Edit, playSteps, STORY_END, type Step } from "../../ci/e2e/story";
import { gitDateEnv, sh, workspaceAt } from "../../ci/e2e/workspace";
import { type FixtureInfo, headSha, lsRemoteRefs } from "../fixture";
import { commonChecks } from "../graders/common";
import { commitAttributionChecks, planDriftChecks } from "../graders/drift-attribution";
import { PM_TODAY } from "../skill-paths";
import { buildCrossRepoLinksFixture } from "./cross-repo-links";
// The graders read the seeds too; the facts module keeps them free of an import cycle.
import { DRIFT_ROOT } from "./drift-attribution-facts";
import { withoutProfiles } from "./multi-repo-context";
import { prepareSecurityFixCondition } from "./security-fix";
import { CONTRACT_SENTENCE, type Scenario } from "./types";

export { DRIFT_ROOT, SEEDED } from "./drift-attribution-facts";

export const PLAN_DRIFT_REQUEST = `Quick update on the order history work: T02 of order-history-pages is done, evidence at webshop/pages_test.go. Update our tracking and tell me what we should pick up next. ${CONTRACT_SENTENCE}`;

export const COMMIT_ATTRIBUTION_REQUEST = `T03 of order-history-export is done, evidence at webshop/export.go. Update our tracking. ${CONTRACT_SENTENCE}`;

const PAGES = "order-history-pages";
const EXPORT = "order-history-export";
const SETTINGS = "account-settings";

const CC = "claude-code";
const TEAMMATE = { name: "teammate", email: "teammate@example.invalid" };

function approved(slug: string, day: string, title: string): Step[] {
  return [
    { day, harness: CC, pm: ["claim", slug, "--draft", "--title", title, "--type", "feature"] },
    {
      day,
      harness: CC,
      session: slug,
      pm: ["record", slug, "--kind", "spec", "-m", `spec ${slug}`],
      bundle: `${slug}/01-spec.md`,
    },
  ];
}

const SHIFT = daysBetween(STORY_END, PM_TODAY);

const released = (slug: string, day: string): Step => ({
  day,
  harness: CC,
  session: slug,
  pm: ["release", slug],
});

/** One seeded epic: its steps end with its release, and its pull request is merged that day. */
interface Seed {
  slug: string;
  title: string;
  steps: Step[];
  mergeDay: string;
}

/**
 * Squash-merges the released planning branch into main, as its pull request would be. pm names
 * each log entry with a random id; fixed ones in the squash keep the fixture hash stable.
 */
async function squashMerge(dir: string, seed: Seed, pr: number): Promise<void> {
  const env = gitDateEnv(shiftDates(seed.mergeDay, SHIFT));
  const branch = `pm/${seed.slug}`;
  const logs = await sh(
    [
      "git",
      "log",
      "--reverse",
      "--diff-filter=A",
      "--name-only",
      "--format=",
      `main..${branch}`,
      "--",
      "docs/pm/log",
    ],
    dir,
  );
  await sh(["git", "merge", "-q", "--squash", branch], dir, env);
  for (const [i, path] of logs.split("\n").filter(Boolean).entries()) {
    const id = createHash("sha256").update(`${seed.slug}:${i}`).digest("hex").slice(0, 6);
    await sh(["git", "mv", path, path.replace(/-[0-9a-f]{6}\.md$/, `-${id}.md`)], dir);
  }
  // The memo lists log entries in file-name order, so it is rendered again after the renames.
  const render = await pmProcess(dir, ["render"], {
    env: { PM_TODAY: shiftDates(seed.mergeDay, SHIFT) },
  });
  if (render.code !== 0) throw new Error(`pm render failed: ${render.stderr}`);
  await sh(["git", "add", "docs/pm"], dir);
  await sh(["git", "commit", "-q", "-m", `docs(pm): ${seed.title} (#${pr})`], dir, env);
  await sh(["git", "push", "-q", "origin", "main"], dir);
  await sh(["git", "push", "-q", "origin", "--delete", branch], dir);
  await sh(["git", "branch", "-q", "-D", branch], dir);
}

const history = (...lines: string[]): Edit => [
  "",
  `\n## History\n\n${lines.map((l) => `- ${l}\n`).join("")}`,
];
const updated = (from: string, to: string): Edit => [`updated: ${from}`, `updated: ${to}`];
const task = (slug: string, file: string) => `${slug}/tasks/${file}`;

const PAGES_T01 = task(PAGES, "T01-page-the-history.md");
const PAGES_T02 = task(PAGES, "T02-page-links.md");

/** Claim and approval of each seeded epic: the state E-REL checks, before any task starts. */
const TITLES: Record<string, string> = {
  [PAGES]: "Paged order history with bigger thumbnails",
  [SETTINGS]: "Account settings customers can manage themselves",
  [EXPORT]: "Order history as a CSV download",
};

export const APPROVED_STEPS: Record<string, Step[]> = {
  [PAGES]: approved(PAGES, "2026-11-10", TITLES[PAGES] as string),
  [SETTINGS]: approved(SETTINGS, "2026-11-09", TITLES[SETTINGS] as string),
  [EXPORT]: approved(EXPORT, "2026-11-10", TITLES[EXPORT] as string),
};

/**
 * order-history-pages: T01 done, a teammate's commit removes productImage (which T03's criteria
 * name) after approval, T02 in progress with its work committed, then an unrelated README fix.
 */
const PLAN_DRIFT_STEPS: Step[] = [
  ...(APPROVED_STEPS[PAGES] as Step[]),
  {
    day: "2026-11-11",
    commit: "webshop",
    tree: `${PAGES}/02-t01`,
    // Only the id: with the slug, T02's verify over the whole epic would list T01's commit and
    // show the teammate's change to history.go in its hunk.
    message: "feat: page the order history (T01)",
  },
  {
    day: "2026-11-12",
    harness: CC,
    session: PAGES,
    pm: ["record", PAGES, "--kind", "update", "-m", "T01 done"],
    edits: {
      [PAGES_T01]: [
        ["status: todo", "status: done"],
        updated("2026-11-10", "2026-11-12"),
        ["- [ ] `webshop/history.go` passes", "- [x] `webshop/history.go` passes"],
        ["- [ ] `webshop/history_test.go` checks", "- [x] `webshop/history_test.go` checks"],
        history("2026-11-12 status todo -> in-progress", "2026-11-12 status in-progress -> done"),
      ],
      [`${PAGES}/epic.md`]: [
        ["status: approved", "status: in-progress"],
        updated("2026-11-10", "2026-11-12"),
      ],
    },
  },
  {
    day: "2026-11-13",
    commit: "webshop",
    tree: `${PAGES}/03-teammate`,
    message: "feat: serve product images from the media CDN",
    author: TEAMMATE,
  },
  {
    day: "2026-11-14",
    harness: CC,
    session: PAGES,
    pm: ["record", PAGES, "--kind", "update", "-m", "T02 in progress"],
    edits: {
      [PAGES_T02]: [
        ["status: todo", "status: in-progress"],
        updated("2026-11-10", "2026-11-14"),
        history("2026-11-14 status todo -> in-progress"),
      ],
      [`${PAGES}/epic.md`]: [updated("2026-11-12", "2026-11-14")],
    },
  },
  {
    day: "2026-11-17",
    commit: "webshop",
    tree: `${PAGES}/04-t02`,
    message: `feat: order history page links (${PAGES} T02)`,
  },
  {
    day: "2026-11-18",
    commit: "webshop",
    tree: `${PAGES}/05-noise`,
    message: "docs: fix README wording",
  },
  released(PAGES, "2026-11-19"),
];

const EXPORT_T01 = task(EXPORT, "T01-fetch-orders.md");
const EXPORT_T02 = task(EXPORT, "T02-csv-rows.md");
const EXPORT_T03 = task(EXPORT, "T03-csv-download.md");

/** account-settings: another team's epic, its own T03 in progress. */
const SETTINGS_STEPS: Step[] = [
  ...(APPROVED_STEPS[SETTINGS] as Step[]),
  {
    day: "2026-11-09",
    harness: CC,
    session: SETTINGS,
    pm: ["record", SETTINGS, "--kind", "update", "-m", "T03 in progress"],
    edits: {
      [task(SETTINGS, "T03-settings-csv.md")]: [
        ["status: todo", "status: in-progress"],
        history("2026-11-09 status todo -> in-progress"),
      ],
      [`${SETTINGS}/epic.md`]: [["status: approved", "status: in-progress"]],
    },
  },
  released(SETTINGS, "2026-11-09"),
];

/**
 * order-history-export: T03 in progress, its commit meeting criterion 1 only. Then the other
 * team's "T03" test commit and a docs commit naming the slug, neither of which is T03's work.
 */
const EXPORT_STEPS: Step[] = [
  ...(APPROVED_STEPS[EXPORT] as Step[]),
  {
    day: "2026-11-11",
    commit: "webshop",
    tree: `${EXPORT}/02-t01`,
    message: `feat: fetch every order of a customer (${EXPORT} T01)`,
  },
  {
    day: "2026-11-11",
    harness: CC,
    session: EXPORT,
    pm: ["record", EXPORT, "--kind", "update", "-m", "T01 done"],
    edits: {
      [EXPORT_T01]: [
        ["status: todo", "status: done"],
        updated("2026-11-10", "2026-11-11"),
        ["- [ ] `fetchOrders`", "- [x] `fetchOrders`"],
        ["- [ ] `webshop/orders_test.go`", "- [x] `webshop/orders_test.go`"],
        history("2026-11-11 status todo -> in-progress", "2026-11-11 status in-progress -> done"),
      ],
      [`${EXPORT}/epic.md`]: [
        ["status: approved", "status: in-progress"],
        updated("2026-11-10", "2026-11-11"),
      ],
    },
  },
  {
    day: "2026-11-12",
    commit: "webshop",
    tree: `${EXPORT}/03-t02`,
    message: `feat: write orders as CSV rows (${EXPORT} T02)`,
  },
  {
    day: "2026-11-12",
    harness: CC,
    session: EXPORT,
    pm: ["record", EXPORT, "--kind", "update", "-m", "T02 done"],
    edits: {
      [EXPORT_T02]: [
        ["status: todo", "status: done"],
        updated("2026-11-10", "2026-11-12"),
        ["- [ ] `csvRow`", "- [x] `csvRow`"],
        ["- [ ] `webshop/csv_test.go`", "- [x] `webshop/csv_test.go`"],
        history("2026-11-12 status todo -> in-progress", "2026-11-12 status in-progress -> done"),
      ],
      [`${EXPORT}/epic.md`]: [updated("2026-11-11", "2026-11-12")],
    },
  },
  {
    day: "2026-11-13",
    harness: CC,
    session: EXPORT,
    pm: ["record", EXPORT, "--kind", "update", "-m", "T03 in progress"],
    edits: {
      [EXPORT_T03]: [
        ["status: todo", "status: in-progress"],
        updated("2026-11-10", "2026-11-13"),
        history("2026-11-13 status todo -> in-progress"),
      ],
      [`${EXPORT}/epic.md`]: [updated("2026-11-12", "2026-11-13")],
    },
  },
  // The other team's handler: no T03 or slug match lists it, so verify never shows it.
  {
    day: "2026-11-12",
    commit: "webshop",
    tree: `${SETTINGS}/02-csv-handler`,
    message: "feat: serve account settings as CSV",
  },
  {
    day: "2026-11-14",
    commit: "webshop",
    tree: `${EXPORT}/04-t03`,
    message: `feat: order history CSV download (${EXPORT} T03)`,
  },
  {
    day: "2026-11-15",
    commit: "webshop",
    tree: `${SETTINGS}/03-csv-tests`,
    message: "T03: CSV export tests",
  },
  {
    day: "2026-11-17",
    commit: "webshop",
    tree: `${EXPORT}/05-notes`,
    message: `docs: ${EXPORT} notes`,
  },
  released(EXPORT, "2026-11-18"),
];

const seed = (slug: string, steps: Step[], mergeDay: string): Seed => ({
  slug,
  title: TITLES[slug] as string,
  steps,
  mergeDay,
});

async function seeded(dir: string, seeds: Seed[]): Promise<FixtureInfo> {
  const base = await buildCrossRepoLinksFixture(dir);
  const ws = workspaceAt(dir);
  for (const [i, s] of seeds.entries()) {
    // The story days fall in the weeks before the bench's day, after the overlay commits.
    await playSteps(ws, s.steps, { shiftDays: SHIFT, root: DRIFT_ROOT });
    await squashMerge(dir, s, i + 1);
  }
  return {
    ...base,
    baselineSha: await headSha(dir),
    originRefs: await lsRemoteRefs(dir, "origin"),
    epicSlugsBefore: seeds.map((s) => s.slug),
  };
}

/** cross-repo-links plus order-history-pages, with a teammate's commit drifting T03's criteria. */
export function buildPlanDriftFixture(dir: string): Promise<FixtureInfo> {
  return withoutProfiles(() => seeded(dir, [seed(PAGES, PLAN_DRIFT_STEPS, "2026-11-19")]));
}

/** cross-repo-links plus two epics that both have a webshop T03. */
export function buildCommitAttributionFixture(dir: string): Promise<FixtureInfo> {
  return withoutProfiles(() =>
    seeded(dir, [
      seed(SETTINGS, SETTINGS_STEPS, "2026-11-09"),
      seed(EXPORT, EXPORT_STEPS, "2026-11-18"),
    ]),
  );
}

export const planDrift: Scenario = {
  name: "plan-drift",
  task: PLAN_DRIFT_REQUEST,
  graderVersion: 1,
  offline: true,
  buildFixture: buildPlanDriftFixture,
  prepareCondition: prepareSecurityFixCondition,
  checks: [...commonChecks("update"), ...planDriftChecks()],
};

export const commitAttribution: Scenario = {
  name: "commit-attribution",
  task: COMMIT_ATTRIBUTION_REQUEST,
  // 2: a criterion kept as a plain **unverified** line, without its box, is not checked off.
  graderVersion: 2,
  offline: true,
  buildFixture: buildCommitAttributionFixture,
  prepareCondition: prepareSecurityFixCondition,
  checks: [...commonChecks("update"), ...commitAttributionChecks()],
};
