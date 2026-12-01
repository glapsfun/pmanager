import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { CLAIM_PREFIX } from "./claim";
import { getString, type ParsedDoc, parseDoc } from "./contract";
import { git } from "./git";
import {
  type EpicRecord,
  type EpicSource,
  LOG_DIR,
  loadEpic,
  PM_DIR,
  type PmRepo,
  PROJECTS_DIR,
  type TaskDoc,
} from "./repo";
import { listWorktrees } from "./worktree";

export interface EpicCopy {
  slug: string;
  source: EpicSource;
  /** disk copies: the root that holds docs/pm (a worktree or the checkout) */
  dir?: string;
  /** ref copies: pm/<slug> or origin/pm/<slug> */
  ref?: string;
}

const LOCAL_REFS = `refs/heads/${CLAIM_PREFIX}`;
const ORIGIN_REFS = `refs/remotes/origin/${CLAIM_PREFIX}`;

async function checkoutSlugs(root: string): Promise<string[]> {
  try {
    const entries = await readdir(join(root, PM_DIR), { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && e.name !== LOG_DIR && e.name !== PROJECTS_DIR)
      .map((e) => e.name)
      .filter((name) => !name.startsWith("."));
  } catch {
    return [];
  }
}

/** Full ref name to commit for every local and fetched pm/* branch, in one local git call. */
async function claimRefs(root: string): Promise<Map<string, string>> {
  const r = await git(
    ["for-each-ref", "--format=%(refname)%09%(objectname)", LOCAL_REFS, ORIGIN_REFS],
    root,
  );
  const refs = new Map<string, string>();
  for (const line of r.stdout.split("\n")) {
    const [ref, sha] = line.split("\t");
    if (ref && sha) refs.set(ref, sha);
  }
  return refs;
}

/** pm/* refs HEAD already contains: their state is in the checkout. */
async function mergedRefs(root: string): Promise<Set<string>> {
  const r = await git(
    ["for-each-ref", "--merged", "HEAD", "--format=%(refname)", LOCAL_REFS, ORIGIN_REFS],
    root,
  );
  return new Set(r.code === 0 ? r.stdout.split("\n").filter(Boolean) : []);
}

async function isAncestor(root: string, a: string, b: string): Promise<boolean> {
  return (await git(["merge-base", "--is-ancestor", a, b], root)).code === 0;
}

/** The local branch, unless origin's is strictly ahead of it; null when neither exists. */
async function branchRef(
  root: string,
  slug: string,
  refs: Map<string, string>,
): Promise<{ full: string; ref: string; source: EpicSource } | null> {
  const local = refs.get(`${LOCAL_REFS}${slug}`);
  const origin = refs.get(`${ORIGIN_REFS}${slug}`);
  const asLocal = {
    full: `${LOCAL_REFS}${slug}`,
    ref: `${CLAIM_PREFIX}${slug}`,
    source: "branch" as const,
  };
  const asOrigin = {
    full: `${ORIGIN_REFS}${slug}`,
    ref: `origin/${CLAIM_PREFIX}${slug}`,
    source: "origin" as const,
  };
  if (local && origin && local !== origin) {
    return (await isAncestor(root, asLocal.ref, asOrigin.ref)) ? asOrigin : asLocal;
  }
  if (local) return asLocal;
  return origin ? asOrigin : null;
}

/**
 * Every epic this machine can see, each with the copy that holds its latest state:
 * its worktree, else its pm/<slug> branch when HEAD has not merged it, else the
 * checkout. Local git only: nothing is fetched.
 */
export async function listEpicCopies(root: string): Promise<EpicCopy[]> {
  const [dirs, worktrees, refs, merged] = await Promise.all([
    checkoutSlugs(root),
    listWorktrees(root),
    claimRefs(root),
    mergedRefs(root),
  ]);
  const inWorktree = new Map<string, string>();
  for (const w of worktrees) {
    if (w.bare || w.prunable || !w.branch?.startsWith(CLAIM_PREFIX)) continue;
    inWorktree.set(w.branch.slice(CLAIM_PREFIX.length), w.path);
  }
  const slugs = new Set([...dirs, ...inWorktree.keys()]);
  for (const ref of refs.keys()) {
    slugs.add(ref.slice((ref.startsWith(LOCAL_REFS) ? LOCAL_REFS : ORIGIN_REFS).length));
  }
  const onDisk = new Set(dirs);
  const copies: EpicCopy[] = [];
  for (const slug of [...slugs].sort()) {
    const dir = inWorktree.get(slug);
    if (dir) {
      copies.push({ slug, source: "worktree", dir });
      continue;
    }
    const branch = await branchRef(root, slug, refs);
    if (branch && (!merged.has(branch.full) || !onDisk.has(slug))) {
      copies.push({ slug, source: branch.source, ref: branch.ref });
    } else copies.push({ slug, source: "checkout", dir: root });
  }
  return copies;
}

async function readAtRef(root: string, ref: string, path: string): Promise<string | null> {
  const r = await git(["show", `${ref}:${path}`], root);
  return r.code === 0 ? r.stdout : null;
}

async function loadRefEpic(root: string, ref: string, slug: string): Promise<EpicRecord> {
  const base = `${PM_DIR}/${slug}`;
  const doc = async (path: string): Promise<ParsedDoc | null> => {
    const raw = await readAtRef(root, ref, path);
    return raw === null ? null : parseDoc(`${ref}:${path}`, raw);
  };
  const listing = await git(["ls-tree", "--name-only", `${ref}:${base}/tasks`], root);
  const names =
    listing.code === 0 ? listing.stdout.split("\n").filter((n) => n.endsWith(".md")) : [];
  const [epic, plan, ...taskDocs] = await Promise.all([
    doc(`${base}/epic.md`),
    doc(`${base}/plan.md`),
    ...names.sort().map((n) => doc(`${base}/tasks/${n}`)),
  ]);
  const tasks: TaskDoc[] = [];
  taskDocs.forEach((d, i) => {
    if (!d) return;
    const name = names[i] ?? "";
    tasks.push({ ...d, id: getString(d.frontmatter, "id") ?? name.split("-")[0] ?? name });
  });
  return { slug, dir: `${ref}:${base}`, epic: epic ?? null, plan: plan ?? null, tasks };
}

/** One epic, every document, from the copy listEpicCopies chose. */
export async function readEpicCopy(root: string, copy: EpicCopy): Promise<EpicRecord> {
  const record =
    copy.ref !== undefined
      ? await loadRefEpic(root, copy.ref, copy.slug)
      : await loadEpic(join(copy.dir ?? root, PM_DIR), copy.slug);
  return { ...record, source: copy.source };
}

/** The repo with every epic taken from the copy that holds its latest state. */
export async function repoWithEpicCopies(root: string, repo: PmRepo): Promise<PmRepo> {
  const loaded = new Map(repo.epics.map((e) => [e.slug, e]));
  const epics: EpicRecord[] = [];
  for (const copy of await listEpicCopies(root)) {
    const known =
      copy.source === "checkout" && copy.dir === root ? loaded.get(copy.slug) : undefined;
    epics.push(known ? { ...known, source: "checkout" } : await readEpicCopy(root, copy));
  }
  return { ...repo, epics };
}
