// Browser tests of the admin app against the local dev server (see playwright.config.ts).
import { randomUUID } from "node:crypto";
import { expect, test as base, type Page } from "@playwright/test";

const EMAIL = "admin@example.com";
const PASSWORD = "local-dev-password";
// A 1x1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

// Fails any test that causes a browser error, such as a Content-Security-Policy violation.
const test = base.extend<{ browserErrors: void }>({
  browserErrors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      context.on("weberror", (e) => errors.push(e.error().message));
      context.on("console", (m) => {
        if (m.type() !== "error") return;
        // A refused sign-in is expected behaviour, but browsers log any 401 as an error.
        if (m.location().url.endsWith("/admin/api/login")) return;
        // Playwright's trace recorder runs scripts in every frame, and the sandboxed preview blocks
        // them. The preview test checks separately that the preview itself has no scripts.
        if (m.text().startsWith("Blocked script execution in 'about:srcdoc'")) return;
        errors.push(m.text());
      });
      await use();
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

async function signIn(page: Page) {
  await page.goto("/admin");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
}

/** Signs in and creates a new website, leaving it selected. Returns its public address. */
async function newSite(page: Page) {
  await signIn(page);
  await page.goto("/admin#/sites");
  await page.getByLabel("Website name").fill(`Site ${randomUUID().slice(0, 8)}`);
  await page.getByRole("button", { name: "Create website" }).click();
  await expect(page.getByRole("button", { name: "Create website" })).toBeHidden();
  return (await page.getByRole("link", { name: "Visit site" }).getAttribute("href"))!;
}

async function startPage(page: Page, title: string) {
  await page.getByRole("navigation").getByRole("link", { name: "Pages" }).click();
  await page.getByRole("link", { name: "Add new page" }).click();
  await page.getByLabel("Page title").fill(title);
}

async function addBlock(page: Page, type: string) {
  await page.getByRole("button", { name: "Add block" }).last().click();
  await page.getByRole("menuitem", { name: type }).click();
}

/** Opens the live page through the editor's link, as a person would. */
async function openLivePage(page: Page) {
  const [live] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "View page" }).click()]);
  return live;
}

test("rejects a wrong password, then signs in and out", async ({ page }) => {
  await page.goto("/admin");
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden();

  await signIn(page);
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible(); // survives a reload

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
});

test("writes, publishes, views and updates a page", async ({ page }) => {
  await newSite(page);
  await startPage(page, "About Us");
  await addBlock(page, "Heading");
  await page.getByRole("textbox", { name: "Heading", exact: true }).fill("Our story");
  await addBlock(page, "Paragraph");
  await page.getByRole("textbox", { name: "Paragraph", exact: true }).fill("We started in a garage.");

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("button", { name: "Update" })).toBeVisible();

  const live = await openLivePage(page);
  await expect(live).toHaveURL(/\/about-us\/$/);
  await expect(live.getByRole("heading", { name: "Our story" })).toBeVisible();
  await expect(live.getByText("We started in a garage.")).toBeVisible();
  await live.close();

  await page.getByRole("textbox", { name: "Paragraph", exact: true }).fill("We moved to an office.");
  await expect(page.getByRole("status")).toHaveText("Unsaved changes");
  await page.getByRole("button", { name: "Update" }).click();
  await expect(page.getByRole("status")).toHaveText("Published. Your changes are live.");

  const updated = await openLivePage(page);
  await expect(updated.getByText("We moved to an office.")).toBeVisible();
  await expect(updated.getByText("We started in a garage.")).toBeHidden();
});

test("keeps a saved draft off the live site until it is published", async ({ page, request }) => {
  const siteUrl = await newSite(page);
  await startPage(page, "Secret Plans");
  await addBlock(page, "Paragraph");
  await page.getByRole("textbox", { name: "Paragraph", exact: true }).fill("Not ready yet.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("button", { name: "Publish" })).toBeVisible();
  await expect(page).toHaveURL(/#\/pages\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("link", { name: "View page" })).toBeHidden();

  expect((await request.get(`${siteUrl}secret-plans/`)).status()).toBe(404);

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("status")).toHaveText("Published. Your changes are live.");
  expect((await request.get(`${siteUrl}secret-plans/`)).status()).toBe(200);
});

test("undo and redo restore earlier text", async ({ page }) => {
  await newSite(page);
  await startPage(page, "Undo Test");
  await addBlock(page, "Paragraph");
  const paragraph = page.getByRole("textbox", { name: "Paragraph", exact: true });
  await paragraph.fill("Some text");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(paragraph).toHaveValue("");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(paragraph).toHaveValue("Some text");
});

test("asks before leaving with unsaved changes", async ({ page }) => {
  await newSite(page);
  await startPage(page, "Leaving Test");

  page.once("dialog", (d) => d.dismiss());
  await page.getByTitle("Back to pages").click();
  await expect(page.getByLabel("Page title")).toHaveValue("Leaving Test"); // stayed put

  page.once("dialog", (d) => d.accept());
  await page.getByTitle("Back to pages").click();
  await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Leaving Test" })).toBeHidden(); // never saved
});

test("previews unsaved content", async ({ page }) => {
  await newSite(page);
  await startPage(page, "Preview Test");
  await addBlock(page, "Paragraph");
  await page.getByRole("textbox", { name: "Paragraph", exact: true }).fill("Only in the preview.");

  await page.getByRole("button", { name: "Preview" }).click();
  const preview = page.locator('iframe[title="Page preview"]');
  await expect(page.frameLocator('iframe[title="Page preview"]').getByText("Only in the preview.")).toBeVisible();
  expect(await preview.getAttribute("srcdoc")).not.toMatch(/<script|\son\w+=/i);

  await page.getByRole("button", { name: "Close preview" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("uploads an image and publishes it", async ({ page }) => {
  await newSite(page);
  await startPage(page, "Gallery");
  await addBlock(page, "Image");
  await page.locator('input[type="file"]').setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG });
  await expect(page.locator("img.canvasimage")).toBeVisible();
  await page.getByLabel("Alternative text").fill("A single dot");

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("button", { name: "Update" })).toBeVisible();

  const live = await openLivePage(page);
  const image = live.getByRole("img", { name: "A single dot" });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1); // really loaded
});
