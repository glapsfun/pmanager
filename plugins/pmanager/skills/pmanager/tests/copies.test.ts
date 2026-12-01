import { describe, expect, test } from "bun:test";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type EpicCopy, listEpicCopies, readEpicCopy } from "../scripts/copies";
import { worktreePath } from "../scripts/worktree";
import {
  exists,
  fixtureFiles,
  gitOk,
  makeTempDir,
  remoteWithClones,
  runPm,
  unclaimedSeed,
  writeTree,
} from "./helpers";

const SLUG = "app-performance";
const T01 = "T01-benchmark-orders.md";
const T02 = "T02-add-order-items-index.md";
const T04 = "T04-restore-pagination.md";

async function run(args: string[], cwd: string) {
  return runPm(args, cwd, { env: { PM_TODAY: "2026-09-15", PM_HARNESS: "test-harness" } });
}

interface Row {
  slug: string;
  status: string;
  done: number;
  total: number;
  remoteOnly: boolean;
}

async function statusRow(cwd: string, slug: string): Promise<Row | undefined> {
  const r = await run(["status", "--json"], cwd);
  return (JSON.parse(r.stdout) as { rows: Row[] }).rows.find((row) => row.slug === slug);
}

async function copyOf(root: string, slug: string): Promise<EpicCopy | undefined> {
  return (await listEpicCopies(root)).find((c) => c.slug === slug);
}

async function setTaskStatus(root: string, slug: string, file: string, to: string): Promise<void> {
  const p = join(root, "docs/pm", slug, "tasks", file);
  await writeFile(p, (await readFile(p, "utf8")).replace(/^status: \S+$/m, `status: ${to}`));
}

/** The fixture epic's files under another slug. */
async function epicAs(slug: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [path, text] of Object.entries(await fixtureFiles())) {
    if (path.startsWith(`docs/pm/${SLUG}/`)) {
      out[path.replace(`docs/pm/${SLUG}/`, `docs/pm/${slug}/`)] = text.replaceAll(SLUG, slug);
    }
  }
  return out;
}

/** Commits an edit on a branch without checking it out in `repo`'s own worktree. */
async function commitOn(
  repo: string,
  branch: string,
  edit: (dir: string) => Promise<void>,
  opts: { create?: boolean; push?: boolean } = {},
): Promise<void> {
  const tmp = join(await makeTempDir("copies-wt"), "wt");
  await gitOk(
    ["worktree", "add", "-q", ...(opts.create ? ["-b", branch, tmp, "main"] : [tmp, branch])],
    repo,
  );
  await edit(tmp);
  await gitOk(["add", "-A"], tmp);
  await gitOk(["commit", "-q", "-m", `edit ${branch}`], tmp);
  await gitOk(["worktree", "remove", "--force", tmp], repo);
  if (opts.push) await gitOk(["push", "-q", "origin", branch], repo);
}

