// Renders pages for previews inside the admin, using the same code that publishes the live site.
import { resolveDesign } from "../shared/design";
import { buildNav, onePageSections, renderPage } from "../shared/render";
import { templatePages, type SiteTemplate } from "../shared/templates";
import type { Block, Page, SiteSettings } from "../shared/types";

/** The home page of `site`, as it would look with these pages. */
export function homePreview(site: SiteSettings, pages: Page[], base: string): string {
  const live = pages.filter((p) => p.status === "published");
  const home = live.find((p) => p.slug === "home") ?? { title: "Home", slug: "home", blocks: [] };
  const nav = buildNav(live, site.menu);
  const sections = resolveDesign(site.design).layout === "onepage" ? onePageSections(live, nav) : undefined;
  return renderPage(site, home, nav, { base, preview: true, sections });
}

/** A template's own example site, for the template gallery. */
export function templatePreview(t: SiteTemplate, name: string): string {
  const pages: Page[] = templatePages(t, name).map((p, i) => ({
    id: String(i),
    siteId: "preview",
    title: p.title,
    slug: p.slug,
    status: "published",
    updatedAt: "",
    blocks: p.blocks.map((b, j) => ({ ...b, id: `${i}-${j}` }) as Block),
  }));
  const site: SiteSettings = {
    name,
    tagline: t.tagline,
    accentColor: t.accentColor,
    footerText: `© ${name}`,
    style: t.style,
    design: t.design,
    // Matches new sites, whose menu follows the template's page order.
    menu: pages.map((p) => ({ id: p.id, label: "", pageId: p.id })),
  };
  return homePreview(site, pages, "");
}
