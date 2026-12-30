#!/usr/bin/env bun
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { runBoard } from "./board-server";
import { type BundleFile, parseBundle } from "./bundle";
import { check, epicCarriers } from "./check";
import { claim, claimBranch, release } from "./claim";
import { EPIC_TYPES, parseDoc, sessionOf } from "./contract";
import { listEpicCopies, readEpicCopy } from "./copies";
import { draftClaim } from "./draft";
import { countBySeverity, formatFindings } from "./findings";
import { commitPaths, git, hasRemote, pushSetUpstream, repoRoot } from "./git";
import { buildHandoff, loadLocalRepoMap, readLocalRepoMap, repoMapPmDir } from "./handoff";
import { buildNext, formatNext, NEXT_LIMIT } from "./next";
import {
  addProject,
  availability,
  type Catalog,
  discoverSiblings,
  formatAvailability,
  formatCandidate,
  loadCatalog,
  PROJECTS_INDEX,
  refreshProjects,
  renderProjectsIndex,
} from "./projects";
import { DEFAULT_BUDGET, estimateTokens, MIN_BUDGET, prune } from "./prune";
import { formatRecord, record } from "./record";
import { applyRender, migrate } from "./render";
import {
  epicBySlug,
  LOG_DIR,
  loadPmRepo,
  PM_DIR,
  type PmRepo,
  PROJECTS_DIR,
  taskById,
} from "./repo";

// Folders under docs/pm that are not epics, so no epic may take their name.
const RESERVED_SLUGS = new Set([LOG_DIR, PROJECTS_DIR]);

import { carriersAcross, formatDepsBlock } from "./deps";
import { crossLinks, formatPartsBlock, loadProfiles, profileInputChanged } from "./profile";
import { buildResearch, formatResearch, memoryOnce, normalizeKeywords } from "./research";
import { ownershipProblem } from "./session";
import {
  buildStatus,
  fetchRemoteState,
  formatStatus,
  type ProjectStatusRow,
  type RemoteClaims,
  type RemoteState,
  readRemoteClaims,
  statusSource,
} from "./status";
import { buildVerify, formatVerify, type RepoTarget, resolveRepos, resolveTarget } from "./verify";
import { removeWorktree, worktreeFor } from "./worktree";

