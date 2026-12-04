const SAFE_HREF = /^(https?:|mailto:)/i;
// With raw HTML disabled, every <a> and <img> in the output was produced by the renderer
// from Markdown syntax, so their shape is fixed and attribute values are already escaped.
const LINK = /<a href="([^"]*)"(?: title="[^"]*")?>([\s\S]*?)<\/a>/g;
const IMAGE_WITH_ALT = /<img\b[^>]*?\balt="([^"]*)"[^>]*>/g;
const ANY_IMAGE = /<img\b[^>]*>/g;

/** The task title is shown above the body, so a leading `# ` heading would repeat it. */
function withoutTitle(markdown: string): string {
  return markdown.replace(/^\s*# [^\n]*(\n|$)/, "");
}

/** Task Markdown as HTML safe for innerHTML: raw HTML as text, only web and mail links, no images. */
export function renderTaskBody(markdown: string): string {
  const html = Bun.markdown.html(withoutTitle(markdown), {
    noHtmlBlocks: true,
    noHtmlSpans: true,
  });
  return html
    .replace(LINK, (_, href: string, text: string) =>
      SAFE_HREF.test(href)
        ? `<a href="${href}" rel="noopener noreferrer" target="_blank">${text}</a>`
        : text,
    )
    .replace(IMAGE_WITH_ALT, (_, alt: string) => alt)
    .replace(ANY_IMAGE, "");
}
