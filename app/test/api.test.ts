import { addUser, objects, resetFakes } from "../dev/fakes";
import { beforeEach, describe, expect, it } from "vitest";
import type { Block, Page, Revision, SiteWithBase } from "../shared/types";
import { hashPassword } from "../server/auth";
import { createHandler } from "../server/http";

const handler = createHandler(async (key) => ({ url: "https://s3.test/", fields: { key } }));
const PASSWORD = "correct-horse-battery";

async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await handler({
    rawPath: `/admin/api${path}`,
    headers: { authorization: token ? `Bearer ${token}` : undefined },
    body: body === undefined ? undefined : JSON.stringify(body),
    isBase64Encoded: false,
    requestContext: { http: { method } },
  } as any);
  return { status: res.statusCode!, data: JSON.parse(res.body!) };
}

const signIn = async (email: string) => (await call("POST", "/login", { email, password: PASSWORD })).data.token as string;
const html = (key: string) => objects.get(key)?.body.toString();

let token: string;
let site: SiteWithBase;

const pagePath = (id = "") => `/sites/${site.id}/pages${id && `/${id}`}`;
const live = (slug: string) => html(`sites/${site.id}/${slug}/index.html`);

async function newPage(fields: Record<string, unknown>) {
  const res = await call("POST", pagePath(), fields, token);
  expect(res.status).toBe(201);
  return res.data as Page;
}

const save = (page: Page, changes: Partial<Page> = {}) =>
  call("PUT", pagePath(page.id), { ...page, baseUpdatedAt: page.updatedAt, ...changes }, token);

beforeEach(async () => {
  resetFakes();
  const hash = await hashPassword(PASSWORD);
  addUser("owner@example.com", hash);
  addUser("other@example.com", hash);
  token = await signIn("owner@example.com");
  site = (await call("POST", "/sites", { name: "Acme" }, token)).data;
});

describe("auth", () => {
  it("rejects bad credentials and missing tokens", async () => {
    expect((await call("POST", "/login", { email: "owner@example.com", password: "nope" })).status).toBe(401);
    expect((await call("POST", "/login", { email: "ghost@example.com", password: "nope" })).status).toBe(401);
    expect((await call("GET", "/sites")).status).toBe(401);
    expect((await call("GET", "/sites", undefined, `${token}x`)).status).toBe(401);
  });

  it("keeps users out of each other's sites", async () => {
    const other = await signIn("other@example.com");
    expect((await call("GET", "/sites", undefined, other)).data).toEqual([]);
    expect((await call("GET", `/sites/${site.id}`, undefined, other)).status).toBe(404);
    expect((await call("GET", pagePath(), undefined, other)).status).toBe(404);
  });
});

describe("pages", () => {
  it("publishes a home page when a site is created", () => {
    expect(html(`sites/${site.id}/index.html`)).toContain("Welcome to Acme");
  });

  it("keeps drafts off the live site until they are published", async () => {
    const page = await newPage({ title: "About Us" });
    expect(page.slug).toBe("about-us");
    expect(live("about-us")).toBeUndefined();

    const res = await save(page, { status: "published" });
    expect(res.data.status).toBe("published");
    expect(live("about-us")).toContain("About Us");
    expect(html(`sites/${site.id}/index.html`)).toContain(`/sites/${site.id}/about-us/`); // in the menu
  });

  it("moves the published file when the address changes", async () => {
    const page = await newPage({ title: "About", status: "published" });
    await save(page, { slug: "company" });
    expect(live("about")).toBeUndefined();
    expect(live("company")).toBeDefined();
  });

  it("generates unique addresses and rejects explicit clashes or reserved ones", async () => {
    await newPage({ title: "Team" });
    expect((await newPage({ title: "Team" })).slug).toBe("team-2");
    expect((await call("POST", pagePath(), { title: "X", slug: "team" }, token)).status).toBe(409);
    expect((await call("POST", pagePath(), { title: "X", slug: "media" }, token)).status).toBe(400);
    expect((await newPage({ title: "Media" })).slug).toBe("media-page");
  });

  it("detects conflicting edits", async () => {
    const page = await newPage({ title: "Doc" });
    await save(page, { title: "First" });
    const res = await save(page, { title: "Stale" });
    expect(res.status).toBe(409);
  });

  it("protects the home page", async () => {
    const pages = (await call("GET", pagePath(), undefined, token)).data as Page[];
    const home = pages[0];
    const res = await save(home, { status: "draft", slug: "elsewhere" });
    expect(res.data).toMatchObject({ status: "published", slug: "home" });

    const after = (await call("POST", pagePath("bulk"), { ids: [home.id], action: "trash" }, token)).data as Page[];
    expect(after[0].status).toBe("published");
  });

  it("trashes, restores and permanently deletes", async () => {
    const page = await newPage({ title: "Old", status: "published" });
    expect((await call("DELETE", pagePath(page.id), undefined, token)).status).toBe(400);

    await call("POST", pagePath("bulk"), { ids: [page.id], action: "trash" }, token);
    expect(live("old")).toBeUndefined();
    expect((await save(page)).status).toBe(400);

    const restored = (await call("POST", pagePath("bulk"), { ids: [page.id], action: "restore" }, token)).data as Page[];
    expect(restored.find((p) => p.id === page.id)!.status).toBe("draft");

    await call("POST", pagePath("bulk"), { ids: [page.id], action: "trash" }, token);
    expect((await call("DELETE", pagePath(page.id), undefined, token)).status).toBe(200);
    expect((await call("GET", pagePath(page.id), undefined, token)).status).toBe(404);
  });

  it("duplicates as a draft at a new address", async () => {
    const page = await newPage({ title: "Offer", status: "published" });
    const copy = (await call("POST", `${pagePath(page.id)}/duplicate`, undefined, token)).data as Page;
    expect(copy).toMatchObject({ title: "Offer (copy)", slug: "offer-copy", status: "draft" });
  });

  it("keeps a capped revision history that can be restored", async () => {
    let page = await newPage({ title: "Rev 0" });
    for (let i = 1; i <= 12; i++) page = (await save(page, { title: `Rev ${i}` })).data;

    const revisions = (await call("GET", `${pagePath(page.id)}/revisions`, undefined, token)).data as Revision[];
    expect(revisions).toHaveLength(10);
    expect(revisions[0].title).toBe("Rev 11");

    const restored = await call("POST", `${pagePath(page.id)}/revisions/${revisions[0].id}/restore`, undefined, token);
    expect(restored.data.title).toBe("Rev 11");
  });
});

