import { describe, expect, test } from "bun:test";
import type { BoardEpic, BoardSnapshot, BoardTask } from "../scripts/board";
import {
  applyOutcome,
  cardText,
  columns,
  countText,
  DEFAULT_VIEW,
  epicSummary,
  epicText,
  filterSummary,
  filterTasks,
  formatHash,
  goneText,
  hhmm,
  isFiltered,
  NEXT_UP_COUNT,
  nextUp,
  nextUpText,
  parseHash,
  problemBanner,
  problemsTitle,
  STOPPED_TEXT,
  statusLabel,
  statusText,
  type ViewState,
} from "../scripts/board-view";
import type { NextEntry, NextReport } from "../scripts/next";

function epic(slug: string, over: Partial<BoardEpic>): BoardEpic {
  return {
    slug,
    title: `Epic ${slug}`,
    type: "feature",
    status: "in-progress",
    repos: [],
    done: 0,
    total: 0,
    blocked: [],
    next: null,
    session: null,
    remoteClaim: false,
    remoteOnly: false,
    stale: false,
    source: "checkout",
    missingWorktree: null,
    ...over,
  };
}

function task(key: string, over: Partial<BoardTask>): BoardTask {
  const [slug = "", id = ""] = key.split("/");
  return {
    key,
    epic: slug,
    id,
    title: `Task ${key}`,
    status: "todo",
    priority: "must",
    estimate: "S",
    milestone: "M1",
    owner: "unassigned",
    updated: "2026-11-30",
    deps: [],
    waiting: [],
    next: false,
    blocker: null,
    criteria: { checked: 0, total: 0, unverified: false },
    file: `docs/pm/${slug}/tasks/${id}-x.md`,
    html: "",
    ...over,
  };
}

const LOCAL_0905 = new Date(2026, 0, 1, 9, 5).toISOString();

function snap(over: Partial<BoardSnapshot> = {}): BoardSnapshot {
  return {
    version: "v1",
    readAt: LOCAL_0905,
    workspace: "manager",
    remote: "ok",
    fetchedAt: null,
    epics: [
      epic("a", {
        repos: ["pm-example/infra"],
        done: 1,
        total: 4,
        blocked: ["T03"],
        next: { id: "T02", title: "Task a/T02", priority: "must" },
        session: { harness: "claude-code", claimed: "2026-11-14", branch: "pm/a" },
        source: "worktree m-pm-a",
      }),
      epic("b", { status: "done", repos: ["pm-example/webshop"], done: 1, total: 1 }),
      epic("c", {
        status: "draft",
        session: { harness: "codex", claimed: "2026-11-15", branch: "pm/c" },
        stale: true,
        remoteOnly: true,
        source: "branch pm/c",
        missingWorktree: "/x/m-pm-c",
      }),
      epic("d", { status: "abandoned" }),
      epic("e", { total: 2 }),
    ],
    tasks: [
      task("a/T01", {
        status: "done",
        estimate: "M",
        criteria: { checked: 1, total: 2, unverified: true },
      }),
      task("a/T02", {
        milestone: "M2",
        next: true,
        deps: [{ id: "T01", title: "Task a/T01", status: "done" }],
      }),
      task("a/T03", {
        status: "blocked",
        priority: "should",
        milestone: "M3",
        deps: [
          { id: "T02", title: "Task a/T02", status: "todo" },
          { id: "T05", title: "Task a/T05", status: "descoped" },
        ],
        waiting: ["T02", "T05"],
        blocker: "DNS record staging.shop.example.com",
      }),
      task("a/T04", { status: "in-progress", priority: "could", estimate: "L", milestone: "M2" }),
      task("a/T05", { status: "descoped" }),
      task("b/T01", { status: "done", criteria: { checked: 2, total: 2, unverified: false } }),
    ],
    problems: [],
    next: report(),
    ...over,
  };
}

function report(over: Partial<NextReport> = {}): NextReport {
  return {
    claims: "last-fetch",
    active: [],
    continuing: [],
    ready: [],
    total: 0,
    waiting: [],
    blocked: [],
    leftOut: [],
    ...over,
  };
}

function entry(key: string, over: Partial<NextEntry> = {}): NextEntry {
  const [slug = "", id = ""] = key.split("/");
  return {
    key,
    epic: slug,
    id,
    title: `Task ${key}`,
    status: "todo",
    milestone: "M1",
    priority: "should",
    effective: "should",
    unblocks: [],
    owner: "unassigned",
    file: `docs/pm/${slug}/tasks/${id}-x.md`,
    rank: 0,
    epicStatus: "in-progress",
    session: null,
    source: "checkout",
    ...over,
  };
}

