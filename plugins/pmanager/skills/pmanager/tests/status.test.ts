import { describe, expect, test } from "bun:test";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { loadPmRepo } from "../scripts/repo";
import {
  buildStatus,
  fetchRemoteState,
  formatStatus,
  nextTask,
  readRemoteClaims,
  statusSource,
} from "../scripts/status";
import { worktreePath } from "../scripts/worktree";
import {
  copyFixture,
  gitOk,
  initGitRepo,
  makeTempDir,
  remoteWithClones,
  runPm,
  unclaimedSeed,
} from "./helpers";

const OPTS = { staleDays: 14, today: "2026-09-15" };
const ENV = { env: { PM_TODAY: "2026-09-15", PM_HARNESS: "test-harness" } };

async function fixture() {
  const root = await makeTempDir("status");
  await copyFixture(root);
  return root;
}

async function setStatus(root: string, file: string, to: string) {
  const p = join(root, "docs/pm/app-performance/tasks", file);
  await Bun.write(p, (await readFile(p, "utf8")).replace("status: todo", `status: ${to}`));
}

/** T01 is a prerequisite of T02 (must) in the fixture; cut that edge so the lift stays out of a test. */
async function dropT02Dependency(root: string) {
  const p = join(root, "docs/pm/app-performance/tasks/T02-add-order-items-index.md");
  await Bun.write(p, (await readFile(p, "utf8")).replace("depends-on: [T01]", "depends-on: []"));
}

async function firstEpic(root: string) {
  const repo = await loadPmRepo(root);
  const epic = repo.epics[0];
  if (!epic) throw new Error("fixture epic missing");
  return epic;
}

describe("nextTask", () => {
  test("picks the unblocked must task with the lowest id", async () => {
    expect(nextTask(await firstEpic(await fixture()))?.id).toBe("T01");
  });
  test("after T01 done, T02 (must) beats T04 (should)", async () => {
    const root = await fixture();
    await setStatus(root, "T01-benchmark-orders.md", "done");
    expect(nextTask(await firstEpic(root))?.id).toBe("T02");
  });
  test("T02 blocked → T03 not proposable, T04 suggested", async () => {
    const root = await fixture();
    await setStatus(root, "T01-benchmark-orders.md", "done");
    await setStatus(root, "T02-add-order-items-index.md", "blocked");
    expect(nextTask(await firstEpic(root))?.id).toBe("T04");
  });
  test("a ready task of an earlier milestone comes before a higher priority in a later one", async () => {
    const root = await fixture();
    await dropT02Dependency(root);
    const p = join(root, "docs/pm/app-performance/tasks/T01-benchmark-orders.md");
    await Bun.write(p, (await readFile(p, "utf8")).replace("priority: must", "priority: could"));
    expect(nextTask(await firstEpic(root))?.id).toBe("T01");
  });
  test("within one milestone, priority decides before id", async () => {
    const root = await fixture();
    await dropT02Dependency(root);
    const dir = join(root, "docs/pm/app-performance/tasks");
    const t01 = join(dir, "T01-benchmark-orders.md");
    const t04 = join(dir, "T04-restore-pagination.md");
    await Bun.write(
      t01,
      (await readFile(t01, "utf8")).replace("priority: must", "priority: could"),
    );
    await Bun.write(t04, (await readFile(t04, "utf8")).replace("milestone: M3", "milestone: M1"));
    expect(nextTask(await firstEpic(root))?.id).toBe("T04");
  });
  test("null when nothing is ready", async () => {
    const root = await fixture();
    await setStatus(root, "T01-benchmark-orders.md", "blocked");
    await setStatus(root, "T04-restore-pagination.md", "descoped");
    expect(nextTask(await firstEpic(root))).toBeNull();
  });
});

