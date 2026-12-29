import { expect, test } from "bun:test";
import { readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { readBoard } from "../scripts/board";
import { renderTaskTable } from "../scripts/render";
import { loadPmRepo } from "../scripts/repo";
import type { RemoteState } from "../scripts/status";
import { worktreePath } from "../scripts/worktree";
import {
  epicAs,
  gitOk,
  initGitRepo,
  makeTempDir,
  remoteWithClones,
  runPm,
  unclaimedSeed,
  writeTree,
} from "./helpers";

const ENV = { env: { PM_TODAY: "2026-09-15", PM_HARNESS: "test-harness" } };
const T01 = "T01-benchmark-orders.md";
const T02 = "T02-add-order-items-index.md";
const T03 = "T03-batch-item-queries.md";
const T04 = "T04-restore-pagination.md";

/** Two epics whose tasks share the ids T01 to T04. */
async function workspace(): Promise<string> {
  const { a } = await remoteWithClones({
    ...(await unclaimedSeed()),
    ...(await epicAs("checkout-redesign")),
  });
  return a;
}

function read(root: string, remote: RemoteState = "ok") {
  return readBoard(
    root,
    { remote, fetchedAt: null },
    { staleDays: 14, today: "2026-09-15", now: new Date("2026-09-15T12:00:00Z") },
  );
}

function replaceSection(text: string, heading: string, body: string): string {
  const re = new RegExp(`(^## ${heading}\\n)[\\s\\S]*?(?=^## |(?![\\s\\S]))`, "m");
  return text.replace(re, `$1\n${body}\n\n`);
}

async function setTask(
  root: string,
  slug: string,
  file: string,
  change: { status?: string; notes?: string; criteria?: string },
): Promise<void> {
  const p = join(root, "docs/pm", slug, "tasks", file);
  let text = await readFile(p, "utf8");
  if (change.status) text = text.replace(/^status: \S+$/m, `status: ${change.status}`);
  if (change.notes !== undefined) text = replaceSection(text, "Notes", change.notes);
  if (change.criteria !== undefined) {
    text = replaceSection(text, "Acceptance criteria", change.criteria);
  }
  await writeFile(p, text);
}

test("tasks that share an id stay distinct by key", async () => {
  const s = await read(await workspace());
  expect(s.tasks.map((t) => t.key)).toContain("app-performance/T01");
  expect(s.tasks.map((t) => t.key)).toContain("checkout-redesign/T01");
  expect(s.tasks).toHaveLength(8);
});

test("epics agree with pm status for the same files", async () => {
  const root = await workspace();
  await setTask(root, "app-performance", T01, { status: "done", criteria: "- [x] a" });
  await setTask(root, "app-performance", T03, {
    status: "blocked",
    notes: "Blocked on: DBA review",
  });
  const rows = JSON.parse((await runPm(["status", "--json"], root, ENV)).stdout).rows as {
    slug: string;
    done: number;
    total: number;
    blocked: string[];
    next: { id: string } | null;
    status: string;
  }[];
  const s = await read(root);
  expect(rows.length).toBe(2);
  for (const row of rows) {
    const e = s.epics.find((x) => x.slug === row.slug);
    expect([e?.done, e?.total, e?.blocked, e?.next?.id ?? null, e?.status]).toEqual([
      row.done,
      row.total,
      row.blocked,
      row.next?.id ?? null,
      row.status,
    ]);
  }
});

test("task status agrees with the rendered plan task table", async () => {
  const root = await workspace();
  await setTask(root, "checkout-redesign", T02, { status: "in-progress" });
  const s = await read(root);
  let rows = 0;
  for (const epic of (await loadPmRepo(root)).epics) {
    for (const line of renderTaskTable(epic).split("\n")) {
      const cells = line.split("|").map((c) => c.trim());
      if (!/^T\d+$/.test(cells[1] ?? "")) continue;
      rows++;
      const task = s.tasks.find((t) => t.key === `${epic.slug}/${cells[1]}`);
      expect(task?.status).toBe(cells[6] as never);
    }
  }
  expect(rows).toBe(8);
});

test("waiting lists unfinished deps and counts a descoped dep", async () => {
  const root = await workspace();
  await setTask(root, "app-performance", T01, { status: "descoped" });
  const t02 = (await read(root)).tasks.find((t) => t.key === "app-performance/T02");
  expect(t02?.waiting).toEqual(["T01"]);
  expect(t02?.deps[0]?.status).toBe("descoped");
  expect(t02?.next).toBe(false);
});

test("next marks the task pm status names", async () => {
  const s = await read(await workspace());
  expect(s.tasks.filter((t) => t.epic === "app-performance" && t.next).map((t) => t.id)).toEqual([
    "T01",
  ]);
});

test("blocker is the last Notes paragraph; empty Notes gives null", async () => {
  const root = await workspace();
  await setTask(root, "app-performance", T03, {
    status: "blocked",
    notes: "Context.\n\nBlocked on: DBA review",
  });
  await setTask(root, "checkout-redesign", T03, { status: "blocked", notes: "" });
  const s = await read(root);
  expect(s.tasks.find((t) => t.key === "app-performance/T03")?.blocker).toBe(
    "Blocked on: DBA review",
  );
  expect(s.tasks.find((t) => t.key === "checkout-redesign/T03")?.blocker).toBeNull();
});

test("criteria counts checked boxes and notices unverified", async () => {
  const root = await workspace();
  await setTask(root, "app-performance", T01, {
    status: "done",
    criteria: "- [x] a\n- [ ] b\n\n**unverified** - b: CI only",
  });
  const t = (await read(root)).tasks.find((x) => x.key === "app-performance/T01");
  expect(t?.criteria).toEqual({ checked: 1, total: 2, unverified: true });
});

test("unplaceable tasks are problems, never dropped", async () => {
  const root = await workspace();
  const dir = join(root, "docs/pm/app-performance/tasks");
  await writeFile(join(dir, "T05-plain.md"), "# no fence\n");
  await writeFile(join(dir, "T06-bad.md"), "---\nstatus todo\n---\n# x\n");
  await writeFile(join(dir, "T07-odd.md"), "---\nid: T07\nstatus: started\n---\n# x\n");
  await writeFile(join(dir, "T08-crlf.md"), "---\r\nid: T08\r\nstatus: todo\r\n---\r\n# x\r\n");
  await writeTree(root, {
    "docs/pm/orphan/tasks/T01-x.md": "---\nid: T01\nstatus: todo\n---\n# x\n",
  });
  const s = await read(root);
  const file = (name: string) => `docs/pm/app-performance/tasks/${name}`;
  expect(s.problems).toEqual(
    expect.arrayContaining([
      { epic: "app-performance", file: file("T05-plain.md"), reason: "no frontmatter" },
      { epic: "app-performance", file: file("T06-bad.md"), reason: "frontmatter can't be parsed" },
      {
        epic: "app-performance",
        file: file("T07-odd.md"),
        reason: 'status "started" is not a task status',
      },
      { epic: "app-performance", file: file("T08-crlf.md"), reason: "no frontmatter" },
      { epic: "orphan", file: "docs/pm/orphan/epic.md", reason: "no epic.md" },
    ]),
  );
  for (const id of ["T05", "T06", "T07", "T08"]) {
    expect(s.tasks.some((t) => t.key === `app-performance/${id}`)).toBe(false);
  }
});

test("a claimed epic is read from its worktree, uncommitted edits included", async () => {
  const root = await workspace();
  expect((await runPm(["claim", "app-performance", "--harness", "h"], root, ENV)).code).toBe(0);
  const wt = worktreePath(root, "app-performance");
  await setTask(wt, "app-performance", T01, { status: "in-progress" });
  const s = await read(root);
  expect(s.epics.find((e) => e.slug === "app-performance")?.source).toBe(
    `worktree ${basename(wt)}`,
  );
  expect(s.tasks.find((t) => t.key === "app-performance/T01")?.status).toBe("in-progress");
});

test("a missing worktree is flagged only while git still registers it", async () => {
  const root = await workspace();
  expect((await runPm(["claim", "app-performance", "--harness", "h"], root, ENV)).code).toBe(0);
  const wt = worktreePath(root, "app-performance");
  await rm(wt, { recursive: true, force: true });
  await gitOk(["branch", "pm/checkout-redesign"], root);
  const s = await read(root);
  expect(s.epics.find((e) => e.slug === "app-performance")?.missingWorktree).toBe(wt);
  expect(s.epics.find((e) => e.slug === "checkout-redesign")?.missingWorktree).toBeNull();
});

test("with origin unreachable there are no remote claims", async () => {
  const s = await read(await workspace(), "unreachable");
  expect(s.remote).toBe("unreachable");
  expect(s.epics.every((e) => !e.remoteClaim)).toBe(true);
});

test("no docs/pm gives an empty board", async () => {
  const lone = await makeTempDir("lone");
  await initGitRepo(lone);
  const s = await read(lone, "none");
  expect([s.epics, s.tasks, s.problems]).toEqual([[], [], []]);
});

test("version changes only when content changes", async () => {
  const root = await workspace();
  const one = await read(root);
  expect((await read(root)).version).toBe(one.version);
  await setTask(root, "app-performance", T04, { status: "in-progress" });
  expect((await read(root)).version).not.toBe(one.version);
});

test("the snapshot carries the workspace, read time and safe body HTML", async () => {
  const root = await workspace();
  const s = await read(root);
  expect(s.workspace).toBe(basename(root));
  expect(s.readAt).toBe("2026-09-15T12:00:00.000Z");
  const t02 = s.tasks.find((t) => t.key === "app-performance/T02");
  expect(t02?.file).toBe(`docs/pm/app-performance/tasks/${T02}`);
  expect(t02?.html).toContain("<h2>Context</h2>");
  expect(t02?.html).not.toContain("<h1");
});

test("the snapshot's next list agrees with pm status and the next marker", async () => {
  const root = await workspace();
  await setTask(root, "checkout-redesign", T01, { status: "done" });
  const s = await read(root);
  const named = s.epics.filter((e) => e.next !== null);
  expect(named.length).toBeGreaterThan(1);
  for (const e of named) {
    expect(s.next.ready.find((x) => x.epic === e.slug)?.id).toBe(e.next?.id as string);
    expect(s.tasks.find((t) => t.epic === e.slug && t.next)?.id).toBe(e.next?.id as string);
  }
});

test("a claimed epic's worktree edit moves it into continue", async () => {
  const root = await workspace();
  expect((await runPm(["claim", "app-performance", "--harness", "h"], root, ENV)).code).toBe(0);
  await setTask(worktreePath(root, "app-performance"), "app-performance", T01, {
    status: "in-progress",
  });
  const s = await read(root);
  expect(s.next.continuing.map((e) => e.key)).toContain("app-performance/T01");
});
