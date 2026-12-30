import { describe, expect, test } from "bun:test";
import { parseDoc } from "../scripts/contract";
import {
  buildNext,
  dependencyError,
  epicSource,
  formatNext,
  leftOutLine,
  NEXT_LIMIT,
  nextTask,
  notReadyLine,
  rankEpic,
} from "../scripts/next";
import type { EpicRecord, PmRepo, TaskDoc } from "../scripts/repo";
import type { EpicStatusRow } from "../scripts/status";

interface Spec {
  id: string;
  status: string;
  priority?: string;
  milestone?: string;
  deps?: string[];
  owner?: string;
}

const PLAN = "### M1\n\n### M2\n\n### M3\n";

function epic(
  slug: string,
  tasks: Spec[],
  opts: { status?: string; plan?: string } = {},
): EpicRecord {
  const dir = `/ws/docs/pm/${slug}`;
  const docs: TaskDoc[] = tasks.map((t) => {
    const lines = [
      `id: ${t.id}`,
      `epic: ${slug}`,
      `milestone: ${t.milestone ?? "M1"}`,
      `title: Task ${t.id}`,
      `status: ${t.status}`,
      ...(t.priority ? [`priority: ${t.priority}`] : []),
      `depends-on: [${(t.deps ?? []).join(", ")}]`,
      `owner: ${t.owner ?? "unassigned"}`,
    ];
    const path = `${dir}/tasks/${t.id}-x.md`;
    return { ...parseDoc(path, `---\n${lines.join("\n")}\n---\n\n# ${t.id}\n`), id: t.id };
  });
  return {
    slug,
    dir,
    epic: parseDoc(
      `${dir}/epic.md`,
      `---\nid: ${slug}\nstatus: ${opts.status ?? "approved"}\n---\n`,
    ),
    plan: parseDoc(`${dir}/plan.md`, `---\nstatus: approved\n---\n\n${opts.plan ?? PLAN}`),
    tasks: docs,
  };
}

const ids = (e: EpicRecord) => rankEpic(e).ready.map((t) => t.id);

