import { isDark, isHexColor, patternCss, patternSize, resolveDesign, rgba, WIDTHS, type Design } from "./design";
import { isSocialNetwork, SOCIAL_NETWORKS, socialIcon, socialUrl } from "./social";
import { fontCss, ownColor, resolveStyle, type SiteStyle } from "./style";
import { CAROUSEL_LIMITS, type Block, type CarouselSlide, type MenuItem, type MenuLink, type NavItem, type NavLink, type Page, type SiteSettings, type TableCell, tableSpacing } from "./types";

export interface RenderOptions {
  /** URL prefix the site is served under, e.g. "https://cdn.example.com/sites/abc". */
  base: string;
  /** In the editor preview, navigation links are inert. */
  preview?: boolean;
  /**
   * One-page layout only: the other pages to show as sections after the home page's own
   * content, in menu order.
   */
  sections?: Pick<Page, "title" | "slug" | "blocks">[];
  /** Set by renderPage: the address of one of the site's pages, for "page:<slug>" links. */
  pageHref?: (slug: string) => string;
}

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ENTITIES[c]);

/** Links editors may use: web, email, phone (tap to call), site-relative and in-page. */
export const SAFE_LINK = /^(https?:\/\/|mailto:|tel:|\/|#)/i;

// Blocks javascript:, data: and other schemes that could run code.
const safeUrl = (u: string): string => {
  const t = u.trim();
  return SAFE_LINK.test(t) ? t : "#";
};

/** A button link: "page:<slug>" points at one of the site's own pages, whatever the layout. */
const blockUrl = (u: string, o: RenderOptions): string => {
  const m = /^page:([a-z0-9-]+)$/.exec(u.trim());
  if (m) return o.pageHref ? o.pageHref(m[1]) : "#";
  return safeUrl(u);
};

/** An image address that is safe inside CSS url(""), or "" when it isn't. */
const cssImage = (src: string, base: string): string => {
  if (!src) return "";
  const url = mediaUrl(src, base);
  return url !== "#" && /^[\w\-./:%?=&~+,;@]+$/.test(url) ? url : "";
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

const multiline = (text: string, attrs = ""): string =>
  text
    .split(/\n{2,}/)
    .filter((p) => p.trim())
    .map((p) => `<p${attrs}>${inline(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");

/** A block's own font as a style attribute, or nothing when it follows the site style. */
const fontAttr = (b: Block): string =>
  "font" in b && b.font ? ` style="${escapeHtml(fontCss(b.font))}"` : "";

// A coloured cell keeps its place (and its colour) even with nothing in it.
const isEmptyCell = (c: TableCell) => !c.src && !c.text.trim() && !isHexColor(c.background);

function renderCell(c: TableCell, o: RenderOptions): string {
  const img = c.src
    ? `<img src="${escapeHtml(mediaUrl(c.src, o.base))}" alt="${escapeHtml(c.alt)}" loading="lazy">`
    : "";
  const bg = isHexColor(c.background) ? c.background : "";
  const attrs = bg ? ` class="cell filled${isDark(bg) ? " dark" : ""}" style="background:${bg}"` : ` class="cell"`;
  return `<div${attrs}>${img}${multiline(c.text)}</div>`;
}

/** Seconds on each carousel slide, kept within the limits; anything that isn't a number gets the default. */
export const carouselInterval = (v: unknown): number => {
  const n = Number(v);
  if (v === null || v === "" || !Number.isFinite(n)) return CAROUSEL_LIMITS.defaultInterval;
  const clamped = Math.min(Math.max(n, CAROUSEL_LIMITS.minInterval), CAROUSEL_LIMITS.maxInterval);
  return Math.round(clamped * 10) / 10;
};

type CarouselBlock = Extract<Block, { type: "carousel" }>;

const carouselSlides = (b: CarouselBlock): CarouselSlide[] =>
  (Array.isArray(b.slides) ? b.slides : []).filter((s) => s?.src).slice(0, CAROUSEL_LIMITS.maxSlides);

/** Each slide count and interval needs its own keyframes; this names them. */
const carouselAnimation = (count: number, interval: number) => `slide${count}-${Math.round(interval * 10)}`;

/**
 * Keyframes that hold each slide for most of the interval, then slide to the next. The track
 * ends on a copy of the first slide, so jumping back to the start for the next loop is invisible.
 * Published pages can't run scripts, so the carousel is animated by CSS alone.
 */
function carouselKeyframes(count: number, interval: number): string {
  const total = count * interval;
  const move = Math.min(0.8, interval * 0.4); // seconds spent sliding
  const pct = (t: number) => `${+((t / total) * 100).toFixed(3)}%`;
  const at = (t: number, slide: number) => `${pct(t)}{transform:translateX(${-slide * 100}%)}`;
  const frames: string[] = [];
  for (let k = 0; k < count; k++) frames.push(at(k * interval, k), at((k + 1) * interval - move, k));
  frames.push(at(total, count));
  return `@keyframes ${carouselAnimation(count, interval)}{${frames.join("")}}`;
}

/** The keyframes needed by the carousels among these blocks, each set once. */
const carouselStyles = (blocks: Block[]): string => {
  const needed = new Map<string, string>();
  for (const b of blocks) {
    if (b.type !== "carousel") continue;
    const count = carouselSlides(b).length;
    const interval = carouselInterval(b.interval);
    const name = carouselAnimation(count, interval);
    if (count > 1 && !needed.has(name)) needed.set(name, carouselKeyframes(count, interval));
  }
  return [...needed.values()].join("\n");
};

function renderCarousel(b: CarouselBlock, o: RenderOptions): string {
  const slides = carouselSlides(b);
  if (!slides.length) return "";
  const img = (s: CarouselSlide, alt: string) =>
    `<img src="${escapeHtml(mediaUrl(s.src, o.base))}" alt="${escapeHtml(alt)}">`;
  const items = slides.map((s) => `<div class="slide">${img(s, s.alt)}</div>`);
  let animation = "";
  if (slides.length > 1) {
    const interval = carouselInterval(b.interval);
    items.push(`<div class="slide" aria-hidden="true">${img(slides[0], "")}</div>`);
    animation = ` style="animation-name:${carouselAnimation(slides.length, interval)};animation-duration:${+(slides.length * interval).toFixed(1)}s"`;
  }
  return `<div class="carousel" role="region" aria-roledescription="carousel" aria-label="Image carousel"><div class="track"${animation}>${items.join("")}</div></div>`;
}

function renderBlock(b: Block, o: RenderOptions): string {
  const s = fontAttr(b);
  switch (b.type) {
    case "heading": {
      const level = b.level === 3 ? 3 : 2;
      return `<h${level}${s}>${escapeHtml(b.text)}</h${level}>`;
    }
    case "paragraph":
      return multiline(b.text, s);
    case "image":
      if (!b.src) return "";
      return `<figure><img src="${escapeHtml(mediaUrl(b.src, o.base))}" alt="${escapeHtml(b.alt)}" loading="lazy"></figure>`;
    case "button":
      return `<p><a class="btn" href="${escapeHtml(blockUrl(b.url, o))}"${s}>${escapeHtml(b.label)}</a></p>`;
    case "list": {
      const tag = b.ordered ? "ol" : "ul";
      const items = b.items.filter((i) => i.trim()).map((i) => `<li>${inline(i)}</li>`).join("");
      return items ? `<${tag}${s}>${items}</${tag}>` : "";
    }
    case "quote":
      if (!b.text.trim()) return "";
      return `<blockquote${s}><p>${inline(b.text).replace(/\n/g, "<br>")}</p>${
        b.cite ? `<cite>${escapeHtml(b.cite)}</cite>` : ""
      }</blockquote>`;
    case "carousel":
      return renderCarousel(b, o);
    case "divider":
      return "<hr>";
    case "faq": {
      // <details> opens and closes without any script, which published pages don't have.
      const items = b.items
        .filter((i) => i.question.trim())
        .map((i) => `<details><summary>${escapeHtml(i.question)}</summary><div class="answer">${multiline(i.answer)}</div></details>`);
      return items.length ? `<div class="faq"${s}>${items.join("")}</div>` : "";
    }
    case "cover": {
      const img = cssImage(b.image, o.base);
      const bg = img ? ` style="background-image:linear-gradient(rgba(0,0,0,.45),rgba(0,0,0,.45)),url(&quot;${escapeHtml(img)}&quot;)"` : "";
      const height = ["small", "medium", "large"].includes(b.height) ? b.height : "medium";
      const align = b.align === "left" || b.align === "right" ? ` cover-${b.align}` : "";
      return `<section class="cover cover-${height}${align}"${bg}><div class="coverinner">${
        b.heading ? `<h2>${escapeHtml(b.heading)}</h2>` : ""
      }${multiline(b.text)}${
        b.buttonLabel ? `<p><a class="btn" href="${escapeHtml(blockUrl(b.buttonUrl, o))}">${escapeHtml(b.buttonLabel)}</a></p>` : ""
      }</div></section>`;
    }
    case "table": {
      // Rows that are entirely empty are left out; empty cells within a row keep their place.
      const rows = b.rows.filter((r) => !r.every(isEmptyCell));
      if (!rows.length) return "";
      const cols = Math.min(Math.max(b.columns, 1), 4);
      const spacing = tableSpacing(b);
      const classes = [
        "table",
        `cols-${cols}`,
        b.borders && "bordered",
        // Only tables that differ from how they looked before these options existed get a spacing class.
        b.spacing && spacing !== (b.borders ? "none" : "large") && `sp-${spacing}`,
        b.corners === "rounded" && (spacing === "none" ? "rounded" : "rounded spaced"),
      ].filter(Boolean).join(" ");
      return `<div class="${classes}"${s}>${rows
        .map((r) => r.map((c) => renderCell(c, o)).join(""))
        .join("")}</div>`;
    }
  }
}

/** Wraps a centred or right-aligned block; left is the default and needs no wrapper. */
function renderAligned(b: Block, o: RenderOptions): string {
  const html = renderBlock(b, o);
  const align = b.type !== "cover" && "align" in b ? b.align : undefined;
  return html && (align === "center" || align === "right") ? `<div class="al-${align}">${html}</div>` : html;
}

/**
 * Puts a block on its background picture, if it has one. The tint is a layer in the stylesheet,
 * so the inline style only ever holds the (checked) image address.
 */
function renderWithBackground(b: Block, o: RenderOptions): string {
  const html = renderAligned(b, o);
  const bg = b.type !== "cover" && b.background ? b.background : undefined;
  const img = bg ? cssImage(bg.image, o.base) : "";
  if (!html || !img) return html;
  const tint = bg!.tint === "light" || bg!.tint === "none" ? bg!.tint : "dark";
  return `<div class="bgblock bg-${tint}" style="background-image:url(&quot;${escapeHtml(img)}&quot;)">\n${html}\n</div>`;
}

const STYLES = (accent: string, t: SiteStyle, d: Design, base: string) => {
  // Body text and the header menu carry the design's text colours unless given their own.
  const c = { ...d.colors, text: ownColor(t.body) ?? d.colors.text, headerText: ownColor(t.menu) ?? d.colors.headerText };
  // Other parts only get a colour rule when they have their own; otherwise they keep their usual one.
  const own = (role: keyof SiteStyle) => {
    const color = ownColor(t[role]);
    return color ? `;color:${color}` : "";
  };
  const bgImage = cssImage(d.backgroundImage, base);
  // A background photo is softened with the page colour so text on top stays readable.
  const background = bgImage
    ? `background:linear-gradient(${rgba(c.background, 0.86)},${rgba(c.background, 0.86)}),url("${bgImage}") center/cover fixed ${c.background}`
    : `background:${c.background};background-image:${patternCss(d.pattern, accent, c.text)};background-size:${patternSize(d.pattern)}`;
  const line = rgba(c.text, 0.13);
  const muted = rgba(c.text, 0.65);
  return `
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;${fontCss(t.body)};line-height:1.7;color:${c.text};${background};overflow-x:clip}
header{display:flex;flex-wrap:wrap;gap:1rem;align-items:center;justify-content:space-between;padding:1rem 1.5rem;border-top:4px solid ${accent};border-bottom:1px solid ${line};background:${c.headerBackground};color:${c.headerText}}
.hdr-centered header{flex-direction:column;justify-content:center;text-align:center;gap:.6rem}
.hdr-centered nav{justify-content:center}
.sticky header{position:sticky;top:0;z-index:20;box-shadow:0 2px 10px rgba(0,0,0,.06)}
header a{color:inherit;text-decoration:none}
.brand{${fontCss(t.siteName)};font-weight:700;color:${ownColor(t.siteName) ?? accent}!important}
.tag{display:block;font:400 .8rem system-ui,sans-serif;color:${c.headerText};opacity:.7}
nav{display:flex;flex-wrap:wrap;gap:1.25rem;${fontCss(t.menu)};font-weight:500}
nav a:hover{color:${accent}}
.social{order:-1;display:flex;flex:1 0 100%;justify-content:flex-end;gap:.85rem;margin:-.35rem 0 -.4rem}
.hdr-centered .social{flex:none;align-self:stretch}
.social a{display:flex;opacity:.8}
.social a:hover,.social a:focus-visible{opacity:1;color:${accent}}
.hassub{position:relative}
.hassub>a::after,.navlabel::after{content:"";display:inline-block;margin-left:.4em;vertical-align:.2em;border:.3em solid transparent;border-top-color:currentColor;border-bottom:0}
.navlabel{cursor:default}
.sub{display:none;position:absolute;z-index:10;top:100%;left:-.75rem;min-width:12rem;flex-direction:column;padding:.4rem 0;background:${c.headerBackground};border:1px solid ${line};border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.12);font-weight:400;text-align:left}
.sub a{padding:.4rem .9rem;white-space:nowrap}
.hassub:hover .sub,.hassub:focus-within .sub{display:flex}
@media(hover:none),(max-width:600px){.hassub,.sub{display:contents!important}.hassub>a::after,.navlabel::after{display:none}.sub a{padding:0;font-size:.9em;opacity:.8}}
main{max-width:${WIDTHS[d.width].px}px;margin:0 auto;padding:2rem 1.5rem}
.onepage main{max-width:none;padding:0}
.onepage section.part{padding:3.5rem 1.5rem;scroll-margin-top:5rem}
.onepage section.part:nth-of-type(even){background:${c.surface}}
.wrap{max-width:${WIDTHS[d.width].px}px;margin:0 auto}
main a:not(.btn){color:${accent}}
h1,h2,h3{line-height:1.25}
h1{${fontCss(t.title)};color:${ownColor(t.title) ?? accent}}
h2{${fontCss(t.heading)}${own("heading")}}
h3{${fontCss(t.subheading)}${own("subheading")}}
img{max-width:100%;height:auto;border-radius:6px}
figure{margin:1.5rem 0}
hr{border:0;border-top:1px solid ${line};margin:2rem 0}
blockquote{margin:1.5rem 0;padding:.25rem 0 .25rem 1.25rem;border-left:4px solid ${accent};${fontCss(t.quote)}${own("quote")}}
blockquote p{margin:0;font-style:italic}
cite{display:block;margin-top:.5rem;font:.85rem system-ui,sans-serif;color:${muted}}
.btn{display:inline-block;padding:.65rem 1.4rem;background:${accent};color:${ownColor(t.button) ?? "#fff"};border-radius:6px;text-decoration:none;${fontCss(t.button)};font-weight:600}
.btn:hover{filter:brightness(1.1)}
.table{display:grid;gap:1.5rem;margin:1.5rem 0;align-items:start}
.cols-2{grid-template-columns:repeat(2,minmax(0,1fr))}
.cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}
.cols-4{grid-template-columns:repeat(4,minmax(0,1fr))}
.cell>:first-child{margin-top:0}
.cell>:last-child{margin-bottom:0}
.cell img{display:block;margin-bottom:.75rem}
.bordered{gap:0;border:1px solid ${line};align-items:stretch}
.bordered .cell{padding:1rem;border:1px solid ${line};background:${c.surface}}
.cell.filled{padding:1rem}
.cell.dark{color:#fff}
.cell.dark a{color:#fff}
.table.sp-none{gap:0}.table.sp-small{gap:.5rem}.table.sp-medium{gap:1rem}.table.sp-large{gap:1.5rem}
.bordered.sp-small,.bordered.sp-medium,.bordered.sp-large{border:0}
.table.rounded{border-radius:10px;overflow:hidden}
.table.rounded.spaced{border-radius:0;overflow:visible}
.rounded.spaced .cell{border-radius:10px}
.cover{display:flex;align-items:center;justify-content:center;margin:1.5rem calc(50% - 50vw);padding:3rem 1.5rem;color:#fff;text-align:center;background-color:${accent};background-image:linear-gradient(135deg,rgba(255,255,255,.1),rgba(0,0,0,.4));background-size:cover;background-position:center}
.cover-small{min-height:240px}.cover-medium{min-height:380px}.cover-large{min-height:72vh}
.cover-left{justify-content:flex-start;text-align:left}
.cover-right{justify-content:flex-end;text-align:right}
.coverinner{width:100%;max-width:${WIDTHS[d.width].px}px}
.cover h2{margin:0 0 .5rem;font-size:clamp(2rem,5vw,3.25rem);color:#fff}
.cover p{font-size:1.15em;margin:.5rem 0 0}
.cover .btn{margin-top:1rem;background:#fff;color:${accent}}
main>.cover:first-child{margin-top:-2rem}
main>.cover:last-child{margin-bottom:-2rem}
.part .wrap>.cover:first-child{margin-top:-3.5rem}
.part .wrap>.cover:last-child{margin-bottom:-3.5rem}
.bgblock{position:relative;isolation:isolate;margin:1.5rem 0;padding:2.5rem 2rem;border-radius:8px;overflow:hidden;background-size:cover;background-position:center}
.bgblock::before{content:"";position:absolute;inset:0;z-index:-1}
.bg-dark{color:#fff}
.bg-dark::before{background:rgba(0,0,0,.5)}
.bg-light::before{background:${rgba(c.background, 0.82)}}
.bgblock>:first-child{margin-top:0}
.bgblock>:last-child{margin-bottom:0}
.bg-dark a:not(.btn),.bg-dark cite{color:#fff}
.bg-dark h1,.bg-dark h2,.bg-dark h3,.bg-dark blockquote{color:#fff}
.bg-dark hr{border-top-color:rgba(255,255,255,.5)}
.bg-dark .bordered .cell,.bg-dark .cell.filled:not(.dark){color:${c.text}}
.faq{margin:1.5rem 0;border-top:1px solid ${line}}
.faq details{border-bottom:1px solid ${line}}
.faq summary{display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:1rem 0;cursor:pointer;font-weight:600;list-style:none}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"+";flex:none;font:400 1.6em/1 system-ui,sans-serif;color:${accent};transition:transform .2s}
.faq details[open]>summary::after{transform:rotate(45deg)}
.faq summary:hover{color:${accent}}
.faq .answer{padding-bottom:1rem}
.faq .answer>:first-child{margin-top:0}
.faq .answer>:last-child{margin-bottom:0}
.bg-dark .faq,.bg-dark .faq details{border-color:rgba(255,255,255,.5)}
.bg-dark .faq summary:hover,.bg-dark .faq summary::after{color:#fff}
@media(prefers-reduced-motion:reduce){.faq summary::after{transition:none}}
.al-center{text-align:center}
.al-right{text-align:right}
.al-center ul,.al-center ol,.al-right ul,.al-right ol{padding-left:0;list-style-position:inside}
.al-center .cell img{margin-inline:auto}
.al-right .cell img{margin-left:auto}
.al-right blockquote{padding:.25rem 1.25rem .25rem 0;border-left:0;border-right:4px solid ${accent}}
.carousel{position:relative;overflow:hidden;margin:1.5rem 0;aspect-ratio:16/9;border-radius:6px;background:${line}}
.carousel .track{display:flex;height:100%;animation-timing-function:ease-in-out;animation-iteration-count:infinite}
.carousel .slide{flex:0 0 100%;height:100%}
.carousel img{display:block;width:100%;height:100%;object-fit:cover;border-radius:0}
.carousel:hover .track{animation-play-state:paused}
@media(prefers-reduced-motion:reduce){.carousel .track{animation:none!important}}
@media(max-width:600px){.table{grid-template-columns:1fr}.bgblock{padding:2rem 1.25rem}}
footer{padding:2rem 1.5rem;text-align:center;color:${ownColor(t.footer) ?? muted};${fontCss(t.footer)};border-top:1px solid ${line}}
footer p{margin:.35rem 0}
footer a{color:${accent}}
`;
};

export function renderPage(
  site: SiteSettings,
  page: Pick<Page, "title" | "slug" | "blocks">,
  nav: NavItem[],
  opts: RenderOptions
): string {
  const accent = safeColor(site.accentColor);
  const design = resolveDesign(site.design);
  const onePage = design.layout === "onepage";
  const isHome = page.slug === "home";

  // On a one-page site the menu scrolls to sections of the home page.
  const href = (slug: string) => {
    if (onePage) {
      const anchor = slug === "home" ? "#top" : `#${slug}`;
      return opts.preview || isHome ? anchor : `${opts.base}/${anchor}`;
    }
    return opts.preview ? "#" : slug === "home" ? `${opts.base}/` : `${opts.base}/${slug}/`;
  };

  const navHref = (n: NavLink) => (n.slug ? href(n.slug) : opts.preview ? "#" : safeUrl(n.url ?? ""));
  const link = (n: NavLink) => `<a href="${escapeHtml(navHref(n))}">${escapeHtml(n.title)}</a>`;
  const navHtml = nav
    .map((n) => {
      if (!n.children?.length) return link(n);
      // Pure CSS dropdown: opens on hover and on keyboard focus, so the static page needs no script.
      const top = n.slug || n.url
        ? `<a href="${escapeHtml(navHref(n))}" aria-haspopup="true">${escapeHtml(n.title)}</a>`
        : `<span class="navlabel" tabindex="0" aria-haspopup="true">${escapeHtml(n.title)}</span>`;
      return `<div class="hassub">${top}<div class="sub">${n.children.map(link).join("")}</div></div>`;
    })
    .join("");
  // Social links are checked again here, so a stored address that slipped through is never published.
  const socialLinks = (site.social ?? []).flatMap((s) => {
    const url = isSocialNetwork(s?.network) && typeof s.url === "string" ? socialUrl(s.network, s.url) : null;
    if (!url) return [];
    const label = SOCIAL_NETWORKS[s.network].label;
    const target = url.startsWith("mailto:") ? "" : ' target="_blank" rel="noopener me"';
    return [`<a href="${escapeHtml(opts.preview ? "#" : url)}"${target} aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${socialIcon(s.network)}</a>`];
  });
  const socialHtml = socialLinks.length ? `\n<div class="social">${socialLinks.join("")}</div>` : "";
  const blockOpts: RenderOptions = { ...opts, pageHref: href };
  const blocks = (p: Pick<Page, "blocks">) => p.blocks.map((b) => renderWithBackground(b, blockOpts)).join("\n");

  let main: string;
  if (onePage && isHome) {
    const parts = [
      `<section class="part" id="home"><div class="wrap">\n${blocks(page)}\n</div></section>`,
      ...(opts.sections ?? []).map(
        (s) => `<section class="part" id="${escapeHtml(s.slug)}"><div class="wrap">\n<h2>${escapeHtml(s.title)}</h2>\n${blocks(s)}\n</div></section>`
      ),
    ];
    main = `<main>\n${parts.join("\n")}\n</main>`;
  } else {
    main = `<main>\n${isHome ? "" : `<h1>${escapeHtml(page.title)}</h1>`}\n${blocks(page)}\n</main>`;
  }

  const shown = onePage && isHome ? [page, ...(opts.sections ?? [])] : [page];
  const carousels = carouselStyles(shown.flatMap((p) => p.blocks));

  const bodyClass = [onePage ? "onepage" : "", `hdr-${design.header}`, design.stickyHeader ? "sticky" : ""]
    .filter(Boolean)
    .join(" ");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(page.title)} – ${escapeHtml(site.name)}</title>
<style>${STYLES(accent, resolveStyle(site.style), design, opts.base)}${carousels}</style>
</head>
<body class="${bodyClass}" id="top">
<header>${socialHtml}
<a class="brand" href="${escapeHtml(href("home"))}">${escapeHtml(site.name)}${
    site.tagline ? `<span class="tag">${escapeHtml(site.tagline)}</span>` : ""
  }</a>
<nav>${navHtml}</nav>
</header>
${main}
<footer>${multiline(site.footerText)}</footer>
</body>
</html>`;
}

/** One-page layout: the pages shown as home page sections, following the menu (sub items included). */
export function onePageSections(pages: Page[], nav: NavItem[]): Page[] {
  const seen = new Set<string>(["home"]);
  const sections: Page[] = [];
  for (const n of nav.flatMap((n) => [n, ...(n.children ?? [])])) {
    const page = n.slug && !seen.has(n.slug) ? pages.find((p) => p.slug === n.slug && p.status === "published") : undefined;
    if (page) {
      seen.add(page.slug);
      sections.push(page);
    }
  }
  return sections;
}

/** Published pages in automatic menu order: home first, then alphabetical. */
export const autoNav = (pages: Page[]): NavItem[] =>
  pages
    .filter((p) => p.status === "published")
    .sort((a, b) => (a.slug === "home" ? -1 : b.slug === "home" ? 1 : a.title.localeCompare(b.title)))
    .map((p) => ({ title: p.title, slug: p.slug }));

/**
 * The header links shown on every page. Uses the site's custom menu when it has one,
 * skipping links to pages that aren't published so visitors never hit a missing page.
 */
export function buildNav(pages: Page[], menu?: MenuItem[]): NavItem[] {
  if (!menu) return autoNav(pages);

  const resolve = (item: MenuLink): NavLink | null => {
    if (item.pageId) {
      const page = pages.find((p) => p.id === item.pageId && p.status === "published");
      return page ? { title: item.label.trim() || page.title, slug: page.slug } : null;
    }
    return item.url?.trim() && item.label.trim() ? { title: item.label.trim(), url: item.url.trim() } : null;
  };

  const nav: NavItem[] = [];
  for (const item of menu) {
    const children = (item.children ?? []).map(resolve).filter((c): c is NavLink => c !== null);
    const top = resolve(item);
    if (top) {
      nav.push(children.length ? { ...top, children } : top);
    } else if (children.length && item.label.trim()) {
      // The item's own page isn't live but its sub items are: keep it as a label so they stay reachable.
      nav.push({ title: item.label.trim(), children });
    }
  }
  return nav;
}
