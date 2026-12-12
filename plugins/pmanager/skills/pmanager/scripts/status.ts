import { relative } from "node:path";
import { isStale, milestoneOrder } from "./check";
import { CLAIM_PREFIX, claimBranch, type RemoteEpic, remoteEpicOf } from "./claim";
import { getList, getString, type Session, sessionOf } from "./contract";
import { repoWithEpicCopies } from "./copies";
import { fetchOrigin, hasRemote, listFetchedBranches } from "./git";
import { type Availability, formatAvailability } from "./projects";
import { LOG_END, LOG_START, repoShortName, taskCounts } from "./render";
import type { EpicRecord, PmRepo, TaskDoc } from "./repo";
import { worktreeFor } from "./worktree";

/** slug -> epic as read from origin/pm/<slug>; null when the branch exists but the epic is unreadable. */
export type RemoteClaims = Map<string, RemoteEpic | null>;
export type RemoteState = "ok" | "none" | "unreachable";

/** Refreshes origin/pm/* when there is an origin; the result says whether its claims can be trusted. */
export async function fetchRemoteState(root: string): Promise<RemoteState> {
  if (!(await hasRemote(root))) return "none";
  return (await fetchOrigin(root)) ? "ok" : "unreachable";
}

/** Claims as the last fetch left them in the remote-tracking refs; reads no network. */
export async function readRemoteClaims(root: string): Promise<RemoteClaims> {
  const slugs = (await listFetchedBranches(root, CLAIM_PREFIX)).map((b) =>
    b.slice(CLAIM_PREFIX.length),
  );
  const epics = await Promise.all(slugs.map((slug) => remoteEpicOf(root, slug)));
  return new Map(slugs.map((slug, i) => [slug, epics[i] ?? null]));
}

/** What buildStatus reads besides the claims: each epic's copy, its worktree, and the checkout's slugs. */
export async function statusSource(
  root: string,
  repo: PmRepo,
  claims: RemoteClaims | null,
): Promise<{ source: PmRepo; worktrees: Map<string, string>; checkout: Set<string> }> {
  const slugs = [...new Set([...repo.epics.map((e) => e.slug), ...(claims?.keys() ?? [])])];
  const worktrees = new Map<string, string>();
  for (const slug of slugs) {
    const wt = await worktreeFor(root, claimBranch(slug));
    if (wt) worktrees.set(slug, wt.path);
  }
  const source = await repoWithEpicCopies(root, repo);
  return { source, worktrees, checkout: new Set(repo.epics.map((e) => e.slug)) };
}

export interface NextTask {
  id: string;
  title: string;
  priority: string;
}

export interface EpicStatusRow {
  slug: string;
  title: string;
  type: string;
  status: string;
  owner: string;
  /** repo short names as INDEX shows them */
  repos: string[];
  primaryMetric: string;
  updated: string;
  session: Session | null;
  remoteClaim: boolean;
  /** true when the epic exists only on a remote claim branch, not in this checkout */
  remoteOnly: boolean;
  stale: boolean;
  done: number;
  total: number;
  blocked: string[];
  next: NextTask | null;
  /** absolute path of this epic's worktree in this repo, when one exists */
  worktree: string | null;
  /** the pm/<slug> branch the epic was read from, when that is newer than this checkout's copy */
  from: string | null;
}

export interface MemoContext {
  /** repo-relative path of the memo */
  path: string;
  /** hand-written memo sections; the rendered changelog is cut since it digests docs/pm/log */
  context: string;
}

export interface ProjectStatusRow {
  id: string;
  name: string;
  url: string;
  availability: Availability;
}

export interface StatusReport {
  remote: RemoteState;
  rows: EpicStatusRow[];
  projects: ProjectStatusRow[];
  memo: MemoContext | null;
}

/** The memo minus its changelog section: from the heading above LOG_START through LOG_END. */
export function memoContext(raw: string): string {
  const start = raw.indexOf(LOG_START);
  if (start < 0) return raw.trim();
  const heading = raw.lastIndexOf("\n## ", start);
  const endMarker = raw.indexOf(LOG_END, start);
  const end = endMarker < 0 ? raw.length : endMarker + LOG_END.length;
  const head = raw.slice(0, heading < 0 ? start : heading).trimEnd();
  const tail = raw.slice(end).trim();
  return tail ? `${head}\n\n${tail}` : head;
}

const RANK: Record<string, number> = { must: 0, should: 1, could: 2 };

export function nextTask(epic: EpicRecord): TaskDoc | null {
  const status = new Map(epic.tasks.map((t) => [t.id, getString(t.frontmatter, "status") ?? ""]));
  const ready = epic.tasks.filter(
    (t) =>
      status.get(t.id) === "todo" &&
      getList(t.frontmatter, "depends-on").every((d) => status.get(d) === "done"),
  );
  const order = milestoneOrder(epic.plan);
  // A milestone the plan does not list sorts after every listed one.
  const stage = (t: TaskDoc) => {
    const i = order.indexOf(getString(t.frontmatter, "milestone") ?? "");
    return i < 0 ? order.length : i;
  };
  const rank = (t: TaskDoc) => RANK[getString(t.frontmatter, "priority") ?? ""] ?? 9;
  ready.sort((a, b) => stage(a) - stage(b) || rank(a) - rank(b) || a.id.localeCompare(b.id));
  return ready[0] ?? null;
}

