// The words of a pm next report, shared by the CLI and the board's browser bundle: types-only imports, no Node APIs.
import type { NextReport, RankedTask } from "./next";

export function notReadyLine(r: NextReport): string | null {
  const parts: string[] = [];
  if (r.waiting.length > 0) parts.push(`${r.waiting.length} waiting on dependencies`);
  if (r.blocked.length > 0) parts.push(`${r.blocked.length} blocked (${r.blocked.join(", ")})`);
  return parts.length > 0 ? `not ready: ${parts.join(", ")}` : null;
}

const STATUS_ORDER = ["draft", "done", "abandoned"];

export function leftOutLine(r: NextReport): string | null {
  if (r.leftOut.length === 0) return null;
  const counts = new Map<string, number>();
  const named: string[] = [];
  for (const l of r.leftOut) {
    if (l.reason === l.status) counts.set(l.status, (counts.get(l.status) ?? 0) + 1);
    else if (l.reason === "no epic.md") named.push(`${l.slug}: no epic.md`);
    else named.push(`${l.slug}: ${l.reason}, run pm check`);
  }
  const statuses = [...counts.keys()].sort((a, b) => {
    const ia = STATUS_ORDER.indexOf(a);
    const ib = STATUS_ORDER.indexOf(b);
    return (
      (ia < 0 ? STATUS_ORDER.length : ia) - (ib < 0 ? STATUS_ORDER.length : ib) ||
      a.localeCompare(b)
    );
  });
  const counted = statuses.map((s) => {
    const n = counts.get(s) ?? 0;
    return s === "draft" ? `${n} draft epic${n === 1 ? "" : "s"}` : `${n} ${s}`;
  });
  return `left out: ${[counted.join(", "), ...named].filter(Boolean).join("; ")}`;
}

/** `unblocks T03, T04, T05 +1 (must)`, or null when nothing lifts the task. */
export function unblocksText(t: RankedTask): string | null {
  if (t.unblocks.length === 0) return null;
  const shown = t.unblocks.slice(0, 3).join(", ");
  const more = t.unblocks.length > 3 ? ` +${t.unblocks.length - 3}` : "";
  return `unblocks ${shown}${more} (${t.effective})`;
}
