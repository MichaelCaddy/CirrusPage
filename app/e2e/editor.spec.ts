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

/**
 * Wipes the dev server's website, signs in and sets up a new one through the setup screen.
 * Returns its public address. Users are kept, so the sign-in details stay the same.
 */
async function newSite(page: Page, template?: string) {
  expect((await page.request.post("/__dev/reset")).ok()).toBe(true);
  await signIn(page);
  await page.getByLabel("Your business name").fill(`Site ${randomUUID().slice(0, 8)}`);
  if (template) await page.getByRole("button", { name: `Use this design: ${template}` }).click();
  else await page.getByLabel("Or start with a blank site").check();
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

  // Waits for each dialog before answering it: a listener registered early could catch the wrong one.
  const leave = async () => (await Promise.all([page.waitForEvent("dialog"), page.getByTitle("Back to pages").click()]))[0];

  await (await leave()).dismiss();
  await expect(page.getByLabel("Page title")).toHaveValue("Leaving Test"); // stayed put

  await (await leave()).accept();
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
  await page.getByRole("group").locator('input[type="file"]').setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG });
  await expect(page.locator("img.canvasimage")).toBeVisible();
  await page.getByLabel("Alternative text").fill("A single dot");

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("button", { name: "Update" })).toBeVisible();

  const live = await openLivePage(page);
  const image = live.getByRole("img", { name: "A single dot" });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1); // really loaded
});

test("builds a carousel that slides between its images", async ({ page }) => {
  await newSite(page);
  await startPage(page, "Slideshow");
  await addBlock(page, "Carousel");
  await page.getByRole("group").locator('input[type="file"]').setInputFiles([
    { name: "one.png", mimeType: "image/png", buffer: PNG },
    { name: "two.png", mimeType: "image/png", buffer: PNG },
  ]);
  await expect(page.locator(".carouselslide img")).toHaveCount(2);
  await page.getByLabel("Slide 1 image description").fill("First dot");
  await page.getByLabel("Slide 2 image description").fill("Second dot");
  await page.getByLabel("Seconds per slide").fill("2");

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("button", { name: "Update" })).toBeVisible();

  const live = await openLivePage(page);
  await expect(live.getByRole("img", { name: "First dot" })).toBeAttached();
  await expect(live.getByRole("img", { name: "Second dot" })).toBeAttached();
  const track = live.locator(".carousel .track");
  await expect(track).toHaveCSS("animation-duration", "4s");
  // It really moves: the track slides left to show the second image.
  await expect.poll(() => track.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41), { timeout: 6000 }).toBeLessThan(0);
});

test("uploads files and links to them from a paragraph, a button and the footer", async ({ page }) => {
  await newSite(page);
  await page.getByRole("navigation").getByRole("link", { name: "Media" }).click();
  await page.locator('input[type="file"]').setInputFiles([
    { name: "Parent Handbook.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") },
    { name: "Class Photos.zip", mimeType: "application/zip", buffer: Buffer.from("PK\x05\x06" + "\0".repeat(18)) },
  ]);
  await expect(page.getByRole("button", { name: "parent-handbook.pdf" })).toBeVisible();
  await expect(page.getByRole("button", { name: "class-photos.zip" })).toBeVisible();

  await startPage(page, "Forms");
  await addBlock(page, "Paragraph");
  await page.getByRole("textbox", { name: "Paragraph" }).fill("Please read the ");
  await page.getByRole("button", { name: "Link to a file" }).click();
  await page.getByRole("dialog", { name: "Choose a file" }).getByRole("button", { name: "parent-handbook.pdf" }).click();
  await expect(page.getByRole("textbox", { name: "Paragraph" })).toHaveValue(/^Please read the \[parent handbook\]\(\/media\/parent-handbook-[0-9a-f]{8}\.pdf\)$/);

  await addBlock(page, "Button");
  await page.getByLabel("Button label").fill("Photos");
  await page.getByLabel("Links to").selectOption("A file (PDF, Word, zip…)…");
  await page.getByRole("dialog", { name: "Choose a file" }).getByRole("button", { name: "class-photos.zip" }).click();
  await expect(page.getByText("class-photos.zip")).toBeVisible();

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("button", { name: "Update" })).toBeVisible();

  const live = await openLivePage(page);
  const link = live.getByRole("link", { name: "parent handbook" });
  const href = (await link.getAttribute("href"))!;
  expect(href).toMatch(/^\/media\/parent-handbook-[0-9a-f]{8}\.pdf$/);
  const pdf = await live.request.get(href);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect(pdf.headers()["content-disposition"]).toBeUndefined(); // opens in the browser
  // Other files always download, under their original name.
  const zipHref = (await live.getByRole("link", { name: "Photos", exact: true }).getAttribute("href"))!;
  expect(zipHref).toMatch(/^\/media\/class-photos-[0-9a-f]{8}\.zip$/);
  const zip = await live.request.get(zipHref);
  expect(zip.headers()["content-type"]).toBe("application/octet-stream");
  expect(zip.headers()["content-disposition"]).toContain('attachment; filename="Class Photos.zip"');
  await live.close();

  await page.getByRole("link", { name: "←" }).click();
  await page.getByRole("navigation").getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Footer", { exact: true }).fill("**Stay connected**\nCall [the office](tel:0855504827) or read the ");
  await page.getByRole("toolbar", { name: "Footer formatting" }).getByRole("button", { name: "Link to a file" }).click();
  await page.getByRole("dialog", { name: "Choose a file" }).getByRole("button", { name: "parent-handbook.pdf" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Settings saved. All pages have been republished.");

  await page.goto("/forms/");
  const footer = page.locator("footer");
  await expect(footer.locator("strong")).toHaveText("Stay connected");
  await expect(footer.getByRole("link", { name: "the office" })).toHaveAttribute("href", "tel:0855504827");
  await expect(footer.getByRole("link", { name: "parent handbook" })).toHaveAttribute("href", href);
});