describe("rankEpic", () => {
  test("the #36 alpha example: T02 gates must work, so it ranks before T01", () => {
    const alpha = epic("alpha", [
      { id: "T01", status: "todo", priority: "should" },
      { id: "T02", status: "todo", priority: "should" },
      { id: "T03", status: "todo", priority: "must", deps: ["T02"] },
      { id: "T04", status: "todo", priority: "must", deps: ["T03"] },
    ]);
    const r = rankEpic(alpha);
    expect(r.ready.map((t) => t.id)).toEqual(["T02", "T01"]);
    expect(r.ready[0]).toMatchObject({
      priority: "should",
      effective: "must",
      unblocks: ["T03", "T04"],
    });
    expect(r.ready[1]).toMatchObject({ effective: "should", unblocks: [] });
    expect(r.waiting).toEqual(["T03", "T04"]);
  });

  test("inside one milestone an own must beats a should lifted to must, whatever the ids", () => {
    const e = epic("alpha", [
      { id: "T02", status: "todo", priority: "should" },
      { id: "T05", status: "todo", priority: "must" },
      { id: "T09", status: "todo", priority: "must", deps: ["T02"] },
    ]);
    expect(ids(e)).toEqual(["T05", "T02"]);
  });

  test("milestone first still holds against a lifted task of a later milestone", () => {
    const e = epic("alpha", [
      { id: "T01", status: "todo", priority: "could", milestone: "M1" },
      { id: "T04", status: "todo", priority: "should", milestone: "M2" },
      { id: "T05", status: "todo", priority: "must", milestone: "M3", deps: ["T04"] },
    ]);
    expect(ids(e)).toEqual(["T01", "T04"]);
    expect(rankEpic(e).ready[1]?.effective).toBe("must");
  });

  test("the lift is transitive and stops at done and descoped dependents", () => {
    const e = epic("alpha", [
      { id: "T01", status: "todo", priority: "could" },
      { id: "T02", status: "todo", priority: "could", deps: ["T01"] },
      { id: "T03", status: "todo", priority: "must", deps: ["T02"] },
      { id: "T06", status: "todo", priority: "could" },
      { id: "T07", status: "done", priority: "must", deps: ["T06"] },
      { id: "T08", status: "todo", priority: "could" },
      { id: "T09", status: "descoped", priority: "could", deps: ["T08"] },
      { id: "T10", status: "todo", priority: "must", deps: ["T09"] },
    ]);
    const byId = new Map(rankEpic(e).ready.map((t) => [t.id, t]));
    expect(byId.get("T01")).toMatchObject({ effective: "must", unblocks: ["T03"] });
    expect(byId.get("T06")).toMatchObject({ effective: "could", unblocks: [] });
    expect(byId.get("T08")).toMatchObject({ effective: "could", unblocks: [] });
  });

  test("a diamond counts its shared descendant once", () => {
    const e = epic("alpha", [
      { id: "T01", status: "todo", priority: "should" },
      { id: "T02", status: "todo", priority: "could", deps: ["T01"] },
      { id: "T03", status: "todo", priority: "could", deps: ["T01"] },
      { id: "T04", status: "todo", priority: "must", deps: ["T02", "T03"] },
    ]);
    expect(rankEpic(e).ready[0]).toMatchObject({ id: "T01", effective: "must", unblocks: ["T04"] });
  });

  test("a blocked dependent lifts", () => {
    const e = epic("alpha", [
      { id: "T01", status: "todo", priority: "could" },
      { id: "T02", status: "blocked", priority: "must", deps: ["T01"] },
    ]);
    expect(rankEpic(e).ready[0]).toMatchObject({ id: "T01", effective: "must", unblocks: ["T02"] });
    expect(rankEpic(e).blocked).toEqual(["T02"]);
  });

  test("a missing priority ranks below could and can still be lifted", () => {
    const plain = epic("alpha", [
      { id: "T01", status: "todo" },
      { id: "T02", status: "todo", priority: "could" },
    ]);
    expect(ids(plain)).toEqual(["T02", "T01"]);
    expect(rankEpic(plain).ready[1]).toMatchObject({ priority: "", effective: "" });
    const lifted = epic("alpha", [
      { id: "T03", status: "todo" },
      { id: "T04", status: "todo", priority: "must", deps: ["T03"] },
      { id: "T05", status: "todo", priority: "must" },
    ]);
    expect(ids(lifted)).toEqual(["T05", "T03"]);
    expect(rankEpic(lifted).ready[1]).toMatchObject({ effective: "must", unblocks: ["T04"] });
  });

  test("an unknown status is neither ready nor continued, does not lift, and keeps dependents waiting", () => {
    const e = epic("alpha", [
      { id: "T01", status: "wip", priority: "must" },
      { id: "T02", status: "todo", priority: "must", deps: ["T01"] },
      { id: "T03", status: "todo", priority: "could" },
      { id: "T04", status: "wip", priority: "must", deps: ["T03"] },
    ]);
    const r = rankEpic(e);
    expect(r.ready.map((t) => t.id)).toEqual(["T03"]);
    expect(r.ready[0]?.effective).toBe("could");
    expect(r.continuing).toEqual([]);
    expect(r.waiting).toEqual(["T02"]);
  });

  test("a descoped prerequisite keeps its dependent waiting", () => {
    const e = epic("alpha", [
      { id: "T01", status: "descoped", priority: "must" },
      { id: "T02", status: "todo", priority: "must", deps: ["T01"] },
    ]);
    expect(rankEpic(e)).toMatchObject({ ready: [], waiting: ["T02"] });
  });

  test("in-progress tasks are continuing, in epic order with the lift", () => {
    const e = epic("alpha", [
      { id: "T01", status: "in-progress", priority: "could" },
      { id: "T02", status: "in-progress", priority: "should" },
      { id: "T03", status: "todo", priority: "must", deps: ["T01"] },
    ]);
    const r = rankEpic(e);
    expect(r.continuing.map((t) => t.id)).toEqual(["T01", "T02"]);
    expect(r.continuing[0]).toMatchObject({
      status: "in-progress",
      effective: "must",
      unblocks: ["T03"],
    });
    expect(r.ready).toEqual([]);
  });

  test("dependency errors leave the epic unranked", () => {
    const dup = epic("beta", [
      { id: "T01", status: "todo", priority: "must" },
      { id: "T02", status: "todo", priority: "must" },
      { id: "T02", status: "todo", priority: "should" },
    ]);
    const unknown = epic("beta", [
      { id: "T01", status: "todo", priority: "must" },
      { id: "T03", status: "todo", priority: "must", deps: ["T09"] },
    ]);
    const cycle = epic("beta", [
      { id: "T01", status: "todo", priority: "must" },
      { id: "T02", status: "todo", priority: "must", deps: ["T03"] },
      { id: "T03", status: "todo", priority: "must", deps: ["T02"] },
    ]);
    expect(dependencyError(dup)).toBe('task id "T02" duplicated');
    expect(dependencyError(unknown)).toBe('T03 depends on "T09", which is not a task of beta');
    expect(dependencyError(cycle)).toBe("dependency cycle T02 -> T03 -> T02");
    expect(dependencyError(epic("beta", [{ id: "T01", status: "todo" }]))).toBeNull();
    expect(rankEpic(cycle)).toMatchObject({
      error: "dependency cycle T02 -> T03 -> T02",
      ready: [],
      continuing: [],
      waiting: [],
      blocked: [],
    });
    expect(nextTask(cycle)).toBeNull();
    expect(nextTask(unknown)).toBeNull();
  });

  test("RankedTask carries key, title, milestone, owner and file", () => {
    const e = epic("alpha", [{ id: "T01", status: "todo", priority: "must", owner: "dana" }]);
    expect(rankEpic(e).ready[0]).toMatchObject({
      key: "alpha/T01",
      epic: "alpha",
      title: "Task T01",
      status: "todo",
      milestone: "M1",
      owner: "dana",
      file: "docs/pm/alpha/tasks/T01-x.md",
    });
    expect(nextTask(e)?.id).toBe("T01");
  });
});

