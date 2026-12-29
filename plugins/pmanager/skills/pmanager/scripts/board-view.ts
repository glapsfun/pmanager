// Shared by the browser bundle and the tests: no Node APIs, and board.ts is imported for types only.
import type { BoardEpic, BoardSnapshot, BoardStatus, BoardTask } from "./board";
import { TASK_STATUSES } from "./contract";
import type { NextEntry } from "./next";
import { leftOutLine, notReadyLine, unblocksText } from "./next-text";

export const POLL_MS = 3000;

export interface ViewState {
  epic: string | null;
  priority: string | null;
  repo: string | null;
  showDescoped: boolean;
  selected: string | null;
  tab: BoardStatus;
}

export const DEFAULT_VIEW: ViewState = {
  epic: null,
  priority: null,
  repo: null,
  showDescoped: false,
  selected: null,
  tab: "todo",
};

const LABELS: Record<BoardStatus, string> = {
  todo: "To do",
  "in-progress": "In progress",
  blocked: "Blocked",
  done: "Done",
  descoped: "Descoped",
};

const isStatus = (s: string | null): s is BoardStatus =>
  s !== null && (TASK_STATUSES as readonly string[]).includes(s);

/** The column name for a task status; anything outside the contract shows as written. */
export function statusLabel(status: string): string {
  return isStatus(status) ? LABELS[status] : status;
}

export function parseHash(hash: string): ViewState {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const tab = p.get("tab");
  return {
    epic: p.get("epic"),
    priority: p.get("priority"),
    repo: p.get("repo"),
    showDescoped: p.get("descoped") === "1",
    selected: p.get("task"),
    tab: isStatus(tab) ? tab : DEFAULT_VIEW.tab,
  };
}

export function formatHash(v: ViewState): string {
  const p = new URLSearchParams();
  if (v.epic) p.set("epic", v.epic);
  if (v.priority) p.set("priority", v.priority);
  if (v.repo) p.set("repo", v.repo);
  if (v.showDescoped) p.set("descoped", "1");
  if (v.selected) p.set("task", v.selected);
  if (v.tab !== DEFAULT_VIEW.tab) p.set("tab", v.tab);
  return p.toString();
}

export function isFiltered(v: ViewState): boolean {
  return Boolean(v.epic || v.priority || v.repo);
}

export function filterTasks(s: BoardSnapshot, v: ViewState): BoardTask[] {
  const repos = new Map(s.epics.map((e) => [e.slug, e.repos]));
  return s.tasks.filter(
    (t) =>
      (!v.epic || t.epic === v.epic) &&
      (!v.priority || t.priority === v.priority) &&
      (!v.repo || (repos.get(t.epic) ?? []).includes(v.repo)),
  );
}

export interface Column {
  status: BoardStatus;
  label: string;
  tasks: BoardTask[];
  emptyText: string;
}

export function columns(s: BoardSnapshot, v: ViewState): Column[] {
  const shown = filterTasks(s, v);
  return TASK_STATUSES.filter((status) => status !== "descoped" || v.showDescoped).map(
    (status) => ({
      status,
      label: LABELS[status],
      tasks: shown.filter((t) => t.status === status),
      emptyText: isFiltered(v)
        ? "No tasks match these filters"
        : status === "descoped"
          ? "No descoped tasks"
          : "No tasks",
    }),
  );
}

export interface CardText {
  ident: string;
  meta: string;
  next: boolean;
  wait: string | null;
  blocker: string | null;
  criteria: string | null;
}

export function cardText(t: BoardTask): CardText {
  const status = new Map(t.deps.map((d) => [d.id, d.status]));
  const waits = t.waiting.map((id) => (status.get(id) === "descoped" ? `${id} (descoped)` : id));
  const { checked, total, unverified } = t.criteria;
  let criteria: string | null = null;
  if (t.status === "done" && total > 0) {
    criteria = `${checked} of ${total} criteria checked`;
    if (unverified && checked < total) criteria += ", rest unverified";
  }
  let blocker: string | null = null;
  if (t.status === "blocked" && t.blocker) {
    // the Notes line often reads "Blocked on: ...", which needs no second label
    blocker = /^blocked\b/i.test(t.blocker) ? t.blocker : `Blocked: ${t.blocker}`;
  }
  return {
    ident: `${t.epic} · ${t.id}`,
    meta: `${t.priority} · ${t.estimate} · ${t.milestone}`,
    next: t.next,
    wait: waits.length > 0 ? `Waits on ${waits.join(", ")}` : null,
    blocker,
    criteria,
  };
}

export interface EpicText {
  progress: string;
  pct: number;
  work: string;
  claim: string;
  staleClaim: boolean;
  missing: string | null;
}

function workText(e: BoardEpic): string {
  const parts: string[] = [];
  if (e.blocked.length > 0) parts.push(`${e.blocked.length} blocked`);
  if (e.next) parts.push(`next ${e.next.id}`);
  if (parts.length > 0) return parts.join(" · ");
  if (e.status === "done") return "All tasks done";
  if (e.status === "abandoned") return "Abandoned";
  return e.total === 0 ? "No plan yet" : "Nothing ready";
}

function claimText(e: BoardEpic): string {
  if (!e.session) return "unclaimed";
  let text = `${e.session.harness}, claimed ${e.session.claimed}`;
  if (e.stale) text += " · stale claim";
  if (e.remoteOnly) text += " · only on origin";
  return text;
}

