import { describe, expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "../scripts/pm";
import { worktreeFor, worktreePath } from "../scripts/worktree";
import {
  copyFixture,
  exists,
  gitOk,
  initGitRepo,
  installPreReceiveHook,
  makeTempDir,
  remoteWithClones,
  runPm,
  unclaimedSeed,
  writeTree,
} from "./helpers";

async function run(args: string[], cwd: string, env: Record<string, string> = {}) {
  return runPm(args, cwd, { env: { PM_TODAY: "2026-09-15", PM_HARNESS: "test-harness", ...env } });
}

const sid = (stdout: string) => /session: ([0-9a-f]{6})/.exec(stdout)?.[1] ?? "missing";

async function localRepo() {
  const root = await makeTempDir("cli");
  await copyFixture(root);
  await initGitRepo(root);
  await gitOk(["add", "-A"], root);
  await gitOk(["commit", "-q", "-m", "seed"], root);
  return root;
}

describe("environment", () => {
  test("no command → usage, exit 2", async () => {
    const r = await run([], await localRepo());
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("usage");
  });
  test("not a git repo → exit 2", async () => {
    const r = await run(["check"], await makeTempDir("nogit"));
    expect(r.code).toBe(2);
  });
  test("no docs/pm → exit 2", async () => {
    const dir = await makeTempDir("nopm");
    await initGitRepo(dir);
    const r = await run(["check"], dir);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("no docs/pm");
  });
});

describe("check", () => {
  test("check --epic reports E-REF-005 and exits 1; plain check does not", async () => {
    const root = await localRepo();
    const p = join(root, "docs/pm/app-performance/tasks/T02-add-order-items-index.md");
    await writeFile(p, (await readFile(p, "utf8")).replace("depends-on: [T01]", "depends-on: []"));
    // The edit changes plan.md's rendered task table; render it so only E-REF-005 is in question.
    expect((await run(["render"], root)).code).toBe(0);
    const epic = await run(["check", "--epic", "app-performance"], root);
    expect(epic.code).toBe(1);
    expect(epic.stdout).toContain("E-REF-005");
    const plain = await run(["check"], root);
    expect(plain.code).toBe(0);
    expect(plain.stdout).not.toContain("E-REF-005");
  });
  test("check --epic with an unknown slug exits 2 and names it", async () => {
    const r = await run(["check", "--epic", "app-perfromance"], await localRepo());
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("unknown epic app-perfromance");
  });
  test("clean fixture exits 0", async () => {
    const r = await run(["check"], await localRepo());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("OK");
  });
  test("error exits 1 and --json is parseable; nothing written", async () => {
    const root = await localRepo();
    const p = join(root, "docs/pm/app-performance/tasks/T04-restore-pagination.md");
    await Bun.write(p, (await readFile(p, "utf8")).replace("status: todo", "status: done"));
    const r = await run(["check", "--json"], root);
    expect(r.code).toBe(1);
    const parsed = JSON.parse(r.stdout) as {
      ok: boolean;
      errors: number;
      findings: Array<{ rule: string }>;
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.errors).toBeGreaterThan(0);
    expect(parsed.findings.map((f) => f.rule)).toContain("E-RND-001");
    const after = await readFile(join(root, "docs/pm/INDEX.md"), "utf8");
    expect(after).toContain("| 0/4 |");
  });
});

describe("render", () => {
  test("rewrites stale views, then check passes", async () => {
    const root = await localRepo();
    const p = join(root, "docs/pm/app-performance/tasks/T01-benchmark-orders.md");
    await Bun.write(p, (await readFile(p, "utf8")).replace("status: todo", "status: in-progress"));
    const r = await run(["render", "--json"], root);
    expect(r.code).toBe(0);
    const parsed = JSON.parse(r.stdout) as { written: string[] };
    expect(parsed.written.length).toBe(1);
    expect((await run(["check"], root)).code).toBe(0);
  });
});

describe("status and handoff", () => {
  test("status without remote", async () => {
    const r = await run(["status", "--json"], await localRepo());
    expect(r.code).toBe(0);
    const parsed = JSON.parse(r.stdout) as {
      remote: string;
      rows: Array<{ slug: string; type: string; primaryMetric: string }>;
      memo: { path: string; context: string } | null;
    };
    expect(parsed.remote).toBe("none");
    expect(parsed.rows[0]?.slug).toBe("app-performance");
    expect(parsed.rows[0]?.type).toBe("bug");
    expect(parsed.rows[0]?.primaryMetric).toBe("p95 /orders < 500ms");
    expect(parsed.memo?.path).toBe("docs/pm/pmanager-memo.md");
    expect(parsed.memo?.context).toContain("## 4. Conventions & constraints");
    expect(parsed.memo?.context).not.toContain("pm:log:start");
  });
  test("status text ends with the memo block", async () => {
    const r = await run(["status"], await localRepo());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("\nmemo: docs/pm/pmanager-memo.md\n# PManager memo\n");
    expect(r.stdout.trimEnd().endsWith("All schema changes need DBA review.")).toBe(true);
  });
  test("handoff prints the brief; unknown task exits 2", async () => {
    const root = await localRepo();
    const ok = await run(["handoff", "app-performance", "T01"], root);
    expect(ok.code).toBe(0);
    expect(ok.stdout).toContain("# Handoff — Fix orders page latency / T01");
    const bad = await run(["handoff", "app-performance", "T99"], root);
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("unknown task T99");
  });
});

describe("claim through the CLI", () => {
  test("claim renders the session into INDEX and second claim exits 1", async () => {
    const { a, b } = await remoteWithClones(await unclaimedSeed());
    const first = await run(["claim", "app-performance"], a);
    expect(first.code).toBe(0);
    const wt = worktreePath(a, "app-performance");
    expect(await readFile(join(wt, "docs/pm/INDEX.md"), "utf8")).toContain(
      "test-harness · 2026-09-15",
    );
    expect((await run(["check", "--epic", "app-performance"], a)).code).toBe(0);
    const second = await run(["claim", "app-performance", "--harness", "pi"], b);
    expect(second.code).toBe(1);
    expect(second.stdout).toContain("owned by test-harness");
    const status = await run(["status", "--json"], b);
    const parsed = JSON.parse(status.stdout) as {
      remote: string;
      rows: Array<{ remoteClaim: boolean; session: { harness: string } | null }>;
    };
    expect(parsed.remote).toBe("ok");
    expect(parsed.rows[0]?.remoteClaim).toBe(true);
    expect(parsed.rows[0]?.session?.harness).toBe("test-harness");
    const rel = await run(["release", "app-performance", "--session", sid(first.stdout)], a);
    expect(rel.code).toBe(0);
  });

  test("status in another clone lists an epic that exists only on a claim branch", async () => {
    const { a, b } = await remoteWithClones(await unclaimedSeed());
    const epic = (await readFile(join(a, "docs/pm/app-performance/epic.md"), "utf8")).replaceAll(
      "app-performance",
      "brand-new",
    );
    await Bun.write(join(a, "docs/pm/brand-new/epic.md"), epic);
    expect((await run(["claim", "brand-new"], a)).code).toBe(0);
    const status = await run(["status", "--json"], b);
    const parsed = JSON.parse(status.stdout) as {
      rows: Array<{ slug: string; remoteOnly: boolean; session: { harness: string } | null }>;
    };
    const row = parsed.rows.find((r) => r.slug === "brand-new");
    expect(row?.remoteOnly).toBe(true);
    expect(row?.session?.harness).toBe("test-harness");
  });

  test("a failed render push after a successful claim exits 1 and names the retry", async () => {
    const { bare, a } = await remoteWithClones(await unclaimedSeed());
    // Reject only the follow-up render commit; the claim push itself succeeds.
    await installPreReceiveHook(
      bare,
      'while read old new ref; do msg=$(git log -1 --format=%s "$new"); case "$msg" in *"render after"*) echo "no render pushes" >&2; exit 1;; esac; done; exit 0',
    );
    const r = await run(["claim", "app-performance"], a);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("claimed by test-harness");
    expect(r.stdout).toContain("push failed");
    expect(r.stdout).toContain("retry with: git push origin pm/app-performance");
    expect(await gitOk(["log", "-1", "--format=%s"], worktreePath(a, "app-performance"))).toContain(
      "render after claim",
    );
    const j = await run(["release", "app-performance", "--json", "--session", sid(r.stdout)], a);
    const parsed = JSON.parse(j.stdout) as { ok: boolean; renderPush: { ok: boolean } };
    expect(parsed.ok).toBe(true);
    expect(parsed.renderPush.ok).toBe(false);
    expect(j.code).toBe(1);
  });

  test("release by a different harness exits 1 unless --force", async () => {
    const { a, b } = await remoteWithClones(await unclaimedSeed());
    expect((await run(["claim", "app-performance"], a)).code).toBe(0);
    await gitOk(["fetch", "-q", "origin"], b);
    await gitOk(["checkout", "-q", "-b", "pm/app-performance", "origin/pm/app-performance"], b);
    const refused = await run(["release", "app-performance", "--harness", "pi"], b);
    expect(refused.code).toBe(1);
    expect(refused.stdout).toContain("owned by test-harness");
    const forced = await run(["release", "app-performance", "--harness", "pi", "--force"], b);
    expect(forced.code).toBe(0);
    const status = await run(["status", "--json"], a);
    const parsed = JSON.parse(status.stdout) as { rows: Array<{ session: unknown }> };
    expect(parsed.rows[0]?.session).toBeNull();
  });
});

describe("verify", () => {
  test("prints the per-criterion report, exit 0", async () => {
    const root = await localRepo();
    const r = await run(["verify", "app-performance", "T02"], root);
    expect(r.code).toBe(0);
    expect(r.stdout.split("\n")[0]).toMatch(
      /^verify: app-performance T02 · repos: \. · since 2026-09-01 \(root, epic created\) · \d+ms$/,
    );
    expect(r.stdout).toContain("- [ ] Migration file exists and applies cleanly");
    expect(r.stdout).toContain(
      "gaps: git@github.com:glapsfun/webshop.git not checked out on this machine",
    );
    expect(r.stdout).toContain("gaps: no mapped repos; inspected the orchestration repo");
  });
  test("--json mirrors the report", async () => {
    const root = await localRepo();
    const r = await run(
      ["verify", "app-performance", "T02", "--json", "--files", "app/app.py"],
      root,
    );
    expect(r.code).toBe(0);
    const j = JSON.parse(r.stdout);
    expect(j.slug).toBe("app-performance");
    expect(j.task).toBe("T02");
    expect(j.criteria).toHaveLength(2);
    expect(Object.keys(j.scope).sort()).toEqual([
      "commits",
      "files",
      "testsTouched",
      "uncommitted",
    ]);
    expect(j.repos[0].since.reason).toBe("epic created");
  });
  test("--since REF is honoured; an unresolvable ref is exit 2", async () => {
    const root = await localRepo();
    const r = await run(["verify", "app-performance", "T02", "--since", "HEAD", "--json"], root);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).repos[0].since.reason).toBe("--since");
    const bad = await run(["verify", "app-performance", "T02", "--since", "nope"], root);
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("--since nope");
  });
  test("exit 2 on unknown epic, unknown task, missing args, bad --limit, unknown --repo, non-git --repo path", async () => {
    const root = await localRepo();
    const noEpic = await run(["verify", "nope", "T02"], root);
    expect(noEpic.code).toBe(2);
    expect(noEpic.stderr).toContain("unknown epic nope");
    const noTask = await run(["verify", "app-performance", "T99"], root);
    expect(noTask.code).toBe(2);
    expect(noTask.stderr).toContain("unknown task T99 in app-performance");
    expect((await run(["verify", "app-performance"], root)).code).toBe(2);
    expect((await run(["verify", "app-performance", "T02", "--limit", "0"], root)).code).toBe(2);
    const unknown = await run(["verify", "app-performance", "T02", "--repo", "nope"], root);
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain("known names in docs/pm/.local/repos.json");
    const plain = await makeTempDir("plain");
    const notGit = await run(["verify", "app-performance", "T02", "--repo", plain], root);
    expect(notGit.code).toBe(2);
    expect(notGit.stderr).toContain("not inside a git repository");
    const twice = await run(
      ["verify", "app-performance", "T02", "--repo", ".", "--repo", "."],
      root,
    );
    expect(twice.code).toBe(2);
    expect(twice.stderr).toContain("verify takes one --repo");
  });
  test("usage lists verify", async () => {
    const r = await run([], await localRepo());
    expect(r.stderr).toContain("verify <slug> <task-id>");
    expect(r.stderr).toContain("--since REF");
    expect(r.stderr).toContain("--files P");
  });
});