function rowOf(e: EpicRecord, over: Partial<EpicStatusRow> = {}): EpicStatusRow {
  return {
    slug: e.slug,
    title: e.slug,
    type: "feature",
    status: String(e.epic?.frontmatter.status ?? "unknown"),
    owner: "unassigned",
    repos: [],
    primaryMetric: "",
    updated: "2026-09-15",
    session: null,
    remoteClaim: false,
    remoteOnly: false,
    stale: false,
    done: 0,
    total: e.tasks.length,
    blocked: [],
    next: null,
    dependencyError: dependencyError(e),
    worktree: null,
    from: null,
    ...over,
  };
}

function repoOf(epics: EpicRecord[]): PmRepo {
  return { root: "/ws", pmDir: "/ws/docs/pm", epics, index: null, memo: null, logs: [] };
}

function report(epics: EpicRecord[], opts: { epic?: string; limit?: number } = {}) {
  const rows = epics.filter((e) => e.epic).map((e) => rowOf(e));
  return buildNext(repoOf(epics), rows, { claims: "none", ...opts });
}

const keys = (r: ReturnType<typeof report>) => r.ready.map((e) => e.key);

describe("buildNext", () => {
  const alpha = () =>
    epic("alpha", [
      { id: "T01", status: "todo", priority: "should" },
      { id: "T02", status: "todo", priority: "should" },
      { id: "T03", status: "todo", priority: "must", deps: ["T02"] },
      { id: "T04", status: "todo", priority: "must", deps: ["T03"] },
    ]);
  const beta = () => epic("beta", [{ id: "T01", status: "todo", priority: "must" }]);

  test("the #36 alpha/beta example merges to beta/T01, alpha/T02, alpha/T01", () => {
    expect(report([alpha(), beta()]).ready.map((e) => [e.key, e.rank])).toEqual([
      ["beta/T01", 1],
      ["alpha/T02", 2],
      ["alpha/T01", 3],
    ]);
  });

  test("an own must beats a lifted should across epics even when the lifted one's epic is in progress", () => {
    const argocd = epic(
      "argocd-deploy",
      [
        { id: "T04", status: "todo", priority: "should" },
        { id: "T06", status: "todo", priority: "must", deps: ["T04"] },
      ],
      { status: "in-progress" },
    );
    const staging = epic("staging-env", [{ id: "T01", status: "todo", priority: "must" }]);
    expect(keys(report([argocd, staging]))).toEqual(["staging-env/T01", "argocd-deploy/T04"]);
  });

  test("equal priority: the in-progress epic first, then slug", () => {
    const one = (slug: string, status?: string) =>
      epic(slug, [{ id: "T01", status: "todo", priority: "must" }], { status });
    expect(keys(report([one("alpha"), one("beta"), one("zeta", "in-progress")]))).toEqual([
      "zeta/T01",
      "alpha/T01",
      "beta/T01",
    ]);
  });

  test("each active epic's first ready entry is its nextTask", () => {
    const gamma = epic(
      "gamma",
      [
        { id: "T01", status: "todo", priority: "could", milestone: "M1" },
        { id: "T02", status: "todo", priority: "must", milestone: "M2" },
      ],
      { status: "in-progress" },
    );
    const epics = [alpha(), beta(), gamma];
    const r = report(epics);
    for (const e of epics) {
      expect(r.ready.find((x) => x.epic === e.slug)?.id).toBe(nextTask(e)?.id as string);
    }
  });

  test("the same task id in two epics stays two entries", () => {
    expect(
      keys(report([beta(), epic("alpha", [{ id: "T01", status: "todo", priority: "must" }])])),
    ).toEqual(["alpha/T01", "beta/T01"]);
  });

  test("continuing merges in-progress tasks the same way", () => {
    const a = epic("alpha", [{ id: "T01", status: "in-progress", priority: "could" }]);
    const b = epic("beta", [{ id: "T02", status: "in-progress", priority: "must" }]);
    const r = report([a, b]);
    expect(r.continuing.map((e) => [e.key, e.rank])).toEqual([
      ["beta/T02", 0],
      ["alpha/T01", 0],
    ]);
  });

  test("draft, done, abandoned and broken epics are left out with reasons", () => {
    const cycle = epic("docs-site", [
      { id: "T02", status: "todo", priority: "must", deps: ["T03"] },
      { id: "T03", status: "todo", priority: "must", deps: ["T02"] },
    ]);
    const r = report([
      epic("old", [{ id: "T01", status: "done" }], { status: "done" }),
      cycle,
      epic("d", [{ id: "T01", status: "todo" }], { status: "draft" }),
      epic("gone", [{ id: "T01", status: "todo" }], { status: "abandoned" }),
      beta(),
    ]);
    expect(r.leftOut).toEqual([
      { slug: "d", status: "draft", reason: "draft" },
      { slug: "docs-site", status: "approved", reason: "dependency cycle T02 -> T03 -> T02" },
      { slug: "gone", status: "abandoned", reason: "abandoned" },
      { slug: "old", status: "done", reason: "done" },
    ]);
    expect(keys(r)).toEqual(["beta/T01"]);
    expect(leftOutLine(r)).toBe(
      "left out: 1 draft epic, 1 done, 1 abandoned; docs-site: dependency cycle T02 -> T03 -> T02, run pm check",
    );
  });

  test("an epic folder with tasks and no epic.md is left out, not a crash", () => {
    const orphan = { ...beta(), slug: "orphan", epic: null };
    const r = report([orphan, alpha()]);
    expect(r.leftOut).toContainEqual({ slug: "orphan", status: "unknown", reason: "no epic.md" });
    expect(leftOutLine(r)).toBe("left out: orphan: no epic.md");
    expect(r.ready.every((e) => e.epic === "alpha")).toBe(true);
  });

  test("limit cuts ready but not continuing, and total counts all", () => {
    const e = epic("alpha", [
      ...["T01", "T02", "T03", "T04", "T05"].map((id) => ({
        id,
        status: "todo",
        priority: "must",
      })),
      ...["T06", "T07", "T08"].map((id) => ({ id, status: "in-progress", priority: "must" })),
    ]);
    const r = report([e], { limit: 2 });
    expect(r.ready.map((x) => x.rank)).toEqual([1, 2]);
    expect(r.total).toBe(5);
    expect(r.continuing).toHaveLength(3);
    expect(NEXT_LIMIT).toBe(10);
  });

  test("epic filters to one epic, left-out included", () => {
    const d = epic("d", [{ id: "T01", status: "todo" }], { status: "draft" });
    const a = epic("alpha", [{ id: "T01", status: "todo", priority: "must" }]);
    expect(report([a, d], { epic: "alpha" })).toMatchObject({ total: 1, leftOut: [] });
    expect(keys(report([a, d], { epic: "alpha" }))).toEqual(["alpha/T01"]);
    expect(report([a, d], { epic: "d" })).toMatchObject({
      ready: [],
      leftOut: [{ slug: "d", status: "draft", reason: "draft" }],
    });
  });

  test("waiting and blocked are keys from active epics", () => {
    const a = epic("alpha", [
      { id: "T01", status: "blocked", priority: "must" },
      { id: "T02", status: "todo", priority: "must", deps: ["T01"] },
    ]);
    const d = epic("d", [{ id: "T01", status: "blocked" }], { status: "draft" });
    expect(report([a, d])).toMatchObject({ waiting: ["alpha/T02"], blocked: ["alpha/T01"] });
  });

  test("entries carry the epic's session and copy source", () => {
    const a = epic("alpha", [{ id: "T01", status: "todo", priority: "must" }], {
      status: "in-progress",
    });
    const session = { harness: "h", claimed: "2026-09-10", branch: "pm/alpha", id: "abc123" };
    const r = buildNext(repoOf([a]), [rowOf(a, { session, worktree: "/ws/manager-pm-alpha" })], {
      claims: "last-fetch",
    });
    expect(r.claims).toBe("last-fetch");
    expect(r.ready[0]).toMatchObject({
      epicStatus: "in-progress",
      session: { harness: "h" },
      source: "worktree manager-pm-alpha",
    });
  });

  test("epicSource names the worktree, the branch or the checkout", () => {
    const a = epic("alpha", []);
    expect(epicSource(rowOf(a, { worktree: "/ws/x-pm-alpha" }))).toBe("worktree x-pm-alpha");
    expect(epicSource(rowOf(a, { from: "pm/alpha" }))).toBe("branch pm/alpha");
    expect(epicSource(rowOf(a))).toBe("checkout");
  });
});

