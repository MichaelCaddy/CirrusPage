import { randomUUID } from "node:crypto";
import type { BulkAction, Page, Site } from "../shared/types";
import { login, normalizeEmail, verifyToken } from "./auth";
import { addDomain, getDomain, removeDomain } from "./domain";
import { deleteMedia, listMedia, mediaKey, planUpload, Presign } from "./media";
import { findTemplate, templatePages } from "../shared/templates";
import { publishSite } from "./publish";
import * as store from "./store";
import { assertLoginAllowed, clearLoginFailures, recordLoginFailure } from "./throttle";
import { createUser, deleteUser, listUsers, updateUser } from "./users";
import type { SignedInUser } from "./auth";
import { assertStorable, checkSlug, HttpError, sanitizeBlocks, sanitizeSettings, slugify, str, uniqueSlug } from "./validate";

export interface ApiRequest {
  method: string;
  /** Path segments after /admin/api, e.g. ["pages", "<id>", "revisions"]. */
  parts: string[];
  authorization: string;
  /** The caller's IP address, used to limit failed sign-ins. */
  sourceIp?: string;
  body: any;
}

export interface ApiResult {
  status: number;
  body: unknown;
}

const ok = (body: unknown, status = 200): ApiResult => ({ status, body });
const now = () => new Date().toISOString();
const notFound = () => new HttpError(404, "Not found");
const notSetUp = () => new HttpError(409, "Set up the website first");

/** A timestamp later than `previous`, so every save changes the value used to detect conflicts. */
const nextTimestamp = (previous: string) => {
  const t = now();
  return t > previous ? t : new Date(Date.parse(previous) + 1).toISOString();
};

const isHome = (p: Page) => p.slug === "home";
const wasLive = (...pages: Page[]) => pages.some((p) => p.status === "published");

const contentChanged = (a: Page, b: Page) =>
  a.title !== b.title || JSON.stringify(a.blocks) !== JSON.stringify(b.blocks);

// ---------- site ----------
/** Sets up the website the first time anyone signs in. */
async function createSite(body: any) {
  const createdAt = now();
  const template = body?.template ? findTemplate(body.template) : undefined;
  if (body?.template && !template) throw new HttpError(400, "Unknown template");

  const defaults = {
    name: "My new website",
    tagline: template?.tagline ?? "",
    accentColor: template?.accentColor ?? "#2563eb",
    footerText: "",
    style: template?.style,
    design: template?.design,
  };
  const site: Site = { createdAt, ...sanitizeSettings({ ...body, design: undefined, style: undefined }, defaults) };
  site.footerText ||= `© ${new Date().getFullYear()} ${site.name}`;

  // A template brings starter pages with example wording; otherwise the site starts with a simple home page.
  const plans = template
    ? templatePages(template, site.name)
    : [{ title: "Home", slug: "home", blocks: [
        { type: "heading", text: `Welcome to ${site.name}`, level: 2 },
        { type: "paragraph", text: "Edit this page to tell visitors about your business." },
      ] }];
  const pages: Page[] = plans.map((plan) => ({
    id: randomUUID(),
    title: plan.title,
    slug: plan.slug,
    status: "published",
    updatedAt: createdAt,
    blocks: sanitizeBlocks(plan.blocks),
  }));

  // Templates list pages in a deliberate order (which is also the section order on one-page sites),
  // so give the menu that order rather than the automatic A–Z.
  if (template) site.menu = pages.map((p) => ({ id: randomUUID(), label: "", pageId: p.id }));

  await store.createSite(site);
  await Promise.all(pages.map((p) => store.putPage(p)));
  await publishSite(site, pages);
  return ok(site, 201);
}

// ---------- pages ----------
async function createPage(site: Site, body: any) {
  const pages = await store.listPages();
  const title = str(body.title, 120).trim();
  if (!title) throw new HttpError(400, "Please add a title");
  const requested = str(body.slug, 60);
  const slug = requested || uniqueSlug(slugify(title), pages);
  checkSlug(slug, pages);
  const page: Page = {
    id: randomUUID(),
    title,
    slug,
    status: body.status === "published" ? "published" : "draft",
    blocks: body.blocks === undefined ? [] : sanitizeBlocks(body.blocks),
    updatedAt: now(),
  };
  assertStorable(page);
  await store.putPage(page);
  if (page.status === "published") await publishSite(site, [...pages, page]);
  return ok(page, 201);
}

