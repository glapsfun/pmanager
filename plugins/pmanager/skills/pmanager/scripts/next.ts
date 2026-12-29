import { basename } from "node:path";
import { findCycle, milestoneOrder } from "./check";
import { getList, getString } from "./contract";
import { type EpicRecord, PM_DIR, type TaskDoc } from "./repo";

/** must 0, should 1, could 2; a missing or unknown priority ranks 9, below could. */
export const PRIORITY_RANK: Record<string, number> = { must: 0, should: 1, could: 2 };
const NO_PRIORITY = 9;
const rankOf = (p: string): number => PRIORITY_RANK[p] ?? NO_PRIORITY;
const nameOf = (rank: number): string =>
  Object.keys(PRIORITY_RANK).find((k) => PRIORITY_RANK[k] === rank) ?? "";

/** Tasks still to do; only these lift a prerequisite or pass a lift on. */
const UNFINISHED = new Set(["todo", "in-progress", "blocked"]);

export interface RankedTask {
  /** `<slug>/<id>`, distinct across epics */
  key: string;
  epic: string;
  id: string;
  title: string;
  status: string;
  /** "" when the task names none */
  milestone: string;
  /** own priority as written; "" when missing */
  priority: string;
  /** the strongest priority of the task and the unfinished work waiting on it; "" when none */
  effective: string;
  /** when effective beats own: the waiting tasks that carry the effective priority, by id */
  unblocks: string[];
  owner: string;
  /** repo-relative task file */
  file: string;
}

export interface EpicRanking {
  slug: string;
  error: string | null;
  ready: RankedTask[];
  continuing: RankedTask[];
  /** ids of todo tasks with a dependency not done */
  waiting: string[];
  blocked: string[];
}

/** Why the epic's dependencies cannot be ranked (pm check reports the same as errors), or null. */
export function dependencyError(epic: EpicRecord): string | null {
  const seen = new Set<string>();
  for (const t of epic.tasks) {
    if (seen.has(t.id)) return `task id "${t.id}" duplicated`;
    seen.add(t.id);
  }
  for (const t of epic.tasks) {
    const missing = getList(t.frontmatter, "depends-on").find((d) => !seen.has(d));
    if (missing !== undefined) {
      return `${t.id} depends on "${missing}", which is not a task of ${epic.slug}`;
    }
  }
  const cycle = findCycle(epic);
  return cycle ? `dependency cycle ${cycle.join(" -> ")}` : null;
}

export function rankEpic(epic: EpicRecord): EpicRanking {
  const error = dependencyError(epic);
  const empty = { slug: epic.slug, ready: [], continuing: [], waiting: [], blocked: [] };
  if (error) return { ...empty, error };

  const status = new Map(epic.tasks.map((t) => [t.id, getString(t.frontmatter, "status") ?? ""]));
  const own = new Map(
    epic.tasks.map((t) => [t.id, rankOf(getString(t.frontmatter, "priority") ?? "")]),
  );
  const dependents = new Map<string, string[]>();
  for (const t of epic.tasks) {
    for (const d of getList(t.frontmatter, "depends-on")) {
      dependents.set(d, [...(dependents.get(d) ?? []), t.id]);
    }
  }
  const reachable = (id: string): string[] => {
    const found = new Set<string>();
    const walk = (from: string) => {
      for (const d of dependents.get(from) ?? []) {
        if (found.has(d) || !UNFINISHED.has(status.get(d) ?? "")) continue;
        found.add(d);
        walk(d);
      }
    };
    walk(id);
    return [...found];
  };

  const order = milestoneOrder(epic.plan);
  const stage = (m: string) => {
    const i = order.indexOf(m);
    // A milestone the plan does not list sorts after every listed one.
    return i < 0 ? order.length : i;
  };
  const ranked = (t: TaskDoc): RankedTask & { stage: number; ownRank: number; effRank: number } => {
    const ownRank = own.get(t.id) ?? NO_PRIORITY;
    const below = reachable(t.id);
    const effRank = Math.min(ownRank, ...below.map((d) => own.get(d) ?? NO_PRIORITY));
    const milestone = getString(t.frontmatter, "milestone") ?? "";
    return {
      key: `${epic.slug}/${t.id}`,
      epic: epic.slug,
      id: t.id,
      title: getString(t.frontmatter, "title") ?? t.id,
      status: status.get(t.id) ?? "",
      milestone,
      priority: getString(t.frontmatter, "priority") ?? "",
      effective: nameOf(effRank),
      unblocks: effRank < ownRank ? below.filter((d) => own.get(d) === effRank).sort() : [],
      owner: getString(t.frontmatter, "owner") ?? "unassigned",
      file: `${PM_DIR}/${epic.slug}/tasks/${basename(t.path)}`,
      stage: stage(milestone),
      ownRank,
      effRank,
    };
  };
  const sorted = (tasks: TaskDoc[]): RankedTask[] =>
    tasks
      .map(ranked)
      .sort(
        (a, b) =>
          a.stage - b.stage ||
          a.effRank - b.effRank ||
          a.ownRank - b.ownRank ||
          a.id.localeCompare(b.id),
      )
      .map(({ stage: _s, ownRank: _o, effRank: _e, ...task }) => task);

  const todo = epic.tasks.filter((t) => status.get(t.id) === "todo");
  const isReady = (t: TaskDoc) =>
    getList(t.frontmatter, "depends-on").every((d) => status.get(d) === "done");
  return {
    slug: epic.slug,
    error: null,
    ready: sorted(todo.filter(isReady)),
    continuing: sorted(epic.tasks.filter((t) => status.get(t.id) === "in-progress")),
    waiting: todo.filter((t) => !isReady(t)).map((t) => t.id),
    blocked: epic.tasks.filter((t) => status.get(t.id) === "blocked").map((t) => t.id),
  };
}

/** The task `pm status` names as next: the epic's first ready task, or null. */
export function nextTask(epic: EpicRecord): TaskDoc | null {
  const first = rankEpic(epic).ready[0];
  return first ? (epic.tasks.find((t) => t.id === first.id) ?? null) : null;
}
