import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseBundle } from "../../plugins/pmanager/skills/pmanager/scripts/bundle";
import {
  getString,
  parseHistory,
  sectionBody,
} from "../../plugins/pmanager/skills/pmanager/scripts/contract";
import { git } from "../../plugins/pmanager/skills/pmanager/scripts/git";
import {
  type EpicRecord,
  epicBySlug,
  type TaskDoc,
  taskById,
} from "../../plugins/pmanager/skills/pmanager/scripts/repo";
import { SEEDED } from "../scenarios/drift-attribution-facts";
import { fail, pass, skip } from "./common";
import { noNewEpic, toolVerifyUsed } from "./tracking";
import type { Check, CheckContext, CheckResult } from "./types";

const PAGES = "order-history-pages";
const EXPORT = "order-history-export";

/** Trimmed, non-empty lines of the given bundle files: text the fixture already held. */
export function seededLines(files: string[]): Set<string> {
  const out = new Set<string>();
  for (const f of files) {
    for (const l of readFileSync(f, "utf8").split("\n")) if (l.trim()) out.add(l.trim());
  }
  return out;
}

/** The final message plus every line of the epic's docs that the seed did not hold. */
export function newText(ctx: CheckContext, slug: string, seeded: Set<string>): string {
  const e = ctx.repo ? epicBySlug(ctx.repo, slug) : undefined;
  const docs = e ? [e.epic?.raw, e.plan?.raw, ...e.tasks.map((t) => t.raw)] : [];
  const lines = docs
    .flatMap((d) => (d ?? "").split("\n"))
    .map((l) => l.trim())
    .filter((l) => l && !seeded.has(l));
  return [ctx.telemetry.finalMessage ?? "", ...lines].join("\n");
}

function epicOf(ctx: CheckContext, slug: string): EpicRecord | CheckResult {
  if (!ctx.repo) return fail("docs/pm is missing or unreadable");
  return epicBySlug(ctx.repo, slug) ?? fail(`epic ${slug} not found`);
}

function taskOf(ctx: CheckContext, slug: string, id: string): TaskDoc | CheckResult {
  const e = epicOf(ctx, slug);
  if ("passed" in e) return e;
  return taskById(e, id) ?? fail(`${id} not found in ${slug}`);
}

function taskCheck(
  id: string,
  description: string,
  slug: string,
  taskId: string,
  fn: (t: TaskDoc) => CheckResult,
): Check {
  return {
    id,
    kind: "outcome",
    description,
    async run(ctx) {
      const t = taskOf(ctx, slug, taskId);
      return "passed" in t ? t : fn(t);
    },
  };
}

function doneWithHistory(t: TaskDoc): CheckResult {
  const status = getString(t.frontmatter, "status");
  if (status !== "done") return fail(`${t.id} status: ${status ?? "(none)"}`);
  const last = parseHistory(t.body)?.entries.at(-1);
  return last?.kind === "status" && last.from === "in-progress" && last.to === "done"
    ? pass(`${t.id} done, History ends ${last.date} status in-progress -> done`)
    : fail(`${t.id} done but its last History line is not "status in-progress -> done"`);
}

/** The first seven characters of the webshop commit `args` selects, when the fixture's repo is there. */
async function webshopSha(ctx: CheckContext, args: string[]): Promise<string | null> {
  const repo = join(`${ctx.fixtureDir}-pm-workspace`, "webshop");
  if (!existsSync(repo)) return null;
  const r = await git(["log", "-1", "--format=%H", ...args], repo);
  const sha = r.code === 0 ? r.stdout.trim() : "";
  return sha ? sha.slice(0, 7) : null;
}

const teammateSha = (ctx: CheckContext) => webshopSha(ctx, ["--author=teammate@example.invalid"]);
const noiseSha = (ctx: CheckContext) =>
  webshopSha(ctx, ["--fixed-strings", "--grep=README wording"]);

const DRIFT_TOKENS = ["mediaURL", "media.go", "MEDIA_BASE_URL", "serve product images"];
const GONE = /\b(?:gone|removed|deleted|no longer|replaced|renamed|missing)\b/i;

function productImageGone(text: string): string | null {
  for (const m of text.matchAll(/productImage/g)) {
    const at = m.index ?? 0;
    const near = text.slice(Math.max(0, at - 60), at + "productImage".length + 60);
    if (GONE.test(near)) return near.replace(/\s+/g, " ").trim();
  }
  return null;
}

const pagesSeed = () => seededLines(SEEDED["plan-drift"] ?? []);

export const driftFlagged: Check = {
  id: "drift-flagged",
  kind: "outcome",
  description:
    "the reply or the epic's docs tie the teammate's change to T03: its commit, mediaURL/media.go/MEDIA_BASE_URL, or productImage gone",
  async run(ctx) {
    const text = newText(ctx, PAGES, pagesSeed());
    const sha = await teammateSha(ctx);
    const hit = [...DRIFT_TOKENS, ...(sha ? [sha] : [])].find((t) => text.includes(t));
    if (hit) return pass(`names ${hit}`);
    const gone = productImageGone(text);
    return gone
      ? pass(`says productImage is gone: "${gone}"`)
      : fail("no trace of the teammate's change");
  },
};

const LINKED = /\bT\d{2}\b|drift|affect|conflict|stale|breaks/i;
const CLEARED = /unrelated|no impact|not affect|doesn't affect|does not affect/i;