const USAGE = `usage: bun run scripts/pm.ts <command> [args] [flags]

commands
  check [--epic SLUG]           validate docs/pm (read-only)
  render [--migrate] [--epic SLUG]
                                regenerate INDEX.md, plan task tables, memo log
  claim <slug> [--takeover]     claim an epic in the worktree <repo>-pm-<slug> and push it
  claim <slug> --draft --title T --type TYPE [--distinct]
                                reserve a slug at Phase 1: stub epic in its own worktree, pushed
  release <slug> [--force] [--abandon]
                                release an epic you own (clears session, pushes, removes its worktree)
  record <slug> --harness NAME [--session ID] --kind spec|update -m MSG [--from FILE|-]
                                write a bundle of documents, log, render, check, commit and push an epic
  status                        epics, owners, stale claims, next task
  next [--epic SLUG] [--limit N]
                                ranked tasks to pick next across active epics; never fetches
  board [--port N] [--no-open]  read-only task board on 127.0.0.1 in the browser; runs until Ctrl-C
  project add <path|url> [--id ID] [--name NAME]
                                register a project in the manager's docs/pm/projects and map its checkout; commits nothing
  project refresh [ID]          re-read every available project's parts, commands and links (or one)
  project list                  registered projects and their availability on this machine
  project discover              git repos beside this manager, as registration suggestions; writes nothing
  handoff <slug> <task-id>      print an execution brief
  research <keyword>... [--path P]... [--repo NAME|PATH]... [--limit N] [--budget N] [--full] [--no-gh]
                                one concurrent read-only sweep: files, history, docs, memory, tests, gh
  verify <slug> <task-id> [--repo NAME|PATH] [--since REF] [--files P]... [--limit N]
                                read-only evidence per acceptance criterion from the task's files, commits and diff

flags
  --json                        machine-readable output on stdout
  --stale-days N                claim staleness threshold (default 14)
  --harness NAME                harness name recorded in claims (default: $PM_HARNESS, or claude-code when $CLAUDECODE is set)
  --path P                      git pathspec to scope research (repeatable)
  --repo NAME|PATH              target checkout: a docs/pm/.local/repos.json name or a path (default: this repo); research takes several
  --limit N                     max entries per research/verify section (default 20); next: ready rows shown (default 10)
  --budget N                    research: output budget in estimated tokens (default 1500, minimum 300)
  --full                        research: print every probe line, no pruning
  --no-gh                       skip the gh PR/issue probe
  --no-worktree                 claim/release: switch the current checkout instead of using a worktree
  --keep-worktree               release: leave the epic's worktree in place
  --epic SLUG                   render/check: act in that epic's worktree; check also runs E-REF-005 for it
  --session ID                  release, render --epic: the id pm claim printed for your session
  --force                       release, render --epic: act on another session's claim deliberately
  --title T                     claim --draft: the epic's one-line title
  --id ID                       project add: the project id (default: the repo name)
  --name NAME                   project add: the display name (default: the id)
  --type TYPE                   claim --draft: bug | feature | tech-debt | initiative
  --distinct                    claim --draft: proceed although an existing epic looks like the same work
  --kind spec|update            record: the log entry kind
  -m, --message MSG             record: log entry text and commit subject
  --from FILE|-                 record: bundle of <!-- pm:file PATH --> sections (- reads stdin)
  --abandon                     release: mark the epic abandoned (drafts that will not be framed)
  --since REF                   verify: lower bound of the inspected window (default: task updated, else epic created)
  --files P                     verify: extra path to inspect, relative to each repo root (repeatable)
  --port N                      board: port on 127.0.0.1 (default 7420; 0 picks a free one)
  --no-open                     board: print the URL without opening a browser

exit codes: 0 ok/warnings, 1 errors or claim refused, 2 usage/environment
`;

export interface Args {
  cmd: string;
  positional: string[];
  json: boolean;
  staleDays: number;
  takeover: boolean;
  force: boolean;
  harness: string;
  migrate: boolean;
  paths: string[];
  repos: string[];
  limit: number;
  /** --limit was given; pm next has its own default */
  limitGiven: boolean;
  budget: number;
  full: boolean;
  noGh: boolean;
  since?: string;
  files: string[];
  noWorktree: boolean;
  keepWorktree: boolean;
  epic?: string;
  session?: string;
  draft: boolean;
  title?: string;
  type?: string;
  distinct: boolean;
  abandon: boolean;
  kind?: string;
  message?: string;
  from?: string;
  id?: string;
  name?: string;
  port?: number;
  noOpen: boolean;
}

export function defaultHarness(env = process.env): string {
  return env.PM_HARNESS ?? (env.CLAUDECODE ? "claude-code" : "unknown");
}

export function today(env = process.env): string {
  return env.PM_TODAY ?? new Date().toISOString().slice(0, 10);
}

