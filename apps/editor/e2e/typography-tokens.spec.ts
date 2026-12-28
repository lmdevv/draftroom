import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { readDesign } from "@draftroom/core";
import { addPage } from "./menu.ts";

const quay =
  '<article layer-name="Quay" style="display:flex;flex-direction:column;gap:18px;padding:32px;width:440px;height:260px;background:#172e3d"><p layer-name="Masthead" style="font-family:serif;font-weight:700;font-size:46px;line-height:1.1;letter-spacing:-1px;color:#ffd898">Tide tables</p><p layer-name="Subhead" style="font-size:18px;color:#d9eff3">Low water at noon</p></article>';

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const label = (page: Page, name: string) => page.locator('[data-name="' + name + '"] .copy');

const binding = (page: Page) => field(page, "Type token");

const saved = async (page: Page) => {
  const text = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (text === null) throw new Error("Missing saved design");

  return Effect.runPromise(readDesign(text));
};

async function importQuay(page: Page) {
  await field(page, "Open file").setInputFiles({
    name: "quay.html",
    mimeType: "text/html",
    buffer: Buffer.from(quay),
  });
  await expect(button(page, "Masthead")).toBeVisible();
}

async function start(page: Page) {
  await page.goto("/");
  await button(page, "New document").click();
  await importQuay(page);
  await button(page, "Masthead").click();
  await button(page, "Create typography token").click();
  await field(page, "Typography token name").fill("Harbour title");
  await button(page, "Save token").click();
  await expect(binding(page)).toHaveValue(/^harbour-title-/);

  return binding(page).inputValue();
}

async function setMetric(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

async function pickFont(page: Page, query: string, familyValue: string) {
  await button(page, "Font family").click();
  await page.getByRole("combobox", { name: "Search fonts" }).fill(query);
  await page
    .locator('[role="menuitemradio"][data-family="' + familyValue + '"]')
    .first()
    .click();
}

test("the font menu applies a typography token in one undo step", async ({ page }) => {
  const id = await start(page);
  await button(page, "Subhead").click();
  await expect(binding(page)).toHaveValue("");
  await button(page, "Font family").click();
  await page.getByRole("combobox", { name: "Search fonts" }).fill("Harbour");
  await page.locator('[data-token="' + id + '"]').click();
  await expect(binding(page)).toHaveValue(id);
  await expect(label(page, "Subhead")).toHaveCSS("font-family", "serif");
  await expect(label(page, "Subhead")).toHaveCSS("font-weight", "700");
  await button(page, "Undo").click();
  await expect(label(page, "Subhead")).not.toHaveCSS("font-family", "serif");
});

test("Quay edits a shared style across pages in one undo step and reopens the file", async ({
  page,
}, info) => {
  const id = await start(page);
  await addPage(page);
  await importQuay(page);
  await button(page, "Subhead").click();
  await binding(page).selectOption(id);
  const subhead = label(page, "Subhead");
  await expect(subhead).toHaveCSS("font-family", "serif");
  await expect(subhead).toHaveCSS("font-size", "46px");
  await expect(subhead).toHaveCSS("color", "rgb(217, 239, 243)");
  await expect(subhead).toHaveText("Low water at noon");
  const before = await saved(page);
  await button(page, "Edit typography token").click();
  await field(page, "Typography token name").fill("Tide report");
  await pickFont(page, "Monospace", "monospace");
  await field(page, "Font weight").selectOption("500");
  await setMetric(page, "Token font size", "27");
  await setMetric(page, "Line height", "36px");
  await setMetric(page, "Letter spacing", "2px");
  await button(page, "Italic").click();
  await field(page, "Text align").selectOption("right");
  await field(page, "Text decoration").selectOption("underline");
  expect(await saved(page)).toEqual(before);
  await field(page, "Line height").evaluate((node) => node.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("quay-type-edit.png") });
  await button(page, "Save token").click();
  await expect(subhead).toHaveCSS("font-size", "27px");
  await expect(subhead).toHaveCSS("font-weight", "500");
  await expect(subhead).toHaveCSS("letter-spacing", "2px");
  await expect(subhead).toHaveCSS("font-style", "italic");
  await expect(subhead).toHaveCSS("text-align", "right");
  await expect(subhead).toHaveCSS("line-height", "36px");
  await expect(binding(page)).toHaveValue(id);
  const after = await saved(page);
  expect(after.typographyTokens?.[0]).toMatchObject({ name: "Tide report", id });
  expect(after.pages[0].layers.find((item) => item.name === "Masthead")).toMatchObject({
    fontSize: 27,
    typographyToken: id,
    text: "Tide tables",
  });
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(before);
  await button(page, "Redo").click();
  expect(await saved(page)).toEqual(after);
  await page.reload();
  await expect(subhead).toHaveCSS("font-family", "monospace");
  const download = page.waitForEvent("download");
  await button(page, "Download document").click();
  const path = await (await download).path();
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(path);
  await expect(subhead).toBeVisible();
  expect(await saved(page)).toEqual(after);
  await button(page, "Switch to Canvas").click();
  const original = label(page, "Masthead");
  await expect(original).toHaveCSS("font-size", "27px");
  await expect(original).toHaveCSS("color", "rgb(255, 216, 152)");
  await expect(original).toHaveCSS("font-style", "italic");
  await expect(original).toHaveText("Tide tables");
  await expect(label(page, "Subhead")).toHaveCSS("font-size", "18px");
});

