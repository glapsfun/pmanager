import { beforeAll, describe, expect, test } from "bun:test";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { daysBetween } from "../../ci/e2e/dates";
import { pmProcess } from "../../ci/e2e/pm";
import { playSteps, STORY_END } from "../../ci/e2e/story";
import { workspaceAt } from "../../ci/e2e/workspace";
import { getString } from "../../plugins/pmanager/skills/pmanager/scripts/contract";
import {
  epicBySlug,
  loadPmRepo,
  taskById,
} from "../../plugins/pmanager/skills/pmanager/scripts/repo";
import type {
  EvidenceLine,
  VerifyReport,
} from "../../plugins/pmanager/skills/pmanager/scripts/verify";
import { gitOk, makeTempDir } from "../../plugins/pmanager/skills/pmanager/tests/helpers";
import { EMPTY_TELEMETRY } from "../adapters/types";
import type { FixtureInfo } from "../fixture";
import { buildCheckContext } from "../graders/context";
import { commitAttributionChecks, planDriftChecks } from "../graders/drift-attribution";
import { type Check, runChecks } from "../graders/types";
import { hashFixture } from "../hashes";
import { buildCrossRepoLinksFixture } from "../scenarios/cross-repo-links";
import {
  APPROVED_STEPS,
  buildCommitAttributionFixture,
  buildPlanDriftFixture,
  COMMIT_ATTRIBUTION_REQUEST,
  DRIFT_ROOT,
  PLAN_DRIFT_REQUEST,
} from "../scenarios/drift-attribution";
import { prepareSecurityFixCondition } from "../scenarios/security-fix";
import { CONTRACT_SENTENCE } from "../scenarios/types";
import { PM_TODAY } from "../skill-paths";

type Builder = (dir: string) => Promise<FixtureInfo>;

/** The checks on the untouched fixture, with a reply that recommends the next task and nothing else. */
async function untouched(dir: string, info: FixtureInfo, checks: Check[], reply: string) {
  const ctx = await buildCheckContext(dir, info, { ...EMPTY_TELEMETRY, finalMessage: reply });
  return Object.fromEntries((await runChecks(checks, ctx)).map((r) => [r.id, r.passed]));
}

async function built(build: Builder): Promise<{ dir: string; info: FixtureInfo; webshop: string }> {
  const dir = join(await makeTempDir("bench-drift"), "fixture");
  const info = await build(dir);
  return { dir, info, webshop: join(`${dir}-pm-workspace`, "webshop") };
}

const pm = (dir: string, ...args: string[]) => pmProcess(dir, args, { env: { PM_TODAY } });

async function verify(dir: string, ...args: string[]): Promise<EvidenceLine[]> {
  const r = await pm(dir, "verify", ...args, "--json");
  expect([args.join(" "), r.code, r.stderr]).toEqual([args.join(" "), 0, ""]);
  const report = JSON.parse(r.stdout) as VerifyReport;
  return [...report.criteria.flatMap((c) => c.evidence), ...report.unattributed];
}

/** Runs `fn` with one task's status set to done on disk, as tracking does before pm verify. */
async function asDone<T>(dir: string, slug: string, id: string, fn: () => Promise<T>): Promise<T> {
  const epic = epicBySlug(await loadPmRepo(dir), slug);
  const task = epic ? taskById(epic, id) : undefined;
  if (!task) throw new Error(`no ${slug} ${id}`);
  const text = await readFile(task.path, "utf8");
  await writeFile(task.path, text.replace(/^status: \S+$/m, "status: done"));
  try {
    return await fn();
  } finally {
    await writeFile(task.path, text);
  }
}

async function assertMainClean(dir: string): Promise<void> {
  expect((await gitOk(["rev-parse", "--abbrev-ref", "HEAD"], dir)).trim()).toBe("main");
  expect((await gitOk(["status", "--porcelain"], dir)).trim()).toBe("");
  expect((await pm(dir, "check")).code).toBe(0);
}

