import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { readDesign } from "@draftroom/core";
import { addPage } from "./menu.ts";

const cove =
  '<article layer-name="Cove" style="display:flex;gap:18px;padding:30px;width:440px;height:236px;background:#f7eee1"><div layer-name="Sail" style="width:142px;height:172px;border-radius:0 132px 0 0;background:#22646f"></div><p layer-name="Flag" style="flex:1;color:#a74931;font-size:39px;font-weight:700">Mooring 09</p></article>';

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const layer = (page: Page, name: string) => page.locator('[data-name="' + name + '"]');

const token = (page: Page) => button(page, "Fill token");

async function pickFillToken(page: Page, name: string) {
  await token(page).click();
  await page.getByRole("menuitem", { name }).click();
}

async function saved(page: Page) {
  const text = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (text === null) throw new Error("Missing document");

  return Effect.runPromise(readDesign(text));
}

async function open(page: Page, html = cove) {
  await field(page, "Open file").setInputFiles({
    name: "cove.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
}

async function start(page: Page) {
  await page.goto("/");
  await button(page, "New document").click();
  await open(page);
  await button(page, "Sail").click();
  await token(page).click();
  await button(page, "Create color token").click();
  await expect(field(page, "Color token name")).toBeFocused();
  await field(page, "Color token name").fill("Deep teal");
  await button(page, "Save token").click();
  await expect(token(page)).toHaveAttribute("data-token-id", /^deep-teal-/);
  const id = await token(page).getAttribute("data-token-id");

  if (id === null) throw new Error("Missing bound color token id");

  return id;
}

test("Cove changes two pages from one token, with undo, reload and JSON reopen", async ({
  page,
}, info) => {
  const id = await start(page);
  await addPage(page);
  await open(page, cove.replace("Sail", "Fin"));
  await button(page, "Flag").click();
  await pickFillToken(page, "Deep teal");
  await expect(layer(page, "Flag")).toHaveCSS("color", "rgb(34, 100, 111)");
  await button(page, "Edit color token").click();
  await field(page, "Color token name").fill("Harbour");
  await field(page, "Token hex").fill("#ad3e30");
  await field(page, "Token hex").press("Enter");
  await button(page, "Save token").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("cove-edit.png") });
  // The canvas shows the color that waits in the form, and the file keeps the saved one.
  await expect(layer(page, "Flag")).toHaveCSS("color", "rgb(173, 62, 48)");
  expect((await saved(page)).colorTokens).toEqual([{ id, name: "Deep teal", value: "#22646f" }]);
  await button(page, "Save token").click();
  await expect(layer(page, "Flag")).toHaveCSS("color", "rgb(173, 62, 48)");
  await expect(layer(page, "Fin")).toHaveCSS("background-color", "rgb(34, 100, 111)");
  const after = await saved(page);
  expect(after.colorTokens).toEqual([{ id, name: "Harbour", value: "#ad3e30" }]);
  expect(after.pages[0].layers.find((item) => item.name === "Sail")).toMatchObject({
    fill: "#ad3e30",
    fillToken: id,
  });
  await button(page, "Undo").click();
  await expect(layer(page, "Flag")).toHaveCSS("color", "rgb(34, 100, 111)");
  expect((await saved(page)).colorTokens).toEqual([{ id, name: "Deep teal", value: "#22646f" }]);
  await button(page, "Redo").click();
  await page.reload();
  await expect(layer(page, "Flag")).toHaveCSS("color", "rgb(173, 62, 48)");
  const pending = page.waitForEvent("download");
  await button(page, "Download document").click();
  const path = await (await pending).path();
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(path);
  await expect(layer(page, "Flag")).toBeVisible();
  expect(await saved(page)).toEqual(after);
  await button(page, "Switch to Canvas").click();
  await expect(layer(page, "Sail")).toHaveCSS("background-color", "rgb(173, 62, 48)");
  await button(page, "Sail").click();
  await expect(token(page)).toHaveAttribute("data-token-id", id);
  await token(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("cove-bound.png") });
});

test("detaching, overriding and deleting preserve resolved paints and history", async ({
  page,
}) => {
  const id = await start(page);
  await button(page, "Flag").click();
  await pickFillToken(page, "Deep teal");
  await expect(token(page)).toHaveAttribute("data-token-id", id);
  await button(page, "Detach fill token").click();
  await expect(token(page)).not.toHaveAttribute("data-token-id");
  await expect(layer(page, "Flag")).toHaveCSS("color", "rgb(34, 100, 111)");
  await button(page, "Undo").click();
  await button(page, "Flag").click();
  await expect(token(page)).toHaveAttribute("data-token-id", id);
  await field(page, "Fill hex").fill("#bf513a");
  await field(page, "Fill hex").press("Enter");
  await expect(token(page)).not.toHaveAttribute("data-token-id");
  await expect(layer(page, "Flag")).toHaveCSS("color", "rgb(191, 81, 58)");
  await button(page, "Sail").click();
  await button(page, "Edit color token").click();
  await field(page, "Token hex").fill("#c38834");
  await field(page, "Token hex").press("Enter");
  await button(page, "Save token").click();
  await expect(layer(page, "Flag")).toHaveCSS("color", "rgb(191, 81, 58)");
  await button(page, "Edit color token").click();
  await button(page, "Delete color token").click();
  await expect(token(page)).not.toHaveAttribute("data-token-id");
  await expect(layer(page, "Sail")).toHaveCSS("background-color", "rgb(195, 136, 52)");
  expect((await saved(page)).pages[0].layers.every((item) => item.fillToken === undefined)).toBe(
    true,
  );
  await button(page, "Undo").click();
  await button(page, "Sail").click();
  await expect(token(page)).toHaveAttribute("data-token-id", id);
  await field(page, "Fill type").selectOption("linear");
  await page.reload();
  await button(page, "Sail").click();
  await expect(field(page, "Fill type")).toHaveValue("linear");
  expect(
    (await saved(page)).pages[0].layers.find((item) => item.name === "Sail")?.fillToken,
  ).toBeUndefined();
});

