import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// No DOM runs in bun test, so these pin the page's source; the browser walkthrough checks behavior.
const page = (name: string) =>
  readFileSync(join(import.meta.dir, "../scripts/board", name), "utf8");
const css = page("board.css");
const client = page("client.ts");

test("focus rings on rows and tabs inside clipped containers are drawn inside", () => {
  for (const sel of [".epic", ".tab"]) {
    expect(css).toMatch(new RegExp(`\\${sel}:focus-visible\\s*\\{[^}]*outline-offset:\\s*-\\d+px`));
  }
});

test("Refresh stays focusable while it runs", () => {
  expect(client).not.toMatch(/\.disabled\s*=/);
  expect(client).toContain('"aria-disabled"');
});

test("a failed render never stops polling", () => {
  expect(client).toMatch(/finally\s*\{\s*setTimeout\(/);
});

test("poll results go through applyOutcome and its banner", () => {
  expect(client).toContain("applyOutcome(");
  expect(client).toContain("problemBanner(");
});

test("narrow screens get compact epic rows and a filter toggle", () => {
  expect(client).toContain("epicSummary(");
  expect(client).toContain("filterSummary(");
  expect(client).toContain('"aria-expanded"');
  expect(css).toMatch(/\.epic-summary\s*\{[^}]*display:\s*none/);
  const narrow = css.slice(css.indexOf("@media (max-width: 640px)"));
  expect(narrow).toMatch(/\.epic-summary\s*\{[^}]*display:\s*block/);
  expect(narrow).toMatch(/\.filters-toggle\s*\{[^}]*display:\s*flex/);
});

test("the Next up list sits before the board row, opens details and returns focus", () => {
  expect(client).toContain('class: "next-up"');
  expect(client).toContain('"Next up"');
  expect(client).toContain("nextUp(");
  expect(client).toMatch(/"data-focus": `next:\$\{e\.key\}`/);
  expect(client).toMatch(/openTask\(e\.key, `next:\$\{e\.key\}`\)/);
  expect(client).toMatch(/function openTask\(key: string, back = `card:\$\{key\}`\)/);
  expect(client).toMatch(/pendingFocus = view\.selected \? \(?returnFocus/);
  expect(client.indexOf("nextUpSection(snap)")).toBeLessThan(
    client.indexOf('{ class: "board-row" }'),
  );
  expect(client.indexOf("filters(snap)")).toBeLessThan(client.indexOf("nextUpSection(snap)"));
});

test("Next up entries are tap-sized buttons with the shared focus ring", () => {
  expect(css).toMatch(/\.next-up-item\s*\{[^}]*min-height:\s*44px/);
  expect(client).toMatch(/button\(\s*\[[^\]]*\],\s*\(\) => openTask\(e\.key/);
});
