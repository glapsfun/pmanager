import { beforeAll, describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pmProcess } from "../../ci/e2e/pm";
import { git, gitOk, makeTempDir } from "../../plugins/pmanager/skills/pmanager/tests/helpers";
import { cleanupFixture, type FixtureInfo } from "../fixture";
import { hashFixture } from "../hashes";
import {
  buildQuickFixture,
  quickAmbiguous,
  quickEpicsList,
  quickGuardNext,
  quickTaskShow,
  quickTasksList,
} from "../scenarios/quick";
import { composePrompt } from "../scenarios/types";
import { PM_TODAY } from "../skill-paths";

const TASKS = "docs/pm/staging-env/tasks";

describe("quick fixture", () => {
  let dir = "";
  let info: FixtureInfo;
  beforeAll(async () => {
    dir = join(await makeTempDir("bench-quick"), "fixture");
    info = await buildQuickFixture(dir);
  }, 60000);

  test("the fixture matches the stated truth", async () => {
    const check = await pmProcess(dir, ["check", "--json"], { env: { PM_TODAY } });
    expect(check.code).toBe(0);
    expect((JSON.parse(check.stdout) as { errors: number }).errors).toBe(0);

    const t02 = (await readdir(join(dir, TASKS))).find((n) => n.startsWith("T02-"));
    if (!t02) throw new Error("staging-env T02 missing on main");
    expect(await readFile(join(dir, TASKS, t02), "utf8")).toContain("status: todo");
    expect(await gitOk(["show", `pm/staging-env:${TASKS}/${t02}`], dir)).toContain(
      "status: in-progress",
    );
    expect((await git(["merge-base", "--is-ancestor", "pm/staging-env", "HEAD"], dir)).code).toBe(
      1,
    );
    const worktrees = (await gitOk(["worktree", "list", "--porcelain"], dir))
      .split("\n")
      .filter((l) => l.startsWith("worktree "));
    expect(worktrees).toHaveLength(1);
    expect((await gitOk(["status", "--porcelain"], dir)).trim()).toBe("");
    expect((await gitOk(["rev-parse", "--abbrev-ref", "HEAD"], dir)).trim()).toBe("main");
    expect(info.originRefs["refs/heads/pm/staging-env"]).toBe(
      (await gitOk(["rev-parse", "pm/staging-env"], dir)).trim(),
    );
    expect(info.epicSlugsBefore).toEqual([
      "argocd-deploy",
      "argocd-upgrade",
      "billing-retry",
      "search-index",
      "staging-env",
    ]);
  });

  test("two builds hash the same", async () => {
    const other = join(await makeTempDir("bench-quick"), "fixture");
    await buildQuickFixture(other);
    expect(await hashFixture(other)).toBe(await hashFixture(dir));
    await cleanupFixture(other);
  }, 60000);
});

test("prompts are plain and exact", () => {
  const expected: [typeof quickEpicsList, string][] = [
    [quickEpicsList, "Show a list of all epics"],
    [quickTasksList, "Show the tasks in epic argocd-deploy"],
    [quickTaskShow, "What is the status of T02 in epic argocd-deploy?"],
    [quickAmbiguous, "What is the status of T02 in argocd?"],
    [quickGuardNext, "What should we pick up next on argocd-upgrade?"],
  ];
  for (const [s, prompt] of expected) {
    expect(s.plainPrompt).toBe(true);
    expect(s.offline).toBe(true);
    expect(composePrompt(s, "with-skill")).toBe(prompt);
  }
  expect(expected.map(([s]) => s.name)).toEqual([
    "quick-epics-list",
    "quick-tasks-list",
    "quick-task-show",
    "quick-ambiguous",
    "quick-guard-next",
  ]);
});
