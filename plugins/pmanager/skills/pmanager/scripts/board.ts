import { basename, join } from "node:path";
import { renderTaskBody } from "./board-markdown";
import { CLAIM_PREFIX } from "./claim";
import {
  getList,
  getString,
  type Session,
  sectionBody,
  splitFrontmatter,
  TASK_STATUSES,
} from "./contract";
import { buildNext, epicSource, type NextReport } from "./next";
import { type EpicRecord, loadPmRepo, PM_DIR, type PmRepo, type TaskDoc } from "./repo";
import {
  buildStatus,
  nextTask,
  type RemoteState,
  readRemoteClaims,
  type StatusReport,
  statusSource,
} from "./status";
import { listWorktrees } from "./worktree";

export type BoardStatus = (typeof TASK_STATUSES)[number];

export interface RemoteSnapshotState {
  remote: RemoteState;
  fetchedAt: string | null;
}

export interface BoardDep {
  id: string;
  title: string;
  status: string;
}

export interface BoardTask {
  key: string;
  epic: string;
  id: string;
  title: string;
  status: BoardStatus;
  priority: string;
  estimate: string;
  milestone: string;
  owner: string;
  updated: string;
  deps: BoardDep[];
  /** ids of deps whose status is not done; a descoped dep counts, as it does for nextTask */
  waiting: string[];
  next: boolean;
  /** blocked tasks only: the last non-empty paragraph of ## Notes */
  blocker: string | null;
  criteria: { checked: number; total: number; unverified: boolean };
  file: string;
  html: string;
}

export interface BoardEpic {
  slug: string;
  title: string;
  type: string;
  status: string;
  repos: string[];
  done: number;
  total: number;
  blocked: string[];
  next: { id: string; title: string; priority: string } | null;
  session: Session | null;
  remoteClaim: boolean;
  remoteOnly: boolean;
  stale: boolean;
  source: string;
  /** path of a worktree git still registers for pm/<slug> whose folder is gone */
  missingWorktree: string | null;
}

export interface BoardProblem {
  epic: string;
  file: string;
  reason: string;
}

export interface BoardSnapshot {
  version: string;
  readAt: string;
  workspace: string;
  remote: RemoteState;
  fetchedAt: string | null;
  epics: BoardEpic[];
  tasks: BoardTask[];
  problems: BoardProblem[];
  /** the pm next ranking of the same read, uncut */
  next: NextReport;
}

export interface BoardInput {
  source: PmRepo;
  report: StatusReport;
  prunable: Map<string, string>;
  workspace: string;
  readAt: string;
  remote: RemoteSnapshotState;
}

const STATUSES: readonly string[] = TASK_STATUSES;

function taskFile(slug: string, task: TaskDoc): string {
  return `${PM_DIR}/${slug}/tasks/${basename(task.path)}`;
}

/** Why the board cannot place a task in a column, or null when it can. */
function problemOf(task: TaskDoc): string | null {
  if (!splitFrontmatter(task.raw)) return "no frontmatter";
  if (Object.keys(task.frontmatter).length === 0) return "frontmatter can't be parsed";
  const status = getString(task.frontmatter, "status");
  if (status === undefined) return "no status";
  return STATUSES.includes(status) ? null : `status "${status}" is not a task status`;
}

