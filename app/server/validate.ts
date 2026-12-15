import { randomUUID } from "node:crypto";
import { isHexColor, resolveDesign, type Design } from "../shared/design";
import { carouselInterval, SAFE_LINK } from "../shared/render";
import { isSocialNetwork, MAX_SOCIAL_LINKS, SOCIAL_NETWORKS, socialUrl, type SocialLink } from "../shared/social";
import { clampSize, DEFAULT_STYLE, isFontId, ownColor, type FontSetting, type RoleStyle, type SiteStyle, type TextRole } from "../shared/style";
import { CAROUSEL_LIMITS, FAQ_LIMITS, MAX_MENU_ITEMS, TABLE_LIMITS, type Block, type BlockBackground, type CarouselSlide, type FaqItem, type TableCell, TABLE_SPACING, type TableSpacing, type MenuItem, type MenuLink, type Page, type SiteSettings } from "../shared/types";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// media/ holds uploads and /admin is the admin app, so pages can't use either address.
const RESERVED_SLUGS = new Set(["media", "admin"]);

export const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

export function sanitizeSettings(body: any, current: SiteSettings): SiteSettings {
  const color = str(body?.accentColor, 7);
  return {
    name: str(body?.name, 80).trim() || current.name,
    tagline: body?.tagline === undefined ? current.tagline : str(body.tagline, 160),
    accentColor: /^#[0-9a-f]{6}$/i.test(color) ? color : current.accentColor,
    footerText: body?.footerText === undefined ? current.footerText : str(body.footerText, 1000),
    menu: body?.menu === undefined ? current.menu : sanitizeMenu(body.menu),
    social: body?.social === undefined ? current.social : sanitizeSocial(body.social),
    style: body?.style === undefined ? current.style : sanitizeStyle(body.style),
    design: body?.design === undefined ? current.design : sanitizeDesign(body.design),
  };
}

/** null resets to the default design. Unknown options fall back to the defaults. */
export function sanitizeDesign(v: unknown): Design | undefined {
  if (v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v)) throw new HttpError(400, "design must be an object");
  const design = resolveDesign(v as Partial<Design>);
  return { ...design, backgroundImage: imageSrc(design.backgroundImage) };
}

