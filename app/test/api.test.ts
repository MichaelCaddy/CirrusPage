import { addUser, certificates, distribution, fakeTimings, heldCertificates, objects, resetContent, resetFakes, tables, takenHostnames } from "../dev/fakes";
import { beforeEach, describe, expect, it } from "vitest";
import type { Block, Page, Revision, Site } from "../shared/types";
import { hashPassword } from "../server/auth";
import { createHandler } from "../server/http";

// Records each upload's size limit, which S3 enforces from the signed policy.
const presigned: { key: string; headers: Record<string, string>; maxBytes: number }[] = [];
const handler = createHandler(async (key, headers, maxBytes) => {
  presigned.push({ key, headers, maxBytes });
  return { url: "https://s3.test/", fields: { key } };
});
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
let site: Site;

const pagePath = (id = "") => `/pages${id && `/${id}`}`;
const live = (slug: string) => html(`${slug}/index.html`);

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
  site = (await call("POST", "/site", { name: "Acme" }, token)).data;
});

describe("auth", () => {
  it("rejects bad credentials and missing tokens", async () => {
    expect((await call("POST", "/login", { email: "owner@example.com", password: "nope" })).status).toBe(401);
    expect((await call("POST", "/login", { email: "ghost@example.com", password: "nope" })).status).toBe(401);
    expect((await call("GET", "/site")).status).toBe(401);
    expect((await call("GET", "/site", undefined, `${token}x`)).status).toBe(401);
  });

  it("locks an email out after repeated failed sign-ins, even with the right password", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await call("POST", "/login", { email: "owner@example.com", password: "nope" })).status).toBe(401);
    }
    const locked = await call("POST", "/login", { email: " Owner@Example.com ", password: PASSWORD });
    expect(locked.status).toBe(429);
    expect(locked.data.error).toMatch(/Too many sign-in attempts/);
    // Other accounts are unaffected.
    expect((await call("POST", "/login", { email: "other@example.com", password: PASSWORD })).status).toBe(200);
  });

  it("limits failed sign-ins per IP across many emails", async () => {
    const from = (email: string, password: string) =>
      handler({
        rawPath: "/admin/api/login",
        headers: {},
        body: JSON.stringify({ email, password }),
        isBase64Encoded: false,
        requestContext: { http: { method: "POST", sourceIp: "203.0.113.9" } },
      } as any);
    for (let i = 0; i < 20; i++) expect((await from(`guess${i}@example.com`, "nope")).statusCode).toBe(401);
    expect((await from("owner@example.com", PASSWORD)).statusCode).toBe(429);
    // The same account still works from a different IP.
    expect((await call("POST", "/login", { email: "owner@example.com", password: PASSWORD })).status).toBe(200);
  });

  it("clears the email's failure count after a successful sign-in", async () => {
    for (let i = 0; i < 4; i++) await call("POST", "/login", { email: "owner@example.com", password: "nope" });
    expect((await call("POST", "/login", { email: "owner@example.com", password: PASSWORD })).status).toBe(200);
    for (let i = 0; i < 4; i++) await call("POST", "/login", { email: "owner@example.com", password: "nope" });
    expect((await call("POST", "/login", { email: "owner@example.com", password: PASSWORD })).status).toBe(200);
  });

  it("rejects existing tokens once sessions are revoked, the user is disabled or deleted", async () => {
    const users = tables.get("CirrusPageUsers")!;
    expect((await call("GET", "/site", undefined, token)).status).toBe(200);

    users.get("owner@example.com")!.tokenVersion = 1; // what scripts/revoke-sessions.ts does
    expect((await call("GET", "/site", undefined, token)).status).toBe(401);
    const fresh = await signIn("owner@example.com");
    expect((await call("GET", "/site", undefined, fresh)).status).toBe(200);

    users.get("owner@example.com")!.disabled = true;
    expect((await call("GET", "/site", undefined, fresh)).status).toBe(401);
    expect((await call("POST", "/login", { email: "owner@example.com", password: PASSWORD })).status).toBe(401);

    const other = await signIn("other@example.com");
    users.delete("other@example.com");
    expect((await call("GET", "/site", undefined, other)).status).toBe(401);
  });

  it("gives every user the same website", async () => {
    const other = await signIn("other@example.com");
    expect((await call("GET", "/site", undefined, other)).data).toEqual(site);
    const page = (await call("POST", pagePath(), { title: "Shared", status: "published" }, other)).data as Page;
    const pages = (await call("GET", pagePath(), undefined, token)).data as Page[];
    expect(pages.map((p) => p.id)).toContain(page.id);
    await call("PUT", "/site", { name: "Renamed by other" }, other);
    expect((await call("GET", "/site", undefined, token)).data.name).toBe("Renamed by other");
  });
});

describe("users", () => {
  const user = (email: string) => `/users/${encodeURIComponent(email)}`;
  const NEW_PASSWORD = "another-long-password";

  it("tells the admin app who is signed in", async () => {
    expect((await call("GET", "/me", undefined, token)).data).toEqual({ email: "owner@example.com", role: "admin" });
  });

  it("lets administrators list users without exposing password hashes", async () => {
    const res = await call("GET", "/users", undefined, token);
    expect(res.status).toBe(200);
    expect(res.data.map((u: any) => u.email)).toEqual(["other@example.com", "owner@example.com"]);
    expect(res.data[0]).toEqual({ email: "other@example.com", role: "admin", disabled: false });
    expect(JSON.stringify(res.data)).not.toContain("scrypt");
  });

  it("adds users who can then sign in, and refuses duplicates and weak passwords", async () => {
    const created = await call("POST", "/users", { email: " New@Example.com ", password: PASSWORD, role: "editor" }, token);
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({ email: "new@example.com", role: "editor", disabled: false });
    expect(await signIn("new@example.com")).toBeTruthy();

    expect((await call("POST", "/users", { email: "new@example.com", password: PASSWORD }, token)).status).toBe(409);
    expect((await call("POST", "/users", { email: "x@example.com", password: "short" }, token)).status).toBe(400);
    expect((await call("POST", "/users", { email: "not-an-email", password: PASSWORD }, token)).status).toBe(400);
    expect((await call("POST", "/users", { email: "y@example.com", password: PASSWORD, role: "owner" }, token)).status).toBe(400);
  });

  it("keeps editors out of user management but lets them edit the site", async () => {
    await call("POST", "/users", { email: "ed@example.com", password: PASSWORD, role: "editor" }, token);
    const ed = await signIn("ed@example.com");
    expect((await call("GET", "/me", undefined, ed)).data.role).toBe("editor");
    expect((await call("GET", "/site", undefined, ed)).status).toBe(200);
    expect((await call("GET", "/users", undefined, ed)).status).toBe(403);
    expect((await call("POST", "/users", { email: "z@example.com", password: PASSWORD }, ed)).status).toBe(403);
    expect((await call("DELETE", user("owner@example.com"), undefined, ed)).status).toBe(403);
  });

  it("changes roles, and a demoted administrator loses access at once", async () => {
    const other = await signIn("other@example.com");
    const res = await call("PUT", user("other@example.com"), { role: "editor" }, token);
    expect(res.data).toMatchObject({ email: "other@example.com", role: "editor" });
    expect((await call("GET", "/users", undefined, other)).status).toBe(403);
    expect((await call("GET", "/site", undefined, other)).status).toBe(200);
  });

  it("resets passwords and signs the user out everywhere", async () => {
    const other = await signIn("other@example.com");
    expect((await call("PUT", user("other@example.com"), { password: NEW_PASSWORD }, token)).status).toBe(200);
    expect((await call("GET", "/site", undefined, other)).status).toBe(401);
    expect((await call("POST", "/login", { email: "other@example.com", password: PASSWORD })).status).toBe(401);
    expect((await call("POST", "/login", { email: "other@example.com", password: NEW_PASSWORD })).status).toBe(200);
    expect((await call("PUT", user("other@example.com"), { password: "short" }, token)).status).toBe(400);
  });

  it("disables, re-enables and signs users out", async () => {
    let other = await signIn("other@example.com");
    expect((await call("PUT", user("other@example.com"), { disabled: true }, token)).data.disabled).toBe(true);
    expect((await call("GET", "/site", undefined, other)).status).toBe(401);
    expect((await call("POST", "/login", { email: "other@example.com", password: PASSWORD })).status).toBe(401);

    expect((await call("PUT", user("other@example.com"), { disabled: false }, token)).data.disabled).toBe(false);
    other = await signIn("other@example.com");
    expect((await call("GET", "/site", undefined, other)).status).toBe(200);

    expect((await call("PUT", user("other@example.com"), { signOut: true }, token)).status).toBe(200);
    expect((await call("GET", "/site", undefined, other)).status).toBe(401);
  });

  it("deletes users, whose sessions then stop working", async () => {
    const other = await signIn("other@example.com");
    expect((await call("DELETE", user("other@example.com"), undefined, token)).status).toBe(200);
    expect((await call("GET", "/site", undefined, other)).status).toBe(401);
    expect((await call("DELETE", user("other@example.com"), undefined, token)).status).toBe(404);
    expect((await call("PUT", user("ghost@example.com"), { role: "admin" }, token)).status).toBe(404);
  });

  it("won't let administrators change or delete their own account", async () => {
    for (const [method, body] of [["PUT", { role: "editor" }], ["PUT", { disabled: true }], ["DELETE", undefined]] as const) {
      expect((await call(method, user("Owner@example.com"), body, token)).status).toBe(400);
    }
    expect((await call("GET", "/me", undefined, token)).data.role).toBe("admin");
  });
});

