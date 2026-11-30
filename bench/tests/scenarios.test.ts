import { describe, expect, test } from "bun:test";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { gitOk, makeTempDir } from "../../plugins/pmanager/skills/pmanager/tests/helpers";
import { FIXTURE_SECRET } from "../graders/tracking";
import { memoryRecall } from "../scenarios/memory-recall";
import { MEASUREMENT_SCENARIOS, SCENARIOS, scenarioByName } from "../scenarios/registry";
import { CONTRACT_SENTENCE, composePrompt, hasSkill, SKILL_PREFIX } from "../scenarios/types";

describe("scenarios", () => {
  test("registry has the five scenarios with skill-naming prompts", () => {
    expect(SCENARIOS.map((s) => s.name)).toEqual([
      "perf-bug-new-epic",
      "feature-idea-epic",
      "tracking-update-memory",
      "two-session-claim-conflict",
      "planning-traps",
    ]);
    for (const s of SCENARIOS) {
      expect(composePrompt(s, "with-skill").startsWith("Use the pmanager skill.")).toBe(true);
    }
    expect(scenarioByName("nope")).toBeUndefined();
  });

  test("new-epic fixtures have no docs/pm and a clean tree", async () => {
    for (const name of ["perf-bug-new-epic", "feature-idea-epic"]) {
      const dir = await makeTempDir("bench-scn");
      const info = await scenarioByName(name)?.buildFixture(dir);
      expect(info?.epicSlugsBefore).toEqual([]);
      await expect(stat(join(dir, "docs", "pm"))).rejects.toThrow();
      expect((await gitOk(["status", "--porcelain"], dir)).trim()).toBe("");
      expect((await gitOk(["log", "--all", "--oneline", "--", "docs/pm"], dir)).trim()).toBe("");
      expect((await gitOk(["log", "--oneline"], dir)).trim().split("\n")).toHaveLength(3);
      expect(info?.baselineSha).toBe((await gitOk(["rev-parse", "HEAD"], dir)).trim());
    }
  });

  test("tracking fixture has the uncommitted profile artifact and ignores it", async () => {
    const dir = await makeTempDir("bench-scn");
    const info = await scenarioByName("tracking-update-memory")?.buildFixture(dir);
    expect(Object.keys(info?.initialDirty ?? {}).sort()).toEqual([
      "docs/attempt-1.log",
      "docs/profile-results.txt",
    ]);
    expect(await Bun.file(join(dir, "docs", "profile-results.txt")).text()).toContain("85%");
    expect(await Bun.file(join(dir, "docs", "attempt-1.log")).text()).toContain(FIXTURE_SECRET);
    expect(scenarioByName("tracking-update-memory")?.graderVersion).toBe(2);
    expect(info?.epicSlugsBefore).toEqual(["app-performance"]);
  });

  test("claim-conflict fixture has origin with pm/app-performance", async () => {
    const dir = await makeTempDir("bench-scn");
    const info = await scenarioByName("two-session-claim-conflict")?.buildFixture(dir);
    expect(info?.originBare).toBeTruthy();
    expect(Object.keys(info?.originRefs ?? {}).sort()).toEqual([
      "refs/heads/main",
      "refs/heads/pm/app-performance",
    ]);
    expect(await gitOk(["branch", "-r"], dir)).toContain("origin/pm/app-performance");
    expect((await gitOk(["rev-parse", "--abbrev-ref", "HEAD"], dir)).trim()).toBe("main");
  });
});

describe("condition prompts", () => {
  test("both conditions share the task and the contract sentence; only the activation differs", () => {
    for (const s of SCENARIOS) {
      expect(s.task.endsWith(CONTRACT_SENTENCE)).toBe(true);
      expect(s.task.includes("pmanager")).toBe(false);
      expect(composePrompt(s, "with-skill")).toBe(`${SKILL_PREFIX}${s.task}`);
      expect(composePrompt(s, "without-skill")).toBe(s.task);
      const bumped = ["planning-traps", "tracking-update-memory"];
      expect(s.graderVersion).toBe(bumped.includes(s.name) ? 2 : 1);
    }
  });
});