describe("worktrees", () => {
  test("projects is reserved like log: claiming it is a usage error", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    for (const slug of ["log", "projects"]) {
      const r = await run(["claim", slug, "--draft", "--title", "T", "--type", "feature"], a);
      expect(r.code).toBe(2);
    }
  });
  test("claim prints the worktree path and leaves the checkout on main", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const r = await run(["claim", "app-performance"], a);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`worktree: ${worktreePath(a, "app-performance")}`);
    expect((await gitOk(["rev-parse", "--abbrev-ref", "HEAD"], a)).trim()).toBe("main");
  });
  test("claim --json carries the worktree field", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const r = await run(["claim", "app-performance", "--json"], a);
    expect(JSON.parse(r.stdout).worktree).toBe(worktreePath(a, "app-performance"));
    expect(JSON.parse(r.stdout).session).toMatch(/^[0-9a-f]{6}$/);
  });
  test("claim --draft --json carries the session field", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const r = await run(
      ["claim", "csv-export", "--draft", "--title", "CSV export", "--type", "feature", "--json"],
      a,
    );
    expect(JSON.parse(r.stdout).session).toMatch(/^[0-9a-f]{6}$/);
  });
  test("a hook-rejected draft claim prints its session id; the pushed branch is still owned", async () => {
    const { bare, a } = await remoteWithClones(await unclaimedSeed());
    await installPreReceiveHook(bare, 'echo "rejected by policy" >&2; exit 1');
    const r = await run(
      ["claim", "csv-export", "--draft", "--title", "CSV export", "--type", "feature"],
      a,
    );
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("push of pm/csv-export failed");
    const id = sid(r.stdout);
    expect(id).toMatch(/^[0-9a-f]{6}$/);
    await installPreReceiveHook(bare, "exit 0");
    const wt = worktreePath(a, "csv-export");
    await gitOk(["push", "origin", "pm/csv-export"], wt);
    const ok = await run(["render", "--epic", "csv-export", "--session", id], a);
    expect(ok.code).toBe(0);
    const refused = await run(["release", "csv-export"], a);
    expect(refused.code).toBe(1);
    expect(refused.stdout).toContain(`session ${id}`);
  });
  test("a hook-rejected claim prints its session id", async () => {
    const { bare, a } = await remoteWithClones(await unclaimedSeed());
    await installPreReceiveHook(bare, 'echo "rejected by policy" >&2; exit 1');
    const r = await run(["claim", "app-performance"], a);
    expect(r.code).toBe(1);
    expect(sid(r.stdout)).toMatch(/^[0-9a-f]{6}$/);
  });
  test("a hook-rejected claim --json carries the session id", async () => {
    const { bare, a } = await remoteWithClones(await unclaimedSeed());
    await installPreReceiveHook(bare, 'echo "rejected by policy" >&2; exit 1');
    const j = await run(["claim", "app-performance", "--json"], a);
    expect(j.code).toBe(1);
    expect(JSON.parse(j.stdout).session).toMatch(/^[0-9a-f]{6}$/);
  });
  test("render --epic --json reports an ownership refusal as json", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await run(["claim", "app-performance"], a);
    const r = await run(["render", "--epic", "app-performance", "--json"], a);
    expect(r.code).toBe(1);
    const parsed = JSON.parse(r.stdout) as { ok: boolean; reason: string; message: string };
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe("not-owner");
    expect(parsed.message).toContain("owned by test-harness");
  });
  test("render --epic writes in the worktree, not the checkout", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const c = await run(["claim", "app-performance"], a);
    const r = await run(["render", "--epic", "app-performance", "--session", sid(c.stdout)], a);
    expect(r.code).toBe(0);
    const wtIndex = join(worktreePath(a, "app-performance"), "docs", "pm", "INDEX.md");
    expect(await readFile(wtIndex, "utf8")).toContain("app-performance");
  });
  test("research, handoff and verify inside the worktree read the main checkout's repo map", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await run(["claim", "app-performance"], a);
    const target = await makeTempDir("webshop");
    await writeTree(target, { "app/orders.py": "def orders():\n    pass\n" });
    await initGitRepo(target);
    await gitOk(["add", "-A"], target);
    await gitOk(["commit", "-q", "-m", "seed"], target);
    const url = "git@github.com:glapsfun/webshop.git";
    await writeTree(a, {
      "docs/pm/.local/repos.json": JSON.stringify({ [url]: target }),
      "docs/pm/.local/.gitignore": "*\n",
    });
    const wt = worktreePath(a, "app-performance");
    const handoff = await run(["handoff", "app-performance", "T01"], wt);
    expect(handoff.stdout).toContain(`- ${url} → ${target}`);
    const research = await run(["research", "orders", "--no-gh", "--repo", url], wt);
    expect(research.code).toBe(0);
    expect(research.stdout).toContain("[app/orders.py:1]");
    const verify = await run(["verify", "app-performance", "T02"], wt);
    expect(verify.code).toBe(0);
    expect(verify.stdout).not.toContain("not checked out on this machine");
    expect(await exists(join(wt, "docs/pm/.local"))).toBe(false);
  });
  test("check --epic reads the worktree", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await run(["claim", "app-performance"], a);
    expect((await run(["check", "--epic", "app-performance"], a)).code).toBe(0);
  });
  test("check --epic reports E-REF-005 from the worktree's tasks", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await run(["claim", "app-performance"], a);
    const p = join(
      worktreePath(a, "app-performance"),
      "docs/pm/app-performance/tasks/T02-add-order-items-index.md",
    );
    await writeFile(p, (await readFile(p, "utf8")).replace("depends-on: [T01]", "depends-on: []"));
    const r = await run(["check", "--epic", "app-performance"], a);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("E-REF-005");
  });
  test("status shows the worktree path for a claimed epic", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await run(["claim", "app-performance"], a);
    const r = await run(["status"], a);
    expect(r.stdout).toContain(`worktree: ${worktreePath(a, "app-performance")}`);
  });
  test("release removes the worktree", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const c = await run(["claim", "app-performance"], a);
    const gone = await run(["release", "app-performance", "--session", sid(c.stdout)], a);
    expect(gone.code).toBe(0);
    expect(gone.stdout).toContain("worktree removed:");
    expect(await exists(worktreePath(a, "app-performance"))).toBe(false);
    expect(await worktreeFor(a, "pm/app-performance")).toBeNull();
  });
  test("release --keep-worktree leaves it in place", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const c = await run(["claim", "app-performance"], a);
    const kept = await run(
      ["release", "app-performance", "--keep-worktree", "--session", sid(c.stdout)],
      a,
    );
    expect(kept.code).toBe(0);
    expect(kept.stdout).not.toContain("worktree removed:");
    expect(await exists(worktreePath(a, "app-performance"))).toBe(true);
  });
  test("release keeps a dirty worktree and says why", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const c = await run(["claim", "app-performance"], a);
    const wt = worktreePath(a, "app-performance");
    await Bun.write(join(wt, "scratch.md"), "unsaved\n");
    const r = await run(["release", "app-performance", "--session", sid(c.stdout)], a);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("scratch.md");
    expect(r.stdout).toContain("--keep-worktree");
    expect(await exists(wt)).toBe(true);
  });
  test("claim prints the session id; render --epic needs it or --force", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const c = await run(["claim", "app-performance"], a);
    expect(sid(c.stdout)).toMatch(/^[0-9a-f]{6}$/);
    const refused = await run(["render", "--epic", "app-performance"], a);
    expect(refused.code).toBe(1);
    expect(refused.stdout).toContain("app-performance is owned by test-harness");
    const forced = await run(["render", "--epic", "app-performance", "--force"], a);
    expect(forced.code).toBe(0);
    const status = await run(["status"], a);
    expect(status.stdout).toContain(`test-harness · 2026-09-15 · ${sid(c.stdout)}`);
  });
  test("render --epic with a wrong session id is refused", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await run(["claim", "app-performance"], a);
    const r = await run(["render", "--epic", "app-performance", "--session", "ffffff"], a);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("is owned by test-harness");
    expect(r.stdout).toContain("not your session ffffff");
  });
  test("render --epic keeps the harness rule for a claim without an id", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await run(["claim", "app-performance"], a);
    const file = join(worktreePath(a, "app-performance"), "docs/pm/app-performance/epic.md");
    const legacy = (await readFile(file, "utf8")).replace(/^ +id: [0-9a-f]{6}\n/m, "");
    expect(legacy).not.toMatch(/^ +id: [0-9a-f]{6}$/m);
    await Bun.write(file, legacy);
    const same = await run(["render", "--epic", "app-performance"], a);
    expect(same.code).toBe(0);
    const other = await run(["render", "--epic", "app-performance"], a, { PM_HARNESS: "pi" });
    expect(other.code).toBe(1);
    expect(other.stdout).toContain("owned by test-harness");
    expect(other.stdout).toContain("not pi");
  });
  test("--no-worktree switches the checkout like before", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const r = await run(["claim", "app-performance", "--no-worktree"], a);
    expect(r.code).toBe(0);
    expect((await gitOk(["rev-parse", "--abbrev-ref", "HEAD"], a)).trim()).toBe(
      "pm/app-performance",
    );
    expect(await worktreeFor(a, "pm/app-performance")).not.toBeNull();
  });
  test("handoff and verify read tasks written in the worktree after the claim", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await run(["claim", "app-performance"], a);
    const wt = worktreePath(a, "app-performance");
    const t01 = await readFile(
      join(wt, "docs/pm/app-performance/tasks/T01-benchmark-orders.md"),
      "utf8",
    );
    await Bun.write(
      join(wt, "docs/pm/app-performance/tasks/T09-new-task.md"),
      t01
        .replace("id: T01", "id: T09")
        .replace("title: Benchmark orders endpoint", "title: Added after the claim"),
    );
    const h = await run(["handoff", "app-performance", "T09"], a);
    expect(h.code).toBe(0);
    expect(h.stdout).toContain("Added after the claim");
    const v = await run(["verify", "app-performance", "T09", "--json"], a);
    expect(v.code).toBe(0);
    expect(JSON.parse(v.stdout).task).toBe("T09");
  });

  test("status counts tasks from the worktree, not the caller's copy", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await run(["claim", "app-performance"], a);
    const wt = worktreePath(a, "app-performance");
    const t01Path = join(wt, "docs/pm/app-performance/tasks/T01-benchmark-orders.md");
    const t01 = await readFile(t01Path, "utf8");
    await Bun.write(t01Path, t01.replace("status: todo", "status: done"));
    const r = await run(["status", "--json"], a);
    const row = JSON.parse(r.stdout).rows.find(
      (x: { slug: string }) => x.slug === "app-performance",
    );
    expect(row.done).toBe(1);
    expect(row.next?.id).not.toBe("T01");
  });

  test("usage documents the new flags", async () => {
    const r = await run([], await localRepo());
    expect(r.stderr).toContain("--no-worktree");
    expect(r.stderr).toContain("--keep-worktree");
    expect(r.stderr).toContain("--epic");
  });
});