describe("formatNext", () => {
  test("formatNext shows the milestone, the lift with at most three ids, and an owner", () => {
    const a = epic("alpha", [
      { id: "T01", status: "todo", priority: "should" },
      { id: "T02", status: "todo", priority: "should" },
      ...["T03", "T04", "T05", "T06"].map((id) => ({
        id,
        status: "todo",
        priority: "must",
        deps: ["T02"],
      })),
      { id: "T07", status: "in-progress", priority: "must", milestone: "M2" },
      { id: "T08", status: "todo", priority: "could", owner: "dana" },
    ]);
    const text = formatNext(
      buildNext(repoOf([a]), [rowOf(a, { session: { harness: "h", claimed: "x", branch: "b" } })], {
        claims: "none",
      }),
    );
    expect(text).toMatch(/^continue$/m);
    expect(text).toMatch(/^ {2}alpha\/T07\s+Task T07\s+M2\s+must\s+in progress$/m);
    expect(text).toMatch(/^ready \(3 of 3\)$/m);
    expect(text).toMatch(
      /^ {2}1\s+alpha\/T02\s+Task T02\s+M1\s+should\s+unblocks T03, T04, T05 \+1 \(must\)$/m,
    );
    expect(text).toMatch(/^ {2}3\s+alpha\/T08\s+.*could\s+owner: dana$/m);
    expect(text).not.toContain("session");
    expect(text).not.toContain("harness");
  });

  test("formatNext explains an empty list", () => {
    const stuck = epic("alpha", [
      { id: "T03", status: "blocked", priority: "must" },
      { id: "T04", status: "todo", priority: "must", deps: ["T03"] },
      { id: "T05", status: "todo", priority: "must", deps: ["T03"] },
    ]);
    const empty = formatNext(report([stuck]));
    expect(empty).toContain("ready: none");
    expect(empty).not.toMatch(/^continue$/m);
    expect(empty).toContain("not ready: 2 waiting on dependencies, 1 blocked (alpha/T03)");
    const none = formatNext(
      report([epic("d", [{ id: "T01", status: "todo" }], { status: "draft" })]),
    );
    expect(none).toContain("no active epics");
    expect(none).not.toContain("ready: none");
    expect(none).toContain("left out: 1 draft epic");
    const allDone = formatNext(report([epic("alpha", [{ id: "T01", status: "done" }])]));
    expect(allDone).toContain("ready: none");
    expect(allDone).not.toContain("not ready:");
    expect(allDone).not.toContain("left out:");
  });

  test("an active epic left out for dependency errors is not reported as no active epics", () => {
    const cycle = epic(
      "alpha",
      [
        { id: "T02", status: "todo", priority: "must", deps: ["T03"] },
        { id: "T03", status: "todo", priority: "must", deps: ["T02"] },
      ],
      { status: "in-progress" },
    );
    const text = formatNext(report([cycle]));
    expect(text).toContain("ready: none");
    expect(text).not.toContain("no active epics");
    expect(text).toContain("left out: alpha: dependency cycle T02 -> T03 -> T02, run pm check");
  });

  test("formatNext with a cut list says how many it shows", () => {
    const many = epic(
      "alpha",
      Array.from({ length: 14 }, (_, i) => ({
        id: `T${String(i + 1).padStart(2, "0")}`,
        status: "todo",
        priority: "must",
      })),
    );
    expect(formatNext(report([many], { limit: 10 }))).toMatch(/^ready \(10 of 14\)$/m);
  });

  test("the not-ready and left-out lines are null when there is nothing to say", () => {
    const r = report([epic("alpha", [{ id: "T01", status: "todo", priority: "must" }])]);
    expect(notReadyLine(r)).toBeNull();
    expect(leftOutLine(r)).toBeNull();
    expect(
      notReadyLine(
        report([
          epic("a", [
            { id: "T01", status: "todo", deps: ["T02"] },
            { id: "T02", status: "todo" },
          ]),
        ]),
      ),
    ).toBe("not ready: 1 waiting on dependencies");
  });
});