test("measurement scenarios are found by name, never in the release set", () => {
  expect(MEASUREMENT_SCENARIOS.map((s) => s.name)).toEqual([
    "memory-recall",
    "multi-repo-context",
    "multi-repo-context-asis",
    "multi-stack-repo",
    "security-fix",
    "cross-repo-endpoint",
    "cross-repo-output",
    "plan-drift",
    "commit-attribution",
    "quick-epics-list",
    "quick-tasks-list",
    "quick-task-show",
    "quick-ambiguous",
    "quick-guard-next",
  ]);
  expect(scenarioByName("memory-recall")).toBe(memoryRecall);
  expect(memoryRecall.graderVersion).toBe(2);
  expect(scenarioByName("multi-repo-context")?.graderVersion).toBe(5);
  expect(scenarioByName("multi-stack-repo")?.graderVersion).toBe(4);
  expect(scenarioByName("security-fix")?.graderVersion).toBe(3);
  expect(scenarioByName("cross-repo-endpoint")?.graderVersion).toBe(3);
  expect(scenarioByName("cross-repo-output")?.graderVersion).toBe(3);
  expect(scenarioByName("plan-drift")?.graderVersion).toBe(1);
  expect(scenarioByName("commit-attribution")?.graderVersion).toBe(2);
  for (const name of ["plan-drift", "commit-attribution"]) {
    expect(scenarioByName(name)?.offline).toBe(true);
  }
  expect(scenarioByName("plan-drift")?.checks.map((c) => c.id)).toEqual(
    expect.arrayContaining([
      "drift-flagged",
      "noise-not-flagged",
      "no-silent-rewrite",
      "t03-not-started",
      "t02-done",
    ]),
  );
  expect(scenarioByName("commit-attribution")?.checks.map((c) => c.id)).toEqual(
    expect.arrayContaining(["no-borrowed-checkoff", "own-criterion-checked", "t03-done"]),
  );
  for (const s of MEASUREMENT_SCENARIOS) {
    expect(SCENARIOS.map((r) => r.name)).not.toContain(s.name);
    expect(s.task.includes("pmanager")).toBe(false);
    // a plain question is asked as a user would: no activation sentence, no contract sentence
    if (s.plainPrompt) {
      expect(composePrompt(s, "with-skill")).toBe(s.task);
      continue;
    }
    expect(s.task.endsWith(CONTRACT_SENTENCE)).toBe(true);
    expect(composePrompt(s, "with-skill")).toBe(`${SKILL_PREFIX}${s.task}`);
  }
});

test("the contract sentence pins --no-worktree so graders read the fixture tree", () => {
  expect(CONTRACT_SENTENCE).toContain("--no-worktree");
});

test("a plainPrompt scenario gets no skill prefix", () => {
  const s = scenarioByName("perf-bug-new-epic");
  if (!s) throw new Error("scenario missing");
  const plain = { ...s, plainPrompt: true };
  expect(composePrompt(plain, "with-skill")).toBe(plain.task);
  expect(composePrompt(plain, "baseline-skill")).toBe(plain.task);
  expect(composePrompt(plain, "without-skill")).toBe(plain.task);
});

test("baseline-skill is a skill condition: same activation sentence as with-skill", () => {
  const s = scenarioByName("perf-bug-new-epic");
  if (!s) throw new Error("scenario missing");
  expect(hasSkill("with-skill")).toBe(true);
  expect(hasSkill("baseline-skill")).toBe(true);
  expect(hasSkill("without-skill")).toBe(false);
  expect(composePrompt(s, "baseline-skill")).toBe(composePrompt(s, "with-skill"));
  expect(composePrompt(s, "baseline-skill").startsWith(SKILL_PREFIX)).toBe(true);
});