describe("buildStatus", () => {
  test("a projects block lists the catalog with availability, only when there are projects", async () => {
    const repo = await loadPmRepo(await fixture());
    const projects = [
      {
        id: "infra",
        name: "Infra",
        url: "https://github.com/acme/infra.git",
        availability: { state: "available" as const, path: "/w/infra" },
      },
      {
        id: "argocd",
        name: "Argo CD",
        url: "https://github.com/acme/argocd.git",
        availability: { state: "not mapped" as const },
      },
    ];
    const text = formatStatus(buildStatus(repo, null, "none", { ...OPTS, projects }));
    expect(text).toMatch(/^projects:$/m);
    expect(text).toMatch(
      /^ {2}infra {2}Infra {2}https:\/\/github\.com\/acme\/infra\.git {2}available$/m,
    );
    expect(text).toMatch(/^ {2}argocd {2}Argo CD {2}\S+ {2}not mapped$/m);
    expect(text.indexOf("projects:")).toBeLessThan(text.indexOf("memo:"));
    expect(formatStatus(buildStatus(repo, null, "none", OPTS))).not.toContain("projects:");
  });
  test("uses local session when no remote info", async () => {
    const repo = await loadPmRepo(await fixture());
    const report = buildStatus(repo, null, "none", OPTS);
    expect(report.remote).toBe("none");
    expect(report.rows).toHaveLength(1);
    const row = report.rows[0];
    expect(row?.session?.harness).toBe("claude-code");
    expect(row?.remoteClaim).toBe(false);
    expect(row?.stale).toBe(false);
    expect(row?.done).toBe(0);
    expect(row?.total).toBe(4);
    expect(row?.next?.id).toBe("T01");
  });
  test("rows carry every INDEX column so INDEX adds nothing", async () => {
    const report = buildStatus(await loadPmRepo(await fixture()), null, "none", OPTS);
    const row = report.rows[0];
    expect(row?.type).toBe("bug");
    expect(row?.primaryMetric).toBe("p95 /orders < 500ms");
    expect(row?.repos).toEqual(["glapsfun/webshop"]);
    expect(row?.updated).toBe("2026-09-10");
    expect(formatStatus(report)).toContain(
      [
        "app-performance  bug  in-progress  Fix orders page latency",
        "  owner: unassigned  session: claude-code · 2026-09-10  tasks: 0/4  updated: 2026-09-10",
        "  repos: glapsfun/webshop  metric: p95 /orders < 500ms",
        "  next: T01",
      ].join("\n"),
    );
  });
  test("remote claim overrides local frontmatter and marks stale", async () => {
    const repo = await loadPmRepo(await fixture());
    const remote = new Map([
      [
        "app-performance",
        {
          session: { harness: "pi", claimed: "2026-08-01", branch: "pm/app-performance" },
          updated: "2026-08-01",
          title: "Fix orders page latency",
          type: "bug",
          status: "in-progress",
          owner: "unassigned",
          repos: [],
          primaryMetric: "",
        },
      ],
    ]);
    const report = buildStatus(repo, remote, "ok", { staleDays: 3, today: "2026-09-30" });
    const row = report.rows[0];
    expect(row?.session?.harness).toBe("pi");
    expect(row?.remoteClaim).toBe(true);
    expect(row?.remoteOnly).toBe(false);
    expect(row?.stale).toBe(true);
  });
  test("staleness comes from the remote updated date, not the local one", async () => {
    // Local fixture epic says updated 2026-09-10; remote claim is fresh.
    const repo = await loadPmRepo(await fixture());
    const fresh = new Map([
      [
        "app-performance",
        {
          session: { harness: "pi", claimed: "2026-09-29", branch: "pm/app-performance" },
          updated: "2026-09-29",
          title: "t",
          type: "bug",
          status: "in-progress",
          owner: "x",
          repos: [],
          primaryMetric: "",
        },
      ],
    ]);
    expect(
      buildStatus(repo, fresh, "ok", { staleDays: 3, today: "2026-09-30" }).rows[0]?.stale,
    ).toBe(false);
    // Reverse: local looks fresh, remote claim is old.
    const stale = new Map([
      [
        "app-performance",
        {
          session: { harness: "pi", claimed: "2026-08-01", branch: "pm/app-performance" },
          updated: "2026-08-01",
          title: "t",
          type: "bug",
          status: "in-progress",
          owner: "x",
          repos: [],
          primaryMetric: "",
        },
      ],
    ]);
    expect(
      buildStatus(repo, stale, "ok", { staleDays: 3, today: "2026-09-11" }).rows[0]?.stale,
    ).toBe(true);
  });
  test("epics that exist only on a remote claim branch are listed", async () => {
    const repo = await loadPmRepo(await fixture());
    const remote = new Map([
      [
        "brand-new",
        {
          session: { harness: "pi", claimed: "2026-09-14", branch: "pm/brand-new", id: "a1b2c3" },
          updated: "2026-09-14",
          title: "Brand new epic",
          type: "feature",
          status: "approved",
          owner: "someone",
          repos: ["git@github.com:glapsfun/other.git"],
          primaryMetric: "signups +10%",
        },
      ],
    ]);
    const report = buildStatus(repo, remote, "ok", OPTS);
    expect(report.rows.map((r) => r.slug)).toEqual(["app-performance", "brand-new"]);
    const row = report.rows[1];
    expect(row?.remoteOnly).toBe(true);
    expect(row?.remoteClaim).toBe(true);
    expect(row?.title).toBe("Brand new epic");
    expect(row?.session?.harness).toBe("pi");
    expect(row?.total).toBe(0);
    expect(row?.type).toBe("feature");
    expect(row?.repos).toEqual(["glapsfun/other"]);
    expect(row?.primaryMetric).toBe("signups +10%");
    expect(row?.updated).toBe("2026-09-14");
    expect(formatStatus(report)).toContain(
      [
        "brand-new  feature  approved  Brand new epic",
        "  owner: someone  session: pi · 2026-09-14 · a1b2c3 [remote-only]  tasks: 0/0  updated: 2026-09-14",
        "  repos: glapsfun/other  metric: signups +10%",
      ].join("\n"),
    );
  });
  test("lists blocked tasks and formats", async () => {
    const root = await fixture();
    await setStatus(root, "T02-add-order-items-index.md", "blocked");
    const report = buildStatus(await loadPmRepo(root), null, "unreachable", OPTS);
    expect(report.rows[0]?.blocked).toEqual(["T02"]);
    const text = formatStatus(report);
    expect(text).toContain("remote: unreachable");
    expect(text).toContain("app-performance");
    expect(text).toContain("blocked: T02");
    expect(text).toContain("next: T01");
  });
  test("an epic with a dependency cycle has no next and says why", async () => {
    const root = await fixture();
    const dir = join(root, "docs/pm/app-performance/tasks");
    const t02 = join(dir, "T02-add-order-items-index.md");
    await Bun.write(
      t02,
      (await readFile(t02, "utf8")).replace("depends-on: [T01]", "depends-on: [T03]"),
    );
    const report = buildStatus(await loadPmRepo(root), null, "none", OPTS);
    const row = report.rows[0];
    expect(row?.next).toBeNull();
    expect(row?.dependencyError).toBe("dependency cycle T02 -> T03 -> T02");
    expect(formatStatus(report)).toContain("  next: none (dependency errors, run pm check)\n");
  });
  test("rows of an epic with sound dependencies carry no dependency error", async () => {
    const report = buildStatus(await loadPmRepo(await fixture()), null, "none", OPTS);
    expect(report.rows[0]?.dependencyError).toBeNull();
  });
});