const view = (over: Partial<ViewState> = {}): ViewState => ({ ...DEFAULT_VIEW, ...over });
const keys = (ts: BoardTask[]) => ts.map((t) => t.key);

describe("columns", () => {
  test("follow the contract order and hide descoped by default", () => {
    expect(columns(snap(), DEFAULT_VIEW).map((c) => c.label)).toEqual([
      "To do",
      "In progress",
      "Blocked",
      "Done",
    ]);
    expect(columns(snap(), view({ showDescoped: true })).at(-1)?.label).toBe("Descoped");
  });

  test("place each task by status", () => {
    const byLabel = Object.fromEntries(columns(snap(), DEFAULT_VIEW).map((c) => [c.label, c]));
    expect(keys(byLabel.Done?.tasks ?? [])).toEqual(["a/T01", "b/T01"]);
    expect(keys(byLabel.Blocked?.tasks ?? [])).toEqual(["a/T03"]);
  });

  test("empty text says why the column is empty", () => {
    const filtered = columns(snap(), view({ priority: "could" }));
    expect(filtered.find((c) => c.label === "To do")?.emptyText).toBe(
      "No tasks match these filters",
    );
    const bare = snap({ tasks: snap().tasks.filter((t) => t.status === "todo") });
    const cols = columns(bare, view({ showDescoped: true }));
    expect(cols.find((c) => c.label === "Descoped")?.emptyText).toBe("No descoped tasks");
    expect(cols.find((c) => c.label === "Done")?.emptyText).toBe("No tasks");
  });
});

describe("filters", () => {
  test("by epic, priority, repository and together", () => {
    expect(keys(filterTasks(snap(), view({ epic: "b" })))).toEqual(["b/T01"]);
    expect(keys(filterTasks(snap(), view({ priority: "should" })))).toEqual(["a/T03"]);
    expect(keys(filterTasks(snap(), view({ repo: "pm-example/webshop" })))).toEqual(["b/T01"]);
    expect(keys(filterTasks(snap(), view({ epic: "a", priority: "must" })))).toEqual([
      "a/T01",
      "a/T02",
      "a/T05",
    ]);
  });

  test("only epic, priority and repository count as filters", () => {
    expect(isFiltered(DEFAULT_VIEW)).toBe(false);
    expect(isFiltered(view({ showDescoped: true, selected: "a/T01", tab: "done" }))).toBe(false);
    expect(isFiltered(view({ repo: "pm-example/infra" }))).toBe(true);
  });

  test("count line", () => {
    expect(countText(snap(), DEFAULT_VIEW)).toBe("6 tasks");
    expect(countText(snap(), view({ epic: "b" }))).toBe("Showing 1 of 6 tasks");
  });
});

describe("card text", () => {
  test("identity and meta", () => {
    const t = cardText(snap().tasks[2] as BoardTask);
    expect([t.ident, t.meta]).toEqual(["a · T03", "should · S · M3"]);
  });

  test("next, waiting with a descoped dep, and the blocker", () => {
    const [, t02, t03] = snap().tasks.map(cardText);
    expect(t02?.next).toBe(true);
    expect(t02?.wait).toBeNull();
    expect(t03?.wait).toBe("Waits on T02, T05 (descoped)");
    expect(t03?.blocker).toBe("Blocked: DNS record staging.shop.example.com");
  });

  test("a blocker that already says Blocked is not prefixed twice", () => {
    const t = task("a/T09", { status: "blocked", blocker: "Blocked on: DBA review" });
    expect(cardText(t).blocker).toBe("Blocked on: DBA review");
  });

  test("criteria only on done tasks with criteria", () => {
    const [t01, t02, , , , b01] = snap().tasks.map(cardText);
    expect(t01?.criteria).toBe("1 of 2 criteria checked, rest unverified");
    expect(b01?.criteria).toBe("2 of 2 criteria checked");
    expect(t02?.criteria).toBeNull();
    expect(cardText(task("x/T01", { status: "done" })).criteria).toBeNull();
  });
});

