import { expect, test } from "bun:test";
import { renderTaskBody as html } from "../scripts/board-markdown";

test("raw HTML shows as text", () => {
  expect(html("<script>alert(1)</script>")).toContain("&lt;script&gt;");
  for (const md of [
    "<script>alert(1)</script>",
    "x <img src=x onerror=alert(1)> y",
    "<iframe src=//e></iframe>",
  ]) {
    expect(html(md)).not.toMatch(/<(script|img|iframe)/);
  }
});

test("only http, https and mailto links stay links", () => {
  expect(html("[a](https://example.com)")).toContain(
    '<a href="https://example.com" rel="noopener noreferrer" target="_blank">a</a>',
  );
  expect(html("[m](mailto:x@example.com)")).toContain('href="mailto:x@example.com"');
  for (const bad of [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,x",
    "../epic.md",
    "//evil.example",
  ]) {
    const out = html(`[label](${bad})`);
    expect(out).not.toContain("<a ");
    expect(out).toContain("label");
  }
});

test("a link URL with quotes cannot leave the href attribute", () => {
  const tag = /<a [^>]*>/.exec(html('[x](https://e.com/"onmouseover="alert(1))'))?.[0] ?? "";
  expect([...tag.matchAll(/\s([a-z-]+)=/g)].map((m) => m[1])).toEqual(["href", "rel", "target"]);
});

test("images render as their alt text", () => {
  const out = html("![diagram](pic.png)");
  expect(out).not.toContain("<img");
  expect(out).toContain("diagram");
});

test("the leading title heading is dropped; sections and task lists stay", () => {
  const out = html("# T07 - Title\n\n## Context\n\nText.\n\n- [x] a\n- [ ] b\n");
  expect(out).not.toContain("<h1");
  expect(out).toContain("<h2>Context</h2>");
  expect(out).toMatch(/type="checkbox"[^>]*disabled/);
});