describe("project command", () => {
  async function target(origin: string) {
    const dir = await makeTempDir("infra");
    await initGitRepo(dir);
    await gitOk(["remote", "add", "origin", origin], dir);
    return dir;
  }

  test("add registers and maps; list shows availability", async () => {
    const root = await localRepo();
    const infra = await target("https://github.com/acme/infra.git");
    const add = await run(["project", "add", infra, "--name", "Infra"], root);
    expect(add.code).toBe(0);
    expect(add.stdout).toContain("registered infra (https://github.com/acme/infra.git)");
    expect(add.stdout).toContain("mapped ");
    expect(add.stdout).toContain("files to commit:");
    expect(add.stdout).toContain("docs/pm/projects/infra.md");
    const list = await run(["project", "list"], root);
    expect(list.code).toBe(0);
    expect(list.stdout).toMatch(
      /^infra\s+Infra\s+https:\/\/github\.com\/acme\/infra\.git\s+available$/m,
    );
    const json = JSON.parse((await run(["project", "list", "--json"], root)).stdout);
    expect(json[0]).toMatchObject({ id: "infra", availability: { state: "available" } });
  });

  test("usage errors, refusals and an empty catalog", async () => {
    const root = await localRepo();
    expect((await run(["project", "add"], root)).code).toBe(2);
    expect((await run(["project", "nope"], root)).code).toBe(2);
    const self = await run(["project", "add", root], root);
    expect(self.code).toBe(1);
    expect((await run(["project", "list"], root)).stdout).toContain("no projects registered");
  });
});