export function buildStatus(
  repo: PmRepo,
  remoteClaims: RemoteClaims | null,
  remote: RemoteState,
  opts: {
    staleDays: number;
    today: string;
    worktrees?: Map<string, string>;
    projects?: ProjectStatusRow[];
    /** slugs this checkout's own docs/pm holds */
    checkout?: Set<string>;
  },
): StatusReport {
  const rows: EpicStatusRow[] = [];
  for (const e of repo.epics) {
    if (!e.epic) continue;
    const fm = e.epic.frontmatter;
    const remote = remoteClaims?.get(e.slug);
    const remoteClaim = remoteClaims?.has(e.slug) ?? false;
    const session = remoteClaim ? (remote?.session ?? null) : sessionOf(fm);
    // The claim record lives on the remote branch, so its staleness does too.
    const updated = remoteClaim ? (remote?.updated ?? "") : (getString(fm, "updated") ?? "");
    const { done, total } = taskCounts(e);
    const next = nextTask(e);
    rows.push({
      slug: e.slug,
      title: getString(fm, "title") ?? e.slug,
      type: getString(fm, "type") ?? "",
      status: getString(fm, "status") ?? "unknown",
      owner: getString(fm, "owner") ?? "unassigned",
      repos: getList(fm, "repos").map(repoShortName),
      primaryMetric: getString(fm, "primary-metric") ?? "",
      updated,
      session,
      remoteClaim,
      remoteOnly:
        remoteClaim &&
        (e.source === "branch" || e.source === "origin") &&
        !opts.checkout?.has(e.slug),
      stale: session !== null && isStale(updated, opts.today, opts.staleDays),
      done,
      total,
      blocked: e.tasks
        .filter((t) => getString(t.frontmatter, "status") === "blocked")
        .map((t) => t.id),
      next: next
        ? {
            id: next.id,
            title: getString(next.frontmatter, "title") ?? next.id,
            priority: getString(next.frontmatter, "priority") ?? "",
          }
        : null,
      worktree: opts.worktrees?.get(e.slug) ?? null,
      from:
        e.source === "branch"
          ? claimBranch(e.slug)
          : e.source === "origin"
            ? `origin/${claimBranch(e.slug)} (as last fetched)`
            : null,
    });
  }
  const local = new Set(repo.epics.filter((e) => e.epic).map((e) => e.slug));
  for (const [slug, remote] of remoteClaims ?? []) {
    if (local.has(slug)) continue;
    const session = remote?.session ?? null;
    rows.push({
      slug,
      title: remote?.title ?? slug,
      type: remote?.type ?? "",
      status: remote?.status ?? "unknown",
      owner: remote?.owner ?? "unassigned",
      repos: (remote?.repos ?? []).map(repoShortName),
      primaryMetric: remote?.primaryMetric ?? "",
      updated: remote?.updated ?? "",
      session,
      remoteClaim: true,
      remoteOnly: true,
      stale: session !== null && isStale(remote?.updated ?? "", opts.today, opts.staleDays),
      done: 0,
      total: 0,
      blocked: [],
      next: null,
      worktree: opts.worktrees?.get(slug) ?? null,
      from: null,
    });
  }
  rows.sort((a, b) => a.slug.localeCompare(b.slug));
  const memo = repo.memo
    ? { path: relative(repo.root, repo.memo.path), context: memoContext(repo.memo.raw) }
    : null;
  return { remote, rows, projects: opts.projects ?? [], memo };
}

export function formatStatus(report: StatusReport): string {
  const lines = [`remote: ${report.remote}`];
  if (report.rows.length === 0) lines.push("no epics under docs/pm");
  for (const r of report.rows) {
    const flags = `${r.remoteOnly ? " [remote-only]" : r.remoteClaim ? " [remote]" : ""}${r.stale ? " [stale]" : ""}`;
    const session = r.session
      ? `${r.session.harness} · ${r.session.claimed}${r.session.id ? ` · ${r.session.id}` : ""}${flags}`
      : "unowned";
    const head = [r.slug, r.type, r.status, r.title].filter(Boolean).join("  ");
    lines.push(head);
    lines.push(
      `  owner: ${r.owner}  session: ${session}  tasks: ${r.done}/${r.total}  updated: ${r.updated || "unknown"}`,
    );
    const scope = [
      r.repos.length > 0 ? `repos: ${r.repos.join(", ")}` : "",
      r.primaryMetric ? `metric: ${r.primaryMetric}` : "",
    ].filter(Boolean);
    if (scope.length > 0) lines.push(`  ${scope.join("  ")}`);
    if (r.from) lines.push(`  from: ${r.from}`);
    if (r.worktree) lines.push(`  worktree: ${r.worktree}`);
    if (r.blocked.length > 0) lines.push(`  blocked: ${r.blocked.join(", ")}`);
    lines.push(
      r.next ? `  next: ${r.next.id} ${r.next.title} (${r.next.priority})` : "  next: none ready",
    );
  }
  if (report.projects.length > 0) {
    lines.push("projects:");
    for (const p of report.projects) {
      lines.push(`  ${p.id}  ${p.name}  ${p.url}  ${formatAvailability(p.availability)}`);
    }
  }
  if (report.memo) {
    lines.push(`memo: ${report.memo.path}`);
    lines.push(report.memo.context);
  } else lines.push("memo: absent");
  return `${lines.join("\n")}\n`;
}