async function updatePage(site: Site, page: Page, pages: Page[], body: any) {
  if (page.status === "trash") throw new HttpError(400, "Restore this page from the trash before editing it");
  // Stops two open editors silently overwriting each other's work.
  if (body.baseUpdatedAt && body.baseUpdatedAt !== page.updatedAt) {
    throw new HttpError(409, "This page was changed elsewhere since you opened it. Reload to get the latest version.");
  }
  const slug = isHome(page) ? "home" : str(body.slug, 60) || page.slug;
  checkSlug(slug, pages, page.id);
  const updated: Page = {
    ...page,
    title: str(body.title, 120).trim() || page.title,
    slug,
    // The home page is always live so a site is never empty.
    status: isHome(page) || body.status === "published" ? "published" : "draft",
    blocks: sanitizeBlocks(body.blocks),
    updatedAt: nextTimestamp(page.updatedAt),
  };
  assertStorable(updated);
  if (contentChanged(page, updated)) await store.addRevision(page);
  await store.putPage(updated);
  // Saving a draft has no public effect, so skip the S3 writes.
  if (wasLive(page, updated)) {
    await publishSite(site, pages.map((p) => (p.id === updated.id ? updated : p)));
  }
  return ok(updated);
}

async function duplicatePage(page: Page, pages: Page[]) {
  const title = `${page.title} (copy)`.slice(0, 120);
  const copy: Page = {
    ...page,
    id: randomUUID(),
    title,
    slug: uniqueSlug(slugify(`${isHome(page) ? "home-page" : page.slug}-copy`), pages),
    status: "draft",
    updatedAt: now(),
  };
  await store.putPage(copy);
  return ok(copy, 201);
}

async function restoreRevision(site: Site, page: Page, pages: Page[], revisionId: string) {
  if (page.status === "trash") throw new HttpError(400, "Restore this page from the trash first");
  const revision = (await store.listRevisions(page.id)).find((r) => r.id === revisionId);
  if (!revision) throw notFound();
  const updated: Page = { ...page, title: revision.title, blocks: revision.blocks, updatedAt: nextTimestamp(page.updatedAt) };
  await store.addRevision(page);
  await store.putPage(updated);
  if (wasLive(updated)) await publishSite(site, pages.map((p) => (p.id === updated.id ? updated : p)));
  return ok(updated);
}

/** Applies one action to many pages but publishes only once. Home is always skipped. */
async function bulk(site: Site, pages: Page[], ids: unknown, action: BulkAction) {
  const wanted = new Set(Array.isArray(ids) ? ids : []);
  const targets = pages.filter((p) => wanted.has(p.id) && !isHome(p));
  const nextStatus: Partial<Record<BulkAction, Page["status"]>> = {
    trash: "trash",
    restore: "draft",
    publish: "published",
    draft: "draft",
  };
  if (action !== "delete" && !nextStatus[action]) throw new HttpError(400, "Unknown action");

  let result = pages;
  let needsPublish = false;
  for (const page of targets) {
    if (action === "delete") {
      if (page.status !== "trash") continue; // only trashed pages can be permanently removed
      await store.deletePage(page);
      result = result.filter((p) => p.id !== page.id);
      continue;
    }
    // Trashed pages must be restored before they can change any other way.
    if (page.status === "trash" && action !== "restore") continue;
    if (page.status !== "trash" && action === "restore") continue;
    const updated: Page = { ...page, status: nextStatus[action]!, updatedAt: nextTimestamp(page.updatedAt) };
    await store.putPage(updated);
    result = result.map((p) => (p.id === updated.id ? updated : p));
    needsPublish ||= wasLive(page, updated);
  }
  if (needsPublish) await publishSite(site, result);
  return ok(result);
}

async function handlePages(req: ApiRequest, site: Site): Promise<ApiResult> {
  const { method, parts, body } = req;
  const [, pageId, sub, subId, subAction] = parts;

  if (!pageId) {
    if (method === "GET") return ok(await store.listPages());
    if (method === "POST") return createPage(site, body);
    throw notFound();
  }

  const pages = await store.listPages();
  if (pageId === "bulk" && method === "POST") return bulk(site, pages, body.ids, body.action);

  const page = pages.find((p) => p.id === pageId);
  if (!page) throw new HttpError(404, "Page not found");

  if (!sub) {
    if (method === "GET") return ok(page);
    if (method === "PUT") return updatePage(site, page, pages, body);
    if (method === "DELETE") {
      if (page.status !== "trash") throw new HttpError(400, "Move the page to the trash first");
      await store.deletePage(page);
      return ok({ ok: true });
    }
  }
  if (sub === "duplicate" && method === "POST") return duplicatePage(page, pages);
  if (sub === "revisions") {
    if (!subId && method === "GET") return ok(await store.listRevisions(page.id));
    if (subId && subAction === "restore" && method === "POST") return restoreRevision(site, page, pages, subId);
  }
  throw notFound();
}

