import type { Block, NavItem, Page, SiteSettings } from "./types";

export interface RenderOptions {
  /** URL prefix the site is served under, e.g. "https://cdn.example.com/sites/abc". */
  base: string;
  /** In the editor preview, navigation links are inert. */
  preview?: boolean;
}

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ENTITIES[c]);

// Only allow http(s), mailto, root-relative and in-page links. Blocks javascript: and data: URLs.
const safeUrl = (u: string): string => {
  const t = u.trim();
  return /^(https?:\/\/|mailto:|\/|#)/i.test(t) ? t : "#";
};

const safeColor = (c: string): string => (/^#[0-9a-f]{6}$/i.test(c) ? c : "#2563eb");

// Uploaded images are stored as "media/<file>" and resolved against the site's base URL.
export const mediaUrl = (src: string, base: string): string =>
  src.startsWith("media/") ? `${base}/${src}` : safeUrl(src);

/**
 * Escapes text, then applies the small inline syntax the editor toolbar writes:
 * **bold**, *italic* and [label](url). Editors never supply raw HTML.
 */
export const inline = (s: string): string =>
  escapeHtml(s)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => `<a href="${safeUrl(url)}">${label}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");

function renderBlock(b: Block, o: RenderOptions): string {
  switch (b.type) {
    case "heading": {
      const level = b.level === 3 ? 3 : 2;
      return `<h${level}>${escapeHtml(b.text)}</h${level}>`;
    }
    case "paragraph":
      return b.text
        .split(/\n{2,}/)
        .filter((p) => p.trim())
        .map((p) => `<p>${inline(p).replace(/\n/g, "<br>")}</p>`)
        .join("\n");
    case "image":
      if (!b.src) return "";
      return `<figure><img src="${escapeHtml(mediaUrl(b.src, o.base))}" alt="${escapeHtml(b.alt)}" loading="lazy"></figure>`;
    case "button":
      return `<p><a class="btn" href="${escapeHtml(safeUrl(b.url))}">${escapeHtml(b.label)}</a></p>`;
    case "list": {
      const tag = b.ordered ? "ol" : "ul";
      const items = b.items.filter((i) => i.trim()).map((i) => `<li>${inline(i)}</li>`).join("");
      return items ? `<${tag}>${items}</${tag}>` : "";
    }
    case "quote":
      if (!b.text.trim()) return "";
      return `<blockquote><p>${inline(b.text).replace(/\n/g, "<br>")}</p>${
        b.cite ? `<cite>${escapeHtml(b.cite)}</cite>` : ""
      }</blockquote>`;
    case "divider":
      return "<hr>";
  }
}

const STYLES = (accent: string) => `
*{box-sizing:border-box}
body{margin:0;font:18px/1.7 Georgia,serif;color:#1f2937;background:#fff}
header{display:flex;flex-wrap:wrap;gap:1rem;align-items:center;justify-content:space-between;padding:1rem 1.5rem;border-bottom:1px solid #e5e7eb}
header a{color:inherit;text-decoration:none}
.brand{font:700 1.3rem system-ui,sans-serif}
.tag{display:block;font:400 .8rem system-ui,sans-serif;color:#6b7280}
nav{display:flex;flex-wrap:wrap;gap:1.25rem;font:500 1rem system-ui,sans-serif}
nav a:hover{color:${accent}}
main{max-width:720px;margin:0 auto;padding:2rem 1.5rem}
main a:not(.btn){color:${accent}}
h1,h2,h3{font-family:system-ui,sans-serif;line-height:1.25}
h1{color:${accent}}
img{max-width:100%;height:auto;border-radius:6px}
figure{margin:1.5rem 0}
hr{border:0;border-top:1px solid #e5e7eb;margin:2rem 0}
blockquote{margin:1.5rem 0;padding:.25rem 0 .25rem 1.25rem;border-left:4px solid ${accent}}
blockquote p{margin:0;font-style:italic}
cite{display:block;margin-top:.5rem;font:.85rem system-ui,sans-serif;color:#6b7280}
.btn{display:inline-block;padding:.65rem 1.4rem;background:${accent};color:#fff;border-radius:6px;text-decoration:none;font:600 1rem system-ui,sans-serif}
footer{padding:2rem 1.5rem;text-align:center;color:#6b7280;font:.85rem system-ui,sans-serif;border-top:1px solid #e5e7eb}
`;

export function renderPage(
  site: SiteSettings,
  page: Pick<Page, "title" | "slug" | "blocks">,
  nav: NavItem[],
  opts: RenderOptions
): string {
  const accent = safeColor(site.accentColor);
  const href = (slug: string) =>
    opts.preview ? "#" : slug === "home" ? `${opts.base}/` : `${opts.base}/${slug}/`;

  const navHtml = nav
    .map((n) => `<a href="${escapeHtml(href(n.slug))}">${escapeHtml(n.title)}</a>`)
    .join("");
  const body = page.blocks.map((b) => renderBlock(b, opts)).join("\n");
  const heading = page.slug === "home" ? "" : `<h1>${escapeHtml(page.title)}</h1>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(page.title)} – ${escapeHtml(site.name)}</title>
<style>${STYLES(accent)}</style>
</head>
<body>
<header>
<a class="brand" href="${escapeHtml(href("home"))}">${escapeHtml(site.name)}${
    site.tagline ? `<span class="tag">${escapeHtml(site.tagline)}</span>` : ""
  }</a>
<nav>${navHtml}</nav>
</header>
<main>
${heading}
${body}
</main>
<footer>${escapeHtml(site.footerText)}</footer>
</body>
</html>`;
}

/** Published pages in menu order: home first, then alphabetical. */
export const buildNav = (pages: Page[]): NavItem[] =>
  pages
    .filter((p) => p.status === "published")
    .sort((a, b) => (a.slug === "home" ? -1 : b.slug === "home" ? 1 : a.title.localeCompare(b.title)))
    .map((p) => ({ title: p.title, slug: p.slug }));