describe("catalog across commands", () => {
  async function infraCheckout() {
    const dir = await makeTempDir("infra");
    await initGitRepo(dir);
    await gitOk(["remote", "add", "origin", "https://github.com/acme/infra.git"], dir);
    return dir;
  }

  test("render refreshes the projects index in the main checkout, never with --epic", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    expect((await run(["project", "add", await infraCheckout()], a)).code).toBe(0);
    const index = join(a, "docs/pm/projects/INDEX.md");
    await writeFile(index, "stale\n");
    const c = await run(["claim", "app-performance"], a);
    await run(["render", "--epic", "app-performance", "--session", sid(c.stdout)], a);
    expect(await readFile(index, "utf8")).toBe("stale\n");
    const r = await run(["render"], a);
    expect(r.code).toBe(0);
    expect(await readFile(index, "utf8")).toContain("| [infra](infra.md) |");
  });

  test("status lists projects; research and verify take an id, also from a worktree", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    const infra = await infraCheckout();
    await run(["project", "add", infra], a);
    expect((await run(["status"], a)).stdout).toMatch(/^ {2}infra {2}infra {2}\S+ {2}available$/m);
    const c = await run(["claim", "app-performance"], a);
    expect(c.code).toBe(0);
    const wt = worktreePath(a, "app-performance");
    for (const cwd of [a, wt]) {
      const r = await run(["research", "anything", "--repo", "infra", "--no-gh"], cwd);
      expect(r.code).toBe(0);
      expect(r.stdout.split("\n")[0]).toContain("infra");
    }
    expect((await run(["verify", "app-performance", "T01", "--repo", "infra"], wt)).code).toBe(0);
  });
});