describe("epic text", () => {
  test("progress and bar width", () => {
    const [a, , c] = snap().epics.map(epicText);
    expect([a?.progress, a?.pct]).toEqual(["1 of 4 tasks done", 25]);
    expect([c?.progress, c?.pct]).toEqual(["No tasks", 0]);
  });

  test("work line", () => {
    expect(snap().epics.map((e) => epicText(e).work)).toEqual([
      "1 blocked · next T02",
      "All tasks done",
      "No plan yet",
      "Abandoned",
      "Nothing ready",
    ]);
  });

  test("claim line and missing worktree", () => {
    const [a, b, c] = snap().epics.map(epicText);
    expect(a?.claim).toBe("claude-code, claimed 2026-11-14");
    expect(b?.claim).toBe("unclaimed");
    expect(c?.claim).toBe("codex, claimed 2026-11-15 · stale claim · only on origin");
    expect([a?.staleClaim, c?.staleClaim]).toEqual([false, true]);
    expect(c?.missing).toBe("Worktree m-pm-c not found. Showing branch pm/c instead.");
    expect(a?.missing).toBeNull();
  });
});

describe("header and banners", () => {
  test("hhmm pads local time", () => {
    expect(hhmm(LOCAL_0905)).toBe("09:05");
  });

  test("status line per origin state", () => {
    expect(statusText(snap())).toBe(
      "Last read 09:05 · origin reachable · updates when files change",
    );
    expect(statusText(snap({ remote: "none" }))).toBe(
      "Last read 09:05 · no origin · updates when files change",
    );
    expect(statusText(snap({ remote: "unreachable" }))).toBe(
      "Last read 09:05 · origin unreachable: showing local copies. Claims made on other machines may be missing.",
    );
  });

  test("problems title, stopped banner and a vanished task", () => {
    expect(problemsTitle(1)).toBe("1 document can’t be placed on the board.");
    expect(problemsTitle(3)).toBe("3 documents can’t be placed on the board.");
    expect(STOPPED_TEXT(LOCAL_0905)).toBe(
      "The board process stopped, so this page shows what was read at 09:05. Start it again with pm board.",
    );
    expect(goneText("a/T07")).toBe("a · T07 is no longer on the board.");
  });
});

test("statusLabel names contract statuses and passes others through", () => {
  expect(["todo", "in-progress", "blocked", "done", "descoped"].map(statusLabel)).toEqual([
    "To do",
    "In progress",
    "Blocked",
    "Done",
    "Descoped",
  ]);
  expect(statusLabel("unknown")).toBe("unknown");
});

describe("hash", () => {
  test("round-trips and ignores junk", () => {
    const v = view({
      epic: "a",
      repo: "pm-example/infra",
      showDescoped: true,
      selected: "a/T07",
      tab: "blocked",
    });
    expect(parseHash(`#${formatHash(v)}`)).toEqual(v);
    expect(parseHash("#tab=nope&x=1")).toEqual(DEFAULT_VIEW);
    expect(parseHash("")).toEqual(DEFAULT_VIEW);
    expect(formatHash(DEFAULT_VIEW)).toBe("");
  });
});

describe("loading outcomes", () => {
  const empty = { snap: null, problem: null };

  test("a snapshot replaces the old one and clears any problem", () => {
    const r = applyOutcome(
      { snap: null, problem: { kind: "offline" } },
      {
        kind: "snapshot",
        snap: snap(),
      },
    );
    expect(r.state.snap?.version).toBe("v1");
    expect(r.state.problem).toBeNull();
    expect(r.changed).toBe(true);
  });

  test("unchanged only re-renders when it clears a problem", () => {
    const ok = { snap: snap(), problem: null };
    expect(applyOutcome(ok, { kind: "unchanged" }).changed).toBe(false);
    const was = { snap: snap(), problem: { kind: "offline" as const } };
    expect(applyOutcome(was, { kind: "unchanged" })).toEqual({ state: ok, changed: true });
  });

  test("a read error on the first load is a problem, not endless loading", () => {
    const r = applyOutcome(empty, { kind: "error", message: "EACCES: T01.md" });
    expect(r.changed).toBe(true);
    expect(problemBanner(r.state)).toEqual({
      title: "Could not read docs/pm",
      text: "EACCES: T01.md. Retrying every 3 s.",
    });
    expect(applyOutcome(r.state, { kind: "error", message: "EACCES: T01.md" }).changed).toBe(false);
  });

  test("an unreachable server says the process stopped, with or without data", () => {
    const withData = applyOutcome({ snap: snap(), problem: null }, { kind: "offline" }).state;
    expect(problemBanner(withData)).toEqual({
      title: "Not updating",
      text: STOPPED_TEXT(LOCAL_0905),
    });
    expect(problemBanner(applyOutcome(empty, { kind: "offline" }).state)).toEqual({
      title: "Not updating",
      text: "The board process is not running. Start it again with pm board.",
    });
    expect(problemBanner({ snap: snap(), problem: null })).toBeNull();
  });
});