export function epicText(e: BoardEpic): EpicText {
  const missing = e.missingWorktree
    ? `Worktree ${e.missingWorktree.split("/").filter(Boolean).at(-1)} not found. Showing ${e.source} instead.`
    : null;
  return {
    progress: e.total === 0 ? "No tasks" : `${e.done} of ${e.total} tasks done`,
    pct: e.total === 0 ? 0 : Math.round((100 * e.done) / e.total),
    work: workText(e),
    claim: claimText(e),
    staleClaim: e.stale,
    missing,
  };
}

export function countText(s: BoardSnapshot, v: ViewState): string {
  const total = s.tasks.length;
  return isFiltered(v) ? `Showing ${filterTasks(s, v).length} of ${total} tasks` : `${total} tasks`;
}

export function hhmm(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function statusText(s: BoardSnapshot): string {
  const origin =
    s.remote === "ok"
      ? "origin reachable · updates when files change"
      : s.remote === "none"
        ? "no origin · updates when files change"
        : "origin unreachable: showing local copies. Claims made on other machines may be missing.";
  return `Last read ${hhmm(s.readAt)} · ${origin}`;
}

export function problemsTitle(n: number): string {
  return n === 1
    ? "1 document can’t be placed on the board."
    : `${n} documents can’t be placed on the board.`;
}

export const STOPPED_TEXT = (readAt: string): string =>
  `The board process stopped, so this page shows what was read at ${hhmm(readAt)}. Start it again with pm board.`;

export function goneText(key: string): string {
  return `${key.replace("/", " · ")} is no longer on the board.`;
}

/** One line per epic on narrow screens: progress, work, and a stale claim when there is one. */
export function epicSummary(e: BoardEpic): string {
  const t = epicText(e);
  return [t.progress, t.work, ...(t.staleClaim ? ["stale claim"] : [])].join(" · ");
}

/** The label of the narrow-screen button that opens the filters. */
export function filterSummary(v: ViewState): string {
  const active = [v.epic, v.priority, v.repo].filter((x): x is string => Boolean(x));
  return active.length > 0 ? `Filters: ${active.join(", ")}` : "Filters";
}

export type Outcome =
  | { kind: "snapshot"; snap: BoardSnapshot }
  | { kind: "unchanged" }
  | { kind: "error"; message: string }
  | { kind: "offline" };

export interface LoadState {
  snap: BoardSnapshot | null;
  /** error: the server answered but could not read the files; offline: no server answered */
  problem: { kind: "error"; message: string } | { kind: "offline" } | null;
}

/** The state after one poll, and whether the page needs a re-render. */
export function applyOutcome(prev: LoadState, o: Outcome): { state: LoadState; changed: boolean } {
  switch (o.kind) {
    case "snapshot":
      return { state: { snap: o.snap, problem: null }, changed: true };
    case "unchanged":
      return { state: { snap: prev.snap, problem: null }, changed: prev.problem !== null };
    case "error": {
      const same = prev.problem?.kind === "error" && prev.problem.message === o.message;
      return {
        state: { snap: prev.snap, problem: { kind: "error", message: o.message } },
        changed: !same,
      };
    }
    case "offline":
      return {
        state: { snap: prev.snap, problem: { kind: "offline" } },
        changed: prev.problem?.kind !== "offline",
      };
  }
}

export function problemBanner(s: LoadState): { title: string; text: string } | null {
  if (!s.problem) return null;
  if (s.problem.kind === "error") {
    return { title: "Could not read docs/pm", text: `${s.problem.message}. Retrying every 3 s.` };
  }
  return {
    title: "Not updating",
    text: s.snap
      ? STOPPED_TEXT(s.snap.readAt)
      : "The board process is not running. Start it again with pm board.",
  };
}

/** Ready rows the board's Next up list shows after the filters. */
export const NEXT_UP_COUNT = 5;

export interface NextUp {
  continuing: NextEntry[];
  ready: NextEntry[];
  /** filtered ready rows past NEXT_UP_COUNT */
  more: number;
  /** lines to show instead of rows when nothing is left; null when there are rows */
  empty: string[] | null;
}

/** The pm next ranking under the page's filters: epic, own priority, and the epic's repos. */
export function nextUp(s: BoardSnapshot, v: ViewState): NextUp {
  const repos = new Map(s.epics.map((e) => [e.slug, e.repos]));
  const keep = (e: NextEntry) =>
    (!v.epic || e.epic === v.epic) &&
    (!v.priority || e.priority === v.priority) &&
    (!v.repo || (repos.get(e.epic) ?? []).includes(v.repo));
  const continuing = s.next.continuing.filter(keep);
  const ready = s.next.ready.filter(keep);
  const shown = ready.slice(0, NEXT_UP_COUNT);
  let empty: string[] | null = null;
  if (continuing.length === 0 && ready.length === 0) {
    const any = s.next.continuing.length > 0 || s.next.ready.length > 0;
    if (isFiltered(v) && any) empty = ["No ready task matches the filters."];
    else {
      const lines = [notReadyLine(s.next), leftOutLine(s.next)].filter(
        (l): l is string => l !== null,
      );
      empty = lines.length > 0 ? lines : ["Nothing to pick."];
    }
  }
  return { continuing, ready: shown, more: ready.length - shown.length, empty };
}

export function nextUpText(e: NextEntry): { ident: string; meta: string; reason: string | null } {
  const meta = [e.milestone, e.priority].filter(Boolean).join(" · ");
  return { ident: e.key, meta: meta || "-", reason: unblocksText(e) };
}