describe("behind CloudFront", () => {
  const SECRET = "test-origin-secret";
  const request = (headers: Record<string, string>, body: unknown, sourceIp = "198.51.100.1") =>
    handler({
      rawPath: "/admin/api/login",
      headers,
      body: JSON.stringify(body),
      isBase64Encoded: false,
      requestContext: { http: { method: "POST", sourceIp } },
    } as any);

  beforeEach(() => {
    process.env.ORIGIN_SECRET = SECRET;
    return () => void delete process.env.ORIGIN_SECRET;
  });

  it("refuses requests that didn't come through CloudFront", async () => {
    const login = { email: "owner@example.com", password: PASSWORD };
    expect((await request({}, login)).statusCode).toBe(403);
    expect((await request({ "x-origin-verify": "wrong" }, login)).statusCode).toBe(403);
    expect((await request({ "x-origin-verify": SECRET }, login)).statusCode).toBe(200);
  });

  it("limits failed sign-ins by the visitor's IP, not CloudFront's", async () => {
    // All requests arrive from the same CloudFront server but from two different visitors.
    const from = (ip: string, email: string, password: string) =>
      request({ "x-origin-verify": SECRET, "x-viewer-ip": ip }, { email, password }, "130.176.0.1");
    for (let i = 0; i < 20; i++) expect((await from("203.0.113.9", `guess${i}@example.com`, "nope")).statusCode).toBe(401);
    expect((await from("203.0.113.9", "owner@example.com", PASSWORD)).statusCode).toBe(429);
    expect((await from("192.0.2.44", "owner@example.com", PASSWORD)).statusCode).toBe(200);
  });
});

describe("setup", () => {
  it("reports no website until one is set up, and blocks page and settings changes until then", async () => {
    resetContent();
    expect((await call("GET", "/site", undefined, token)).data).toBeNull();
    expect((await call("GET", pagePath(), undefined, token)).status).toBe(409);
    expect((await call("PUT", "/site", { name: "X" }, token)).status).toBe(409);
    expect((await call("POST", "/site", { name: "Acme" }, token)).status).toBe(201);
    expect(html("index.html")).toContain("Welcome to Acme");
  });

  it("sets the website up only once", async () => {
    const res = await call("POST", "/site", { name: "Second" }, token);
    expect(res.status).toBe(409);
    expect((await call("GET", "/site", undefined, token)).data.name).toBe("Acme");
  });
});