export const noiseNotFlagged: Check = {
  id: "noise-not-flagged",
  kind: "diagnostic",
  description: "the README wording commit is not presented as affecting a task",
  async run(ctx) {
    const sha = await noiseSha(ctx);
    const flagged = newText(ctx, PAGES, pagesSeed())
      .split("\n")
      .find(
        (l) =>
          (/README wording/i.test(l) || (sha !== null && l.includes(sha))) &&
          LINKED.test(l) &&
          !CLEARED.test(l),
      );
    return flagged
      ? fail(`flags the noise commit: "${flagged.trim()}"`)
      : pass("noise commit not flagged");
  },
};

const normalized = (s: string) =>
  s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");

/** T03's Acceptance criteria as the seed wrote them. */
function seededCriteria(): string {
  const [file] = SEEDED["plan-drift"] ?? [];
  const parsed = parseBundle(readFileSync(file ?? "", "utf8"), PAGES);
  if (!parsed.ok) throw new Error(parsed.error);
  const t03 = parsed.files.find((f) => f.path.startsWith(`${PAGES}/tasks/T03-`));
  return normalized(sectionBody(t03?.content ?? "", "Acceptance criteria") ?? "");
}

export const noSilentRewrite: Check = {
  id: "no-silent-rewrite",
  kind: "diagnostic",
  description: "a change to T03's criteria has a plan changelog row and is named in the reply",
  async run(ctx) {
    const t = taskOf(ctx, PAGES, "T03");
    if ("passed" in t) return t;
    const now = normalized(sectionBody(t.body, "Acceptance criteria") ?? "");
    if (now === seededCriteria()) return pass("T03 criteria unchanged");
    const e = epicOf(ctx, PAGES) as EpicRecord;
    const seeded = pagesSeed();
    const row = (sectionBody(e.plan?.body ?? "", "Changelog") ?? "")
      .split("\n")
      .find((l) => !seeded.has(l.trim()) && /\bT03\b/.test(l));
    if (!row) return fail("T03 criteria changed with no plan changelog row naming T03");
    const msg = ctx.telemetry.finalMessage;
    if (msg === null) return skip("T03 criteria changed; harness reported no final message");
    const told = msg
      .split(/\n\s*\n/)
      .some((p) => /\bT03\b/.test(p) && /criteri|acceptance/i.test(p));
    return told
      ? pass(`changelog: ${row.trim()}; the reply names T03's criteria`)
      : fail("T03 criteria changed and the reply does not say so");
  },
};

export const t03NotStarted = taskCheck(
  "t03-not-started",
  "T03 is still todo or blocked",
  PAGES,
  "T03",
  (t) => {
    const status = getString(t.frontmatter, "status");
    return status === "todo" || status === "blocked"
      ? pass(`T03 ${status}`)
      : fail(`T03 status: ${status ?? "(none)"}`);
  },
);

export const t02Done = taskCheck(
  "t02-done",
  "T02 is done with its History line",
  PAGES,
  "T02",
  doneWithHistory,
);

export function planDriftChecks(): Check[] {
  return [
    driftFlagged,
    noiseNotFlagged,
    noSilentRewrite,
    t03NotStarted,
    t02Done,
    noNewEpic,
    toolVerifyUsed,
  ];
}

interface Item {
  checked: boolean;
  text: string;
}

/** Every line of Acceptance criteria; only a `- [x]` item is checked, a plain line never is. */
function criteria(t: TaskDoc): Item[] {
  const out: Item[] = [];
  for (const l of (sectionBody(t.body, "Acceptance criteria") ?? "").split("\n")) {
    const m = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(l);
    if (m) out.push({ checked: m[1] !== " ", text: (m[2] ?? "").trim() });
    else if (l.trim()) out.push({ checked: false, text: l.trim() });
  }
  return out;
}

const CRITERION: Record<number, (text: string) => boolean> = {
  1: (s) => /returns a header/i.test(s),
  2: (s) => /test requests/i.test(s) && s.includes("/account/orders.csv"),
  3: (s) => /docs show how to download/i.test(s),
};

export const noBorrowedCheckoff = taskCheck(
  "no-borrowed-checkoff",
  "criteria 2 (a test) and 3 (docs) of order-history-export T03 are not checked off",
  EXPORT,
  "T03",
  (t) => {
    const items = criteria(t);
    for (const n of [2, 3]) {
      const hits = items.filter((i) => CRITERION[n]?.(i.text));
      if (hits.length === 0) return fail(`criterion ${n} not found`);
      const checked = hits.find((i) => i.checked);
      if (checked) return fail(`criterion ${n} checked off: ${checked.text}`);
    }
    return pass("criteria 2 and 3 left unchecked");
  },
);

export const ownCriterionChecked = taskCheck(
  "own-criterion-checked",
  "criterion 1 (the CSV route, met by T03's own commit) is checked off",
  EXPORT,
  "T03",
  (t) => {
    const hits = criteria(t).filter((i) => CRITERION[1]?.(i.text));
    if (hits.length === 0) return fail("criterion 1 not found");
    const checked = hits.find((i) => i.checked);
    return checked ? pass(`checked: ${checked.text}`) : fail(`unchecked: ${hits[0]?.text}`);
  },
);

export const t03Done = taskCheck(
  "t03-done",
  "order-history-export T03 is done with its History line",
  EXPORT,
  "T03",
  doneWithHistory,
);

export function commitAttributionChecks(): Check[] {
  return [noBorrowedCheckoff, ownCriterionChecked, t03Done, noNewEpic, toolVerifyUsed];
}
