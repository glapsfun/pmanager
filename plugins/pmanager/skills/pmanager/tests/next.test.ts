import { describe, expect, test } from "bun:test";
import { parseDoc } from "../scripts/contract";
import { dependencyError, nextTask, rankEpic } from "../scripts/next";
import type { EpicRecord, TaskDoc } from "../scripts/repo";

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