describe("content safety", () => {
  it("escapes HTML and strips unsafe links from published pages", async () => {
    const blocks: Block[] = [
      { id: "1", type: "paragraph", text: "<script>alert(1)</script> **bold** [ok](https://a.test) [bad](javascript:alert(1))" },
      { id: "2", type: "button", label: "Go", url: "javascript:alert(1)" },
      { id: "3", type: "list", ordered: false, items: ["<img src=x onerror=alert(1)>", ""] },
      { id: "4", type: "quote", text: "\"><script>", cite: "<b>" },
    ];
    const page = await newPage({ title: "<i>T</i>", status: "published", blocks });
    const out = live(page.slug)!;
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<img src=x");
    expect(out).not.toContain("javascript:");
    expect(out).toContain("<strong>bold</strong>");
    expect(out).toContain('<a href="https://a.test">ok</a>');
    expect(out).toContain("&lt;i&gt;T&lt;/i&gt;");
  });

  it("rejects unknown blocks and oversized pages", async () => {
    expect((await call("POST", pagePath(), { title: "X", blocks: [{ type: "evil" }] }, token)).status).toBe(400);
    const big = Array.from({ length: 30 }, (_, i) => ({ id: `${i}`, type: "paragraph", text: "x".repeat(20000) }));
    expect((await call("POST", pagePath(), { title: "X", blocks: big }, token)).status).toBe(413);
  });
});

describe("media", () => {
  it("only signs uploads for allowed image types", async () => {
    const path = `/sites/${site.id}/media`;
    expect((await call("POST", path, { contentType: "image/svg+xml" }, token)).status).toBe(400);
    const res = await call("POST", path, { contentType: "image/png" }, token);
    expect(res.data.src).toMatch(/^media\/.+\.png$/);
    expect(res.data.fields.key).toBe(`sites/${site.id}/${res.data.src}`);
  });

  it("lists and deletes only this site's uploads", async () => {
    objects.set(`sites/${site.id}/media/a.png`, { body: Buffer.from("x"), lastModified: new Date() });
    const path = `/sites/${site.id}/media`;
    const listed = await call("GET", path, undefined, token);
    expect(listed.data.map((m: { src: string }) => m.src)).toEqual(["media/a.png"]);

    expect((await call("DELETE", `${path}/..%2Fsecret`, undefined, token)).status).toBe(400);
    await call("DELETE", `${path}/a.png`, undefined, token);
    expect(objects.has(`sites/${site.id}/media/a.png`)).toBe(false);
  });

  it("leaves uploads in place when publishing", async () => {
    objects.set(`sites/${site.id}/media/a.png`, { body: Buffer.from("x"), lastModified: new Date() });
    await call("PUT", `/sites/${site.id}`, { name: "Renamed" }, token);
    expect(objects.has(`sites/${site.id}/media/a.png`)).toBe(true);
    expect(html(`sites/${site.id}/index.html`)).toContain("Renamed");
  });
});