/** Uploaded media or an https image; anything else is dropped. */
const imageSrc = (v: unknown): string => {
  const s = str(v, 500).trim();
  return /^media\/[\w-]+\.\w+$/.test(s) || /^https:\/\/[^\s"'()<>\\]+$/.test(s) ? s : "";
};

const sanitizeFont = (v: any, fallback: FontSetting): FontSetting => ({
  font: isFontId(v?.font) ? v.font : fallback.font,
  size: clampSize(v?.size, fallback.size),
});

/** null resets the site to the default style. Parts left out keep the defaults. */
export function sanitizeStyle(v: unknown): Partial<SiteStyle> | undefined {
  if (v === null) return undefined;
  if (typeof v !== "object" || Array.isArray(v)) throw new HttpError(400, "style must be an object");
  const style: Partial<SiteStyle> = {};
  for (const role of Object.keys(DEFAULT_STYLE) as TextRole[]) {
    const raw = (v as any)[role];
    if (raw === undefined) continue;
    const color = ownColor(raw);
    const part: RoleStyle = sanitizeFont(raw, DEFAULT_STYLE[role]);
    style[role] = color ? { ...part, color: color.toLowerCase() } : part;
  }
  return style;
}

/** A block's own font, kept only when complete so it never silently follows the site style. */
const blockFont = (raw: any): { font?: FontSetting } =>
  isFontId(raw?.font?.font) && raw.font.size !== undefined
    ? { font: sanitizeFont(raw.font, DEFAULT_STYLE.body) }
    : {};

/** A block's background picture, kept only when it has a usable image. */
const blockBackground = (raw: any): { background?: BlockBackground } => {
  const image = imageSrc(raw?.background?.image);
  if (!image) return {};
  const tint = raw.background.tint;
  return { background: { image, tint: tint === "light" || tint === "none" ? tint : "dark" } };
};

/** Blocks that fill the page's width have nothing to align. */
const ALIGNABLE = new Set<string>(["heading", "paragraph", "image", "button", "list", "quote", "table", "faq"]);

/** A block's alignment, kept only when it isn't the default (left). */
const blockAlign = (raw: any): { align?: "center" | "right" } =>
  raw?.align === "center" || raw?.align === "right" ? { align: raw.align } : {};

/** null or an empty list removes every social link. */
export function sanitizeSocial(v: unknown): SocialLink[] | undefined {
  if (v === null) return undefined;
  if (!Array.isArray(v)) throw new HttpError(400, "social must be a list");
  if (v.length > MAX_SOCIAL_LINKS) throw new HttpError(400, `You can add at most ${MAX_SOCIAL_LINKS} social links`);
  const links = v.map((raw: any): SocialLink => {
    const network: unknown = raw?.network;
    if (!isSocialNetwork(network)) throw new HttpError(400, "Unknown social network");
    const label = SOCIAL_NETWORKS[network].label;
    const value = str(raw.url, 500);
    if (!value.trim()) throw new HttpError(400, `Enter an address for the ${label} link, or remove it`);
    const url = socialUrl(network, value);
    if (!url) {
      throw new HttpError(400, network === "email"
        ? `"${value.trim()}" isn't a valid email address`
        : `"${value.trim()}" isn't a valid ${label} address. Copy it from your browser, starting with https://`);
    }
    return { network, url };
  });
  return links.length ? links : undefined;
}

/** null switches the site back to the automatic menu. */
export function sanitizeMenu(v: unknown): MenuItem[] | undefined {
  if (v === null) return undefined;
  if (!Array.isArray(v)) throw new HttpError(400, "menu must be a list");
  if (v.length > MAX_MENU_ITEMS) throw new HttpError(400, `The menu can have at most ${MAX_MENU_ITEMS} links`);
  return v.map((raw: any): MenuItem => {
    const item: MenuItem = sanitizeMenuLink(raw);
    if (raw?.children === undefined || raw.children === null) return item;
    if (!Array.isArray(raw.children)) throw new HttpError(400, "Sub items must be a list");
    if (raw.children.length > MAX_MENU_ITEMS) {
      throw new HttpError(400, `A menu item can have at most ${MAX_MENU_ITEMS} sub items`);
    }
    const children = raw.children.map((child: any) => {
      // The menu is one level deep: a sub item can't open a further menu.
      if (Array.isArray(child?.children) && child.children.length) {
        throw new HttpError(400, "Sub items can't have their own sub items");
      }
      return sanitizeMenuLink(child);
    });
    return children.length ? { ...item, children } : item;
  });
}

function sanitizeMenuLink(raw: any): MenuLink {
  const id = str(raw?.id, 64) || randomUUID();
  const label = str(raw?.label, 60).trim();
  const pageId = str(raw?.pageId, 64);
  if (pageId) return { id, label, pageId };
  const url = str(raw?.url, 500).trim();
  if (!label || !url) throw new HttpError(400, "Each custom menu link needs a label and a web address");
  if (!SAFE_LINK.test(url)) {
    throw new HttpError(400, `"${url}" isn't a valid link. Start it with https://, mailto:, tel: or /`);
  }
  return { id, label, url };
}

export function sanitizeBlocks(v: unknown): Block[] {
  if (!Array.isArray(v)) throw new HttpError(400, "blocks must be an array");
  if (v.length > 200) throw new HttpError(400, "A page can have at most 200 blocks");
  return v.map((raw: any): Block => {
    const block = sanitizeBlock(raw);
    if (block.type === "cover") return block;
    return { ...block, ...blockBackground(raw), ...(ALIGNABLE.has(block.type) ? blockAlign(raw) : {}) };
  });
}

function sanitizeBlock(raw: any): Block {
  const id = str(raw?.id, 64) || randomUUID();
  switch (raw?.type) {
    case "heading":
      return { id, type: "heading", text: str(raw.text, 300), level: raw.level === 3 ? 3 : 2, ...blockFont(raw) };
    case "paragraph":
      return { id, type: "paragraph", text: str(raw.text, 20000), ...blockFont(raw) };
    case "image":
      return { id, type: "image", src: str(raw.src, 500), alt: str(raw.alt, 300) };
    case "button":
      return { id, type: "button", label: str(raw.label, 100), url: str(raw.url, 500), ...blockFont(raw) };
    case "list":
      return {
        id,
        type: "list",
        ordered: raw.ordered === true,
        items: (Array.isArray(raw.items) ? raw.items : []).slice(0, 200).map((i: unknown) => str(i, 2000)),
        ...blockFont(raw),
      };
    case "quote":
      return { id, type: "quote", text: str(raw.text, 5000), cite: str(raw.cite, 200), ...blockFont(raw) };
    case "divider":
      return { id, type: "divider" };
    case "table":
      return sanitizeTable(id, raw);
    case "carousel":
      return sanitizeCarousel(id, raw);
    case "faq":
      return sanitizeFaq(id, raw);
    case "cover":
      return {
        id,
        type: "cover",
        heading: str(raw.heading, 200),
        text: str(raw.text, 1000),
        buttonLabel: str(raw.buttonLabel, 60),
        buttonUrl: str(raw.buttonUrl, 500),
        image: imageSrc(raw.image),
        height: raw.height === "small" || raw.height === "large" ? raw.height : "medium",
        align: raw.align === "left" || raw.align === "right" ? raw.align : "center",
      };
    default:
      throw new HttpError(400, "Unknown block type");
  }
}

function sanitizeTable(id: string, raw: any): Block {
  const columns = Math.min(Math.max(Math.trunc(Number(raw.columns)) || 2, 1), TABLE_LIMITS.maxColumns);
  const rows = Array.isArray(raw.rows) ? raw.rows : [];
  if (rows.length > TABLE_LIMITS.maxRows) throw new HttpError(400, `A table can have at most ${TABLE_LIMITS.maxRows} rows`);
  const cell = (c: any): TableCell => ({
    src: str(c?.src, 500),
    alt: str(c?.alt, 300),
    text: str(c?.text, 5000),
    ...(isHexColor(c?.background) ? { background: c.background.toLowerCase() } : {}),
  });
  const spacing = typeof raw.spacing === "string" && raw.spacing in TABLE_SPACING ? (raw.spacing as TableSpacing) : undefined;
  return {
    id,
    type: "table",
    columns,
    borders: raw.borders === true,
    ...(raw.corners === "rounded" ? { corners: "rounded" as const } : {}),
    ...(spacing ? { spacing } : {}),
    // Pads or trims each row so the grid always lines up.
    rows: (rows.length ? rows : [[]]).map((r: unknown) =>
      Array.from({ length: columns }, (_, i) => cell(Array.isArray(r) ? r[i] : undefined))
    ),
    ...blockFont(raw),
  };
}

function sanitizeCarousel(id: string, raw: any): Block {
  const slides = Array.isArray(raw.slides) ? raw.slides : [];
  if (slides.length > CAROUSEL_LIMITS.maxSlides) {
    throw new HttpError(400, `A carousel can have at most ${CAROUSEL_LIMITS.maxSlides} images`);
  }
  return {
    id,
    type: "carousel",
    // Slides without a usable picture are dropped rather than published as broken images.
    slides: slides
      .map((s: any): CarouselSlide => ({ src: imageSrc(s?.src), alt: str(s?.alt, 300) }))
      .filter((s: CarouselSlide) => s.src),
    interval: carouselInterval(raw.interval),
  };
}

function sanitizeFaq(id: string, raw: any): Block {
  const items = Array.isArray(raw.items) ? raw.items : [];
  if (items.length > FAQ_LIMITS.maxItems) throw new HttpError(400, `An FAQ can have at most ${FAQ_LIMITS.maxItems} questions`);
  return {
    id,
    type: "faq",
    items: items.map((i: any): FaqItem => ({
      question: str(i?.question, FAQ_LIMITS.maxQuestion).replace(/\s*\n\s*/g, " "),
      answer: str(i?.answer, FAQ_LIMITS.maxAnswer),
    })),
    ...blockFont(raw),
  };
}

/** DynamoDB items max out at 400 KB; fail with a clear message rather than a generic error. */
export function assertStorable(page: Page) {
  if (Buffer.byteLength(JSON.stringify(page)) > 350_000) {
    throw new HttpError(413, "This page is too large to save. Try splitting it into several pages.");
  }
}

export function checkSlug(slug: string, pages: Page[], selfId?: string) {
  if (!SLUG_RE.test(slug) || RESERVED_SLUGS.has(slug)) {
    throw new HttpError(400, "That address isn't valid. Use lowercase letters, numbers and hyphens.");
  }
  if (pages.some((p) => p.slug === slug && p.id !== selfId)) {
    throw new HttpError(409, "Another page already uses that address");
  }
}

/** Finds a free address based on `wanted`: about, about-2, about-3, ... */
export function uniqueSlug(wanted: string, pages: Page[]): string {
  const base = RESERVED_SLUGS.has(wanted) ? `${wanted}-page` : wanted || "page";
  const taken = new Set(pages.map((p) => p.slug));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base.slice(0, 55)}-${n}`)) n++;
  return `${base.slice(0, 55)}-${n}`;
}
