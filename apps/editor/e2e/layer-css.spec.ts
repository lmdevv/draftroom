import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

import { comparePixels } from "./compare-pixels.ts";
import { pick } from "./menu.ts";

const folio =
  '<article layer-name="Folio" style="display:flex;width:420px;height:240px;padding:20px;gap:12px;background:#f9ebdd">' +
  '<div layer-name="Emblem" style="width:96px;height:180px;background:#d56046;border-radius:54px;box-shadow:2px 4px 6px rgba(0,0,0,.35)"></div>' +
  '<p layer-name="Verse" style="flex:1;font-family:system-ui;font-size:30px;font-weight:700;letter-spacing:-1px;color:#273146">Folio 07</p></article>';

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const layer = (page: Page, name: string) => page.locator('[data-name="' + name + '"]');

const rule = (page: Page) => field(page, "Layer CSS");

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

const saved = (page: Page) => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

async function open(page: Page, html = folio) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "folio.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(layer(page, "Folio")).toBeVisible();
}

async function copy(page: Page) {
  await button(page, "Copy CSS").click();
  await expect(page.locator("output.status")).toHaveText("Copied CSS");
  const css = await rule(page).inputValue();
  await expect.poll(() => clipboard(page)).toBe(css);

  return css;
}

test("Folio CSS recreates the layout, effects and edited text in a fresh stylesheet", async ({
  page,
  browser,
}, info) => {
  await open(page);
  await button(page, "Inspect CSS").click();
  const frame = await copy(page);
  expect(frame).toContain("display: flex;");
  expect(frame).toContain("position: relative;");
  expect(frame).not.toMatch(/\n  (left|top):/);
  await button(page, "Emblem").click();
  const mark = await copy(page);
  expect(mark).toContain("box-shadow:");
  await button(page, "Verse").click();
  await expect(rule(page)).toHaveValue(/font-size: 30px;/);
  await field(page, "fontSize").fill("36");
  await field(page, "fontSize").press("Enter");
  await expect(rule(page)).toHaveValue(/font-size: 36px;/);
  await rule(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("folio-text.png") });
  const text = await copy(page);
  expect(text).toContain("flex: 1 1 0px;");
  expect(text).toContain("letter-spacing: -1px;");
  expect(text).not.toContain("Folio 07");
  await page.keyboard.press("Shift+Escape");
  await page.mouse.move(2, 2);

  const original = await layer(page, "Folio").screenshot({
    path: info.outputPath("folio-art.png"),
  });

  const origin = await layer(page, "Folio").boundingBox();
  const viewport = page.viewportSize();

  if (!origin || !viewport) throw new Error("Missing canvas bounds");
  const offline = await browser.newPage({ offline: true, viewport });

  try {
    await offline.setContent(
      '<article class="layer-folio"><div class="layer-emblem"></div><p class="layer-verse">Folio 07</p></article>',
    );
    await offline.evaluate(({ x, y }) => {
      document.body.style.margin = String(y) + "px 0 0 " + String(x) + "px";
    }, origin);
    await offline.addStyleTag({ content: [frame, mark, text].join("\n") });
    const article = offline.locator("article");
    const verse = offline.locator("p");
    await expect(verse).toHaveCSS("width", "272px");
    await expect(verse).toHaveCSS("font-size", "36px");
    await expect(verse).toHaveCSS("font-weight", "700");
    await expect(offline.locator(".layer-emblem")).toHaveCSS(
      "box-shadow",
      "rgba(0, 0, 0, 0.35) 2px 4px 6px 0px",
    );
    const restored = await article.screenshot({ path: info.outputPath("folio-restored.png") });
    await comparePixels(offline, original, restored, 420, 240);
    await article.evaluate((node) => (node.style.width = "520px"));
    await expect(verse).toHaveCSS("width", "372px");
  } finally {
    await offline.close();
  }
});

test("a live move updates CSS before release and Escape restores the rule and history", async ({
  page,
}, info) => {
  await open(
    page,
    '<article layer-name="Folio" style="position:relative;width:420px;height:240px;background:#ddebf2"><div layer-name="Tile" style="position:absolute;left:31px;top:54px;width:110px;height:76px;background:#4666ae"></div></article>',
  );
  await button(page, "Tile").click();
  await button(page, "Inspect CSS").click();
  await expect(rule(page)).toHaveValue(/left: 31px;/);
  const before = await saved(page);
  const bounds = await layer(page, "Tile").boundingBox();

  if (!bounds) throw new Error("Missing tile");
  const x = bounds.x + 55;
  const y = bounds.y + 38;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 15, { steps: 4 });
  await expect(rule(page)).toHaveValue(/left: 71px;/);
  expect(await saved(page)).toBe(before);
  await page.screenshot({ path: info.outputPath("folio-move.png") });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(rule(page)).toHaveValue(/left: 31px;/);
  expect(await saved(page)).toBe(before);
  await page.keyboard.press("ArrowRight");
  await expect(rule(page)).toHaveValue(/left: 32px;/);
  await copy(page);
  await button(page, "Undo").click();
  await button(page, "Tile").click();
  await expect(rule(page)).toHaveValue(/left: 31px;/);
});

test("the canvas menu, preview and downloaded CSS agree without changing the document", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Emblem").click();
  const before = await saved(page);
  await layer(page, "Emblem").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Layer menu" });
  await pick(page, "Copy as", "Copy as CSS");
  await expect(menu).toBeHidden();
  await expect(page.locator("output.status")).toHaveText("Copied CSS");
  await button(page, "Inspect CSS").click();
  const css = await rule(page).inputValue();
  expect(await clipboard(page)).toBe(css);
  await field(page, "Export format").selectOption("css");
  const pending = page.waitForEvent("download");
  await button(page, "Download CSS").click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("Emblem.css");
  const path = info.outputPath("emblem.css");
  await download.saveAs(path);
  expect(await readFile(path, "utf8")).toBe(css);
  expect(await saved(page)).toBe(before);
  await button(page, "Verse").click({ modifiers: ["ControlOrMeta"] });
  await expect(button(page, "Inspect CSS")).toHaveCount(0);
  await expect(button(page, "Copy CSS")).toHaveCount(0);
});

test("inspect protected artwork and recover from clipboard denial without granting edit access", async ({
  page,
}, info) => {
  await open(page, folio.replace('layer-name="Emblem"', 'layer-name="Emblem" data-paper-locked'));
  await button(page, "Emblem").click();
  await expect(page.getByRole("heading", { name: "Protected layer" })).toBeVisible();
  await button(page, "Inspect CSS").click();
  await expect(rule(page)).toHaveValue(/\.layer-emblem/);
  await expect(rule(page)).toHaveJSProperty("readOnly", true);
  await expect(field(page, "Color")).toHaveCount(0);
  const before = await saved(page);
  await page.setViewportSize({ width: 900, height: 780 });
  await page.screenshot({ path: info.outputPath("folio-narrow.png") });
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }),
  );
  await button(page, "Copy CSS").click();
  await expect(page.locator("output.status")).toContainText(
    "Clipboard unavailable. Select the text in Inspect CSS",
  );
  await expect(rule(page)).toHaveValue(/background-color: #d56046;/);
  await rule(page).press("ControlOrMeta+a");
  await rule(page).press("ControlOrMeta+c");
  await page.evaluate(() => Reflect.deleteProperty(navigator, "clipboard"));
  const inspected = await rule(page).inputValue();
  await expect.poll(() => clipboard(page)).toBe(inspected);
  expect(await saved(page)).toBe(before);
});