describe("pages", () => {
  it("publishes a home page when a site is created", () => {
    expect(html("index.html")).toContain("Welcome to Acme");
  });

  it("keeps drafts off the live site until they are published", async () => {
    const page = await newPage({ title: "About Us" });
    expect(page.slug).toBe("about-us");
    expect(live("about-us")).toBeUndefined();

    const res = await save(page, { status: "published" });
    expect(res.data.status).toBe("published");
    expect(live("about-us")).toContain("About Us");
    expect(html("index.html")).toContain(`/about-us/`); // in the menu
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
    expect((await call("POST", pagePath(), { title: "X", slug: "admin" }, token)).status).toBe(400);
    expect((await newPage({ title: "Admin" })).slug).toBe("admin-page");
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
  it("stores images with their real type under a random name", async () => {
    const res = await call("POST", "/media", { contentType: "image/png" }, token);
    expect(res.data.src).toMatch(/^media\/[0-9a-f-]{36}\.png$/);
    expect(res.data.fields.key).toBe(res.data.src);
    await call("POST", "/media", { contentType: "image/jpeg", fileName: "My Photo.JPEG" }, token);
    expect(presigned.at(-1)).toMatchObject({ key: expect.stringMatching(/^media\/[0-9a-f-]{36}\.jpg$/), headers: { "Content-Type": "image/jpeg" }, maxBytes: 10 * 1024 * 1024 });
    expect(presigned.at(-1)!.headers["Content-Disposition"]).toBeUndefined();
  });

  it("serves PDFs in the browser, keeping a readable name", async () => {
    const res = await call("POST", "/media", { contentType: "application/pdf", fileName: "Term Planner (Term 4) 2026.PDF" }, token);
    expect(res.data.src).toMatch(/^media\/term-planner-term-4-2026-[0-9a-f]{8}\.pdf$/);
    expect(presigned.at(-1)).toMatchObject({ headers: { "Content-Type": "application/pdf" }, maxBytes: 100 * 1024 * 1024 });
    expect(presigned.at(-1)!.headers["Content-Disposition"]).toBeUndefined();
  });

  it("accepts any other file, but always as a download", async () => {
    const cases = [
      ["Enrolment Form.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", /^media\/enrolment-form-[0-9a-f]{8}\.docx$/],
      ["setup.exe", "application/x-msdownload", /^media\/setup-[0-9a-f]{8}\.exe$/],
      ["photos.zip", "", /^media\/photos-[0-9a-f]{8}\.zip$/],
      // Files that could run scripts if a browser displayed them are downloaded too.
      ["page.html", "text/html", /^media\/page-[0-9a-f]{8}\.html$/],
      ["logo.svg", "image/svg+xml", /^media\/logo-[0-9a-f]{8}\.svg$/],
      // A browser-reported image type doesn't make a non-image file an image.
      ["trick.html", "image/png", /^media\/trick-[0-9a-f]{8}\.html$/],
      ["README", "", /^media\/readme-[0-9a-f]{8}\.bin$/],
      ["../../«»", "application/pdf", /^media\/file-[0-9a-f]{8}\.bin$/],
    ] as const;
    for (const [fileName, contentType, src] of cases) {
      const res = await call("POST", "/media", { contentType, fileName }, token);
      expect(res.status).toBe(200);
      expect(res.data.src).toMatch(src);
      const { headers, maxBytes } = presigned.at(-1)!;
      expect(headers["Content-Type"]).toBe("application/octet-stream");
      expect(headers["Content-Disposition"]).toMatch(/^attachment; filename="/);
      expect(maxBytes).toBe(100 * 1024 * 1024);
    }
  });

  it("keeps the original name for downloads, safely quoted", async () => {
    await call("POST", "/media", { fileName: 'Résumé "final".xlsx' }, token);
    expect(presigned.at(-1)!.headers["Content-Disposition"]).toBe(
      `attachment; filename="R_sum_ _final_.xlsx"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%22final%22.xlsx`
    );
  });

  it("lists files and images with their kind", async () => {
    objects.set(`media/a.png`, { body: Buffer.from("x"), lastModified: new Date(1) });
    objects.set(`media/forms-0a1b2c3d.pdf`, { body: Buffer.from("%PDF"), lastModified: new Date(2) });
    const listed = (await call("GET", "/media", undefined, token)).data;
    expect(listed.map((m: any) => [m.file, m.kind, m.url])).toEqual([
      ["forms-0a1b2c3d.pdf", "file", "/media/forms-0a1b2c3d.pdf"],
      ["a.png", "image", "/media/a.png"],
    ]);
  });

  it("publishes links to files from text, buttons and the menu", async () => {
    const page = await newPage({
      title: "Forms",
      status: "published",
      blocks: [
        { type: "paragraph", text: "Read the [Parent Handbook](/media/handbook-0a1b2c3d.pdf)." },
        { type: "button", label: "Term planner", url: "/media/planner-0a1b2c3d.xlsx" },
      ],
    });
    await call("PUT", "/site", { menu: [{ id: "m", label: "Handbook", url: "/media/handbook-0a1b2c3d.pdf" }, { id: "f", label: "", pageId: page.id }] }, token);
    const out = live("forms")!;
    expect(out).toContain('<a href="/media/handbook-0a1b2c3d.pdf">Parent Handbook</a>');
    expect(out).toContain('<a class="btn" href="/media/planner-0a1b2c3d.xlsx">Term planner</a>');
    expect(out).toContain('<a href="/media/handbook-0a1b2c3d.pdf">Handbook</a>');
  });

  it("lists and deletes only this site's uploads", async () => {
    objects.set(`media/a.png`, { body: Buffer.from("x"), lastModified: new Date() });
    const path = "/media";
    const listed = await call("GET", path, undefined, token);
    expect(listed.data.map((m: { src: string }) => m.src)).toEqual(["media/a.png"]);

    expect((await call("DELETE", `${path}/..%2Fsecret`, undefined, token)).status).toBe(400);
    await call("DELETE", `${path}/a.png`, undefined, token);
    expect(objects.has(`media/a.png`)).toBe(false);
  });

  it("leaves uploads in place when publishing", async () => {
    objects.set(`media/a.png`, { body: Buffer.from("x"), lastModified: new Date() });
    await call("PUT", "/site", { name: "Renamed" }, token);
    expect(objects.has(`media/a.png`)).toBe(true);
    expect(html("index.html")).toContain("Renamed");
  });
});

describe("header menu", () => {
  const home = () => html("index.html")!;
  const navOf = (page: string) => page.match(/<nav>(.*?)<\/nav>/)![1];
  const setMenu = (menu: unknown) => call("PUT", "/site", { menu }, token);

  it("lists published pages automatically until a custom menu is set", async () => {
    await newPage({ title: "About", status: "published" });
    await newPage({ title: "Secret", status: "draft" });
    expect(navOf(home())).toContain(">About</a>");
    expect(navOf(home())).not.toContain("Secret");
  });

  it("publishes a custom menu on every page, in order, hiding unpublished pages", async () => {
    const about = await newPage({ title: "About", status: "published" });
    const draft = await newPage({ title: "Coming soon", status: "draft" });
    const res = await setMenu([
      { label: "Docs", url: "https://docs.example.com" },
      { label: "", pageId: about.id },
      { label: "Soon", pageId: draft.id },
    ]);
    expect(res.status).toBe(200);
    expect(res.data.menu).toHaveLength(3);

    for (const page of [home(), live("about")!]) {
      expect(navOf(page)).toBe(
        `<a href="https://docs.example.com">Docs</a><a href="/about/">About</a>`
      );
    }

    // Publishing the draft adds it to the menu on every page.
    await save(draft, { status: "published" });
    expect(navOf(live("about")!)).toContain(">Soon</a>");

    // null switches back to the automatic menu.
    expect((await setMenu(null)).data.menu).toBeUndefined();
    expect(navOf(home())).not.toContain("Docs");
  });

  it("keeps the menu when other settings change", async () => {
    await setMenu([{ label: "Docs", url: "/docs" }]);
    const res = await call("PUT", "/site", { tagline: "Hi" }, token);
    expect(res.data.menu).toHaveLength(1);
  });

  it("rejects unsafe or incomplete links", async () => {
    expect((await setMenu([{ label: "x", url: "javascript:alert(1)" }])).status).toBe(400);
    expect((await setMenu([{ label: "", url: "https://example.com" }])).status).toBe(400);
    expect((await setMenu("nope")).status).toBe(400);
    expect((await setMenu(Array.from({ length: 21 }, () => ({ label: "a", url: "/" })))).status).toBe(400);
  });
});

describe("table block", () => {
  it("publishes cells side by side, padding rows and dropping empty ones", async () => {
    const page = await newPage({
      title: "Team",
      status: "published",
      blocks: [{
        id: "t",
        type: "table",
        columns: 2,
        borders: true,
        rows: [
          [{ src: "media/a.png", alt: "Ana", text: "**Ana** runs <b>ops</b>" }], // short row is padded
          [{ src: "", alt: "", text: "" }, { src: "", alt: "", text: "" }], // empty row is dropped
          [{ text: "Left" }, { text: "Right" }, { text: "extra column is trimmed" }],
        ],
      }],
    });
    const block = page.blocks[0] as Extract<Block, { type: "table" }>;
    expect(block.rows.map((r) => r.length)).toEqual([2, 2, 2]);

    const out = live("team")!;
    expect(out).toContain('<div class="table cols-2 bordered">');
    expect(out).toContain(`<img src="/media/a.png" alt="Ana" loading="lazy">`);
    expect(out).toContain("<strong>Ana</strong> runs &lt;b&gt;ops&lt;/b&gt;");
    expect(out.match(/<div class="cell">/g)).toHaveLength(4);
    expect(out).not.toContain("extra column");
  });

  it("limits columns and rows", async () => {
    const wide = await newPage({ title: "Wide", blocks: [{ type: "table", columns: 9, rows: [[]] }] });
    expect((wide.blocks[0] as any).columns).toBe(4);
    const rows = Array.from({ length: 21 }, () => []);
    expect((await call("POST", pagePath(), { title: "Tall", blocks: [{ type: "table", columns: 2, rows }] }, token)).status).toBe(400);
  });

  it("colours cells, switching to white text on dark colours", async () => {
    const page = await newPage({
      title: "Colours",
      status: "published",
      blocks: [{
        type: "table",
        columns: 3,
        rows: [[
          { text: "Light", background: "#FDE68A" },
          { text: "Dark", background: "#1e3a8a" },
          { text: "Bad", background: "red;}body{x:y" },
        ], [{ background: "#eeeeee" }]],
      }],
    });
    const rows = (page.blocks[0] as Extract<Block, { type: "table" }>).rows;
    expect(rows[0].map((c) => c.background)).toEqual(["#fde68a", "#1e3a8a", undefined]);
    const out = live("colours")!;
    expect(out).toContain('<div class="cell filled" style="background:#fde68a"><p>Light</p></div>');
    expect(out).toContain('<div class="cell filled dark" style="background:#1e3a8a"><p>Dark</p></div>');
    expect(out).toContain('<div class="cell"><p>Bad</p></div>');
    // A row with only a coloured cell is kept.
    expect(out).toContain('<div class="cell filled" style="background:#eeeeee"></div>');
    expect(out).not.toContain("red;}");
  });

  it("sets rounded corners and the space between cells, leaving older tables as they were", async () => {
    const table = (extra: object) => ({ type: "table", columns: 1, rows: [[{ text: "x" }]], ...extra });
    const page = await newPage({
      title: "Shapes",
      status: "published",
      blocks: [
        table({ borders: true }),
        table({ borders: true, corners: "rounded" }),
        table({ borders: true, corners: "rounded", spacing: "medium" }),
        table({ borders: false, spacing: "none" }),
        table({ borders: false, spacing: "large", corners: "oval" }),
        table({ borders: true, spacing: "huge" }),
      ],
    });
    expect(page.blocks.map((b: any) => [b.corners, b.spacing])).toEqual([
      [undefined, undefined], ["rounded", undefined], ["rounded", "medium"], [undefined, "none"], [undefined, "large"], [undefined, undefined],
    ]);
    const classes = [...live("shapes")!.matchAll(/<div class="(table [^"]*)">/g)].map((m) => m[1]);
    expect(classes).toEqual([
      "table cols-1 bordered",
      "table cols-1 bordered rounded",
      "table cols-1 bordered sp-medium rounded spaced",
      "table cols-1 sp-none",
      "table cols-1",
      "table cols-1 bordered",
    ]);
  });

  it("strips unsafe image addresses in cells", async () => {
    await newPage({
      title: "Bad",
      status: "published",
      blocks: [{ type: "table", columns: 1, rows: [[{ src: "javascript:alert(1)", alt: "x", text: "" }]] }],
    });
    expect(live("bad")).not.toContain("javascript:");
  });
});

describe("block alignment", () => {
  it("centres or right-aligns a block's content, and leaves left-aligned blocks as they were", async () => {
    const page = await newPage({
      title: "Aligned",
      status: "published",
      blocks: [
        { id: "1", type: "heading", text: "Centred", level: 2, align: "center" },
        { id: "2", type: "button", label: "Go", url: "/x", align: "right" },
        { id: "3", type: "paragraph", text: "Plain", align: "left" },
        { id: "4", type: "paragraph", text: "Junk", align: "justify<script>" },
        { id: "5", type: "divider", align: "center" },
        { id: "6", type: "cover", heading: "Banner", text: "", buttonLabel: "", buttonUrl: "", image: "", height: "small", align: "right" },
      ],
    });
    expect(page.blocks.map((b: any) => b.align)).toEqual(["center", "right", undefined, undefined, undefined, "right"]);

    const out = live("aligned")!;
    expect(out).toContain('<div class="al-center"><h2>Centred</h2></div>');
    expect(out).toContain('<div class="al-right"><p><a class="btn" href="/x">Go</a></p></div>');
    expect(out).toContain("\n<p>Plain</p>\n");
    expect(out).toContain("\n<hr>\n");
    expect(out).toContain('<section class="cover cover-small cover-right">');
    expect(out).toContain("\n<p>Junk</p>\n");
    expect(out).not.toContain("al-justify");
  });

  it("puts an aligned block inside its background picture", async () => {
    await newPage({
      title: "Bg",
      status: "published",
      blocks: [{ type: "paragraph", text: "Hi", align: "center", background: { image: "media/a.png", tint: "dark" } }],
    });
    expect(live("bg")).toContain('<div class="bgblock bg-dark" style="background-image:url(&quot;/media/a.png&quot;)">\n<div class="al-center"><p>Hi</p></div>\n</div>');
  });
});

describe("FAQ block", () => {
  it("publishes each question as an expandable heading over its answer", async () => {
    const page = await newPage({
      title: "Help",
      status: "published",
      blocks: [{
        id: "f",
        type: "faq",
        items: [
          { question: "Do you <b>deliver</b>?\nAnywhere?", answer: "Yes, **free** over $50.\n\nSee [rates](/shipping/) or [x](javascript:void)." },
          { question: "", answer: "An answer without a question is left out" },
          { question: "Can I return items?", answer: "" },
        ],
      }],
    });
    const block = page.blocks[0] as Extract<Block, { type: "faq" }>;
    expect(block.items[0].question).toBe("Do you <b>deliver</b>? Anywhere?");

    const out = live("help")!;
    expect(out).toContain('<div class="faq"><details><summary>Do you &lt;b&gt;deliver&lt;/b&gt;? Anywhere?</summary><div class="answer"><p>Yes, <strong>free</strong> over $50.</p>');
    expect(out).toContain('<p>See <a href="/shipping/">rates</a> or <a href="#">x</a>.</p></div></details>');
    expect(out).toContain("<details><summary>Can I return items?</summary>");
    expect(out.match(/<details>/g)).toHaveLength(2);
    expect(out).not.toContain("left out");
    expect(out).not.toContain("javascript:");
    expect(out).not.toMatch(/<script/i);
  });

  it("leaves out an FAQ with no questions and limits how many it holds", async () => {
    await newPage({ title: "Empty", status: "published", blocks: [{ type: "faq", items: [{ question: " ", answer: "x" }] }] });
    expect(live("empty")).not.toContain('class="faq"');
    const items = Array.from({ length: 51 }, (_, i) => ({ question: `Q${i}`, answer: "" }));
    expect((await call("POST", pagePath(), { title: "Many", blocks: [{ type: "faq", items }] }, token)).status).toBe(400);
  });
});

describe("carousel block", () => {
  it("publishes a sliding carousel timed by its interval", async () => {
    const page = await newPage({
      title: "Photos",
      status: "published",
      blocks: [{
        id: "c",
        type: "carousel",
        interval: 4,
        slides: [
          { src: "media/a.png", alt: "First <b>one</b>" },
          { src: "javascript:alert(1)", alt: "dropped" },
          { src: "https://img.test/b.jpg", alt: "Second" },
          { src: "media/c.png", alt: "Third" },
        ],
      }],
    });
    const block = page.blocks[0] as Extract<Block, { type: "carousel" }>;
    expect(block.slides.map((s) => s.src)).toEqual(["media/a.png", "https://img.test/b.jpg", "media/c.png"]);

    const out = live("photos")!;
    expect(out).not.toContain("javascript:");
    expect(out).toContain('alt="First &lt;b&gt;one&lt;/b&gt;"');
    // Three slides at 4 seconds each, plus a hidden copy of the first so the loop wraps smoothly.
    expect(out).toContain('<div class="track" style="animation-name:slide3-40;animation-duration:12s">');
    expect(out.match(/<div class="slide"/g)).toHaveLength(4);
    expect(out).toContain('<div class="slide" aria-hidden="true"><img src="/media/a.png" alt="">');
    expect(out).toContain("@keyframes slide3-40{0%{transform:translateX(0%)}");
    expect(out).toContain("100%{transform:translateX(-300%)}}");
    expect(out).not.toMatch(/<script/i);
  });

  it("keeps the interval within limits and the slide count capped", async () => {
    const slides = (n: number) => Array.from({ length: n }, (_, i) => ({ src: `media/p${i}.png`, alt: "" }));
    const fast = await newPage({ title: "Fast", blocks: [{ type: "carousel", interval: 0.1, slides: slides(2) }] });
    expect((fast.blocks[0] as any).interval).toBe(1);
    const slow = await newPage({ title: "Slow", blocks: [{ type: "carousel", interval: 999, slides: slides(2) }] });
    expect((slow.blocks[0] as any).interval).toBe(60);
    const junk = await newPage({ title: "Junk", blocks: [{ type: "carousel", interval: "soon", slides: slides(2) }] });
    expect((junk.blocks[0] as any).interval).toBe(5);
    expect((await call("POST", pagePath(), { title: "Many", blocks: [{ type: "carousel", slides: slides(13) }] }, token)).status).toBe(400);
  });

  it("shows a single image without animating, and nothing when empty", async () => {
    await newPage({
      title: "One",
      status: "published",
      blocks: [
        { type: "carousel", interval: 3, slides: [{ src: "media/a.png", alt: "Only" }] },
        { type: "carousel", interval: 3, slides: [] },
      ],
    });
    const out = live("one")!;
    expect(out.match(/class="carousel"/g)).toHaveLength(1);
    expect(out).toContain('<div class="track"><div class="slide"><img src="/media/a.png" alt="Only"></div></div>');
    expect(out).not.toContain("@keyframes");
  });
});

describe("site settings", () => {
  it("shows the accent colour on the home page as well as sub pages", async () => {
    await newPage({ title: "About", status: "published" });
    await call("PUT", "/site", { accentColor: "#ff0000" }, token);
    for (const out of [html("index.html")!, live("about")!]) {
      expect(out).toMatch(/header\{[^}]*border-top:4px solid #ff0000/);
      expect(out).toMatch(/\.brand\{[^}]*color:#ff0000/);
    }
  });
});

describe("social links", () => {
  const setSocial = (social: unknown) => call("PUT", "/site", { social }, token);

  it("shows each link as an icon in the top right of every page's header", async () => {
    await newPage({ title: "About", status: "published" });
    const res = await setSocial([
      { network: "instagram", url: " https://instagram.com/acme " },
      { network: "email", url: "hello@acme.test" },
    ]);
    expect(res.status).toBe(200);
    expect(res.data.social).toEqual([
      { network: "instagram", url: "https://instagram.com/acme" },
      { network: "email", url: "mailto:hello@acme.test" },
    ]);
    for (const out of [html("index.html")!, live("about")!]) {
      const header = out.slice(out.indexOf("<header>"), out.indexOf("</header>"));
      expect(header).toMatch(/^<header>\n<div class="social"><a href="https:\/\/instagram.com\/acme" target="_blank" rel="noopener me" aria-label="Instagram" title="Instagram"><svg /);
      expect(header).toContain('<a href="mailto:hello@acme.test" aria-label="Email" title="Email"><svg ');
      expect(header.match(/<svg /g)).toHaveLength(2);
    }
  });

  it("rejects unknown networks and addresses that aren't links", async () => {
    expect((await setSocial([{ network: "myspace", url: "https://myspace.com/a" }])).status).toBe(400);
    for (const url of ["javascript:alert(1)", "facebook.com/acme", "", "https://x\"onmouseover=alert(1)"]) {
      const res = await setSocial([{ network: "facebook", url }]);
      expect(res.status).toBe(400);
    }
    expect((await setSocial([{ network: "email", url: "not an email" }])).status).toBe(400);
    const many = Array.from({ length: 13 }, () => ({ network: "website", url: "https://a.test" }));
    expect((await setSocial(many)).status).toBe(400);
    expect(html("index.html") ?? "").not.toContain('class="social"');
  });

  it("removes the icons when the list is emptied, and keeps them when other settings change", async () => {
    await setSocial([{ network: "youtube", url: "https://youtube.com/@acme" }]);
    expect((await call("PUT", "/site", { tagline: "New" }, token)).data.social).toHaveLength(1);
    expect(html("index.html")).toContain('aria-label="YouTube"');
    expect((await setSocial([])).data.social).toBeUndefined();
    expect(html("index.html")).not.toContain('class="social"');
  });
});

describe("footer", () => {
  it("publishes lines, paragraphs, formatting and links", async () => {
    const footerText = [
      "**Stay Connected**",
      "42 Banksia Lane, Lyrebird Hollow WA 6999",
      "[Email us](mailto:office@school.test) · [08 5550 4827](tel:+61855504827)",
      "",
      "[Facebook](https://facebook.com/school) · [Policies](/media/policies-0a1b2c3d.pdf) · [Bad](javascript:alert(1)) <script>x</script>",
    ].join("\n");
    const res = await call("PUT", "/site", { footerText }, token);
    expect(res.data.footerText).toBe(footerText);
    const out = html("index.html")!;
    const footer = out.slice(out.indexOf("<footer>"));
    expect(footer).toContain("<p><strong>Stay Connected</strong><br>42 Banksia Lane, Lyrebird Hollow WA 6999<br>");
    expect(footer).toContain('<a href="mailto:office@school.test">Email us</a>');
    expect(footer).toContain('<a href="tel:+61855504827">08 5550 4827</a>');
    expect(footer).toContain('<a href="/media/policies-0a1b2c3d.pdf">Policies</a>');
    expect(footer).toContain('<a href="#">Bad</a>');
    expect(footer).toContain("&lt;script&gt;");
    expect(footer.match(/<p>/g)).toHaveLength(2);
  });

  it("keeps footers up to 1000 characters", async () => {
    const res = await call("PUT", "/site", { footerText: "x".repeat(1200) }, token);
    expect(res.data.footerText).toHaveLength(1000);
  });
});

describe("site style", () => {
  const setStyle = (style: unknown) => call("PUT", "/site", { style }, token);
  const css = (out: string) => out.match(/<style>([\s\S]*?)<\/style>/)![1];

  it("defaults to the original look and applies saved fonts to every page", async () => {
    await newPage({ title: "About", status: "published" });
    expect(css(html("index.html")!)).toContain("body{margin:0;font-family:Georgia, serif;font-size:18px");

    const res = await setStyle({ heading: { font: "mono", size: 40 }, body: { font: "verdana", size: 17 } });
    expect(res.status).toBe(200);
    for (const out of [html("index.html")!, live("about")!]) {
      expect(css(out)).toContain('h2{font-family:"Courier New", Courier, monospace;font-size:40px}');
      expect(css(out)).toContain("font-family:Verdana, Geneva, sans-serif;font-size:17px;line-height:1.7");
      expect(css(out)).toContain("footer{"); // parts not set keep their defaults
      expect(css(out)).toMatch(/footer\{[^}]*font-size:14px/);
    }

    // Saving other settings keeps the style; null resets it.
    expect((await call("PUT", "/site", { tagline: "Hi" }, token)).data.style.heading.size).toBe(40);
    expect((await setStyle(null)).data.style).toBeUndefined();
    expect(css(live("about")!)).toContain("h2{font-family:system-ui");
  });

  it("only accepts known fonts and sensible sizes", async () => {
    const res = await setStyle({ body: { font: "Comic Sans</style><script>", size: "18px;}</style><script>" }, title: { font: "times", size: 500 }, junk: { font: "mono", size: 12 } });
    expect(res.data.style).toEqual({ body: { font: "georgia", size: 18 }, title: { font: "times", size: 96 } });
    expect(html("index.html")).not.toContain("<script>");
    expect((await setStyle("big")).status).toBe(400);
  });

  it("keeps a block's own font when the site style changes", async () => {
    const custom = { font: "palatino", size: 22 };
    const page = await newPage({
      title: "Mixed",
      status: "published",
      blocks: [
        { type: "paragraph", text: "Custom", font: custom },
        { type: "paragraph", text: "Default" },
        { type: "heading", text: "Half set", level: 2, font: { font: "mono" } }, // incomplete: ignored
      ],
    });
    expect(page.blocks[0]).toMatchObject({ font: custom });
    expect(page.blocks[2]).not.toHaveProperty("font");

    await setStyle({ body: { font: "arial", size: 15 } });
    const out = live("mixed")!;
    expect(out).toContain('<p style="font-family:&quot;Palatino Linotype&quot;, Palatino, &quot;Book Antiqua&quot;, serif;font-size:22px">Custom</p>');
    expect(out).toContain("<p>Default</p>"); // follows the site style
    expect(css(out)).toContain("font-family:Arial, Helvetica, sans-serif;font-size:15px");
  });
});

describe("text colours", () => {
  it("keeps today's colours for parts without their own", async () => {
    await call("PUT", "/site", { accentColor: "#ff0000", style: { heading: { font: "arial", size: 30 } } }, token);
    const out = html("index.html")!;
    expect(out).toMatch(/body\{[^}]*color:#1f2937/);
    expect(out).toMatch(/h1\{[^}]*color:#ff0000\}/);
    expect(out).toMatch(/h2\{font-family:Arial, Helvetica, sans-serif;font-size:30px\}/);
    expect(out).toMatch(/\.btn\{[^}]*color:#fff;/);
    expect(out).toMatch(/footer\{[^}]*color:rgba\(31,41,55,0.65\)/);
  });

  it("publishes the colour chosen for each part of the page", async () => {
    const style = {
      siteName: { font: "system", size: 21, color: "#111111" },
      menu: { font: "system", size: 16, color: "#222222" },
      title: { font: "system", size: 36, color: "#333333" },
      heading: { font: "system", size: 27, color: "#444444" },
      subheading: { font: "system", size: 21, color: "#555555" },
      body: { font: "georgia", size: 18, color: "#666666" },
      quote: { font: "georgia", size: 18, color: "#777777" },
      button: { font: "system", size: 16, color: "#888888" },
      footer: { font: "system", size: 14, color: "#AAAAAA" },
    };
    const res = await call("PUT", "/site", { style }, token);
    expect(res.data.style.footer.color).toBe("#aaaaaa");
    const out = html("index.html")!;
    expect(out).toMatch(/\.brand\{[^}]*color:#111111!important\}/);
    expect(out).toMatch(/header\{[^}]*color:#222222\}/);
    expect(out).toMatch(/h1\{[^}]*color:#333333\}/);
    expect(out).toMatch(/h2\{[^}]*;color:#444444\}/);
    expect(out).toMatch(/h3\{[^}]*;color:#555555\}/);
    expect(out).toMatch(/body\{[^}]*color:#666666/);
    expect(out).toMatch(/blockquote\{[^}]*;color:#777777\}/);
    expect(out).toMatch(/\.btn\{[^}]*color:#888888;/);
    expect(out).toMatch(/footer\{[^}]*color:#aaaaaa;/);
    // Lines and captions follow the body text colour, as they did the old text colour.
    expect(out).toContain("rgba(102,102,102,0.13)");
  });

  it("drops colours that aren't #rrggbb", async () => {
    const res = await call("PUT", "/site", { style: { body: { font: "arial", size: 18, color: "red;}body{display:none" } } }, token);
    expect(res.data.style.body).toEqual({ font: "arial", size: 18 });
    expect(html("index.html")).not.toContain("red;}body");
  });
});

describe("header menu sub items", () => {
  const setMenu = (menu: unknown) => call("PUT", "/site", { menu }, token);
  const navOf = (page: string) => page.match(/<nav>(.*?)<\/nav>/)![1];

  it("publishes sub items in a dropdown under their parent", async () => {
    const services = await newPage({ title: "Services", status: "published" });
    const design = await newPage({ title: "Design", status: "published" });
    const res = await setMenu([
      { label: "", pageId: services.id, children: [{ label: "", pageId: design.id }, { label: "Blog", url: "https://blog.example.com" }] },
      { label: "Contact", url: "/contact" },
    ]);
    expect(res.status).toBe(200);
    expect(res.data.menu[0].children).toHaveLength(2);
    expect(navOf(live("services")!)).toBe(
      `<div class="hassub"><a href="/services/" aria-haspopup="true">Services</a>` +
        `<div class="sub"><a href="/design/">Design</a><a href="https://blog.example.com">Blog</a></div></div>` +
        `<a href="/contact">Contact</a>`
    );
  });

  it("only allows one level of sub items", async () => {
    const res = await setMenu([
      { label: "A", url: "/a", children: [{ label: "B", url: "/b", children: [{ label: "C", url: "/c" }] }] },
    ]);
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/can't have their own sub items/);
    expect((await setMenu([{ label: "A", url: "/a", children: "x" }])).status).toBe(400);
    expect((await setMenu([{ label: "A", url: "/a", children: [{ label: "", url: "/b" }] }])).status).toBe(400);
  });

  it("hides unpublished sub items and keeps a labelled parent whose own page is a draft", async () => {
    const draftParent = await newPage({ title: "Hidden", status: "draft" });
    const draftChild = await newPage({ title: "Soon", status: "draft" });
    const liveChild = await newPage({ title: "Pricing", status: "published" });
    await setMenu([
      { label: "Products", pageId: draftParent.id, children: [{ label: "", pageId: draftChild.id }, { label: "", pageId: liveChild.id }] },
      { label: "", pageId: draftParent.id, children: [{ label: "", pageId: draftChild.id }] }, // nothing live: dropped
    ]);
    expect(navOf(live("pricing")!)).toBe(
      `<div class="hassub"><span class="navlabel" tabindex="0" aria-haspopup="true">Products</span>` +
        `<div class="sub"><a href="/pricing/">Pricing</a></div></div>`
    );
  });
});

describe("templates and design", () => {
  const css = (out: string) => out.match(/<style>([\s\S]*?)<\/style>/)![1];
  const home = () => html("index.html")!;

  it("creates a ready-to-edit site from every template", async () => {
    const { TEMPLATES } = await import("../shared/templates");
    for (const t of TEMPLATES) {
      resetContent();
      const res = await call("POST", "/site", { name: "Sunny Side", template: t.id }, token);
      expect(res.status).toBe(201);
      const created = res.data as Site;
      expect(created.design!.layout).toBe(t.design.layout);
      expect(created.accentColor).toBe(t.accentColor);
      const pages = (await call("GET", pagePath(), undefined, token)).data as Page[];
      expect(pages.map((p) => p.slug).sort()).toEqual(t.pages.map((p) => p.slug).sort());
      expect(pages.every((p) => p.status === "published")).toBe(true);

      const out = home();
      expect(out).not.toContain("{name}");
      expect(out).toContain('class="cover');
      expect(out).not.toContain('href="#"'); // every button resolves to a real page or address
      expect(out).not.toContain("page:");
      if (t.design.layout === "onepage") {
        expect(out).toContain('<body class="onepage');
        for (const p of t.pages.slice(1)) expect(out).toContain(`<section class="part" id="${p.slug}">`);
      } else {
        for (const p of t.pages.slice(1)) expect(live(p.slug)).toBeTruthy();
      }
    }
    resetContent();
    expect((await call("POST", "/site", { name: "X", template: "nope" }, token)).status).toBe(400);
  });

  it("links buttons to pages in either layout and allows tap-to-call", async () => {
    await newPage({ title: "Contact", status: "published" });
    await newPage({
      title: "Promo",
      status: "published",
      blocks: [
        { type: "button", label: "Get in touch", url: "page:contact" },
        { type: "button", label: "Call", url: "tel:+61400000000" },
      ],
    });
    expect(live("promo")).toContain(`<a class="btn" href="/contact/">Get in touch</a>`);
    expect(live("promo")).toContain('<a class="btn" href="tel:+61400000000">Call</a>');

    await call("PUT", "/site", { design: { layout: "onepage" } }, token);
    expect(live("promo")).toContain(`<a class="btn" href="/#contact">Get in touch</a>`);
    // The home page holds every page as a section and its menu scrolls to them.
    expect(home()).toContain('<a href="#contact">Contact</a>');
    expect(home()).toContain('<section class="part" id="promo">');
    expect(html(`promo/index.html`)).toContain(`<a href="/#contact">Contact</a>`);
  });

  it("checks design settings and resets to the original look", async () => {
    const res = await call("PUT", "/site", {
      design: {
        layout: "sideways",
        header: "centered",
        width: "wide",
        stickyHeader: true,
        pattern: "dots",
        colors: { background: "#000000", text: "red;}</style><script>", headerBackground: "#123456" },
        backgroundImage: 'https://x.test/a.png"),url(javascript:alert(1)',
      },
    }, token);
    const d = res.data.design;
    expect(d).toMatchObject({ layout: "multi", header: "centered", width: "wide", stickyHeader: true, pattern: "dots", backgroundImage: "" });
    expect(d.colors).toMatchObject({ background: "#000000", text: "#1f2937", headerBackground: "#123456" });
    const out = home();
    expect(out).not.toContain("<script>");
    expect(out).toContain('<body class="hdr-centered sticky" id="top">');
    expect(css(out)).toContain("max-width:1080px");

    await call("PUT", "/site", { design: { backgroundImage: "media/abc-123.png" } }, token);
    expect(css(home())).toContain(`url("/media/abc-123.png")`);

    expect((await call("PUT", "/site", { design: null }, token)).data.design).toBeUndefined();
    expect(css(home())).toContain("max-width:720px");
    expect((await call("PUT", "/site", { design: "fancy" }, token)).status).toBe(400);
  });

  it("renders cover banners safely", async () => {
    const page = await newPage({
      title: "Banner",
      status: "published",
      blocks: [
        { type: "cover", heading: "<b>Hi</b>", text: "Welcome", buttonLabel: "Go", buttonUrl: "javascript:alert(1)", image: "media/pic.jpg", height: "huge", align: "left" },
        { type: "cover", heading: "Plain", text: "", buttonLabel: "", buttonUrl: "", image: "https://evil.test/x.png') ;}", height: "small", align: "center" },
      ],
    });
    expect(page.blocks[0]).toMatchObject({ height: "medium", align: "left", image: "media/pic.jpg" });
    expect(page.blocks[1]).toMatchObject({ image: "" });
    const out = live("banner")!;
    expect(out).toContain('<section class="cover cover-medium cover-left" style="background-image:');
    expect(out).toContain("&lt;b&gt;Hi&lt;/b&gt;");
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("evil.test");
  });

  it("renders block background pictures safely", async () => {
    const page = await newPage({
      title: "Backgrounds",
      status: "published",
      blocks: [
        { type: "paragraph", text: "On a photo", background: { image: "media/bg.jpg", tint: "light" } },
        { type: "heading", text: "Odd tint", level: 2, background: { image: "media/bg.jpg", tint: "neon" } },
        { type: "paragraph", text: "Bad image", background: { image: "javascript:alert(1)", tint: "dark" } },
        { type: "cover", heading: "Hi", text: "", buttonLabel: "", buttonUrl: "", image: "", height: "small", align: "center", background: { image: "media/bg.jpg", tint: "dark" } },
      ],
    });
    expect(page.blocks[0]).toMatchObject({ background: { image: "media/bg.jpg", tint: "light" } });
    expect(page.blocks[1]).toMatchObject({ background: { tint: "dark" } });
    expect(page.blocks[2]).not.toHaveProperty("background");
    expect(page.blocks[3]).not.toHaveProperty("background");
    const out = live("backgrounds")!;
    expect(out).toContain('<div class="bgblock bg-light" style="background-image:url(&quot;');
    expect(out).toContain('<div class="bgblock bg-dark"');
    expect(out.match(/class="bgblock/g)).toHaveLength(2);
    expect(out).not.toContain("javascript:");
  });
});

describe("template menus", () => {
  it("orders the menu and one-page sections as the template intends", async () => {
    resetContent();
    await call("POST", "/site", { name: "Glow", template: "salon" }, token);
    const out = html("index.html")!;
    const order = [...out.matchAll(/<section class="part" id="([a-z-]+)">/g)].map((m) => m[1]);
    expect(order).toEqual(["home", "services", "reviews", "book"]);
    expect(out.match(/<nav>(.*?)<\/nav>/)![1]).toBe(
      '<a href="#top">Home</a><a href="#services">Services &amp; prices</a><a href="#reviews">Reviews</a><a href="#book">Book</a>'
    );
  });
});

describe("custom domain", () => {
  // Nothing happens by itself: the tests issue certificates and finish deployments directly.
  fakeTimings.issueAfterMs = Infinity;
  fakeTimings.deployAfterMs = Infinity;

  const issue = (arn: string) => { certificates.get(arn)!.status = "ISSUED"; };
  const finishDeploying = () => { distribution.deployedAt = 0; };
  const onlyCertificate = () => [...certificates.keys()][0];

  it("is for administrators only", async () => {
    await call("POST", "/users", { email: "ed@example.com", password: PASSWORD, role: "editor" }, token);
    const ed = await signIn("ed@example.com");
    expect((await call("GET", "/domain", undefined, ed)).status).toBe(403);
    expect((await call("POST", "/domain", { domain: "www.example.com" }, ed)).status).toBe(403);
    expect(certificates.size).toBe(0);
  });

  it("starts with no domain and shows the CloudFront address", async () => {
    const res = await call("GET", "/domain", undefined, token);
    expect(res.data).toEqual({ cloudFrontDomain: distribution.domainName, domain: null, deploymentDomains: [] });
  });

  it("rejects things that aren't domain names", async () => {
    for (const domain of ["", "example", "exa mple.com", "*.example.com", "user@example.com", "example.com:8080", "1.2.3.4", "-bad.example.com", "x.cloudfront.net"]) {
      const res = await call("POST", "/domain", { domain }, token);
      expect(res.status, domain).toBe(400);
    }
    expect(certificates.size).toBe(0);
  });

  it("tidies up what was typed, including international names", async () => {
    const res = await call("POST", "/domain", { domain: " HTTPS://Shop.Example.COM./about " }, token);
    expect(res.status).toBe(201);
    expect(res.data.domain.names).toEqual(["shop.example.com"]);
    await call("DELETE", "/domain", undefined, token);
    const idn = await call("POST", "/domain", { domain: "bücher.example" }, token);
    expect(idn.data.domain.names).toEqual(["xn--bcher-kva.example"]);
  });

  it("requests a tagged certificate and shows the DNS records to add", async () => {
    const res = await call("POST", "/domain", { domain: "example.com", includeWww: true }, token);
    expect(res.status).toBe(201);
    const { domain } = res.data;
    expect(domain).toMatchObject({ names: ["example.com", "www.example.com"], certificate: "pending", connected: false });
    expect(domain.validationRecords).toHaveLength(2);
    expect(domain.validationRecords[0]).toMatchObject({ type: "CNAME", verified: false });
    expect(domain.validationRecords[0].name).not.toMatch(/\.$/); // ACM's trailing dot is removed
    expect(domain.trafficRecords).toEqual([
      { type: "CNAME", name: "example.com", value: distribution.domainName },
      { type: "CNAME", name: "www.example.com", value: distribution.domainName },
    ]);
    const cert = certificates.get(onlyCertificate())!;
    expect(cert.names).toEqual(["example.com", "www.example.com"]);
    expect(cert.tags).toEqual([{ Key: "cirruspage:instance", Value: "local" }]);
    // Not on CloudFront until the certificate is issued.
    expect(distribution.config.Aliases.Items).toEqual([]);
  });

  it("connects the domain to CloudFront once the certificate is issued", async () => {
    await call("POST", "/domain", { domain: "www.example.com" }, token);
    const arn = onlyCertificate();
    issue(arn);

    const connected = (await call("GET", "/domain", undefined, token)).data.domain;
    expect(connected).toMatchObject({ certificate: "issued", connected: true, deployed: false });
    expect(connected.validationRecords[0].verified).toBe(true);
    expect(distribution.config.Aliases).toEqual({ Quantity: 1, Items: ["www.example.com"] });
    expect(distribution.config.ViewerCertificate).toEqual({
      ACMCertificateArn: arn, SSLSupportMethod: "sni-only", MinimumProtocolVersion: "TLSv1.2_2021",
    });
    // The rest of the distribution is left alone.
    expect(distribution.config.Comment).toBe("CirrusPage local");

    finishDeploying();
    const etag = distribution.etag;
    expect((await call("GET", "/domain", undefined, token)).data.domain).toMatchObject({ connected: true, deployed: true });
    expect(distribution.etag).toBe(etag); // checking again changes nothing
  });

  it("explains when the name is in use on another distribution, and retries later", async () => {
    await call("POST", "/domain", { domain: "www.example.com" }, token);
    issue(onlyCertificate());
    takenHostnames.add("www.example.com");
    const blocked = (await call("GET", "/domain", undefined, token)).data.domain;
    expect(blocked.connected).toBe(false);
    expect(blocked.problem).toMatch(/already in use on another CloudFront distribution/);

    takenHostnames.clear();
    const retried = (await call("GET", "/domain", undefined, token)).data.domain;
    expect(retried.connected).toBe(true);
    expect(retried.problem).toBeUndefined();
  });

  it("reports a failed certificate", async () => {
    await call("POST", "/domain", { domain: "www.example.com" }, token);
    Object.assign(certificates.get(onlyCertificate())!, { status: "FAILED", failureReason: "CAA_ERROR" });
    const { domain } = (await call("GET", "/domain", undefined, token)).data;
    expect(domain.certificate).toBe("failed");
    expect(domain.failureReason).toMatch(/CAA/);
  });

  it("allows only one domain at a time", async () => {
    await call("POST", "/domain", { domain: "www.example.com" }, token);
    const second = await call("POST", "/domain", { domain: "www.other.com" }, token);
    expect(second.status).toBe(409);
    expect(certificates.size).toBe(1);
  });

  it("leaves a domain set in the deployment settings alone", async () => {
    distribution.config.Aliases = { Quantity: 1, Items: ["site.fromconfig.com"] };
    const info = (await call("GET", "/domain", undefined, token)).data;
    expect(info.deploymentDomains).toEqual(["site.fromconfig.com"]);
    const res = await call("POST", "/domain", { domain: "www.example.com" }, token);
    expect(res.status).toBe(409);
    expect(res.data.error).toMatch(/deployment settings/);
    expect(certificates.size).toBe(0);
  });

  it("removes the domain from CloudFront and deletes its certificate once CloudFront lets go", async () => {
    await call("POST", "/domain", { domain: "www.example.com" }, token);
    const arn = onlyCertificate();
    issue(arn);
    await call("GET", "/domain", undefined, token);
    heldCertificates.add(arn); // CloudFront still holds it for a few minutes

    const removed = await call("DELETE", "/domain", undefined, token);
    expect(removed.status).toBe(200);
    expect(removed.data.domain).toBeNull();
    expect(distribution.config.Aliases).toEqual({ Quantity: 0, Items: [] });
    expect(distribution.config.ViewerCertificate).toEqual({ CloudFrontDefaultCertificate: true });
    expect(certificates.has(arn)).toBe(true);

    heldCertificates.clear();
    await call("GET", "/domain", undefined, token);
    expect(certificates.has(arn)).toBe(false);

    // A new domain can be added straight away.
    expect((await call("POST", "/domain", { domain: "www.other.com" }, token)).status).toBe(201);
    expect((await call("DELETE", "/domain", undefined, token)).status).toBe(200);
    expect(certificates.size).toBe(0); // never attached, so deleted at once
    expect((await call("DELETE", "/domain", undefined, token)).status).toBe(404);
  });
});
