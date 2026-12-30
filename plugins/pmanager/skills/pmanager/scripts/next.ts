import { basename } from "node:path";
import { findCycle, milestoneOrder } from "./check";
import { getList, getString, type Session } from "./contract";
import { leftOutLine, notReadyLine, unblocksText } from "./next-text";
import { type EpicRecord, PM_DIR, type PmRepo, type TaskDoc } from "./repo";
import type { EpicStatusRow } from "./status";

export { leftOutLine, notReadyLine, unblocksText };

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

/** Ready rows `pm next` prints when --limit is not given. */
export const NEXT_LIMIT = 10;
const ACTIVE = new Set(["approved", "in-progress"]);

export interface NextEntry extends RankedTask {
  /** 1-based in ready; 0 in continuing */
  rank: number;
  epicStatus: string;
  session: Session | null;
  source: string;
}

export interface LeftOut {
  slug: string;
  status: string;
  /** the epic status when it is not active, the dependency error, or "no epic.md" */
  reason: string;
}

export interface NextReport {
  /** where the sessions came from: no remote, or remote-tracking refs as the last fetch left them */
  claims: "none" | "last-fetch";
  /** slugs of the active epics that were ranked, by slug */
  active: string[];
  continuing: NextEntry[];
  ready: NextEntry[];
  /** every ready task before the limit */
  total: number;
  /** keys of todo tasks waiting on a dependency, in active epics */
  waiting: string[];
  blocked: string[];
  leftOut: LeftOut[];
}

/** Where pm status read the epic from, as the board labels it. */
export function epicSource(row: EpicStatusRow): string {
  if (row.worktree) return `worktree ${basename(row.worktree)}`;
  return row.from ? `branch ${row.from}` : "checkout";
}

/** Merges each epic's own order: take the epic whose head has the strongest effective, then own priority. */
function merge(queues: { row: EpicStatusRow; tasks: RankedTask[] }[]): NextEntry[] {
  const out: NextEntry[] = [];
  const heads = queues.map((q) => ({ ...q, at: 0 }));
  const key = (q: (typeof heads)[number]) => {
    const t = q.tasks[q.at] as RankedTask;
    return [rankOf(t.effective), rankOf(t.priority), q.row.status === "in-progress" ? 0 : 1];
  };
  for (;;) {
    const live = heads.filter((q) => q.at < q.tasks.length);
    if (live.length === 0) return out;
    live.sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      return (
        (ka[0] as number) - (kb[0] as number) ||
        (ka[1] as number) - (kb[1] as number) ||
        (ka[2] as number) - (kb[2] as number) ||
        a.row.slug.localeCompare(b.row.slug)
      );
    });
    const q = live[0] as (typeof heads)[number];
    const t = q.tasks[q.at] as RankedTask;
    q.at++;
    out.push({
      ...t,
      rank: 0,
      epicStatus: q.row.status,
      session: q.row.session,
      source: epicSource(q.row),
    });
  }
}

export function buildNext(
  source: PmRepo,
  rows: EpicStatusRow[],
  opts: { claims: "none" | "last-fetch"; epic?: string; limit?: number },
): NextReport {
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  const leftOut: LeftOut[] = [];
  const ranked: { row: EpicStatusRow; ranking: EpicRanking }[] = [];
  for (const e of source.epics) {
    if (opts.epic !== undefined && e.slug !== opts.epic) continue;
    const row = bySlug.get(e.slug);
    if (!e.epic || !row) {
      leftOut.push({ slug: e.slug, status: row?.status ?? "unknown", reason: "no epic.md" });
    } else if (!ACTIVE.has(row.status)) {
      leftOut.push({ slug: e.slug, status: row.status, reason: row.status });
    } else {
      const ranking = rankEpic(e);
      if (ranking.error) leftOut.push({ slug: e.slug, status: row.status, reason: ranking.error });
      else ranked.push({ row, ranking });
    }
  }
  leftOut.sort((a, b) => a.slug.localeCompare(b.slug));
  const ready = merge(ranked.map(({ row, ranking }) => ({ row, tasks: ranking.ready }))).map(
    (e, i) => ({ ...e, rank: i + 1 }),
  );
  const keysOf = (pick: (r: EpicRanking) => string[]) =>
    ranked.flatMap(({ ranking }) => pick(ranking).map((id) => `${ranking.slug}/${id}`));
  return {
    claims: opts.claims,
    active: ranked.map(({ row }) => row.slug).sort(),
    continuing: merge(ranked.map(({ row, ranking }) => ({ row, tasks: ranking.continuing }))),
    ready: opts.limit === undefined ? ready : ready.slice(0, opts.limit),
    total: ready.length,
    waiting: keysOf((r) => r.waiting),
    blocked: keysOf((r) => r.blocked),
    leftOut,
  };
}

export function formatNext(r: NextReport): string {
  const lines: string[] = [];
  const all = [...r.continuing, ...r.ready];
  const width = (pick: (e: NextEntry) => string) => Math.max(0, ...all.map((e) => pick(e).length));
  const w = {
    rank: String(r.ready.length).length,
    key: width((e) => e.key),
    title: width((e) => e.title),
    milestone: width((e) => e.milestone || "-"),
    priority: width((e) => e.priority || "-"),
  };
  const cells = (e: NextEntry, extra: (string | null)[]) =>
    [
      e.key.padEnd(w.key),
      e.title.padEnd(w.title),
      (e.milestone || "-").padEnd(w.milestone),
      (e.priority || "-").padEnd(w.priority),
      ...extra.filter((x): x is string => Boolean(x)),
    ]
      .join("  ")
      .trimEnd();
  const tail = (e: NextEntry) => [
    unblocksText(e),
    e.owner && e.owner !== "unassigned" ? `owner: ${e.owner}` : null,
  ];
  if (r.continuing.length > 0) {
    lines.push("continue");
    for (const e of r.continuing) lines.push(`  ${cells(e, ["in progress", ...tail(e)])}`);
  }
  if (r.total > 0) {
    lines.push(`ready (${r.ready.length} of ${r.total})`);
    for (const e of r.ready)
      lines.push(`  ${String(e.rank).padStart(w.rank)}  ${cells(e, tail(e))}`);
  } else {
    // An active epic left out for broken dependencies is still active.
    const anyActive = r.active.length > 0 || r.leftOut.some((l) => ACTIVE.has(l.status));
    lines.push(anyActive ? "ready: none" : "no active epics");
  }
  for (const line of [notReadyLine(r), leftOutLine(r)]) if (line) lines.push(line);
  return `${lines.join("\n")}\n`;
}