function lastParagraph(text: string | null): string | null {
  const paragraphs = (text ?? "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return paragraphs.at(-1) ?? null;
}

function criteriaOf(body: string): BoardTask["criteria"] {
  const section = sectionBody(body, "Acceptance criteria") ?? "";
  return {
    checked: (section.match(/^\s*- \[[xX]\]/gm) ?? []).length,
    total: (section.match(/^\s*- \[[ xX]\]/gm) ?? []).length,
    unverified: section.includes("**unverified**"),
  };
}

function boardTask(epic: EpicRecord, task: TaskDoc, next: string | null): BoardTask {
  const fm = task.frontmatter;
  const byId = new Map(epic.tasks.map((t) => [t.id, t]));
  const deps = getList(fm, "depends-on").map((id) => {
    const dep = byId.get(id);
    return {
      id,
      title: dep ? (getString(dep.frontmatter, "title") ?? id) : id,
      status: dep ? (getString(dep.frontmatter, "status") ?? "unknown") : "unknown",
    };
  });
  const status = getString(fm, "status") as BoardStatus;
  return {
    key: `${epic.slug}/${task.id}`,
    epic: epic.slug,
    id: task.id,
    title: getString(fm, "title") ?? task.id,
    status,
    priority: getString(fm, "priority") ?? "",
    estimate: getString(fm, "estimate") ?? "",
    milestone: getString(fm, "milestone") ?? "",
    owner: getString(fm, "owner") ?? "unassigned",
    updated: getString(fm, "updated") ?? "",
    deps,
    waiting: deps.filter((d) => d.status !== "done").map((d) => d.id),
    next: task.id === next,
    blocker: status === "blocked" ? lastParagraph(sectionBody(task.body, "Notes")) : null,
    criteria: criteriaOf(task.body),
    file: taskFile(epic.slug, task),
    html: renderTaskBody(task.body),
  };
}

/** The board's view of one read: epics exactly as pm status rows them, every task placed or listed. */
export function buildBoard(input: BoardInput): BoardSnapshot {
  const epics: BoardEpic[] = input.report.rows.map((row) => ({
    slug: row.slug,
    title: row.title,
    type: row.type,
    status: row.status,
    repos: row.repos,
    done: row.done,
    total: row.total,
    blocked: row.blocked,
    next: row.next,
    session: row.session,
    remoteClaim: row.remoteClaim,
    remoteOnly: row.remoteOnly,
    stale: row.stale,
    source: epicSource(row),
    missingWorktree: input.prunable.get(row.slug) ?? null,
  }));
  const tasks: BoardTask[] = [];
  const problems: BoardProblem[] = [];
  for (const epic of input.source.epics) {
    if (!epic.epic && epic.tasks.length > 0) {
      problems.push({
        epic: epic.slug,
        file: `${PM_DIR}/${epic.slug}/epic.md`,
        reason: "no epic.md",
      });
    }
    const next = nextTask(epic)?.id ?? null;
    for (const task of epic.tasks) {
      const reason = problemOf(task);
      if (reason) problems.push({ epic: epic.slug, file: taskFile(epic.slug, task), reason });
      else tasks.push(boardTask(epic, task, next));
    }
  }
  tasks.sort((a, b) => a.epic.localeCompare(b.epic) || a.id.localeCompare(b.id));
  const body = {
    workspace: input.workspace,
    remote: input.remote.remote,
    fetchedAt: input.remote.fetchedAt,
    epics,
    tasks,
    problems,
    next: buildNext(input.source, input.report.rows, {
      claims: input.report.remote === "ok" ? "last-fetch" : "none",
    }),
  };
  const version = Bun.hash(JSON.stringify(body)).toString(16);
  return { version, readAt: input.readAt, ...body };
}

async function loadOrEmpty(root: string): Promise<PmRepo> {
  try {
    return await loadPmRepo(root);
  } catch {
    // a cold start has no docs/pm yet; the board shows its empty state
    return { root, pmDir: join(root, PM_DIR), epics: [], index: null, memo: null, logs: [] };
  }
}

/** One local read of every epic, from the same copies and claims pm status uses; never fetches. */
export async function readBoard(
  root: string,
  state: RemoteSnapshotState,
  opts: { staleDays: number; today: string; now: Date },
): Promise<BoardSnapshot> {
  const repo = await loadOrEmpty(root);
  const claims = state.remote === "ok" ? await readRemoteClaims(root) : null;
  const { source, worktrees, checkout } = await statusSource(root, repo, claims);
  const report = buildStatus(source, claims, state.remote, {
    staleDays: opts.staleDays,
    today: opts.today,
    worktrees,
    checkout,
    projects: [],
  });
  const prunable = new Map<string, string>();
  for (const w of await listWorktrees(root)) {
    if (w.prunable && w.branch?.startsWith(CLAIM_PREFIX)) {
      prunable.set(w.branch.slice(CLAIM_PREFIX.length), w.path);
    }
  }
  return buildBoard({
    source,
    report,
    prunable,
    workspace: basename(root),
    readAt: opts.now.toISOString(),
    remote: state,
  });
}
