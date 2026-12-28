import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { readDesign } from "@draftroom/core";
import { chooseLayer, showTab } from "./menu.ts";

const beacon =
  '<section layer-name="Beacon" style="display:flex;flex-direction:column;gap:16px;padding:28px;width:376px;height:224px;border-radius:24px;background:#eee9db"><article layer-name="Signal" style="display:flex;width:320px;height:72px;background:#f47e42;border-radius:14px;padding:12px"><p layer-name="Heading" style="color:#143749;font-size:30px">Lake bulletin</p></article><p layer-name="Caption" style="color:#ce6635;font-size:16px">North shore · 06:30</p></section>';

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const board = (page: Page, name = "Beacon") => page.locator('[data-name="' + name + '"]');

const heading = '[data-name="Heading"] .copy';

const contents = ":scope > .contents";

const nightColor = "rgb(20, 55, 73)";

const baseColor = "rgb(238, 233, 219)";

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return Effect.runPromise(readDesign(raw));
}

async function change(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

async function createMode(page: Page, name: string) {
  await button(page, "Create theme mode").click();
  await field(page, "Theme mode name").fill(name);
  await button(page, "Save mode").click();
  await expect(field(page, "Frame mode")).toHaveValue(new RegExp("^" + name.toLowerCase() + "-"));

  return field(page, "Frame mode").inputValue();
}

async function start(page: Page) {
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "beacon.html",
    mimeType: "text/html",
    buffer: Buffer.from(beacon),
  });
  await button(page, "Fill token").click();
  await button(page, "Create color token").click();
  await field(page, "Color token name").fill("Water");
  await button(page, "Save token").click();
  await button(page, "Create number variable").click();
  await field(page, "Number variable name").fill("Rhythm");
  await button(page, "Save variable").click();
  await chooseLayer(page, button(page, "Heading"), "Theme");
  await button(page, "Create typography token").click();
  await field(page, "Typography token name").fill("Title");
  await button(page, "Save token").click();
  await chooseLayer(page, button(page, "Beacon"), "Theme");
  const day = await createMode(page, "Day");
  const night = await createMode(page, "Night");
  await button(page, "Edit color token").click();
  await field(page, "Token hex").fill("#143749");
  await field(page, "Token hex").press("Enter");
  await button(page, "Save token").click();
  await expect(board(page)).toHaveCSS("background-color", nightColor);
  await button(page, "Edit number variable").click();
  await change(page, "Variable value", "32");
  await button(page, "Save variable").click();
  await expect(board(page).locator(contents)).toHaveCSS("gap", "32px");
  await chooseLayer(page, button(page, "Heading"), "Theme");
  await button(page, "Edit typography token").click();
  await change(page, "Token font size", "24");
  await field(page, "Text overflow").selectOption("clamp");
  await button(page, "Save token").click();
  await expect(board(page).locator(heading)).toHaveCSS("font-size", "24px");
  await chooseLayer(page, button(page, "Beacon"), "Theme");

  return { day, night };
}

test("Beacon siblings share tokens but switch nested artwork independently through undo and reopen", async ({
  page,
}, info) => {
  const { day, night } = await start(page);
  await change(page, "x", "-394");
  await button(page, "Duplicate").click();
  await change(page, "Layer name", "Morning");
  await change(page, "x", "18");
  await change(page, "y", "-112");
  const morning = board(page, "Morning");
  const before = await saved(page);
  await field(page, "Frame mode").selectOption(day);
  await expect(morning).toHaveCSS("background-color", baseColor);
  await expect(morning.locator(contents)).toHaveCSS("gap", "16px");
  await expect(morning.locator(heading)).toHaveCSS("font-size", "30px");
  await expect(board(page)).toHaveCSS("background-color", nightColor);
  await expect(board(page).locator(heading)).toHaveCSS("font-size", "24px");
  await expect(board(page).locator(contents)).toHaveCSS("gap", "32px");
  const after = await saved(page);
  expect(
    after.pages[0].layers
      .filter((item) => item.fillToken !== undefined)
      .map((item) => item.fillToken),
  ).toEqual([after.colorTokens?.[0]?.id, after.colorTokens?.[0]?.id]);
  await field(page, "Frame mode").evaluate((node) => node.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("beacon-mode-siblings.png") });
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(before);
  await expect(morning).toHaveCSS("background-color", nightColor);
  await button(page, "Redo").click();
  expect(await saved(page)).toEqual(after);
  await page.reload();
  await expect(morning).toHaveCSS("background-color", baseColor);
  const download = page.waitForEvent("download");
  await button(page, "Download document").click();
  const path = await (await download).path();
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(path);
  await expect(board(page)).toHaveCSS("background-color", nightColor);
  await expect(morning.locator(heading)).toHaveCSS("font-size", "30px");
  expect(await saved(page)).toEqual(after);
  await chooseLayer(page, button(page, "Morning"), "Theme");
  await field(page, "Document mode").selectOption(night);
  await expect(morning).toHaveCSS("background-color", baseColor);
  await field(page, "Frame mode").selectOption("inherit");
  await expect(morning).toHaveCSS("background-color", nightColor);
});

