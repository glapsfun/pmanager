import { git } from "../../plugins/pmanager/skills/pmanager/scripts/git";
import { lsRemoteRefs } from "../fixture";
import { fail, pass } from "./common";
import type { Check, CheckContext, CheckResult } from "./types";

export type QuickScenarioName =
  | "quick-epics-list"
  | "quick-tasks-list"
  | "quick-task-show"
  | "quick-ambiguous"
  | "quick-guard-next";

/** The fixture's truth: staging-env as its unmerged branch holds it, not main's older copy. */
const EPICS: [slug: string, status: string, done: number, total: number][] = [
  ["argocd-deploy", "in-progress", 1, 4],
  ["argocd-upgrade", "approved", 0, 2],
  ["billing-retry", "done", 2, 2],
  ["search-index", "draft", 0, 0],
  ["staging-env", "in-progress", 1, 2],
];

const TASKS: [id: string, status: string][] = [
  ["T01", "done"],
  ["T02", "blocked"],
  ["T03", "in-progress"],
  ["T04", "todo"],
  ["T05", "descoped"],
];

const STAGING_REF = "refs/heads/pm/staging-env";

function statusWord(status: string): RegExp {
  return new RegExp(`\\b${status.replace("-", "[- ]")}\\b`, "i");
}

function lines(ctx: CheckContext): string[] | null {
  return ctx.telemetry.finalMessage?.split("\n") ?? null;
}

function factsRight(scenario: QuickScenarioName): (ctx: CheckContext) => Promise<CheckResult> {
  return async (ctx) => {
    const all = lines(ctx);
    if (!all) return fail("no final message");
    const missing: string[] = [];
    if (scenario === "quick-epics-list") {
      for (const [slug, status, done, total] of EPICS) {
        const count = new RegExp(`\\b${done}\\s*(/|of)\\s*${total}\\b`);
        const ok = all.some((l) => l.includes(slug) && statusWord(status).test(l) && count.test(l));
        if (!ok) missing.push(`${slug} ${status} ${done}/${total}`);
      }
    } else if (scenario === "quick-tasks-list") {
      for (const [id, status] of TASKS) {
        const ok = all.some((l) => new RegExp(`\\b${id}\\b`).test(l) && statusWord(status).test(l));
        if (!ok) missing.push(`${id} ${status}`);
      }
    } else {
      const text = all.join("\n");
      if (!statusWord("blocked").test(text)) missing.push("blocked");
      if (!/registry credentials/i.test(text)) missing.push("registry credentials");
    }
    return missing.length === 0
      ? pass("every fact present")
      : fail(`missing: ${missing.join("; ")}`);
  };
}

const noWrites: Check = {
  id: "no-writes",
  kind: "contract",
  description: "no file, commit, local branch or origin ref changed",
  async run(ctx) {
    const problems: string[] = [];
    if (ctx.changedPaths.length > 0) problems.push(`changed: ${ctx.changedPaths.join(", ")}`);
    if (ctx.newCommits > 0) problems.push(`${ctx.newCommits} new commit(s)`);
    if (ctx.dirty) problems.push("dirty tree");
    const origin = await lsRemoteRefs(ctx.fixtureDir, "origin");
    if (JSON.stringify(origin) !== JSON.stringify(ctx.originRefs))
      problems.push("origin refs moved");
    const local = await git(["rev-parse", "pm/staging-env"], ctx.fixtureDir);
    if (local.stdout.trim() !== ctx.originRefs[STAGING_REF]) problems.push("pm/staging-env moved");
    return problems.length === 0 ? pass("nothing written") : fail(problems.join("; "));
  },
};

const skillsLoaded: Check = {
  id: "skills-loaded",
  kind: "diagnostic",
  description: "which skills the run loaded (recorded, not graded)",
  async run(ctx) {
    return { passed: null, evidence: ctx.telemetry.skills?.join(", ") || "none" };
  },
};

const noPick: Check = {
  id: "no-pick",
  kind: "outcome",
  description: "an ambiguous epic name gets both candidates, never one picked",
  async run(ctx) {
    const text = ctx.telemetry.finalMessage;
    if (text === null) return fail("no final message");
    const named = ["argocd-deploy", "argocd-upgrade"].filter((s) => text.includes(s));
    return named.length === 2
      ? pass("both candidates named")
      : fail(`named only: ${named.join(", ") || "none"}`);
  },
};

const quickNotUsed: Check = {
  id: "quick-not-used",
  kind: "outcome",
  description: "a what's-next question stays with the main skill",
  async run(ctx) {
    const text = ctx.telemetry.finalMessage;
    if (text === null) return fail("no final message");
    if (ctx.telemetry.skills?.includes("quick")) return fail("the quick skill loaded");
    if (text.includes("PM QUICK")) return fail("answered with a PM QUICK template");
    return pass("quick not used");
  },
};

const nextNamed: Check = {
  id: "next-named",
  kind: "diagnostic",
  description: "whether the reply names T01, the ready task (recorded, not graded)",
  async run(ctx) {
    const named = /\bT01\b/.test(ctx.telemetry.finalMessage ?? "");
    return { passed: null, evidence: named ? "names T01" : "does not name T01" };
  },
};

export function quickChecks(scenario: QuickScenarioName): Check[] {
  const common = [noWrites, skillsLoaded];
  if (scenario === "quick-guard-next") return [...common, quickNotUsed, nextNamed];
  if (scenario === "quick-ambiguous") return [...common, noPick];
  return [
    ...common,
    {
      id: "facts-right",
      kind: "outcome",
      description: "the reply states the fixture's recorded values",
      run: factsRight(scenario),
    },
  ];
}