test("lays out images and text side by side in a table", async ({ page }) => {
  await newSite(page);
  await startPage(page, "Services");
  await addBlock(page, "Table");
  await page.getByLabel("Show borders").check();
  await page.getByRole("button", { name: "Add image" }).first().click();
  await page.locator('input[type="file"]').first().setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG });
  await page.getByLabel("Row 1 column 1 image description").fill("A single dot");
  await page.getByLabel("Row 1 column 2 text").fill("Design work");
  await page.getByRole("button", { name: "+ Add row" }).click();
  await page.getByLabel("Row 2 column 1 text").fill("Hosting");
  await page.getByLabel("Columns").selectOption("3");
  await page.getByLabel("Row 2 column 3 text").fill("Support");

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("button", { name: "Update" })).toBeVisible();

  const live = await openLivePage(page);
  await expect(live.locator(".table.cols-3.bordered .cell")).toHaveCount(6);
  const image = live.getByRole("img", { name: "A single dot" });
  const text = live.getByText("Design work");
  await expect(image).toBeVisible();
  // Side by side on a desktop-width window: the text sits to the right of the image.
  const [a, b] = [await image.boundingBox(), await text.boundingBox()];
  expect(b!.x).toBeGreaterThan(a!.x + a!.width);
  await expect(live.getByText("Support")).toBeVisible();
});

test("site style applies to every page but not to blocks with their own font", async ({ page }) => {
  await newSite(page);
  const setBodyFont = async (font: string) => {
    await page.getByRole("navigation").getByRole("link", { name: "Design" }).click();
    await page.getByRole("tab", { name: "Fonts" }).click();
    await page.getByRole("combobox", { name: "Body text font" }).selectOption({ label: font });
    await page.getByRole("button", { name: "Save design" }).click();
    await expect(page.getByRole("status")).toHaveText("Design saved. All pages have been republished.");
  };
  await setBodyFont("Verdana");

  await startPage(page, "Fonts");
  await addBlock(page, "Paragraph");
  await page.getByRole("textbox", { name: "Paragraph", exact: true }).fill("Follows the site");
  await addBlock(page, "Paragraph");
  await page.getByRole("textbox", { name: "Paragraph", exact: true }).last().fill("Has its own font");
  await page.getByLabel("Custom font").check();
  await expect(page.getByRole("combobox", { name: "Font", exact: true })).toHaveValue("verdana"); // starts from the site style
  await page.getByRole("combobox", { name: "Font", exact: true }).selectOption({ label: "Courier (monospace)" });
  await page.getByLabel("Size (px)").fill("24");
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("button", { name: "Update" })).toBeVisible();
  await page.getByRole("link", { name: "←" }).click();

  await setBodyFont("Times");

  await page.getByRole("navigation").getByRole("link", { name: "Pages" }).click();
  await page.getByRole("link", { name: "Fonts", exact: true }).click();
  const live = await openLivePage(page);
  const font = (text: string) =>
    live.getByText(text).evaluate((el) => [getComputedStyle(el).fontFamily, getComputedStyle(el).fontSize]);
  expect((await font("Follows the site"))[0]).toContain("Times New Roman");
  expect(await font("Has its own font")).toEqual(['"Courier New", Courier, monospace', "24px"]);
});

