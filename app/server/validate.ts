import { randomUUID } from "node:crypto";
import type { Block, Page, SiteSettings } from "../shared/types";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const RESERVED_SLUGS = new Set(["media"]); // sites/<id>/media/ holds uploads

export const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

export function sanitizeSettings(body: any, current: SiteSettings): SiteSettings {
  const color = str(body?.accentColor, 7);
  return {
    name: str(body?.name, 80).trim() || current.name,
    tagline: body?.tagline === undefined ? current.tagline : str(body.tagline, 160),
    accentColor: /^#[0-9a-f]{6}$/i.test(color) ? color : current.accentColor,
    footerText: body?.footerText === undefined ? current.footerText : str(body.footerText, 200),
  };
}

export function sanitizeBlocks(v: unknown): Block[] {
  if (!Array.isArray(v)) throw new HttpError(400, "blocks must be an array");
  if (v.length > 200) throw new HttpError(400, "A page can have at most 200 blocks");
  return v.map((raw: any): Block => {
    const id = str(raw?.id, 64) || randomUUID();
    switch (raw?.type) {
      case "heading":
        return { id, type: "heading", text: str(raw.text, 300), level: raw.level === 3 ? 3 : 2 };
      case "paragraph":
        return { id, type: "paragraph", text: str(raw.text, 20000) };
      case "image":
        return { id, type: "image", src: str(raw.src, 500), alt: str(raw.alt, 300) };
      case "button":
        return { id, type: "button", label: str(raw.label, 100), url: str(raw.url, 500) };
      case "list":
        return {
          id,
          type: "list",
          ordered: raw.ordered === true,
          items: (Array.isArray(raw.items) ? raw.items : []).slice(0, 200).map((i: unknown) => str(i, 2000)),
        };
      case "quote":
        return { id, type: "quote", text: str(raw.text, 5000), cite: str(raw.cite, 200) };
      case "divider":
        return { id, type: "divider" };
      default:
        throw new HttpError(400, "Unknown block type");
    }
  });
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