// ---------- media ----------
async function handleMedia(req: ApiRequest, presign: Presign): Promise<ApiResult> {
  const { method, parts, body } = req;
  const file = parts[1];
  if (!file) {
    if (method === "GET") return ok(await listMedia());
    if (method === "POST") {
      const plan = planUpload(str(body.fileName, 200), str(body.contentType, 100));
      const target = await presign(mediaKey(plan.file), plan.headers, plan.maxBytes);
      return ok({ ...target, src: `media/${plan.file}` });
    }
  } else if (method === "DELETE") {
    if (!/^[\w-]+\.\w+$/.test(file)) throw new HttpError(400, "Invalid file name");
    await deleteMedia(file);
    return ok({ ok: true });
  }
  throw notFound();
}

// ---------- users (administrators only) ----------
async function handleUsers(req: ApiRequest, me: SignedInUser): Promise<ApiResult> {
  if (me.role !== "admin") throw new HttpError(403, "Only administrators can manage users");
  const { method, parts, body } = req;
  const target = parts[1]; // an email, already URL-decoded by http.ts
  if (parts.length > 2) throw notFound();
  if (target === undefined) {
    if (method === "GET") return ok(await listUsers());
    if (method === "POST") return ok(await createUser(body), 201);
  } else if (method === "PUT") {
    return ok(await updateUser(me, target, body));
  } else if (method === "DELETE") {
    await deleteUser(me, target);
    return ok({ ok: true });
  }
  throw notFound();
}

// ---------- custom domain (administrators only) ----------
async function handleDomain(req: ApiRequest, me: SignedInUser): Promise<ApiResult> {
  if (me.role !== "admin") throw new HttpError(403, "Only administrators can change the website's domain");
  if (req.parts.length > 1) throw notFound();
  if (req.method === "GET") return ok(await getDomain());
  if (req.method === "POST") return ok(await addDomain(req.body), 201);
  if (req.method === "DELETE") return ok(await removeDomain());
  throw notFound();
}

// ---------- router ----------
export async function handleApi(req: ApiRequest, presign: Presign): Promise<ApiResult> {
  const { method, parts, body, authorization } = req;

  if (parts[0] === "login" && parts.length === 1 && method === "POST") {
    const email = str(body.email, 254);
    const password = str(body.password, 1024);
    if (!email || !password) throw new HttpError(400, "Email and password are required");
    // Checked before the password, so a locked-out guesser also stops costing scrypt CPU time.
    const normalized = normalizeEmail(email);
    await assertLoginAllowed(normalized, req.sourceIp);
    const session = await login(email, password);
    if (!session) {
      await recordLoginFailure(normalized, req.sourceIp);
      throw new HttpError(401, "Invalid email or password");
    }
    await clearLoginFailures(normalized);
    return ok(session);
  }

  const token = authorization.replace(/^Bearer /i, "");
  const me = token ? await verifyToken(token) : null;
  if (!me) throw new HttpError(401, "Not signed in");

  if (parts[0] === "me" && parts.length === 1 && method === "GET") return ok(me);
  if (parts[0] === "users") return handleUsers(req, me);
  if (parts[0] === "domain") return handleDomain(req, me);

  // Every signed-in user edits the same website.
  const site = await store.getSite();

  if (parts[0] === "site" && parts.length === 1) {
    // null until someone sets the website up.
    if (method === "GET") return ok(site);
    if (method === "POST") return createSite(body);
    if (method === "PUT") {
      if (!site) throw notSetUp();
      const updated: Site = { ...site, ...sanitizeSettings(body, site) };
      await store.putSite(updated);
      await publishSite(updated, await store.listPages());
      return ok(updated);
    }
    throw notFound();
  }

  if (parts[0] === "pages") {
    if (!site) throw notSetUp();
    return handlePages(req, site);
  }
  if (parts[0] === "media") return handleMedia(req, presign);
  throw notFound();
}