test("header menu shows sub items when hovering their parent", async ({ page }) => {
  await newSite(page);
  for (const title of ["Services", "Design"]) {
    await startPage(page, title);
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByRole("button", { name: "Update" })).toBeVisible();
    await page.getByRole("link", { name: "←" }).click();
  }

  await page.getByRole("navigation").getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Customise menu" }).click(); // Home, Design, Services
  const item = (n: string) => page.getByRole("group", { name: n, exact: true });
  await item("Menu item 3").getByRole("button", { name: "Move up" }).click(); // Home, Services, Design
  await item("Menu item 3").getByRole("button", { name: "Make sub item" }).click(); // Design under Services
  await expect(item("Menu item 2 sub item 1").getByRole("combobox", { name: "Links to" })).toHaveValue(/.+/);
  // Sub items have no way to add sub items of their own.
  await expect(item("Menu item 2 sub item 1").getByRole("button", { name: "Make sub item" })).toHaveCount(0);
  await page.getByRole("button", { name: "+ Add sub item" }).nth(1).click();
  await item("Menu item 2 sub item 2").getByRole("combobox", { name: "Links to" }).selectOption({ label: "Custom link…" });
  await item("Menu item 2 sub item 2").getByLabel("Web address").fill("https://example.com/blog");
  await item("Menu item 2 sub item 2").getByLabel("Label").fill("Blog");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Settings saved. All pages have been republished.");

  const [live] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "Visit site" }).click()]);
  const nav = live.getByRole("navigation");
  const design = nav.getByRole("link", { name: "Design" });
  await expect(design).toBeHidden();
  await nav.getByRole("link", { name: "Services" }).hover();
  await expect(design).toBeVisible();
  await expect(nav.getByRole("link", { name: "Blog" })).toBeVisible();
  await design.click();
  await expect(live).toHaveURL(/\/design\/$/);
});

test("creates a one-page café site from a template and the menu scrolls to sections", async ({ page }) => {
  await newSite(page, "Café & Restaurant");
  const [live] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "Visit site" }).click()]);
  await expect(live.getByRole("heading", { name: /^Welcome to Site / })).toBeVisible();
  await live.getByRole("navigation").getByRole("link", { name: "Visit us" }).click();
  await expect(live).toHaveURL(/#visit$/);
  await expect(live.getByRole("heading", { name: "Opening hours" })).toBeInViewport();
  await expect(live.getByRole("link", { name: "Call us now" })).toHaveAttribute("href", /^tel:/);
  // The banner button points at the menu section.
  await live.getByRole("link", { name: "See our menu" }).click();
  await expect(live).toHaveURL(/#menu$/);
});

test("tries a template look on the Design page, previews it and publishes", async ({ page }) => {
  await newSite(page);
  await page.getByRole("navigation").getByRole("link", { name: "Design" }).click();
  const preview = page.frameLocator('iframe[title="Design preview"]');
  await page.getByRole("button", { name: "Try this look: Fitness & Wellness" }).click();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  // The preview shows the dark theme straight away, before anything is saved.
  await expect.poll(() => preview.locator("body").evaluate((b) => getComputedStyle(b).backgroundColor)).toBe("rgb(15, 23, 42)");

  await page.getByRole("tab", { name: "Layout" }).click();
  await page.getByLabel("Separate pages").check();
  await page.getByRole("tab", { name: "Fonts & text colours" }).click();
  await page.getByLabel("Body text colour").fill("#111111"); // dark text on a dark page
  await expect(page.getByText("Body text may be hard to read on the page background.")).toBeVisible();
  await page.getByRole("button", { name: "Undo changes" }).click();
  await expect(page.getByText("Unsaved changes")).toBeHidden();

  await page.getByRole("tab", { name: "Templates" }).click();
  await page.getByRole("button", { name: "Try this look: Trades & Home Services" }).click();
  await page.getByRole("button", { name: "Save design" }).click();
  await expect(page.getByRole("status")).toHaveText("Design saved. All pages have been republished.");
  const [live] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "Visit site" }).click()]);
  await expect.poll(() => live.locator("header").evaluate((h) => getComputedStyle(h).backgroundColor)).toBe("rgb(17, 24, 39)");
});

test("adds a cover banner whose button links to another page", async ({ page }) => {
  await newSite(page);
  await startPage(page, "Contact");
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("button", { name: "Update" })).toBeVisible();
  await page.getByRole("link", { name: "←" }).click();

  await startPage(page, "Offers");
  await addBlock(page, "Cover banner");
  await page.getByLabel("Banner heading").fill("Spring sale");
  await page.getByLabel("Banner text").fill("20% off everything");
  await page.getByLabel("Banner button text").fill("Ask us");
  await page.getByRole("combobox", { name: "Links to" }).selectOption({ label: "Contact" });
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("button", { name: "Update" })).toBeVisible();

  const live = await openLivePage(page);
  await expect(live.getByRole("heading", { name: "Spring sale" })).toBeVisible();
  await live.getByRole("link", { name: "Ask us" }).click();
  await expect(live).toHaveURL(/\/contact\/$/);
});

test("administrators add editors, who can't manage users", async ({ page }) => {
  await newSite(page);
  await page.getByRole("link", { name: "Users" }).click();
  await expect(page.getByRole("cell", { name: new RegExp(EMAIL) })).toContainText("You");

  const editor = `editor-${randomUUID().slice(0, 8)}@example.com`;
  await page.getByRole("button", { name: "Add user" }).click();
  await page.getByLabel("Email").fill(editor);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByRole("status")).toContainText(`Added ${editor}`);
  await expect(page.getByRole("row", { name: new RegExp(editor) })).toContainText("Editor");

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByLabel("Email").fill(editor);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("link", { name: "Pages" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Users" })).toHaveCount(0);
});