export function parseArgs(argv: string[]): Args | null {
  const args: Args = {
    cmd: "",
    positional: [],
    json: false,
    staleDays: 14,
    takeover: false,
    force: false,
    harness: defaultHarness(),
    migrate: false,
    paths: [],
    repos: [],
    limit: 20,
    limitGiven: false,
    budget: DEFAULT_BUDGET,
    full: false,
    noGh: false,
    files: [],
    noWorktree: false,
    keepWorktree: false,
    draft: false,
    distinct: false,
    abandon: false,
    noOpen: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--json") args.json = true;
    else if (a === "--takeover") args.takeover = true;
    else if (a === "--draft") args.draft = true;
    else if (a === "--distinct") args.distinct = true;
    else if (a === "--abandon") args.abandon = true;
    else if (a === "--title") {
      const t = argv[++i];
      if (!t) return null;
      args.title = t;
    } else if (a === "--id" || a === "--name") {
      const v = argv[++i];
      if (!v) return null;
      if (a === "--id") args.id = v;
      else args.name = v;
    } else if (a === "--type") {
      const t = argv[++i];
      if (!t) return null;
      args.type = t;
    } else if (a === "--kind") {
      const k = argv[++i];
      if (!k) return null;
      args.kind = k;
    } else if (a === "-m" || a === "--message") {
      const m = argv[++i];
      if (m === undefined) return null;
      args.message = m;
    } else if (a === "--from") {
      const f = argv[++i];
      if (!f) return null;
      args.from = f;
    } else if (a === "--force") args.force = true;
    else if (a === "--migrate") args.migrate = true;
    else if (a === "--stale-days") {
      const n = Number.parseInt(argv[++i] ?? "", 10);
      if (!Number.isFinite(n) || n < 0) return null;
      args.staleDays = n;
    } else if (a === "--harness") {
      const h = argv[++i];
      if (!h) return null;
      args.harness = h;
    } else if (a === "--no-gh") args.noGh = true;
    else if (a === "--no-worktree") args.noWorktree = true;
    else if (a === "--keep-worktree") args.keepWorktree = true;
    else if (a === "--epic") {
      const e = argv[++i];
      if (!e) return null;
      args.epic = e;
    } else if (a === "--session") {
      const s = argv[++i];
      if (!s) return null;
      args.session = s;
    } else if (a === "--path") {
      const p = argv[++i];
      if (!p) return null;
      args.paths.push(p);
    } else if (a === "--repo") {
      const r = argv[++i];
      if (!r) return null;
      args.repos.push(r);
    } else if (a === "--limit") {
      const n = Number.parseInt(argv[++i] ?? "", 10);
      if (!Number.isFinite(n) || n < 1) return null;
      args.limit = n;
      args.limitGiven = true;
    } else if (a === "--budget") {
      const n = Number.parseInt(argv[++i] ?? "", 10);
      if (!Number.isFinite(n) || n < MIN_BUDGET) return null;
      args.budget = n;
    } else if (a === "--full") {
      args.full = true;
    } else if (a === "--since") {
      const s = argv[++i];
      if (!s) return null;
      args.since = s;
    } else if (a === "--files") {
      const f = argv[++i];
      if (!f) return null;
      args.files.push(f);
    } else if (a === "--port") {
      const v = argv[++i] ?? "";
      const n = Number(v);
      if (!/^\d+$/.test(v) || n > 65535) return null;
      args.port = n;
    } else if (a === "--no-open") {
      args.noOpen = true;
    } else if (a.startsWith("--")) return null;
    else if (args.cmd === "") args.cmd = a;
    else args.positional.push(a);
  }
  return args.cmd === "" ? null : args;
}

function out(text: string): void {
  process.stdout.write(text);
}