test("word edits preserve both tokens, local changes detach just the overridden style", async ({
  page,
}, info) => {
  const id = await start(page);
  await button(page, "Fill token").click();
  await button(page, "Create color token").click();
  await field(page, "Color token name").fill("Sand");
  await button(page, "Save token").click();
  const color = button(page, "Fill token");
  const paint = await color.getAttribute("data-token-id");
  expect(paint).toMatch(/^sand-/);
  await field(page, "Text content").fill("Falling tide");
  await field(page, "Text content").blur();
  await expect(binding(page)).toHaveValue(id);
  await expect(label(page, "Masthead")).toHaveText("Falling tide");
  await setMetric(page, "fontSize", "41");
  await expect(binding(page)).toHaveValue("");
  await expect(color).toHaveAttribute("data-token-id", paint ?? "");
  await button(page, "Undo").click();
  await button(page, "Masthead").click();
  await expect(binding(page)).toHaveValue(id);
  await field(page, "Fill hex").fill("#e5ab44");
  await field(page, "Fill hex").press("Enter");
  await expect(binding(page)).toHaveValue(id);
  await expect(color).not.toHaveAttribute("data-token-id");
  await page.setViewportSize({ width: 900, height: 780 });
  await binding(page).evaluate((node) => node.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("quay-type-narrow.png") });

  const fits = await binding(page).evaluate((node) => {
    if (!(node instanceof HTMLSelectElement)) throw new Error("Missing token selector");
    const measure = document.createElement("canvas").getContext("2d");

    if (!measure) throw new Error("Missing text measurement");
    measure.font = getComputedStyle(node).font;
    const title = node.selectedOptions[0]?.text;

    return title === "Harbour title" && measure.measureText(title).width < node.clientWidth;
  });

  expect(fits).toBe(true);
  await binding(page).selectOption({ label: "Detach" });
  await expect(label(page, "Masthead")).toHaveCSS("font-size", "46px");
  await expect(binding(page)).toHaveValue("");
  await binding(page).selectOption(id);
  await button(page, "Edit typography token").click();
  await pickFont(page, "Sans-serif", "sans-serif");
  await button(page, "Cancel").click();
  await expect(label(page, "Masthead")).toHaveCSS("font-family", "serif");
  await button(page, "Edit typography token").click();
  await button(page, "Delete typography token").click();
  await expect(binding(page)).toHaveCount(0);
  await expect(label(page, "Masthead")).toHaveCSS("font-size", "46px");
  await button(page, "Undo").click();
  await button(page, "Masthead").click();
  await expect(binding(page)).toHaveValue(id);
});

test("copied type variables use portable fallbacks and support CSS overrides", async ({
  page,
  browser,
}, info) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await start(page);
  await button(page, "Inspect CSS").click();
  await button(page, "Copy CSS").click();
  await expect(page.locator("output.status")).toHaveText("Copied CSS");
  const css = await page.evaluate(() => navigator.clipboard.readText());
  const prefix = "--type-" + id + "-";
  expect(css).toContain("var(" + prefix + "font-size, 46px)");
  expect(css).toContain("var(" + prefix + "font-weight, 700)");
  expect(css).toContain("var(" + prefix + "letter-spacing, -1px)");
  await expect(field(page, "Layer CSS")).toHaveValue(css);
  await field(page, "Layer CSS").evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await page.screenshot({ path: info.outputPath("quay-type-css.png") });
  const offline = await browser.newPage({ offline: true });

  try {
    await offline.setContent('<p class="layer-masthead">Tide tables</p>');
    await offline.addStyleTag({ content: css });
    const copy = offline.locator("p");
    await expect(copy).toHaveCSS("font-size", "46px");
    await expect(copy).toHaveCSS("font-family", "serif");
    await expect(copy).toHaveCSS("font-weight", "700");
    await expect(copy).toHaveCSS("letter-spacing", "-1px");
    await offline.addStyleTag({
      content:
        ":root{" +
        prefix +
        "font-size:29px;" +
        prefix +
        "font-weight:400;" +
        prefix +
        "font-family:monospace;}",
    });
    await expect(copy).toHaveCSS("font-size", "29px");
    await expect(copy).toHaveCSS("font-family", "monospace");
    await expect(copy).toHaveCSS("font-weight", "400");
  } finally {
    await offline.close();
  }
});