describe("listEpicCopies and pm status read each epic from its latest copy", () => {
  test("worktree copy wins over the checkout copy", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    expect((await run(["claim", SLUG], a)).code).toBe(0);
    const wt = worktreePath(a, SLUG);
    await setTaskStatus(wt, SLUG, T01, "done");
    expect(await copyOf(a, SLUG)).toMatchObject({ source: "worktree", dir: wt });
    expect((await statusRow(a, SLUG))?.done).toBe(1);
  });

  test("a released, unmerged epic is read from pm/<slug> with no checkout copy", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const files = await epicAs("brand-new");
    await commitOn(a, "pm/brand-new", (d) => writeTree(d, files), { create: true, push: true });
    expect(await exists(join(a, "docs/pm/brand-new"))).toBe(false);
    expect(await copyOf(a, "brand-new")).toEqual({
      slug: "brand-new",
      source: "branch",
      ref: "pm/brand-new",
    });
    const row = await statusRow(a, "brand-new");
    expect(row?.total).toBe(4);
    expect(row?.status).toBe("in-progress");
    expect(row?.remoteOnly).toBe(true);
  });

  test("an unmerged branch beats main's older copy", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await commitOn(a, `pm/${SLUG}`, (d) => setTaskStatus(d, SLUG, T01, "done"), {
      create: true,
      push: true,
    });
    expect(await copyOf(a, SLUG)).toMatchObject({ source: "branch", ref: `pm/${SLUG}` });
    const row = await statusRow(a, SLUG);
    expect(row?.done).toBe(1);
    // main has the epic, so the claim is [remote], not [remote-only]
    expect(row?.remoteOnly).toBe(false);
  });

  test("local pm/<slug> behind origin reads origin; diverged reads local", async () => {
    const { a, b } = await remoteWithClones(await unclaimedSeed());
    await commitOn(a, `pm/${SLUG}`, (d) => setTaskStatus(d, SLUG, T01, "done"), {
      create: true,
      push: true,
    });
    await gitOk(["fetch", "-q", "origin"], b);
    await gitOk(["branch", "-q", `pm/${SLUG}`, `origin/pm/${SLUG}`], b);
    await commitOn(a, `pm/${SLUG}`, (d) => setTaskStatus(d, SLUG, T02, "done"), { push: true });
    await gitOk(["fetch", "-q", "origin"], b);
    expect(await copyOf(b, SLUG)).toMatchObject({ source: "origin", ref: `origin/pm/${SLUG}` });
    expect((await statusRow(b, SLUG))?.done).toBe(2);

    await commitOn(b, `pm/${SLUG}`, (d) => setTaskStatus(d, SLUG, T04, "done"));
    const local = await copyOf(b, SLUG);
    expect(local).toMatchObject({ source: "branch", ref: `pm/${SLUG}` });
    if (!local) throw new Error("no copy");
    const epic = await readEpicCopy(b, local);
    const status = (id: string) => epic.tasks.find((t) => t.id === id)?.frontmatter.status;
    expect([status("T01"), status("T02"), status("T04")]).toEqual(["done", "todo", "done"]);
    expect(epic.source).toBe("branch");
  });

  test("an epic only on origin/pm/<slug> gets its real counts", async () => {
    const { a, b } = await remoteWithClones(await unclaimedSeed());
    const files = await epicAs("brand-new");
    await commitOn(a, "pm/brand-new", (d) => writeTree(d, files), { create: true, push: true });
    await gitOk(["fetch", "-q", "origin"], b);
    expect(await copyOf(b, "brand-new")).toEqual({
      slug: "brand-new",
      source: "origin",
      ref: "origin/pm/brand-new",
    });
    const row = await statusRow(b, "brand-new");
    expect(row?.total).toBe(4);
    expect(row?.remoteOnly).toBe(true);
  });

  test("a branch merged into HEAD is skipped and the checkout copy wins", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await commitOn(a, `pm/${SLUG}`, (d) => setTaskStatus(d, SLUG, T01, "done"), {
      create: true,
      push: true,
    });
    await gitOk(["merge", "-q", "--ff-only", `pm/${SLUG}`], a);
    await setTaskStatus(a, SLUG, T02, "done");
    await gitOk(["commit", "-q", "-am", "later edit on main"], a);
    expect(await copyOf(a, SLUG)).toEqual({ slug: SLUG, source: "checkout", dir: a });
    expect((await statusRow(a, SLUG))?.done).toBe(2);
  });

  test("a deleted worktree directory falls through to the branch", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    expect((await run(["claim", SLUG], a)).code).toBe(0);
    const wt = worktreePath(a, SLUG);
    await setTaskStatus(wt, SLUG, T01, "done");
    await gitOk(["commit", "-q", "-am", "T01 done"], wt);
    await rm(wt, { recursive: true, force: true });
    expect(await copyOf(a, SLUG)).toMatchObject({ source: "branch", ref: `pm/${SLUG}` });
    expect((await statusRow(a, SLUG))?.done).toBe(1);
  });

  test("a claim branch without an epic.md still lists", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await commitOn(a, "pm/ghost", (d) => writeTree(d, { "docs/pm/ghost/notes.md": "# notes\n" }), {
      create: true,
      push: true,
    });
    const row = await statusRow(a, "ghost");
    expect(row?.status).toBe("unknown");
    expect(row?.remoteOnly).toBe(true);
  });

  test("a squash-merged branch left behind does not hide later changes on main", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await commitOn(a, `pm/${SLUG}`, (d) => setTaskStatus(d, SLUG, T01, "done"), {
      create: true,
      push: true,
    });
    await gitOk(["merge", "-q", "--squash", `pm/${SLUG}`], a);
    await gitOk(["commit", "-q", "-m", "squash"], a);
    await gitOk(["push", "-q", "origin", "main"], a);
    await gitOk(["push", "-q", "origin", "--delete", `pm/${SLUG}`], a);
    await gitOk(["fetch", "-q", "--prune", "origin"], a);
    await setTaskStatus(a, SLUG, T02, "done");
    await gitOk(["commit", "-q", "-am", "later edit on main"], a);
    expect(await copyOf(a, SLUG)).toEqual({ slug: SLUG, source: "checkout", dir: a });
    expect((await statusRow(a, SLUG))?.done).toBe(2);
  });

  test("a lingering squash-merged local branch does not hide a live claim on origin", async () => {
    const { a, b } = await remoteWithClones(await unclaimedSeed());
    await commitOn(a, `pm/${SLUG}`, (d) => setTaskStatus(d, SLUG, T01, "done"), {
      create: true,
      push: true,
    });
    await gitOk(["merge", "-q", "--squash", `pm/${SLUG}`], a);
    await gitOk(["commit", "-q", "-m", "squash"], a);
    await gitOk(["push", "-q", "origin", "main"], a);
    await gitOk(["push", "-q", "origin", "--delete", `pm/${SLUG}`], a);
    await gitOk(["pull", "-q", "origin", "main"], b);
    await commitOn(b, `pm/${SLUG}`, (d) => setTaskStatus(d, SLUG, T02, "done"), {
      create: true,
      push: true,
    });
    await gitOk(["fetch", "-q", "origin"], a);
    expect(await copyOf(a, SLUG)).toMatchObject({ source: "origin", ref: `origin/pm/${SLUG}` });
    expect((await statusRow(a, SLUG))?.done).toBe(2);
  });

  test("a claim on an epic main already has keeps [remote], not [remote-only]", async () => {
    const { a, b } = await remoteWithClones(await unclaimedSeed());
    expect((await run(["claim", SLUG], a)).code).toBe(0);
    const row = await statusRow(b, SLUG);
    expect(row?.remoteOnly).toBe(false);
    expect((await run(["status"], b)).stdout).toMatch(/\[remote\](?!-only)/);
  });

  test("status names the branch it read an epic from", async () => {
    const { a, b } = await remoteWithClones(await unclaimedSeed());
    const files = await epicAs("brand-new");
    await commitOn(a, "pm/brand-new", (d) => writeTree(d, files), { create: true, push: true });
    const local = await run(["status", "--json"], a);
    const row = (JSON.parse(local.stdout) as { rows: (Row & { from: string | null })[] }).rows.find(
      (r) => r.slug === "brand-new",
    );
    expect(row?.from).toBe("pm/brand-new");
    expect((await run(["status"], a)).stdout).toContain("\n  from: pm/brand-new\n");
    expect((await run(["status"], b)).stdout).toContain(
      "\n  from: origin/pm/brand-new (as last fetched)\n",
    );
    const app = (JSON.parse(local.stdout) as { rows: (Row & { from: string | null })[] }).rows.find(
      (r) => r.slug === SLUG,
    );
    expect(app?.from).toBeNull();
  });

  test("handoff and verify read a branch-only epic from its branch", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const files = await epicAs("brand-new");
    await commitOn(a, "pm/brand-new", (d) => writeTree(d, files), { create: true, push: true });
    const handoff = await run(["handoff", "brand-new", "T01"], a);
    expect(handoff.code).toBe(0);
    expect(handoff.stdout).toContain(
      "pm/brand-new:docs/pm/brand-new/tasks/T01-benchmark-orders.md",
    );
    expect((await run(["verify", "brand-new", "T01"], a)).code).toBe(0);
  });

  test("listEpicCopies and readEpicCopy run no fetch", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const files = await epicAs("brand-new");
    await commitOn(a, "pm/brand-new", (d) => writeTree(d, files), { create: true, push: true });
    const marker = join(await makeTempDir("copies-spy"), "fetched");
    const spy = join(await makeTempDir("copies-spy"), "upload-pack.sh");
    await writeFile(spy, `#!/bin/sh\ntouch ${marker}\nexit 1\n`, { mode: 0o755 });
    await gitOk(["config", "remote.origin.uploadpack", spy], a);
    for (const copy of await listEpicCopies(a)) await readEpicCopy(a, copy);
    expect(await exists(marker)).toBe(false);
    // the spy does catch a fetch, so its silence above means something
    await gitOk(["fetch", "-q", "origin"], a).catch(() => undefined);
    expect(await exists(marker)).toBe(true);
  });
});
