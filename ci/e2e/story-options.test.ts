import { describe, expect, test } from "bun:test";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { exists, gitOk, makeTempDir } from "../../plugins/pmanager/skills/pmanager/tests/helpers";
import { playSteps, REGISTRY } from "./story";
import { buildBaseAt, workspaceAt } from "./workspace";

const STORY = join(import.meta.dir, "fixtures", "multi-repo", "story");

describe("playSteps options", () => {
  test("a commit step reads its tree from opts.root and uses its author", async () => {
    const ws = await buildBaseAt(join(await makeTempDir("story-options"), "fixture"));
    const root = await makeTempDir("story-root");
    await mkdir(join(root, "t"), { recursive: true });
    await writeFile(join(root, "t", "NOTE.md"), "a note\n");
    await writeFile(join(root, "t", "README.md.delete"), "");
    await playSteps(
      ws,
      [
        {
          day: "2026-11-12",
          commit: "webshop",
          tree: "t",
          message: "m",
          author: { name: "teammate", email: "teammate@example.invalid" },
        },
      ],
      { shiftDays: 0, root },
    );
    const log = await gitOk(["log", "-1", "--format=%an%n%ae%n%s"], ws.repos.webshop);
    expect(log.trim().split("\n")).toEqual(["teammate", "teammate@example.invalid", "m"]);
    const files = await gitOk(["ls-files"], ws.repos.webshop);
    expect(files.split("\n")).toContain("NOTE.md");
    expect(files.split("\n")).not.toContain("README.md");
  });

  test("a commit step without an author stays the implementer", async () => {
    const ws = await buildBaseAt(join(await makeTempDir("story-options"), "fixture"));
    const root = await makeTempDir("story-root");
    await mkdir(join(root, "t"), { recursive: true });
    await writeFile(join(root, "t", "NOTE.md"), "a note\n");
    await playSteps(ws, [{ day: "2026-11-12", commit: "webshop", tree: "t", message: "m" }], {
      shiftDays: 0,
      root,
    });
    const log = await gitOk(["log", "-1", "--format=%an%n%ae"], ws.repos.webshop);
    expect(log.trim().split("\n")).toEqual(["implementer", "implementer@example.invalid"]);
  });

  test("a bundle step reads from opts.root", async () => {
    const ws = await buildBaseAt(join(await makeTempDir("story-options"), "fixture"));
    const root = await makeTempDir("story-root");
    await mkdir(join(root, "only-here"), { recursive: true });
    await cp(join(STORY, "webshop-healthcheck", "01-spec.md"), join(root, "only-here", "spec.md"));
    const slug = "webshop-healthcheck";
    await playSteps(
      ws,
      [
        ...REGISTRY,
        {
          day: "2026-10-20",
          harness: "claude-code",
          pm: ["claim", slug, "--draft", "--title", "Health check", "--type", "feature"],
        },
        {
          day: "2026-10-20",
          harness: "claude-code",
          session: slug,
          pm: ["record", slug, "--kind", "spec", "-m", `spec ${slug}`],
          bundle: "only-here/spec.md",
        },
      ],
      { shiftDays: 0, root },
    );
    expect(await exists(join(ws.worktree(slug), "docs", "pm", slug, "epic.md"))).toBe(true);
  });
});

describe("workspaceAt", () => {
  test("workspaceAt matches buildBaseAt", async () => {
    const m = join(await makeTempDir("story-options"), "fixture");
    const built = await buildBaseAt(m);
    const derived = workspaceAt(m);
    expect(derived).toMatchObject({
      dir: built.dir,
      manager: built.manager,
      remote: built.remote,
      repos: built.repos,
    });
    expect(derived.worktree("x")).toBe(built.worktree("x"));
  });
});
