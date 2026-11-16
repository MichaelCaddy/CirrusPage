import type { Design } from "../shared/design";
import type { SiteStyle } from "../shared/style";
import type { BulkAction, MediaItem, MenuItem, Page, Revision, SiteWithBase } from "../shared/types";

const BASE = "/admin/api";
const TOKEN_KEY = "lambdahost_token";
const EMAIL_KEY = "lambdahost_email";
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// sessionStorage: signing out is automatic when the tab closes.
export const session = {
  get token() { return sessionStorage.getItem(TOKEN_KEY); },
  get email() { return sessionStorage.getItem(EMAIL_KEY) ?? ""; },
  set(token: string, email: string) {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(EMAIL_KEY, email);
  },
  clear() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(EMAIL_KEY);
  },
};

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token ?? ""}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/login") {
    session.clear();
    location.reload();
  }
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export type PageInput = Pick<Page, "title" | "slug" | "status" | "blocks"> & { baseUpdatedAt?: string };
export type SiteInput = Partial<Pick<SiteWithBase, "name" | "tagline" | "accentColor" | "footerText">> & {
  /** null switches back to the automatic menu. */
  menu?: MenuItem[] | null;
  /** null resets to the default style. */
  style?: Partial<SiteStyle> | null;
  /** null resets to the default design. */
  design?: Partial<Design> | null;
};

const pagesPath = (siteId: string, id = "") => `/sites/${siteId}/pages${id && `/${id}`}`;

export const api = {
  login: (email: string, password: string) =>
    request<{ token: string; email: string }>("POST", "/login", { email, password }),

  listSites: () => request<SiteWithBase[]>("GET", "/sites"),
  /** template: one of the ids in shared/templates.ts, or omitted for a blank site. */
  createSite: (name: string, template?: string) => request<SiteWithBase>("POST", "/sites", { name, template }),
  updateSite: (id: string, input: SiteInput) => request<SiteWithBase>("PUT", `/sites/${id}`, input),

  listPages: (siteId: string) => request<Page[]>("GET", pagesPath(siteId)),
  getPage: (siteId: string, id: string) => request<Page>("GET", pagesPath(siteId, id)),
  createPage: (siteId: string, input: Partial<PageInput>) => request<Page>("POST", pagesPath(siteId), input),
  updatePage: (siteId: string, id: string, input: PageInput) => request<Page>("PUT", pagesPath(siteId, id), input),
  deletePage: (siteId: string, id: string) => request<unknown>("DELETE", pagesPath(siteId, id)),
  duplicatePage: (siteId: string, id: string) => request<Page>("POST", `${pagesPath(siteId, id)}/duplicate`),
  bulkPages: (siteId: string, ids: string[], action: BulkAction) =>
    request<Page[]>("POST", pagesPath(siteId, "bulk"), { ids, action }),

  listRevisions: (siteId: string, id: string) => request<Revision[]>("GET", `${pagesPath(siteId, id)}/revisions`),
  restoreRevision: (siteId: string, id: string, revisionId: string) =>
    request<Page>("POST", `${pagesPath(siteId, id)}/revisions/${encodeURIComponent(revisionId)}/restore`),

  listMedia: (siteId: string) => request<MediaItem[]>("GET", `/sites/${siteId}/media`),
  deleteMedia: (siteId: string, file: string) => request<unknown>("DELETE", `/sites/${siteId}/media/${file}`),

  /** Uploads straight to S3 and returns the value to store on an image block. */
  async uploadImage(siteId: string, file: File): Promise<string> {
    if (file.size > MAX_UPLOAD_BYTES) throw new Error("Images must be 10 MB or smaller");
    const { url, fields, src } = await request<{ url: string; fields: Record<string, string>; src: string }>(
      "POST",
      `/sites/${siteId}/media`,
      { contentType: file.type }
    );
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append("file", file); // S3 requires the file to be the last field
    const res = await fetch(url, { method: "POST", body: form });
    if (!res.ok) throw new Error("Image upload failed");
    return src;
  },
};

export const errorMessage = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