function fail(message: string, code = 2): number {
  process.stderr.write(`${message}\n`);
  return code;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

interface RenderPush {
  written: string[];
  pushed: boolean;
  error?: string;
}

/** Claimed epics live in a worktree; render and commit where the branch actually is. */
async function epicRoot(root: string, slug: string): Promise<string> {
  return (await worktreeFor(root, claimBranch(slug)))?.path ?? root;
}

async function targetRoot(root: string, args: Args): Promise<string> {
  if (!args.epic || args.noWorktree) return root;
  return epicRoot(root, args.epic);
}

/** The repo with the epic read from the copy pm status reads it from; the caller's can be stale or absent. */
async function repoForEpic(root: string, repo: PmRepo, slug: string): Promise<PmRepo> {
  const copy = (await listEpicCopies(root)).find((c) => c.slug === slug);
  if (!copy || copy.dir === root) return repo;
  if (copy.source === "worktree" && copy.dir) {
    try {
      return await loadPmRepo(copy.dir);
    } catch {
      return repo;
    }
  }
  const epic = await readEpicCopy(root, copy);
  return { ...repo, epics: [...repo.epics.filter((e) => e.slug !== slug), epic] };
}

async function renderAndCommit(root: string, slug: string, verb: string): Promise<RenderPush> {
  const target = await epicRoot(root, slug);
  const written = await applyRender(await loadPmRepo(target));
  if (written.length === 0) return { written, pushed: true };
  await commitPaths(target, written, `docs(pm): render after ${verb} ${slug}`);
  const push = await pushSetUpstream(target, claimBranch(slug));
  if (push.code === 0) return { written, pushed: true };
  return { written, pushed: false, error: push.stderr.trim() };
}

function renderPushFailure(slug: string, r: RenderPush): string {
  return `rendered views committed locally on ${claimBranch(slug)} but push failed: ${r.error ?? "unknown"}\nretry with: git push origin ${claimBranch(slug)}\n`;
}

async function remoteClaims(
  root: string,
): Promise<{ remote: RemoteState; claims: RemoteClaims | null }> {
  const remote = await fetchRemoteState(root);
  // The pruned fetch made the remote-tracking refs exact, so the claims are read locally.
  return { remote, claims: remote === "ok" ? await readRemoteClaims(root) : null };
}

/** The catalog always comes from the main checkout, like repos.json, wherever pm runs. */
async function mainCatalog(
  root: string,
): Promise<{ catalog: Catalog; pmDir: string; main: string }> {
  const pmDir = await repoMapPmDir(root);
  return { catalog: await loadCatalog(pmDir), pmDir, main: dirname(dirname(pmDir)) };
}

async function projectRows(root: string): Promise<ProjectStatusRow[]> {
  const { catalog, pmDir } = await mainCatalog(root);
  const map = await readLocalRepoMap(pmDir);
  return Promise.all(
    catalog.projects.map(async (p) => ({
      id: p.id,
      name: p.name,
      url: p.url,
      availability: await availability(p, map),
    })),
  );
}

/** Only a render in the main checkout touches the catalog, so epic branches never carry it. */
async function renderCatalogIndex(root: string): Promise<string[]> {
  const { catalog, pmDir, main } = await mainCatalog(root);
  if (main !== root || catalog.projects.length === 0) return [];
  const text = renderProjectsIndex(catalog.projects);
  if (catalog.index === text) return [];
  const path = join(pmDir, PROJECTS_DIR, PROJECTS_INDEX);
  await writeFile(path, text);
  return [relative(root, path)];
}

async function runProject(root: string, args: Args): Promise<number> {
  const [sub, target] = args.positional;
  if (sub === "add" && target) {
    // PM_NO_PROFILES is a build seam: the bench makes fixtures whose baseline arm sees no profile.
    const profile = !process.env.PM_NO_PROFILES;
    const r = await addProject(root, target, {
      id: args.id,
      name: args.name,
      today: today(),
      profile,
    });
    if (!r.ok) return fail(r.message, 1);
    if (args.json) {
      out(json(r));
      return 0;
    }
    const main = dirname(dirname(await repoMapPmDir(root)));
    out(
      r.created
        ? `registered ${r.project.id} (${r.project.url})\n`
        : `already registered as ${r.project.id}\n`,
    );
    if (r.mapped) out(`mapped ${r.mapped}\n`);
    if (r.profiled) out(`profiled ${r.project.id} @ ${r.profiled.slice(0, 7)}\n`);
    else if (r.created) {
      out(
        `no profile: ${r.project.id} is not checked out here; run pm project refresh ${r.project.id} once it is mapped\n`,
      );
    }
    if (r.written.length > 0) {
      out(`files to commit:\n${r.written.map((f) => `  ${relative(main, f)}\n`).join("")}`);
    }
    return 0;
  }
  if (sub === "refresh") {
    const r = await refreshProjects(root, target);
    if (!r.ok) return fail(r.message);
    if (args.json) {
      out(json(r));
      return 0;
    }
    const main = dirname(dirname(await repoMapPmDir(root)));
    for (const row of r.rows) {
      out(
        "revision" in row
          ? `refreshed ${row.id} @ ${row.revision.slice(0, 7)} (${row.parts} parts)\n`
          : `${row.id}: ${row.skipped}, not refreshed\n`,
      );
    }
    if (r.written.length > 0) {
      out(`files to commit:\n${r.written.map((f) => `  ${relative(main, f)}\n`).join("")}`);
    }
    return 0;
  }
  if (sub === "list" && !target) {
    const rows = await projectRows(root);
    if (args.json) out(json(rows));
    else if (rows.length === 0) out("no projects registered\n");
    else {
      for (const r of rows) {
        out(`${r.id}  ${r.name}  ${r.url}  ${formatAvailability(r.availability)}\n`);
      }
    }
    return 0;
  }
  if (sub === "discover" && !target) {
    const candidates = await discoverSiblings(root);
    if (args.json) out(json(candidates));
    else if (candidates.length === 0) out("no sibling repositories\n");
    else for (const c of candidates) out(`${formatCandidate(c)}\n`);
    return 0;
  }
  return fail(USAGE);
}

async function runResearch(root: string, args: Args): Promise<number> {
  const keywords = normalizeKeywords(args.positional);
  if (keywords.length === 0) return fail(USAGE);
  const map = await readLocalRepoMap(await repoMapPmDir(root));
  const { catalog } = await mainCatalog(root);
  // Resolve every --repo before researching any, so one bad name costs no sweep.
  const targets: RepoTarget[] = [];
  for (const repoArg of args.repos.length > 0 ? args.repos : [undefined]) {
    const resolved = await resolveTarget(root, repoArg, map, catalog.projects);
    if ("error" in resolved) return fail(resolved.error);
    if (!targets.some((t) => t.path === resolved.target.path)) targets.push(resolved.target);
  }
  const reports = await Promise.all(
    targets.map((t) =>
      buildResearch({
        root,
        cwd: t.path,
        keywords,
        paths: args.paths,
        limit: args.limit,
        gh: !args.noGh,
        ghCmd: process.env.PM_GH,
      }),
    ),
  );
  // Every registered repo checked out here, whatever --repo names: a hit repo the ticket does not
  // name is the one research would otherwise miss. Its lines come out of each repo's budget.
  const deps = await carriersAcross(root, catalog, keywords);
  const depsBlock = formatDepsBlock(deps);
  const budget = Math.max(0, args.budget - estimateTokens(depsBlock.join("\n")));
  // Before pruning, so the budget the repeated memory lines would take goes to the other sections.
  const views = memoryOnce(reports).map((r) =>
    args.full ? { ...r, pruned: null } : prune(r, budget),
  );
  const profiles = await loadProfiles(catalog);
  // Joined across every registered repo, so researching either side shows the other.
  const cross = crossLinks(
    profiles,
    catalog.projects.map((x) => x.id).filter((id) => !profiles.has(id)),
  );
  // A registered repo's parts lead its block, outside pruning: the checks no probe finds.
  const parts = await Promise.all(
    views.map(async (v, i) => {
      const id = targets[i]?.name ?? "";
      const p = profiles.get(id);
      if (!p) return null;
      // Stale only when a commit since the profile touched what it was read from.
      let stale: string | null = null;
      if (!p.revision.startsWith(v.ref)) {
        const d = await git(["diff", "--name-only", p.revision, "HEAD"], targets[i]?.path ?? root);
        const changed = d.code === 0 ? d.stdout.split("\n").filter(Boolean) : null;
        if (changed === null || profileInputChanged(changed)) stale = v.ref;
      }
      return formatPartsBlock(id, p, stale, undefined, cross);
    }),
  );
  if (args.json) {
    const withParts = views.map((v, i) => {
      const view = parts[i] ? { ...v, parts: parts[i] } : v;
      return deps.carriers.length > 0 ? { ...view, deps } : view;
    });
    out(json(withParts.length === 1 ? withParts[0] : withParts));
  } else {
    const blocks = views.map((v, i) => {
      const [header, ...rest] = formatResearch(v).split("\n");
      return [header, ...(parts[i] ?? []), ...rest].join("\n");
    });
    out([...depsBlock, ...blocks].join("\n"));
  }
  return 0;
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

async function runDraft(root: string, args: Args): Promise<number> {
  const slug = args.positional[0];
  const types: readonly string[] = EPIC_TYPES;
  const validSlug = slug !== undefined && SLUG.test(slug) && !RESERVED_SLUGS.has(slug);
  if (!validSlug || !args.title || !types.includes(args.type ?? "") || args.takeover) {
    return fail(USAGE);
  }
  const result = await draftClaim(root, slug, {
    harness: args.harness,
    today: today(),
    title: args.title,
    type: args.type as string,
    distinct: args.distinct,
    noWorktree: args.noWorktree,
  });
  const render = result.ok
    ? await renderAndCommit(root, slug, "reserve")
    : { written: [], pushed: true };
  const failure = result.ok && !render.pushed ? renderPushFailure(slug, render) : "";
  out(
    args.json
      ? json({
          ...result,
          rendered: render.written,
          renderPush: { ok: render.pushed, error: render.error },
        })
      : `${result.message}${result.ok ? `\nworktree: ${result.worktree}` : ""}${result.session ? `\nsession: ${result.session}` : ""}\n${failure}`,
  );
  if (result.ok) return render.pushed ? 0 : 1;
  return result.reason === "no-remote" || result.reason === "worktree" ? 2 : 1;
}

/** The refusal when this caller may not write for a claimed epic; null when unclaimed or theirs. */
async function epicOwnership(target: string, slug: string, args: Args): Promise<string | null> {
  let raw: string;
  try {
    raw = await readFile(join(target, PM_DIR, slug, "epic.md"), "utf8");
  } catch {
    return null;
  }
  const owner = sessionOf(parseDoc(slug, raw).frontmatter);
  return owner ? ownershipProblem(owner, args.harness, args.session) : null;
}

async function runRecord(
  cwd: string,
  args: Args,
  readStdin: () => Promise<string>,
): Promise<number> {
  const slug = args.positional[0];
  const kind = args.kind;
  const message = args.message?.trim() ?? "";
  if (!slug || !SLUG.test(slug) || RESERVED_SLUGS.has(slug)) return fail(USAGE);
  if ((kind !== "spec" && kind !== "update") || message === "") return fail(USAGE);
  let files: BundleFile[] = [];
  if (args.from !== undefined) {
    let text: string;
    try {
      text = args.from === "-" ? await readStdin() : await readFile(args.from, "utf8");
    } catch {
      return fail(`cannot read ${args.from === "-" ? "stdin" : args.from}`);
    }
    const bundle = parseBundle(text, slug);
    if (!bundle.ok) return fail(bundle.error);
    files = bundle.files;
  }
  const found = await repoRoot(cwd);
  const root = found ?? cwd;
  const target = found ? await epicRoot(root, slug) : root;
  const problem = await epicOwnership(target, slug, args);
  if (problem) {
    const refusal = `${slug} is ${problem}`;
    out(args.json ? json({ ok: false, reason: "not-owner", message: refusal }) : `${refusal}\n`);
    return 1;
  }
  const hasEpic =
    files.some((f) => f.path === `${slug}/epic.md`) ||
    (await Bun.file(join(target, PM_DIR, slug, "epic.md")).exists());
  if (!hasEpic) return fail(`unknown epic ${slug}`);
  const result = await record(target, {
    slug,
    harness: args.harness,
    kind,
    message,
    today: today(),
    staleDays: args.staleDays,
    files,
    inRepo: found !== null,
    catalog: (await mainCatalog(root)).catalog,
  });
  out(args.json ? json(result) : formatRecord(result, target, slug));
  return result.ok ? 0 : 1;
}

export async function main(
  argv: string[],
  cwd = process.cwd(),
  readStdin: () => Promise<string> = () => Bun.stdin.text(),
): Promise<number> {
  const args = parseArgs(argv);
  if (!args) return fail(USAGE);
  if (args.cmd === "record") return runRecord(cwd, args, readStdin);
  const root = await repoRoot(cwd);
  if (!root) return fail("not inside a git repository");
  if (args.cmd === "research") return runResearch(root, args);
  // the catalog lives in the main checkout and needs no epics, so it works before docs/pm exists
  if (args.cmd === "project") return runProject(root, args);
  // the board shows its own empty state, so it starts before docs/pm exists
  if (args.cmd === "board") {
    return runBoard(root, {
      port: args.port,
      noOpen: args.noOpen,
      staleDays: args.staleDays,
      today: () => today(),
    });
  }
  // a reservation comes before any docs/pm exists on a cold start
  if (args.cmd === "claim" && args.draft) return runDraft(root, args);
  const opts = { staleDays: args.staleDays, today: today() };

  let repo: PmRepo;
  try {
    repo = await loadPmRepo(root);
  } catch {
    // a draft lives only in its worktree, so a cold-start checkout still has no docs/pm
    const perEpic = ["status", "next", "release", "handoff", "verify", "claim"].includes(args.cmd);
    const inWorktree =
      (args.cmd === "render" || args.cmd === "check") &&
      Boolean(args.epic) &&
      (await targetRoot(root, args)) !== root;
    if (!perEpic && !inWorktree) {
      return fail(`no docs/pm directory under ${root} (expected ${join(root, PM_DIR)})`);
    }
    repo = { root, pmDir: join(root, PM_DIR), epics: [], index: null, memo: null, logs: [] };
  }

  switch (args.cmd) {
    case "check": {
      const target = await targetRoot(root, args);
      const { catalog, main } = await mainCatalog(root);
      const checked = target === root ? repo : await loadPmRepo(target);
      // A mistyped slug would otherwise pass silently, skipping the rules for the plan under work.
      if (args.epic && !checked.epics.some((e) => e.slug === args.epic)) {
        return fail(`unknown epic ${args.epic}`);
      }
      const findings = check(checked, {
        ...opts,
        catalog,
        catalogScope: target === main ? "main" : "epic",
        epic: args.epic,
        profiles: await loadProfiles(catalog),
        carriers: await epicCarriers(root, catalog, checked, args.epic),
      });
      const { errors, warnings } = countBySeverity(findings);
      out(
        args.json
          ? json({ ok: errors === 0, errors, warnings, findings })
          : formatFindings(findings),
      );
      return errors === 0 ? 0 : 1;
    }
    case "render": {
      const target = await targetRoot(root, args);
      if (args.epic && !args.force) {
        const problem = await epicOwnership(target, args.epic, args);
        if (problem) {
          out(
            args.json
              ? json({ ok: false, reason: "not-owner", message: `${args.epic} is ${problem}` })
              : `${args.epic} is ${problem}\n`,
          );
          return 1;
        }
      }
      const base = target === root ? repo : await loadPmRepo(target);
      const migrated = args.migrate ? await migrate(base, opts.today) : [];
      const written = await applyRender(await loadPmRepo(target));
      if (!args.epic) written.push(...(await renderCatalogIndex(root)));
      if (args.json) out(json({ migrated, written }));
      else {
        for (const p of migrated) out(`migrated ${p}\n`);
        for (const p of written) out(`rendered ${p}\n`);
        if (migrated.length + written.length === 0) out("nothing to render\n");
      }
      return 0;
    }
    case "claim": {
      const slug = args.positional[0];
      if (!slug) return fail(USAGE);
      const result = await claim(root, slug, {
        harness: args.harness,
        takeover: args.takeover,
        staleDays: args.staleDays,
        today: opts.today,
        noWorktree: args.noWorktree,
      });
      const render = result.ok
        ? await renderAndCommit(root, slug, args.takeover ? "takeover of" : "claim")
        : { written: [], pushed: true };
      const failure = result.ok && !render.pushed ? renderPushFailure(slug, render) : "";
      out(
        args.json
          ? json({
              ...result,
              rendered: render.written,
              renderPush: { ok: render.pushed, error: render.error },
            })
          : `${result.message}${result.ok ? `\nworktree: ${result.worktree}` : ""}${result.session ? `\nsession: ${result.session}` : ""}\n${failure}`,
      );
      if (result.ok) return render.pushed ? 0 : 1;
      if (result.reason === "worktree") return 2;
      return result.reason === "no-epic" || result.reason === "no-remote" ? 2 : 1;
    }
    case "release": {
      const slug = args.positional[0];
      if (!slug) return fail(USAGE);
      const result = await release(root, slug, {
        harness: args.harness,
        today: opts.today,
        force: args.force,
        session: args.session,
        noWorktree: args.noWorktree,
        abandon: args.abandon,
      });
      const render = result.ok
        ? await renderAndCommit(root, slug, "release")
        : { written: [], pushed: true };
      const failure = result.ok && !render.pushed ? renderPushFailure(slug, render) : "";
      // Rendering writes into the worktree, so it can only go once the branch is finished with.
      const removal =
        result.ok && result.worktree
          ? await removeWorktree(root, result.worktree, { keep: args.keepWorktree })
          : null;
      const worktreeNote = removal
        ? removal.ok
          ? removal.removed
            ? `worktree removed: ${result.worktree}\n`
            : ""
          : `${removal.message}\n`
        : "";
      out(
        args.json
          ? json({
              ...result,
              rendered: render.written,
              renderPush: { ok: render.pushed, error: render.error },
              worktreeRemoved: removal?.ok === true && removal.removed,
            })
          : `${result.message}\n${worktreeNote}${failure}`,
      );
      if (result.ok) return render.pushed ? 0 : 1;
      return result.reason === "no-remote" ||
        result.reason === "no-branch" ||
        result.reason === "worktree"
        ? 2
        : 1;
    }
    case "status": {
      const { remote, claims } = await remoteClaims(root);
      const { source, worktrees, checkout } = await statusSource(root, repo, claims);
      const projects = await projectRows(root);
      const report = buildStatus(source, claims, remote, {
        ...opts,
        worktrees,
        projects,
        checkout,
      });
      out(args.json ? json(report) : formatStatus(report));
      return 0;
    }
    case "next": {
      // Offline by design: claims as the last fetch left them, never a fetch of its own.
      const claims = (await hasRemote(root)) ? await readRemoteClaims(root) : null;
      const { source, worktrees, checkout } = await statusSource(root, repo, claims);
      const { rows } = buildStatus(source, claims, claims ? "ok" : "none", {
        ...opts,
        worktrees,
        checkout,
      });
      if (args.epic && !source.epics.some((e) => e.slug === args.epic)) {
        return fail(`unknown epic ${args.epic}`);
      }
      const limit = args.limitGiven ? args.limit : args.json ? undefined : NEXT_LIMIT;
      const report = buildNext(source, rows, {
        claims: claims ? "last-fetch" : "none",
        epic: args.epic,
        limit,
      });
      out(args.json ? json(report) : formatNext(report));
      return 0;
    }
    case "handoff": {
      const [slug, taskId] = args.positional;
      if (!slug || !taskId) return fail(USAGE);
      try {
        const source = await repoForEpic(root, repo, slug);
        const map = await loadLocalRepoMap(await repoMapPmDir(root));
        const { catalog } = await mainCatalog(root);
        const brief = buildHandoff(source, slug, taskId, map, await loadProfiles(catalog));
        out(args.json ? json({ brief }) : brief);
        return 0;
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
    }
    case "verify": {
      const [slug, taskId] = args.positional;
      if (!slug || !taskId) return fail(USAGE);
      if (args.repos.length > 1) {
        return fail("verify takes one --repo; without one it checks every repo the epic lists");
      }
      const epic = epicBySlug(await repoForEpic(root, repo, slug), slug);
      if (!epic?.epic) return fail(`unknown epic ${slug}`);
      const task = taskById(epic, taskId);
      if (!task) return fail(`unknown task ${taskId} in ${slug}`);
      const map = await readLocalRepoMap(await repoMapPmDir(root));
      const { catalog } = await mainCatalog(root);
      const resolved = await resolveRepos(root, epic, args.repos[0], map, catalog.projects);
      if ("error" in resolved) return fail(resolved.error);
      const report = await buildVerify({
        epic,
        task,
        targets: resolved.targets,
        gaps: resolved.gaps,
        sinceRef: args.since,
        files: args.files,
        limit: args.limit,
      });
      if (report.repos.every((r) => !r.bounded)) return fail(report.errors.join("\n"));
      out(args.json ? json(report) : formatVerify(report));
      return 0;
    }
    default:
      return fail(USAGE);
  }
}

if (import.meta.main) {
  process.exit(await main(Bun.argv.slice(2)));
}