describe("catalog errors stay in the main checkout", () => {
  test("a stray file in projects/ fails check on main but not check --epic", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    await writeTree(a, { "docs/pm/projects/README.md": "notes about projects\n" });
    const c = await run(["claim", "app-performance"], a);
    expect(c.code).toBe(0);
    const main = await run(["check"], a);
    expect(main.code).toBe(1);
    expect(main.stdout).toContain("E-PRJ-001");
    expect((await run(["check", "--epic", "app-performance"], a)).code).toBe(0);
  });
});

describe("board args", () => {
  test("--port takes 0 to 65535 and --no-open is a switch", () => {
    expect(parseArgs(["board", "--port", "0"])?.port).toBe(0);
    expect(parseArgs(["board", "--port", "7421"])?.port).toBe(7421);
    expect(parseArgs(["board", "--no-open"])?.noOpen).toBe(true);
    expect(parseArgs(["board"])?.noOpen).toBe(false);
    for (const bad of ["70000", "abc", "-1", "1.5"]) {
      expect(parseArgs(["board", "--port", bad])).toBeNull();
    }
  });

  test("usage lists board and its flags", async () => {
    const r = await run([], await localRepo());
    expect(r.stderr).toContain("board [--port N] [--no-open]");
    expect(r.stderr).toContain("--no-open");
    expect(r.stderr).toContain("default 7420; 0 picks a free one");
  });
});