describe("narrow screens", () => {
  test("epic summary is one line: progress, work and a stale claim", () => {
    const [a, , c] = snap().epics.map(epicSummary);
    expect(a).toBe("1 of 4 tasks done · 1 blocked · next T02");
    expect(c).toBe("No tasks · No plan yet · stale claim");
  });

  test("filter summary names the active filters", () => {
    expect(filterSummary(DEFAULT_VIEW)).toBe("Filters");
    expect(filterSummary(view({ epic: "a" }))).toBe("Filters: a");
    expect(filterSummary(view({ epic: "a", priority: "must", repo: "pm-example/infra" }))).toBe(
      "Filters: a, must, pm-example/infra",
    );
  });
});

describe("nextUp", () => {
  const ranked = (es: NextEntry[]) => es.map((e, i) => ({ ...e, rank: i + 1 }));
  const seven = () =>
    snap({
      epics: [epic("alpha", { repos: ["acme/webshop"] }), epic("beta", { repos: ["acme/infra"] })],
      next: report({
        active: ["alpha", "beta"],
        continuing: [entry("beta/T09", { status: "in-progress" })],
        ready: ranked([
          entry("beta/T07", { priority: "must", effective: "must" }),
          ...["alpha/T01", "alpha/T02", "alpha/T03", "beta/T01", "beta/T02", "alpha/T04"].map((k) =>
            entry(k),
          ),
        ]),
        total: 7,
      }),
    });

  test("nextUp takes five ready rows and counts the rest", () => {
    const n = nextUp(seven(), view());
    expect(NEXT_UP_COUNT).toBe(5);
    expect(n.ready.map((e) => e.key)).toEqual([
      "beta/T07",
      "alpha/T01",
      "alpha/T02",
      "alpha/T03",
      "beta/T01",
    ]);
    expect(n.more).toBe(2);
    expect(n.continuing.map((e) => e.key)).toEqual(["beta/T09"]);
    expect(n.empty).toBeNull();
  });

  test("nextUp applies epic, priority and repo filters before cutting", () => {
    expect(nextUp(seven(), view({ priority: "must" })).ready.map((e) => e.key)).toEqual([
      "beta/T07",
    ]);
    const web = nextUp(seven(), view({ repo: "acme/webshop" }));
    expect(web.ready.map((e) => e.key)).toEqual([
      "alpha/T01",
      "alpha/T02",
      "alpha/T03",
      "alpha/T04",
    ]);
    expect(web.continuing).toEqual([]);
    expect(web.more).toBe(0);
    const beta = nextUp(seven(), view({ epic: "beta" }));
    expect(beta.ready.every((e) => e.epic === "beta")).toBe(true);
    expect(beta.continuing.map((e) => e.key)).toEqual(["beta/T09"]);
  });

  test("nextUp says the filters left nothing", () => {
    expect(nextUp(seven(), view({ priority: "could" })).empty).toEqual([
      "No ready task matches the filters.",
    ]);
  });

  test("nextUp with nothing ready shows the pm next lines", () => {
    const s = snap({
      next: report({
        active: ["a"],
        waiting: ["a/T02"],
        leftOut: [{ slug: "c", status: "draft", reason: "draft" }],
      }),
    });
    expect(nextUp(s, view()).empty).toEqual([
      "not ready: 1 waiting on dependencies",
      "left out: 1 draft epic",
    ]);
    expect(nextUp(snap(), view()).empty).toEqual(["Nothing to pick."]);
  });

  test("nextUpText shows the lift", () => {
    const e = entry("alpha/T02", { effective: "must", unblocks: ["T03", "T04"] });
    expect(nextUpText(e)).toEqual({
      ident: "alpha/T02",
      meta: "M1 · should",
      reason: "unblocks T03, T04 (must)",
    });
    expect(nextUpText(entry("alpha/T01", { milestone: "", priority: "" })).meta).toBe("-");
    expect(nextUpText(entry("alpha/T01")).reason).toBeNull();
  });
});
