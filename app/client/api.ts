import type { Design } from "../shared/design";
import type { SocialLink } from "../shared/social";
import type { SiteStyle } from "../shared/style";
import { MAX_UPLOAD_BYTES, mediaKind, type BulkAction, type DomainInfo, type MediaItem, type MenuItem, type Page, type Revision, type Site, type UserRole, type UserSummary } from "../shared/types";

const BASE = "/admin/api";
const TOKEN_KEY = "cirruspage_token";
const EMAIL_KEY = "cirruspage_email";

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
export type SiteInput = Partial<Pick<Site, "name" | "tagline" | "accentColor" | "footerText">> & {
  /** null switches back to the automatic menu. */
  menu?: MenuItem[] | null;
  /** null or an empty list removes every social link. */
  social?: SocialLink[] | null;
  /** null resets to the default style. */
  style?: Partial<SiteStyle> | null;
  /** null resets to the default design. */
  design?: Partial<Design> | null;
};

const pagesPath = (id = "") => `/pages${id && `/${id}`}`;
const userPath = (email: string) => `/users/${encodeURIComponent(email)}`;

/** A new password, disabled: true or signOut: true also signs the user out everywhere. */
export type UserChange = { role?: UserRole; disabled?: boolean; password?: string; signOut?: true };

export const api = {
  login: (email: string, password: string) =>
    request<{ token: string; email: string }>("POST", "/login", { email, password }),

  me: () => request<{ email: string; role: UserRole }>("GET", "/me"),

  /** null until someone sets the website up. */
  getSite: () => request<Site | null>("GET", "/site"),
  /** template: one of the ids in shared/templates.ts, or omitted for a blank site. */
  createSite: (name: string, template?: string) => request<Site>("POST", "/site", { name, template }),
  updateSite: (input: SiteInput) => request<Site>("PUT", "/site", input),

  listPages: () => request<Page[]>("GET", pagesPath()),
  getPage: (id: string) => request<Page>("GET", pagesPath(id)),
  createPage: (input: Partial<PageInput>) => request<Page>("POST", pagesPath(), input),
  updatePage: (id: string, input: PageInput) => request<Page>("PUT", pagesPath(id), input),
  deletePage: (id: string) => request<unknown>("DELETE", pagesPath(id)),
  duplicatePage: (id: string) => request<Page>("POST", `${pagesPath(id)}/duplicate`),
  bulkPages: (ids: string[], action: BulkAction) => request<Page[]>("POST", pagesPath("bulk"), { ids, action }),

  listRevisions: (id: string) => request<Revision[]>("GET", `${pagesPath(id)}/revisions`),
  restoreRevision: (id: string, revisionId: string) =>
    request<Page>("POST", `${pagesPath(id)}/revisions/${encodeURIComponent(revisionId)}/restore`),

  listUsers: () => request<UserSummary[]>("GET", "/users"),
  createUser: (email: string, password: string, role: UserRole) =>
    request<UserSummary>("POST", "/users", { email, password, role }),
  updateUser: (email: string, change: UserChange) => request<UserSummary>("PUT", userPath(email), change),
  deleteUser: (email: string) => request<unknown>("DELETE", userPath(email)),

  /** Administrators only. Also connects the domain to CloudFront once its certificate is issued. */
  getDomain: () => request<DomainInfo>("GET", "/domain"),
  addDomain: (domain: string, includeWww: boolean) => request<DomainInfo>("POST", "/domain", { domain, includeWww }),
  removeDomain: () => request<DomainInfo>("DELETE", "/domain"),

  listMedia: () => request<MediaItem[]>("GET", "/media"),
  deleteMedia: (file: string) => request<unknown>("DELETE", `/media/${file}`),

  /** Uploads a picture for an image, carousel or background, refusing other files. */
  async uploadImage(file: File): Promise<string> {
    if (mediaKind(file.name) !== "image" || !file.type.startsWith("image/")) {
      throw new Error(`${file.name} isn't a PNG, JPEG, WebP or GIF image`);
    }
    return api.uploadMedia(file);
  },

  /**
   * Uploads an image or any other file straight to S3 and returns its "media/<file>" value: an image block's
   * src, or, with a leading slash, the address to link to.
   */
  async uploadMedia(file: File): Promise<string> {
    const kind = mediaKind(file.name);
    const limit = MAX_UPLOAD_BYTES[kind];
    if (file.size > limit) throw new Error(`${file.name} is too large. ${kind === "image" ? "Images" : "Files"} can be up to ${limit / 1024 / 1024} MB.`);
    const { url, fields, src } = await request<{ url: string; fields: Record<string, string>; src: string }>(
      "POST",
      "/media",
      { contentType: file.type, fileName: file.name }
    );
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append("file", file); // S3 requires the file to be the last field
    const res = await fetch(url, { method: "POST", body: form });
    if (!res.ok) throw new Error(`Uploading ${file.name} failed`);
    return src;
  },
};

export const errorMessage = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