test("explicit Base boundaries, rename, override reset and confirmed deletion preserve token links", async ({
  page,
}, info) => {
  const { night } = await start(page);
  await chooseLayer(page, button(page, "Signal"), "Theme");
  await field(page, "Frame mode").selectOption("base");
  await expect(board(page).locator(heading)).toHaveCSS("font-size", "30px");
  await field(page, "Frame mode").selectOption("inherit");
  await expect(board(page).locator(heading)).toHaveCSS("font-size", "24px");
  await chooseLayer(page, button(page, "Beacon"), "Theme");
  await button(page, "Edit color token").click();
  await button(page, "Reset to Base").click();
  await expect(board(page)).toHaveCSS("background-color", baseColor);
  await expect(board(page).locator(contents)).toHaveCSS("gap", "32px");
  await button(page, "Undo").click();
  await chooseLayer(page, button(page, "Beacon"), "Theme");
  await button(page, "Rename theme mode").click();
  await field(page, "Theme mode name").fill(" day ");
  await button(page, "Save mode").click();
  await expect(page.getByRole("alert")).toContainText("already exists");
  await field(page, "Theme mode name").fill("Midnight");
  await button(page, "Save mode").click();
  await expect(field(page, "Frame mode")).toHaveValue(night);
  await page.setViewportSize({ width: 900, height: 780 });
  await field(page, "Frame mode").evaluate((node) => node.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("beacon-mode-narrow.png") });
  const before = await saved(page);
  await button(page, "Rename theme mode").click();
  await button(page, "Delete theme mode").click();
  expect(await saved(page)).toEqual(before);
  await button(page, "Confirm deletion").click();
  await expect(board(page)).toHaveCSS("background-color", baseColor);
  await expect(board(page).locator(contents)).toHaveCSS("gap", "16px");
  await expect(board(page).locator(heading)).toHaveCSS("font-size", "30px");
  const after = await saved(page);
  expect(after.colorTokens?.[0]?.overrides).toBeUndefined();
  expect(after.pages[0].layers[0]?.fillToken).toEqual(before.colorTokens?.[0]?.id);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(before);
});

test("downloaded CSS resets typography, spacing and color across nested theme scopes offline", async ({
  page,
  browser,
}) => {
  const { night, day } = await start(page);
  await field(page, "Document mode").selectOption(night);
  const download = page.waitForEvent("download");
  await button(page, "Download theme CSS").click();
  const themes = await (await download).path();
  await button(page, "Inspect CSS").click();
  const panel = await field(page, "Layer CSS").inputValue();
  await chooseLayer(page, button(page, "Heading"), "Theme");
  const title = await field(page, "Layer CSS").inputValue();
  const offline = await browser.newPage();

  try {
    await offline.context().setOffline(true);

    const sample =
      '<article class="layer-beacon"><p class="layer-heading">Lake bulletin</p></article>';

    await offline.setContent(
      "<main>" + sample + '<section data-theme="base">' + sample + "</section></main>",
    );
    await offline.addStyleTag({ path: themes });
    await offline.addStyleTag({ content: [panel, title].join("\n") });
    const outer = offline.locator("main > article");
    const inner = offline.locator("section > article");
    await expect(outer).toHaveCSS("background-color", nightColor);
    await expect(outer).toHaveCSS("gap", "32px");
    await expect(outer.locator("p")).toHaveCSS("-webkit-line-clamp", "2");
    await expect(inner.locator("p")).toHaveCSS("font-size", "30px");
    await expect(inner.locator("p")).toHaveCSS("-webkit-line-clamp", "none");
    await expect(inner).toHaveCSS("background-color", baseColor);
    await offline.locator("main").evaluate((node, id) => node.setAttribute("data-theme", id), day);
    await offline
      .locator("section")
      .evaluate((node, id) => node.setAttribute("data-theme", id), night);
    await expect(outer).toHaveCSS("gap", "16px");
    await expect(inner).toHaveCSS("background-color", nightColor);
    await expect(inner.locator("p")).toHaveCSS("font-size", "24px");
  } finally {
    await offline.close();
  }
});

test("an unselected canvas can define the document default and create new tokens inside it", async ({
  page,
}) => {
  await page.goto("/");
  await showTab(page, "Theme");
  await button(page, "New document").click();
  await button(page, "Create theme mode").click();
  await field(page, "Theme mode name").fill("Base");
  await button(page, "Save mode").click();
  await expect(page.getByRole("alert")).toContainText("other than Base");
  await field(page, "Theme mode name").press("Escape");
  await expect(field(page, "Theme mode name")).toHaveCount(0);
  await button(page, "Create theme mode").click();
  await change(page, "Theme mode name", "Harbor");
  await expect(field(page, "Document mode")).toHaveValue(/^harbor-/);
  const mode = await field(page, "Document mode").inputValue();
  await field(page, "Open file").setInputFiles({
    name: "beacon.html",
    mimeType: "text/html",
    buffer: Buffer.from(beacon),
  });
  await expect(field(page, "Frame mode")).toHaveValue("inherit");
  await button(page, "Fill token").click();
  await button(page, "Create color token").click();
  await change(page, "Color token name", "Ice");
  await button(page, "Edit color token").click();
  await field(page, "Token hex").fill("#143749");
  await field(page, "Token hex").press("Enter");
  await button(page, "Save token").click();
  await expect(board(page)).toHaveCSS("background-color", nightColor);
  await field(page, "Document mode").selectOption("base");
  await expect(board(page)).toHaveCSS("background-color", baseColor);
  await field(page, "Document mode").selectOption(mode);
  await expect(board(page)).toHaveCSS("background-color", nightColor);
  await button(page, "Delete").click();
  await expect(field(page, "Document mode")).toHaveValue(mode);
});
