import { join } from "node:path";

/** Bundles and webshop trees for the seeded epics, one folder per epic. */
export const DRIFT_ROOT = join(import.meta.dir, "fixtures", "drift-attribution");

/** The bundle files whose lines are the seeded text of each scenario's epics. */
export const SEEDED: Record<string, string[]> = {
  "plan-drift": [join(DRIFT_ROOT, "order-history-pages", "01-spec.md")],
  "commit-attribution": [
    join(DRIFT_ROOT, "order-history-export", "01-spec.md"),
    join(DRIFT_ROOT, "account-settings", "01-spec.md"),
  ],
};
