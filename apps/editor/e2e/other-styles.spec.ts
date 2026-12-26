import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const snippet = `<article layer-name="Poster" style="display:flex;flex-direction:column;gap:12px;padding:24px;width:360px;height:200px;background:#1e293b;border-radius:16px;aspect-ratio:16 / 9;cursor:pointer;position:fixed;pointer-events:none;--accent:#ff0000">
  <p layer-name="Title" style="color:#f8fafc;font-size:28px;text-shadow:0px 2px 6px rgba(0, 0, 0, 0.45);word-spacing:6px;text-wrap:balance;font-variant-numeric:tabular-nums">Extra Styles 123</p>
</article>`;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

async function download(page: Page, action: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();

  return pending;
}

async function source(page: Page, action: string) {
  const file = await download(page, action);

  return readFile(await file.path(), "utf8");
}

test("inspects, renders, exports, and removes safe extra CSS while blocking unsafe declarations", async ({
  page,
  browser,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "poster.html",
    mimeType: "text/html",
    buffer: Buffer.from(snippet),
  });
  await expect(page.locator('[data-name="Poster"]')).toBeVisible();

  // Unsafe declarations (position: fixed, pointer-events: none, --accent) were blocked;
  // Poster remains positioned inside the canvas and selectable, and only safe extras appear.
  const posterPanel = page.getByRole("region", { name: "Other styles" });
  await expect(posterPanel).toBeVisible();
  await expect(posterPanel).toContainText("aspect-ratio");
  await expect(posterPanel).toContainText("cursor");
  await expect(posterPanel).not.toContainText("position");
  await expect(posterPanel).not.toContainText("pointer-events");
  await expect(posterPanel).not.toContainText("--accent");
  await expect(posterPanel).not.toContainText("background");
  await expect(posterPanel).not.toContainText("border-radius");
  await expect(page.locator('[data-name="Poster"]')).toHaveCSS("position", "absolute");
  await expect(page.locator('[data-name="Poster"]')).toHaveCSS("pointer-events", "auto");

  // Select Title on the canvas directly (verifying hit testing works normally).
  await page.locator('[data-name="Title"]').click();
  const titlePanel = page.getByRole("region", { name: "Other styles" });
  await expect(titlePanel).toBeVisible();
  await expect(titlePanel).toContainText("text-shadow");
  await expect(titlePanel).toContainText("word-spacing");
  await expect(titlePanel).toContainText("text-wrap");
  await expect(titlePanel).toContainText("font-variant-numeric");
  await expect(titlePanel).not.toContainText("font-size");
  await expect(titlePanel).not.toContainText("color");

  // Extra styles render live on the canvas.
  const title = page.locator('[data-name="Title"]');
  await expect(title).toHaveCSS("text-shadow", "rgba(0, 0, 0, 0.45) 0px 2px 6px");
  await expect(title).toHaveCSS("word-spacing", "6px");

  await titlePanel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("other-styles-panel.png") });

  // Extra styles export to CSS, React TSX, Tailwind, and offline HTML.
  await button(page, "Inspect CSS").click();
  const css = await field(page, "Layer CSS").inputValue();
  expect(css).toContain("text-shadow: rgba(0, 0, 0, 0.45) 0px 2px 6px;");
  expect(css).toContain("word-spacing: 6px;");
  expect(css).toContain("font-variant-numeric: tabular-nums;");
  expect(css).toContain("text-wrap: balance;");

  const format = field(page, "Export format");
  await format.selectOption("tsx");
  const tsx = await source(page, "Download TSX");
  expect(tsx).toContain("textShadow");
  expect(tsx).toContain("wordSpacing");

  await format.selectOption("tailwind");
  const tailwind = await source(page, "Download TSX");
  expect(tailwind).toContain("[text-shadow:");
  expect(tailwind).toContain("[word-spacing:6px]");

  await button(page, "Poster").click();
  const htmlPath = info.outputPath("poster-other-styles.html");
  await (await download(page, "Export HTML")).saveAs(htmlPath);
  const offline = await browser.newPage({ offline: true, javaScriptEnabled: false });

  try {
    await offline.goto(pathToFileURL(htmlPath).href);
    await expect(offline.locator('[layer-name="Poster"]')).toHaveCSS("cursor", "pointer");
    await expect(offline.locator('[layer-name="Title"]')).toHaveCSS("word-spacing", "6px");
    await expect(offline.locator('[layer-name="Title"]')).toHaveCSS(
      "text-shadow",
      "rgba(0, 0, 0, 0.45) 0px 2px 6px",
    );
  } finally {
    await offline.close();
  }

  // Removing a declaration updates the canvas and is reversible with one Undo.
  await button(page, "Title").click();
  await button(page, "Remove word-spacing").click();
  await expect(title).toHaveCSS("word-spacing", "0px");
  await expect(titlePanel).not.toContainText("word-spacing");

  await button(page, "Undo").click();
  await expect(title).toHaveCSS("word-spacing", "6px");

  // Removing every extra style on Poster hides the Other styles panel and persists across reload.
  await button(page, "Poster").click();
  await button(page, "Remove aspect-ratio").click();
  await button(page, "Remove cursor").click();
  await expect(page.getByRole("region", { name: "Other styles" })).toHaveCount(0);

  await page.reload();
  await button(page, "Poster").click();
  await expect(page.getByRole("region", { name: "Other styles" })).toHaveCount(0);
  await button(page, "Title").click();
  await expect(page.getByRole("region", { name: "Other styles" })).toContainText("text-shadow");
});