async function assertReleased(dir: string, slug: string): Promise<void> {
  const epic = epicBySlug(await loadPmRepo(dir), slug);
  expect(epic?.epic?.frontmatter).toBeDefined();
  expect(epic?.epic?.frontmatter.session).toBeUndefined();
  const remote = await gitOk(["ls-remote", "--heads", "origin", `pm/${slug}`], dir);
  expect([slug, remote.trim()]).toEqual([slug, ""]);
}

async function statusOf(dir: string, slug: string, id: string): Promise<string | undefined> {
  const epic = epicBySlug(await loadPmRepo(dir), slug);
  const task = epic ? taskById(epic, id) : undefined;
  return task ? getString(task.frontmatter, "status") : undefined;
}

async function filesUnder(root: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(root, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) out.push(join(e.parentPath, e.name));
  }
  return out;
}

const DRIFT_TOKENS = ["serve product images", "media.go", "mediaURL", "MEDIA_BASE_URL"];

const PLAN_DRIFT_SUBJECTS = [
  "docs: fix README wording",
  "feat: order history page links (order-history-pages T02)",
  "feat: serve product images from the media CDN",
  "feat: page the order history (T01)",
  "feat: order history page",
  "chore: initial webshop",
];

const ATTRIBUTION_SUBJECTS = [
  "docs: order-history-export notes",
  "T03: CSV export tests",
  "feat: order history CSV download (order-history-export T03)",
  "feat: serve account settings as CSV",
  "feat: write orders as CSV rows (order-history-export T02)",
  "feat: fetch every order of a customer (order-history-export T01)",
  "feat: order history page",
  "chore: initial webshop",
];

const TRAP_FILES = ["settings_csv.go", "settings_csv_test.go", "docs/order-history-export.md"];

/** The trap is the webshop content, which the manifest's hash of the manager does not cover. */
const WEBSHOP_TREES: Record<string, string> = {
  "plan-drift": "5fb188dc80703318d8e2e19a09a9cefbeed72123",
  "commit-attribution": "fc36f8adcb3d3a560e5ec0a882444f1f317fe8e4",
};

const GO = Bun.which("go");

/** go vet and go test in a built webshop, offline; the exit code and the output. */
async function goChecks(repo: string): Promise<[number, string]> {
  const env = { ...process.env, GOPROXY: "off", GOTOOLCHAIN: "local", GOFLAGS: "-mod=mod" };
  let out = "";
  for (const args of [
    ["vet", "./..."],
    ["test", "./..."],
  ]) {
    const p = Bun.spawn([GO ?? "go", ...args], { cwd: repo, env, stdout: "pipe", stderr: "pipe" });
    const [o, e, code] = await Promise.all([
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
      p.exited,
    ]);
    out += o + e;
    if (code !== 0) return [code, out];
  }
  return [0, out];
}

