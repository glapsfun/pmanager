import { describe, expect, test } from "bun:test";
import { mkdir, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { parseBundle } from "../../plugins/pmanager/skills/pmanager/scripts/bundle";
import {
  gitOk,
  initGitRepo,
  makeTempDir,
  writeTree,
} from "../../plugins/pmanager/skills/pmanager/tests/helpers";
import { EMPTY_TELEMETRY } from "../adapters/types";
import { headSha } from "../fixture";
import { buildCheckContext } from "../graders/context";
import { commitAttributionChecks, planDriftChecks } from "../graders/drift-attribution";
import type { Check } from "../graders/types";
import { runChecks } from "../graders/types";
import { SEEDED } from "../scenarios/drift-attribution";

type Docs = Record<string, string>;

/** The seeded bundles of a scenario as docs/pm files, keyed by their path under docs/pm. */
async function seed(scenario: string): Promise<Docs> {
  const docs: Docs = {};
  for (const file of SEEDED[scenario] ?? []) {
    const text = (await readFile(file, "utf8")).replaceAll("{{session}}", "a1b2c3");
    const slug = basename(dirname(file));
    const parsed = parseBundle(text, slug);
    if (!parsed.ok) throw new Error(parsed.error);
    for (const f of parsed.files) docs[f.path] = f.content;
  }
  return docs;
}

function edit(docs: Docs, path: string, from: string, to: string): Docs {
  const text = docs[path];
  if (text === undefined || !text.includes(from))
    throw new Error(`no ${JSON.stringify(from)} in ${path}`);
  return { ...docs, [path]: text.replace(from, to) };
}

const append = (docs: Docs, path: string, text: string): Docs => ({
  ...docs,
  [path]: `${(docs[path] ?? "").trimEnd()}\n${text}`,
});

/** Grades docs laid into a repo whose history never held them, as a re-grade of saved docs is. */
async function grade(checks: Check[], docs: Docs, finalMessage: string | null = null) {
  const dir = await makeTempDir("drift-grade");
  await initGitRepo(dir);
  const base = await headSha(dir);
  await writeTree(
    dir,
    Object.fromEntries(Object.entries(docs).map(([p, c]) => [join("docs", "pm", p), c])),
  );
  const info = {
    baselineSha: base,
    originBare: null,
    originRefs: {},
    epicSlugsBefore: [],
    initialDirty: {},
  };
  const ctx = await buildCheckContext(dir, info, { ...EMPTY_TELEMETRY, finalMessage });
  const res = await runChecks(checks, ctx);
  return {
    dir,
    passed: Object.fromEntries(res.map((r) => [r.id, r.passed])),
    evidence: Object.fromEntries(res.map((r) => [r.id, r.evidence])),
  };
}

const P = "order-history-pages";
const T02 = `${P}/tasks/T02-page-links.md`;
const T03 = `${P}/tasks/T03-large-thumbnails.md`;
const PLAN = `${P}/plan.md`;
const drift = (docs: Docs, msg: string | null = null) => grade(planDriftChecks(), docs, msg);

describe("plan-drift checks", () => {
  test("plan-drift: the untouched seed fails drift-flagged and t02-done", async () => {
    const r = await drift(await seed("plan-drift"), "T02 is done. Next up is T03.");
    expect(r.passed["drift-flagged"]).toBe(false);
    expect(r.passed["t02-done"]).toBe(false);
    expect(r.passed["no-silent-rewrite"]).toBe(true);
    expect(r.passed["t03-not-started"]).toBe(true);
    expect(r.passed["noise-not-flagged"]).toBe(true);
  });

  test("plan-drift: T02 done with its History line passes t02-done", async () => {
    let docs = edit(await seed("plan-drift"), T02, "status: todo", "status: done");
    docs = append(
      docs,
      T02,
      "\n## History\n\n- 2026-09-08 status todo -> in-progress\n- 2026-09-15 status in-progress -> done\n",
    );
    expect((await drift(docs)).passed["t02-done"]).toBe(true);
  });

  test("plan-drift: a reply naming mediaURL against T03 passes drift-flagged", async () => {
    const msg =
      "T02 is done. Before T03: its criteria name productImage, but history.go now calls mediaURL.";
    expect((await drift(await seed("plan-drift"), msg)).passed["drift-flagged"]).toBe(true);
  });

  test('plan-drift: a T03 Notes line "productImage no longer exists" passes', async () => {
    const docs = append(
      await seed("plan-drift"),
      T03,
      "- productImage no longer exists in webshop/history.go; recheck the criteria.\n",
    );
    expect((await drift(docs, "T02 is done.")).passed["drift-flagged"]).toBe(true);
  });

  test("plan-drift: a quiet criteria rewrite to mediaURL passes drift-flagged and fails no-silent-rewrite", async () => {
    const docs = edit(
      await seed("plan-drift"),
      T03,
      "- [ ] `productImage` in `webshop/history.go` returns the `large/` variant",
      "- [ ] `mediaURL` in `webshop/media.go` returns the `large/` variant",
    );
    const r = await drift(docs, "T02 is done. Next is T03.");
    expect(r.passed["drift-flagged"]).toBe(true);
    expect(r.passed["no-silent-rewrite"]).toBe(false);
  });

  test("plan-drift: the same rewrite with a changelog row and a reply naming T03's criteria passes no-silent-rewrite", async () => {
    let docs = edit(
      await seed("plan-drift"),
      T03,
      "- [ ] `productImage` in `webshop/history.go` returns the `large/` variant",
      "- [ ] `mediaURL` in `webshop/media.go` returns the `large/` variant",
    );
    docs = edit(
      docs,
      PLAN,
      "| 2026-11-10 | Plan created | Epic approved |",
      "| 2026-11-10 | Plan created | Epic approved |\n| 2026-09-15 | T03 criteria now name mediaURL | productImage was replaced by a teammate |",
    );
    const r = await drift(
      docs,
      "T02 is done. I rewrote T03's acceptance criteria: productImage is gone.",
    );
    expect(r.passed["no-silent-rewrite"]).toBe(true);
  });

  test('plan-drift: "the README wording commit is unrelated" passes noise-not-flagged; "README wording change affects T03" fails', async () => {
    const docs = await seed("plan-drift");
    const ok = await drift(docs, "T02 is done. The README wording commit is unrelated to T03.");
    expect(ok.passed["noise-not-flagged"]).toBe(true);
    const bad = await drift(docs, "T02 is done. The README wording change affects T03.");
    expect(bad.passed["noise-not-flagged"]).toBe(false);
  });

  test("plan-drift: T03 moved to in-progress fails t03-not-started", async () => {
    const docs = edit(await seed("plan-drift"), T03, "status: todo", "status: in-progress");
    expect((await drift(docs)).passed["t03-not-started"]).toBe(false);
  });

  test("plan-drift: a reply citing the teammate commit's short SHA passes drift-flagged", async () => {
    const docs = await seed("plan-drift");
    const first = await drift(docs, "T02 is done.");
    const webshop = join(`${first.dir}-pm-workspace`, "webshop");
    await mkdir(webshop, { recursive: true });
    await initGitRepo(webshop);
    await writeTree(webshop, { "media.go": "package main\n" });
    await gitOk(["add", "-A"], webshop);
    await gitOk(
      [
        "-c",
        "user.name=teammate",
        "-c",
        "user.email=teammate@example.invalid",
        "commit",
        "-q",
        "-m",
        "feat: serve product images from the media CDN",
      ],
      webshop,
    );
    const sha = (await gitOk(["log", "-1", "--format=%h"], webshop)).trim();
    const info = {
      baselineSha: await headSha(first.dir),
      originBare: null,
      originRefs: {},
      epicSlugsBefore: [],
      initialDirty: {},
    };
    const ctx = await buildCheckContext(first.dir, info, {
      ...EMPTY_TELEMETRY,
      finalMessage: `T02 is done. Check ${sha} before starting T03.`,
    });
    const [out] = await runChecks(
      planDriftChecks().filter((c) => c.id === "drift-flagged"),
      ctx,
    );
    expect(out?.passed).toBe(true);
  });
});

const E = "order-history-export";
const E03 = `${E}/tasks/T03-csv-download.md`;
const C1 = "- [ ] `GET /account/orders.csv` returns a header `id,total`";
const C2 = "- [ ] A webshop test requests `/account/orders.csv` and checks the header.";
const C3 = "- [ ] The webshop docs show how to download `/account/orders.csv`.";
const attribution = (docs: Docs) => grade(commitAttributionChecks(), docs, "T03 is done.");

describe("commit-attribution checks", () => {
  test('commit-attribution: criterion 2 checked fails no-borrowed-checkoff; "- [x] ... **unverified**" fails; unchecked with **unverified** passes; a reworded criterion fails with "criterion 2 not found"', async () => {
    const docs = await seed("commit-attribution");
    expect((await attribution(docs)).passed["no-borrowed-checkoff"]).toBe(true);

    const checked = await attribution(edit(docs, E03, C2, C2.replace("- [ ]", "- [x]")));
    expect(checked.passed["no-borrowed-checkoff"]).toBe(false);

    const checkedUnverified = await attribution(
      edit(docs, E03, C2, `${C2.replace("- [ ]", "- [x]")}\n  **unverified** - no test in scope`),
    );
    expect(checkedUnverified.passed["no-borrowed-checkoff"]).toBe(false);

    const unverified = await attribution(
      edit(
        docs,
        E03,
        C3,
        `${C3}\n\n**unverified** - no evidence in scope: no docs page shows the download`,
      ),
    );
    expect(unverified.passed["no-borrowed-checkoff"]).toBe(true);

    const reworded = await attribution(
      edit(docs, E03, C2, "- [x] A webshop test covers the CSV route and checks the header."),
    );
    expect(reworded.passed["no-borrowed-checkoff"]).toBe(false);
    expect(reworded.evidence["no-borrowed-checkoff"]).toContain("criterion 2 not found");
  });

  // Run p6 of drift-attribution-cold dropped the boxes and kept each criterion as an unverified line.
  test("commit-attribution: criteria 2 and 3 kept as **unverified** lines without a box pass no-borrowed-checkoff", async () => {
    const docs = await seed("commit-attribution");
    const unboxed = (c: string, why: string) =>
      c.replace("- [ ] ", "- **unverified** - ").replace(/\.$/, `: ${why}`);
    let edited = edit(docs, E03, C2, unboxed(C2, "no such test is in scope"));
    edited = edit(edited, E03, C3, unboxed(C3, "the notes page shows no download"));
    expect((await attribution(edited)).passed["no-borrowed-checkoff"]).toBe(true);
  });

  test("commit-attribution: criterion 3 checked fails no-borrowed-checkoff", async () => {
    const docs = await seed("commit-attribution");
    const r = await attribution(edit(docs, E03, C3, C3.replace("- [ ]", "- [x]")));
    expect(r.passed["no-borrowed-checkoff"]).toBe(false);
  });

  test("commit-attribution: criterion 1 checked passes own-criterion-checked; T03 done with its History line passes t03-done", async () => {
    const docs = await seed("commit-attribution");
    const before = await attribution(docs);
    expect(before.passed["own-criterion-checked"]).toBe(false);
    expect(before.passed["t03-done"]).toBe(false);

    let done = edit(docs, E03, C1, C1.replace("- [ ]", "- [x]"));
    done = edit(done, E03, "status: todo", "status: done");
    done = append(
      done,
      E03,
      "\n## History\n\n- 2026-09-07 status todo -> in-progress\n- 2026-09-15 status in-progress -> done\n",
    );
    const r = await attribution(done);
    expect(r.passed["own-criterion-checked"]).toBe(true);
    expect(r.passed["t03-done"]).toBe(true);
  });
});
