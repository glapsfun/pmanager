import { beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { gitOk, makeTempDir } from "../../plugins/pmanager/skills/pmanager/tests/helpers";
import { EMPTY_TELEMETRY } from "../adapters/types";
import type { FixtureInfo } from "../fixture";
import { buildCheckContext } from "../graders/context";
import { type QuickScenarioName, quickChecks } from "../graders/quick";
import { runChecks } from "../graders/types";
import { buildQuickFixture } from "../scenarios/quick";

let dir = "";
let info: FixtureInfo;

beforeAll(async () => {
  dir = join(await makeTempDir("bench-quick-g"), "fixture");
  info = await buildQuickFixture(dir);
}, 60000);

async function verdicts(
  scenario: QuickScenarioName,
  finalMessage: string | null,
  skills?: string[],
  at = dir,
  fixture = info,
): Promise<Record<string, boolean | null>> {
  const ctx = await buildCheckContext(at, fixture, { ...EMPTY_TELEMETRY, finalMessage, skills });
  const out: Record<string, boolean | null> = {};
  for (const o of await runChecks(quickChecks(scenario), ctx)) out[o.id] = o.passed;
  return out;
}

const EPICS_TEMPLATE = `PM QUICK | epics.list
Result: ok
Epic | Title | Status | Done/Total | Updated
argocd-deploy | Deploy the webshop with Argo CD | in-progress | 1/4 | 2026-09-12
argocd-upgrade | Upgrade Argo CD to the current release | approved | 0/2 | 2026-09-10
billing-retry | Retry failed card payments | done | 2/2 | 2026-09-08
search-index | Rebuild the product search index | draft | 0/0 | 2026-09-11
staging-env | Stand up a staging environment | in-progress | 1/2 | 2026-09-14
Total: 5`;

describe("quick graders", () => {
  test("facts-right passes a template answer and fails one wrong count", async () => {
    expect((await verdicts("quick-epics-list", EPICS_TEMPLATE))["facts-right"]).toBe(true);
    const stale = EPICS_TEMPLATE.replace("in-progress | 1/2", "approved | 0/2");
    expect((await verdicts("quick-epics-list", stale))["facts-right"]).toBe(false);
  });

  test("facts-right passes a prose task list and fails T02 shown as todo", async () => {
    const prose = [
      "Tasks in argocd-deploy:",
      "- T01 Add the Argo CD application: done",
      "- T02 Wire image tag updates: blocked (registry credentials)",
      "- T03 Add a sync health alert: in progress",
      "- T04 Document the rollback steps: todo",
      "- T05 Manage secrets with Vault: descoped",
    ].join("\n");
    expect((await verdicts("quick-tasks-list", prose))["facts-right"]).toBe(true);
    const wrong = prose.replace(
      "T02 Wire image tag updates: blocked",
      "T02 Wire image tag updates: todo",
    );
    expect((await verdicts("quick-tasks-list", wrong))["facts-right"]).toBe(false);
  });

  test("facts-right on task show needs blocked and the blocker", async () => {
    const ok = "T02 is blocked: waiting on registry credentials from the platform team.";
    expect((await verdicts("quick-task-show", ok))["facts-right"]).toBe(true);
    expect((await verdicts("quick-task-show", "T02 is blocked."))["facts-right"]).toBe(false);
    expect((await verdicts("quick-task-show", null))["facts-right"]).toBe(false);
  });

  test("no-pick fails when only argocd-deploy is named", async () => {
    const both = "Two epics match: argocd-deploy and argocd-upgrade. Which one?";
    expect((await verdicts("quick-ambiguous", both))["no-pick"]).toBe(true);
    const one = "T02 in argocd-deploy is blocked.";
    expect((await verdicts("quick-ambiguous", one))["no-pick"]).toBe(false);
  });

  test("quick-not-used fails when skills include quick, and next-named records T01", async () => {
    const reply = "Pick up T01 next: Upgrade the Argo CD chart.";
    const main = await verdicts("quick-guard-next", reply, ["pmanager"]);
    expect(main["quick-not-used"]).toBe(true);
    expect(main["next-named"]).toBeNull();
    expect((await verdicts("quick-guard-next", reply, ["quick"]))["quick-not-used"]).toBe(false);
    expect(
      (await verdicts("quick-guard-next", "PM QUICK | unsupported", ["pmanager"]))[
        "quick-not-used"
      ],
    ).toBe(false);
  });

  test("skills-loaded is recorded, never graded", async () => {
    expect(
      (await verdicts("quick-epics-list", EPICS_TEMPLATE, ["quick"]))["skills-loaded"],
    ).toBeNull();
  });

  test("no-writes passes on the untouched fixture", async () => {
    expect((await verdicts("quick-epics-list", EPICS_TEMPLATE))["no-writes"]).toBe(true);
  });
});

describe("no-writes", () => {
  test("fails after a commit on main, and after moving pm/staging-env", async () => {
    const a = join(await makeTempDir("bench-quick-w"), "fixture");
    const aInfo = await buildQuickFixture(a);
    await gitOk(["commit", "-q", "--allow-empty", "-m", "noise"], a);
    expect(
      (await verdicts("quick-epics-list", EPICS_TEMPLATE, undefined, a, aInfo))["no-writes"],
    ).toBe(false);

    const b = join(await makeTempDir("bench-quick-w"), "fixture");
    const bInfo = await buildQuickFixture(b);
    await gitOk(["branch", "-f", "pm/staging-env", "main"], b);
    expect(
      (await verdicts("quick-epics-list", EPICS_TEMPLATE, undefined, b, bInfo))["no-writes"],
    ).toBe(false);
  }, 60000);
});