test("copied CSS uses the same custom property for text and paint with independent alpha", async ({
  page,
  browser,
}, info) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await start(page);

  const copy = async () => {
    await button(page, "Copy CSS").click();
    await expect(page.locator("output.status")).toHaveText("Copied CSS");

    return page.evaluate(() => navigator.clipboard.readText());
  };

  const sail = await copy();
  expect(sail).toContain("background-color: var(--color-" + id + ", #22646f)");
  await button(page, "Flag").click();
  await pickFillToken(page, "Deep teal");
  await field(page, "Fill opacity").fill("40");
  await field(page, "Fill opacity").press("Enter");
  await button(page, "Inspect CSS").click();
  const flag = await copy();
  expect(flag).toContain(
    "color: color-mix(in srgb, var(--color-" + id + ", #22646f) 40%, transparent)",
  );
  await expect(field(page, "Layer CSS")).toHaveValue(flag);
  await field(page, "Layer CSS").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("cove-css.png") });
  const offline = await browser.newPage({ offline: true });

  try {
    await offline.setContent('<div class="layer-sail"></div><p class="layer-flag">Flag</p>');
    await offline.addStyleTag({ content: sail + "\n" + flag });
    await expect(offline.locator("div")).toHaveCSS("background-color", "rgb(34, 100, 111)");
    await offline.addStyleTag({ content: ":root { --color-" + id + ": #ff0000; }" });
    await expect(offline.locator("div")).toHaveCSS("background-color", "rgb(255, 0, 0)");
    await expect(offline.locator("p")).toHaveCSS("color", "color(srgb 1 0 0 / 0.4)");
  } finally {
    await offline.close();
  }
});

test("duplicate names, cancelled edits and whitespace leave the saved file unchanged", async ({
  page,
}, info) => {
  await start(page);
  await page.setViewportSize({ width: 900, height: 780 });
  const before = await saved(page);
  await button(page, "Edit color token").click();
  await field(page, "Token hex").fill("#89ab23");
  await field(page, "Token hex").press("Enter");
  await expect(layer(page, "Sail")).toHaveCSS("background-color", "rgb(137, 171, 35)");
  await field(page, "Color token name").press("Escape");
  await expect(field(page, "Token color")).toHaveCount(0);
  await expect(layer(page, "Sail")).toHaveCSS("background-color", "rgb(34, 100, 111)");
  await expect(field(page, "Fill hex")).toHaveValue("#22646f");
  await button(page, "Flag").click();
  await token(page).click();
  await button(page, "Create color token").click();
  await field(page, "Color token name").fill("   ");
  await expect(button(page, "Save token")).toBeDisabled();
  await field(page, "Color token name").fill("  DEEP teal ");
  await button(page, "Save token").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("alert")).toBeInViewport({ ratio: 1 });
  await expect(field(page, "Color token name")).toBeFocused();
  await page.screenshot({ path: info.outputPath("cove-narrow.png") });
  await field(page, "Color token name").fill("Sand");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await button(page, "Cancel").click();
  await page.keyboard.press("Escape");
  expect(await saved(page)).toEqual(before);
  await button(page, "Undo").click();
  expect((await saved(page)).colorTokens ?? []).toHaveLength(0);
});

test("a local duplicate stays linked and a foreign paste keeps its color without dangling IDs", async ({
  page,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await start(page);
  await button(page, "Sail").click();
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.locator("output.status")).toHaveText("Copied layers");
  await page.keyboard.press("ControlOrMeta+d");
  await expect(layer(page, "Sail")).toHaveCount(2);
  const local = await saved(page);
  expect(local.pages[0].layers.filter((item) => item.fillToken === id)).toHaveLength(2);
  await field(page, "Open file").setInputFiles({
    name: "dangling.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...local, colorTokens: [] })),
  });
  await expect(page.locator("output.status")).toHaveText("Invalid Draftroom file");
  expect(await saved(page)).toEqual(local);
  await button(page, "New document").click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(layer(page, "Sail")).toHaveCSS("background-color", "rgb(34, 100, 111)");
  expect((await saved(page)).pages[0].layers[0]?.fillToken).toBeUndefined();
  await page.reload();
  await expect(layer(page, "Sail")).toHaveCSS("background-color", "rgb(34, 100, 111)");
});
