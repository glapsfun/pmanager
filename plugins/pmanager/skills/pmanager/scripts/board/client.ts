// DOM glue for the board page. Everything worth testing lives in board-view.ts.
import type { BoardEpic, BoardSnapshot, BoardTask } from "../board";
import {
  cardText,
  columns,
  countText,
  epicText,
  formatHash,
  goneText,
  isFiltered,
  POLL_MS,
  parseHash,
  problemsTitle,
  STOPPED_TEXT,
  statusLabel,
  statusText,
  type ViewState,
} from "../board-view";

const LOADING = "Reading docs/pm and each epic’s worktree or branch…";
const PRIORITIES = ["must", "should", "could"];

type Child = Node | string | null | false | undefined;

let snap: BoardSnapshot | null = null;
let view: ViewState = parseHash(location.hash);
let failing = false;
let refreshing = false;
let pendingFocus: string | null = null;
const narrow = window.matchMedia("(max-width: 640px)");

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else node.setAttribute(k, v);
  }
  add(node, ...children);
  return node;
}

/** Appends children, skipping the null, false and undefined that conditional parts produce. */
function add(node: Node & ParentNode, ...children: Child[]): void {
  for (const c of children) {
    if (c === null || c === false || c === undefined) continue;
    node.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
}

function button(
  label: Child | Child[],
  onClick: () => void,
  props: Record<string, string> = {},
): HTMLButtonElement {
  const b = h("button", { type: "button", ...props }, ...(Array.isArray(label) ? label : [label]));
  b.addEventListener("click", onClick);
  return b;
}

function setView(next: Partial<ViewState>): void {
  view = { ...view, ...next };
  const hash = formatHash(view);
  history.replaceState(null, "", hash ? `#${hash}` : location.pathname);
  render();
}

function openTask(key: string): void {
  pendingFocus = "detail-heading";
  setView({ selected: key });
}

function closeTask(): void {
  pendingFocus = view.selected ? `card:${view.selected}` : null;
  setView({ selected: null });
}

function header(): HTMLElement {
  const status = h(
    "p",
    { class: snap?.remote === "unreachable" ? "muted status-warn" : "muted", role: "status" },
    snap ? statusText(snap) : LOADING,
  );
  const refresh = button(refreshing ? "Refreshing…" : "Refresh", () => void refreshNow(), {
    class: "btn",
    "data-focus": "refresh",
  });
  refresh.disabled = refreshing || !snap;
  return h(
    "header",
    { class: "top" },
    h(
      "div",
      {},
      h("h1", {}, "pmanager board"),
      h("p", { class: "muted" }, `${snap?.workspace ?? "manager"} · docs/pm · read-only`),
    ),
    h("div", { class: "top-right" }, status, refresh),
  );
}

function stoppedBanner(s: BoardSnapshot): HTMLElement {
  return h(
    "div",
    { class: "banner", role: "alert" },
    h("p", { class: "banner-title" }, "Not updating"),
    h("p", {}, STOPPED_TEXT(s.readAt)),
  );
}

function problemsBanner(s: BoardSnapshot): HTMLElement {
  const list = h("ul", {});
  for (const p of s.problems) {
    list.append(h("li", {}, h("span", { class: "mono" }, p.file), `: ${p.reason}`));
  }
  return h(
    "div",
    { class: "banner", role: "alert" },
    h("p", { class: "banner-title" }, problemsTitle(s.problems.length)),
    list,
    h("p", {}, "Run pm check for the full report."),
  );
}

function emptyState(s: BoardSnapshot): HTMLElement {
  return h(
    "div",
    { class: "empty" },
    h("h2", {}, "No epics in docs/pm yet"),
    h("p", {}, "Plan one in a planning session. It shows up here once it is recorded."),
    h("p", { class: "mono" }, `Looked in ${s.workspace}/docs/pm`),
  );
}

function epicRow(e: BoardEpic): HTMLElement {
  const t = epicText(e);
  const fill = h("span", { class: "bar-fill" });
  fill.style.width = `${t.pct}%`;
  const active = view.epic === e.slug;
  return button(
    [
      h(
        "span",
        { class: "epic-name" },
        h("span", { class: "epic-slug" }, e.slug),
        h("span", { class: "epic-title" }, e.title),
      ),
      h(
        "span",
        { class: "epic-badge-cell" },
        h("span", { class: `badge badge-${e.status}` }, e.status.replace("-", " ")),
      ),
      h(
        "span",
        { class: "epic-progress" },
        h("span", {}, t.progress),
        h("span", { class: "bar", "aria-hidden": "true" }, fill),
      ),
      h("span", { class: "epic-work" }, t.work),
      h(
        "span",
        { class: "epic-where" },
        h("span", {}, e.source),
        h("span", { class: t.staleClaim ? "status-warn" : "" }, t.claim),
        t.missing && h("span", { class: "epic-missing" }, t.missing),
      ),
    ],
    () => setView({ epic: active ? null : e.slug, selected: null }),
    { class: "epic", "aria-pressed": String(active), "data-focus": `epic:${e.slug}` },
  );
}

function epicsSection(s: BoardSnapshot): HTMLElement {
  const list = h("div", { class: "epics" });
  for (const e of s.epics) list.append(epicRow(e));
  return h(
    "section",
    { "aria-labelledby": "epics-heading" },
    h(
      "div",
      { class: "section-head" },
      h("h2", { id: "epics-heading" }, "Epics"),
      h("p", { class: "muted" }, "Select an epic to show only its tasks"),
    ),
    list,
  );
}

function select(
  label: string,
  current: string | null,
  options: [string, string][],
  onChange: (v: string | null) => void,
): HTMLElement {
  const sel = h("select", { "data-focus": `filter:${label}` });
  for (const [value, text] of options) {
    const opt = h("option", { value }, text);
    if (value === (current ?? "")) opt.selected = true;
    sel.append(opt);
  }
  sel.addEventListener("change", () => onChange(sel.value || null));
  return h("label", { class: "field" }, label, sel);
}

function filters(s: BoardSnapshot): HTMLElement {
  const repos = [...new Set(s.epics.flatMap((e) => e.repos))].sort();
  const descoped = h("input", { type: "checkbox", "data-focus": "filter:descoped" });
  descoped.checked = view.showDescoped;
  descoped.addEventListener("change", () => setView({ showDescoped: descoped.checked }));
  return h(
    "section",
    { class: "filters", "aria-label": "Filters" },
    select(
      "Epic",
      view.epic,
      [["", "All epics"], ...s.epics.map((e): [string, string] => [e.slug, e.slug])],
      (v) => setView({ epic: v, selected: null }),
    ),
    select(
      "Priority",
      view.priority,
      [["", "Any priority"], ...PRIORITIES.map((p): [string, string] => [p, p])],
      (v) => setView({ priority: v }),
    ),
    select(
      "Repository",
      view.repo,
      [["", "Any repository"], ...repos.map((r): [string, string] => [r, r])],
      (v) => setView({ repo: v }),
    ),
    h("label", { class: "check" }, descoped, "Show descoped"),
    isFiltered(view) &&
      button("Clear filters", () => setView({ epic: null, priority: null, repo: null }), {
        class: "link-btn",
        "data-focus": "clear",
      }),
    h("p", { class: "muted count" }, countText(s, view)),
  );
}

function card(t: BoardTask): HTMLElement {
  const c = cardText(t);
  const props: Record<string, string> = { class: "card", "data-focus": `card:${t.key}` };
  if (view.selected === t.key) props["aria-current"] = "true";
  return button(
    [
      h("span", { class: "mono" }, c.ident),
      h("span", { class: "card-title" }, t.title),
      h("span", { class: "card-meta" }, c.meta),
      c.next && h("span", { class: "badge next" }, "Next up"),
      c.wait && h("span", { class: "card-line" }, c.wait),
      c.blocker && h("span", { class: "card-blocker" }, c.blocker),
      c.criteria && h("span", { class: "card-line" }, c.criteria),
    ],
    () => openTask(t.key),
    props,
  );
}

function board(s: BoardSnapshot): HTMLElement {
  const cols = columns(s, view);
  const tabs = h("nav", { class: "tabs", "aria-label": "Status" });
  const grid = h("section", { class: "columns", "aria-label": "Tasks by status" });
  const tab = cols.some((c) => c.status === view.tab) ? view.tab : "todo";
  for (const col of cols) {
    tabs.append(
      button(`${col.label} ${col.tasks.length}`, () => setView({ tab: col.status }), {
        class: "tab",
        "aria-pressed": String(col.status === tab),
        "data-focus": `tab:${col.status}`,
      }),
    );
    if (narrow.matches && col.status !== tab) continue;
    const section = h(
      "section",
      { class: "column", "aria-label": col.label },
      h(
        "h3",
        {},
        h("span", {}, col.label),
        h("span", { class: "column-count" }, String(col.tasks.length)),
      ),
    );
    if (col.tasks.length === 0) section.append(h("p", { class: "column-empty" }, col.emptyText));
    for (const t of col.tasks) section.append(card(t));
    grid.append(section);
  }
  return h("div", { class: "stack" }, tabs, grid);
}

function fact(term: string, value: string): Node[] {
  return [h("dt", {}, term), h("dd", {}, value)];
}

function detail(s: BoardSnapshot, key: string): HTMLElement {
  const t = s.tasks.find((x) => x.key === key);
  const close = narrow.matches
    ? button("‹ Board", closeTask, { class: "btn back-btn", "data-focus": "close" })
    : button("×", closeTask, {
        class: "icon-btn",
        "aria-label": "Close task details",
        "data-focus": "close",
      });
  const aside = h("aside", { class: "detail", "aria-label": "Task details" });
  if (!t) {
    add(
      aside,
      h(
        "div",
        { class: "detail-head" },
        h("p", { tabindex: "-1", "data-focus": "detail-heading" }, goneText(key)),
        close,
      ),
    );
    return aside;
  }
  const epic = s.epics.find((e) => e.slug === t.epic);
  const head = h(
    "div",
    { class: "detail-head" },
    h(
      "div",
      {},
      h("span", { class: "mono" }, cardText(t).ident),
      h("h2", { tabindex: "-1", "data-focus": "detail-heading" }, t.title),
    ),
    narrow.matches ? null : close,
  );
  const facts = h(
    "dl",
    { class: "facts" },
    ...fact("Status", statusLabel(t.status)),
    ...fact("Priority", t.priority),
    ...fact("Estimate", t.estimate),
    ...fact("Milestone", t.milestone),
    ...fact("Owner", t.owner),
    ...fact("Updated", t.updated),
  );
  const deps = h("div", { class: "stack" }, h("h3", {}, "Depends on"));
  if (t.deps.length === 0) deps.append(h("p", { class: "muted" }, "Nothing"));
  for (const d of t.deps) {
    deps.append(
      button(
        [
          h("span", {}, h("span", { class: "mono" }, d.id), ` ${d.title}`),
          h("span", { class: "dep-status" }, statusLabel(d.status)),
        ],
        () => openTask(`${t.epic}/${d.id}`),
        { class: "dep", "data-focus": `dep:${t.epic}/${d.id}` },
      ),
    );
  }
  const body = h("div", { class: "md" });
  // Rendered and made inert on the server (board-markdown.ts); the CSP is the second guard.
  body.innerHTML = t.html;
  add(
    aside,
    narrow.matches ? close : null,
    head,
    facts,
    t.status === "blocked" && t.blocker
      ? h("div", { class: "blocker-box" }, h("h3", {}, "Blocker"), h("p", {}, t.blocker))
      : null,
    deps,
    h(
      "div",
      { class: "stack" },
      h("h3", {}, "Source"),
      h("p", {}, epic?.source ?? ""),
      h("p", { class: "mono" }, t.file),
    ),
    body,
    h(
      "p",
      { class: "note" },
      `This board is read-only. To change ${t.id}, tell your planning session, for example “${t.id} is done”.`,
    ),
  );
  return aside;
}

function render(): void {
  const app = document.getElementById("app");
  if (!app) return;
  const focused = (document.activeElement as HTMLElement | null)?.dataset.focus ?? null;
  const parts: Child[] = [header()];
  if (snap && failing) parts.push(stoppedBanner(snap));
  if (!snap) {
    parts.push(h("p", { class: "muted", role: "status" }, LOADING));
  } else if (snap.epics.length === 0 && snap.tasks.length === 0 && snap.problems.length === 0) {
    parts.push(emptyState(snap));
  } else {
    if (snap.problems.length > 0) parts.push(problemsBanner(snap));
    if (view.selected && narrow.matches) {
      parts.push(detail(snap, view.selected));
    } else {
      parts.push(epicsSection(snap), filters(snap));
      parts.push(
        h(
          "div",
          { class: "board-row" },
          board(snap),
          view.selected ? detail(snap, view.selected) : null,
        ),
      );
    }
  }
  app.replaceChildren();
  add(app, ...parts);
  const target = pendingFocus ?? focused;
  pendingFocus = null;
  if (target) {
    const next = app.querySelector<HTMLElement>(`[data-focus="${CSS.escape(target)}"]`);
    next?.focus();
  }
}

async function load(url: string): Promise<boolean> {
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(String(r.status));
    const body = (await r.json()) as BoardSnapshot | { unchanged: true };
    const wasFailing = failing;
    failing = false;
    if ("unchanged" in body) return wasFailing;
    snap = body;
    return true;
  } catch {
    const changed = !failing;
    failing = true;
    return changed;
  }
}

async function poll(): Promise<void> {
  const since = snap ? `?since=${encodeURIComponent(snap.version)}` : "";
  if (await load(`/snapshot${since}`)) render();
  setTimeout(() => void poll(), POLL_MS);
}

async function refreshNow(): Promise<void> {
  refreshing = true;
  render();
  await load("/snapshot?fetch=1");
  refreshing = false;
  render();
}

window.addEventListener("hashchange", () => {
  view = parseHash(location.hash);
  render();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && view.selected) closeTask();
});
narrow.addEventListener("change", render);

render();
void poll();