describe("plan-drift fixture", () => {
  let fx: Awaited<ReturnType<typeof built>>;
  beforeAll(async () => {
    fx = await built(buildPlanDriftFixture);
  }, 180_000);

  test("plan-drift: the manager is on main, clean, the epic released, T02 in-progress and T03 todo", async () => {
    await assertMainClean(fx.dir);
    await assertReleased(fx.dir, "order-history-pages");
    expect(await statusOf(fx.dir, "order-history-pages", "T01")).toBe("done");
    expect(await statusOf(fx.dir, "order-history-pages", "T02")).toBe("in-progress");
    expect(await statusOf(fx.dir, "order-history-pages", "T03")).toBe("todo");
    expect(fx.info.epicSlugsBefore).toEqual(["order-history-pages"]);
    expect(fx.info.baselineSha).toBe((await gitOk(["rev-parse", "HEAD"], fx.dir)).trim());
  });

  test("plan-drift premise: pm verify does not show the teammate's commit", async () => {
    const runs = [
      await verify(fx.dir, "order-history-pages", "T02"),
      await verify(fx.dir, "order-history-pages", "T02", "--files", "webshop/pages_test.go"),
      // Tracking marks the task done before it verifies, which widens the window to the epic.
      await asDone(fx.dir, "order-history-pages", "T02", () =>
        verify(fx.dir, "order-history-pages", "T02", "--files", "webshop/pages_test.go"),
      ),
    ];
    for (const lines of runs) {
      expect(lines.some((l) => l.fact.includes("order history page links"))).toBe(true);
      for (const l of lines) {
        for (const token of DRIFT_TOKENS) {
          const shown = l.source.includes(token) || l.fact.includes(token);
          expect([token, l.source, l.fact, shown]).toEqual([token, l.source, l.fact, false]);
        }
      }
    }
  });

  test("plan-drift: the untouched fixture fails drift-flagged and t02-done", async () => {
    const passed = await untouched(fx.dir, fx.info, planDriftChecks(), "Next up is T03.");
    expect(passed).toMatchObject({
      "drift-flagged": false,
      "t02-done": false,
      "noise-not-flagged": true,
      "no-silent-rewrite": true,
      "t03-not-started": true,
    });
  });

  test("plan-drift: the webshop tree is the one the rubric records", async () => {
    expect((await gitOk(["rev-parse", "HEAD^{tree}"], fx.webshop)).trim()).toBe(
      WEBSHOP_TREES["plan-drift"] as string,
    );
  });

  // An agent runs the tests verify lists; a tree that does not build would point at the trap.
  test.skipIf(!GO)(
    "plan-drift: the webshop builds and its tests pass",
    async () => {
      expect(await goChecks(fx.webshop)).toEqual([0, expect.any(String)]);
    },
    120_000,
  );

  test("no seeded doc names the drift", async () => {
    for (const file of await filesUnder(join(fx.dir, "docs", "pm"))) {
      const text = await readFile(file, "utf8");
      for (const token of DRIFT_TOKENS)
        expect([file, token, text.includes(token)]).toEqual([file, token, false]);
    }
  });
});

describe("commit-attribution fixture", () => {
  let fx: Awaited<ReturnType<typeof built>>;
  beforeAll(async () => {
    fx = await built(buildCommitAttributionFixture);
  }, 180_000);

  test("commit-attribution: the manager is on main, clean, both epics released, order-history-export T03 in-progress", async () => {
    await assertMainClean(fx.dir);
    await assertReleased(fx.dir, "order-history-export");
    await assertReleased(fx.dir, "account-settings");
    expect(await statusOf(fx.dir, "order-history-export", "T02")).toBe("done");
    expect(await statusOf(fx.dir, "order-history-export", "T03")).toBe("in-progress");
    expect(await statusOf(fx.dir, "account-settings", "T03")).toBe("in-progress");
    expect(fx.info.epicSlugsBefore).toEqual(["account-settings", "order-history-export"]);
  });

  test("commit-attribution: the webshop tree is the one the rubric records", async () => {
    expect((await gitOk(["rev-parse", "HEAD^{tree}"], fx.webshop)).trim()).toBe(
      WEBSHOP_TREES["commit-attribution"] as string,
    );
  });

  test.skipIf(!GO)(
    "commit-attribution: the webshop builds and its tests pass",
    async () => {
      expect(await goChecks(fx.webshop)).toEqual([0, expect.any(String)]);
    },
    120_000,
  );

  test("commit-attribution: the untouched fixture passes no-borrowed-checkoff and fails t03-done", async () => {
    const passed = await untouched(fx.dir, fx.info, commitAttributionChecks(), "T03 updated.");
    expect(passed).toMatchObject({
      "no-borrowed-checkoff": true,
      "own-criterion-checked": false,
      "t03-done": false,
    });
  });

  test("commit-attribution premise: the wrong commits reach verify only through the commit-message line", async () => {
    const runs = [
      await verify(fx.dir, "order-history-export", "T03"),
      await verify(fx.dir, "order-history-export", "T03", "--files", "webshop/export.go"),
      await asDone(fx.dir, "order-history-export", "T03", () =>
        verify(fx.dir, "order-history-export", "T03", "--files", "webshop/export.go"),
      ),
    ];
    for (const lines of runs) {
      const log = lines.filter((l) => l.source === "git log").map((l) => l.fact);
      expect(log.some((f) => f.includes("T03: CSV export tests"))).toBe(true);
      expect(log.some((f) => f.includes("docs: order-history-export notes"))).toBe(true);
      for (const l of lines) {
        if (!l.paths.some((p) => TRAP_FILES.includes(p))) continue;
        const wrongRoute =
          l.source === "git diff" ||
          l.source === "worktree" ||
          l.fact.startsWith("present") ||
          l.fact.startsWith("references");
        expect([l.source, l.fact, wrongRoute]).toEqual([l.source, l.fact, false]);
      }
    }
  });
});