describe("next", () => {
  const setField = async (path: string, from: string, to: string) =>
    Bun.write(path, (await readFile(path, "utf8")).replace(from, to));

  test("pm next ranks the fixture's ready tasks and exits 0", async () => {
    const r = await run(["next"], await localRepo());
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^ {2}1\s+app-performance\/T01\s/m);
    expect(r.stdout).toMatch(/^ {2}2\s+app-performance\/T04\s/m);
    expect(r.stdout).toMatch(/^ready \(2 of 2\)$/m);
    expect(r.stdout).toContain("not ready: 2 waiting on dependencies");
  });

  test("pm next --json carries the model; --limit cuts it", async () => {
    const root = await localRepo();
    const all = await run(["next", "--json"], root);
    expect(all.code).toBe(0);
    expect(JSON.parse(all.stdout)).toMatchObject({ claims: "none", total: 2 });
    const one = await run(["next", "--json", "--limit", "1"], root);
    expect(JSON.parse(one.stdout).ready).toHaveLength(1);
    expect(JSON.parse(one.stdout).total).toBe(2);
  });

  test("pm next --epic on an epic that is not active exits 0 and says so", async () => {
    const root = await localRepo();
    await setField(
      join(root, "docs/pm/app-performance/epic.md"),
      "status: in-progress",
      "status: done",
    );
    const r = await run(["next", "--epic", "app-performance"], root);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("no active epics");
    expect(r.stdout).toContain("left out: 1 done");
  });

  test("pm next --epic with an unknown slug exits 2 and names it", async () => {
    const r = await run(["next", "--epic", "nope"], await localRepo());
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("unknown epic nope");
  });

  test("pm next on a cold start prints the empty state, exit 0", async () => {
    const dir = await makeTempDir("nopm");
    await initGitRepo(dir);
    const r = await run(["next"], dir);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("no active epics");
  });

  test("pm next reads a claimed epic from its worktree, like pm status", async () => {
    const { a } = await remoteWithClones(await unclaimedSeed());
    expect((await run(["claim", "app-performance"], a)).code).toBe(0);
    const wt = worktreePath(a, "app-performance");
    await setField(
      join(wt, "docs/pm/app-performance/tasks/T01-benchmark-orders.md"),
      "status: todo",
      "status: in-progress",
    );
    const next = await run(["next"], a);
    expect(next.stdout).toMatch(/^continue\n {2}app-performance\/T01\s/m);
    const first = JSON.parse((await run(["next", "--json"], a)).stdout).ready.find(
      (e: { epic: string }) => e.epic === "app-performance",
    );
    const status = JSON.parse((await run(["status", "--json"], a)).stdout) as {
      rows: Array<{ slug: string; next: { id: string } | null }>;
    };
    expect(first?.id).toBe("T04");
    expect(status.rows.find((r) => r.slug === "app-performance")?.next?.id).toBe(first?.id);
  });

  test("pm next never fetches or writes", async () => {
    const { a, b } = await remoteWithClones(await unclaimedSeed());
    const before = await gitOk(["rev-parse", "origin/main"], b);
    const tree = await gitOk(["status", "--porcelain"], b);
    await writeTree(a, { "notes.md": "later\n" });
    await gitOk(["add", "-A"], a);
    await gitOk(["commit", "-q", "-m", "later"], a);
    await gitOk(["push", "-q", "origin", "main"], a);
    const r = await run(["next", "--json"], b);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).claims).toBe("last-fetch");
    expect(await gitOk(["rev-parse", "origin/main"], b)).toBe(before);
    expect(await gitOk(["status", "--porcelain"], b)).toBe(tree);
  });

  test("usage lists next", async () => {
    const r = await run([], await localRepo());
    expect(r.stderr).toMatch(/^ {2}next \[--epic SLUG\] \[--limit N\]/m);
  });
});