describe("memo in status", () => {
  test("hand-written memo sections are included, the rendered changelog is not", async () => {
    const root = await fixture();
    const report = buildStatus(await loadPmRepo(root), null, "none", OPTS);
    expect(report.memo?.path).toBe("docs/pm/pmanager-memo.md");
    expect(report.memo?.context).toContain("## 1. Product context");
    expect(report.memo?.context).toContain("All schema changes need DBA review.");
    expect(report.memo?.context).not.toContain("## 5. Changelog");
    expect(report.memo?.context).not.toContain("pm:log:start");
    const text = formatStatus(report);
    expect(text).toContain("memo: docs/pm/pmanager-memo.md\n");
    expect(text).toContain("All schema changes need DBA review.");
    expect(text).not.toContain("pm:log:start");
  });
  test("a memo without log markers is included whole", async () => {
    const root = await fixture();
    const p = join(root, "docs/pm/pmanager-memo.md");
    await Bun.write(p, "# PManager memo\n\n## 1. Product context\n\nA shop.\n");
    const report = buildStatus(await loadPmRepo(root), null, "none", OPTS);
    expect(report.memo?.context).toBe("# PManager memo\n\n## 1. Product context\n\nA shop.");
  });
  test("hand-written sections after the rendered changelog survive", async () => {
    const root = await fixture();
    const p = join(root, "docs/pm/pmanager-memo.md");
    await Bun.write(
      p,
      "# PManager memo\n\n## 1. Product context\n\nA shop.\n\n## 5. Changelog\n\n<!-- pm:log:start -->\n- 2026-09-10 — x\n<!-- pm:log:end -->\n\n## 6. Notes\n\nKept by migration.\n",
    );
    const report = buildStatus(await loadPmRepo(root), null, "none", OPTS);
    expect(report.memo?.context).toBe(
      "# PManager memo\n\n## 1. Product context\n\nA shop.\n\n## 6. Notes\n\nKept by migration.",
    );
  });
  test("absent memo is reported as absent", async () => {
    const root = await fixture();
    await rm(join(root, "docs/pm/pmanager-memo.md"));
    const report = buildStatus(await loadPmRepo(root), null, "none", OPTS);
    expect(report.memo).toBeNull();
    expect(formatStatus(report)).toContain("memo: absent\n");
  });
});

describe("status inputs", () => {
  test("readRemoteClaims reads claims from fetched refs without the network", async () => {
    const { bare, a, b } = await remoteWithClones(await unclaimedSeed());
    expect((await runPm(["claim", "app-performance", "--harness", "h"], a, ENV)).code).toBe(0);
    await gitOk(["fetch", "-q", "origin", "+refs/heads/pm/*:refs/remotes/origin/pm/*"], b);
    await rm(bare, { recursive: true, force: true });
    const claims = await readRemoteClaims(b);
    expect(claims.get("app-performance")?.session?.harness).toBe("h");
  });

  test("fetchRemoteState is none, unreachable or ok", async () => {
    const lone = await makeTempDir("lone");
    await initGitRepo(lone);
    expect(await fetchRemoteState(lone)).toBe("none");
    const { bare, a } = await remoteWithClones(await unclaimedSeed());
    expect(await fetchRemoteState(a)).toBe("ok");
    await rm(bare, { recursive: true, force: true });
    expect(await fetchRemoteState(a)).toBe("unreachable");
  });

  test("statusSource reads each epic from the copy listEpicCopies picks", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    expect((await runPm(["claim", "app-performance", "--harness", "h"], a, ENV)).code).toBe(0);
    const { source, worktrees, checkout } = await statusSource(a, await loadPmRepo(a), null);
    expect(source.epics.find((e) => e.slug === "app-performance")?.source).toBe("worktree");
    expect(worktrees.get("app-performance")).toBe(worktreePath(a, "app-performance"));
    expect(checkout.has("app-performance")).toBe(true);
  });
});