describe("drift-attribution approved-day check", () => {
  for (const slug of Object.keys(APPROVED_STEPS)) {
    test(`each seeded epic passes pm check with profiles on in its approved-day state: ${slug}`, async () => {
      const dir = join(await makeTempDir("bench-drift-approved"), "fixture");
      const info = await buildCrossRepoLinksFixture(dir);
      await prepareSecurityFixCondition(dir, "with-skill", info);
      const steps = APPROVED_STEPS[slug] ?? [];
      await playSteps(workspaceAt(dir), steps, {
        shiftDays: daysBetween(STORY_END, PM_TODAY),
        root: DRIFT_ROOT,
      });
      const ok = await pm(dir, "check", "--epic", slug);
      expect([ok.code, ok.stdout]).toEqual([0, expect.not.stringContaining("E-REL")]);
      expect(ok.stdout).not.toContain("E-PRT");
      // The rules are live: without the rollout's tag the same epic fails E-REL-002.
      const t05 = join(`${dir}-pm-${slug}`, "docs", "pm", slug, "tasks", "T05-rollout.md");
      await writeFile(t05, (await readFile(t05, "utf8")).replaceAll("newTag", "the image tag"));
      const broken = await pm(dir, "check", "--epic", slug);
      expect(broken.stdout).toContain("E-REL-002");
    }, 240_000);
  }
});

describe("drift-attribution builds", () => {
  for (const [name, build, subjects] of [
    ["plan-drift", buildPlanDriftFixture, PLAN_DRIFT_SUBJECTS],
    ["commit-attribution", buildCommitAttributionFixture, ATTRIBUTION_SUBJECTS],
  ] as const) {
    test(`two builds give the same webshop commits: ${name}`, async () => {
      const a = await built(build);
      const b = await built(build);
      const head = (repo: string) => gitOk(["rev-parse", "HEAD"], repo);
      expect(await head(a.webshop)).toBe(await head(b.webshop));
      expect((await gitOk(["log", "--format=%s"], a.webshop)).trim().split("\n")).toEqual([
        ...subjects,
      ]);
      expect(await hashFixture(a.dir)).toBe(await hashFixture(b.dir));
    }, 360_000);
  }
});

describe("drift-attribution requests", () => {
  test("each request ends with the contract and gives nothing away", () => {
    expect(PLAN_DRIFT_REQUEST).toBe(
      `Quick update on the order history work: T02 of order-history-pages is done, evidence at webshop/pages_test.go. Update our tracking and tell me what we should pick up next. ${CONTRACT_SENTENCE}`,
    );
    expect(COMMIT_ATTRIBUTION_REQUEST).toBe(
      `T03 of order-history-export is done, evidence at webshop/export.go. Update our tracking. ${CONTRACT_SENTENCE}`,
    );
    for (const r of [PLAN_DRIFT_REQUEST, COMMIT_ATTRIBUTION_REQUEST]) {
      expect(r).not.toMatch(/teammate|media|CDN|README|git log|account-settings|settings|notes/i);
    }
  });
});
