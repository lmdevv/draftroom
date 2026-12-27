import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { readDesign, type NumberProperty } from "@draftroom/core";
import { addPage } from "./menu.ts";

const slip =
  '<article layer-name="Slip" style="display:flex;width:420px;height:200px;gap:18px;padding:24px;background:#e2ebe4;border-radius:18px"><div layer-name="Stamp" style="width:100px;height:152px;background:#ee7347;border-radius:18px"></div><div layer-name="Pass" style="flex:1;height:152px;background:#273848;border-radius:18px"></div></article>';

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const binding = (page: Page) => field(page, "Number variable");

const frame = (page: Page) => page.locator('[data-name="Slip"]');

async function saved(page: Page) {
  const text = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (text === null) throw new Error("Missing saved design");

  return Effect.runPromise(readDesign(text));
}

async function importSlip(page: Page) {
  await field(page, "Open file").setInputFiles({
    name: "slip.html",
    mimeType: "text/html",
    buffer: Buffer.from(slip),
  });
  await expect(field(page, "Padding")).toHaveValue("24");
}

async function start(page: Page) {
  await page.goto("/");
  await button(page, "New document").click();
  await importSlip(page);
  await expect(field(page, "Property")).toHaveValue("gap");
  await button(page, "Create number variable").click();
  await field(page, "Number variable name").fill("Ticket inset");
  await button(page, "Save variable").click();
  await expect(binding(page)).toHaveValue(/^ticket-inset-/);

  return binding(page).inputValue();
}

async function bind(page: Page, property: NumberProperty, id: string) {
  await field(page, "Property").selectOption(property);
  await binding(page).selectOption(id);
  await expect(binding(page)).toHaveValue(id);
}

async function change(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

test("Slip reflows two pages and reopens linked properties after one undoable edit", async ({
  page,
}, info) => {
  const id = await start(page);
  await bind(page, "padding", id);
  await bind(page, "radius", id);
  await expect(frame(page).locator(":scope > .contents")).toHaveCSS("padding", "18px");
  await addPage(page);
  await importSlip(page);
  await button(page, "Stamp").click();
  await bind(page, "width", id);
  await bind(page, "height", id);
  const stamp = page.locator('[data-name="Stamp"]');
  await expect(stamp).toHaveCSS("width", "18px");
  const before = await saved(page);
  await button(page, "Edit number variable").click();
  await field(page, "Number variable name").fill("Ticket rhythm");
  await change(page, "Variable value", "0");
  await button(page, "Save variable").click();
  await expect(page.getByRole("alert")).toContainText("greater than zero");
  expect(await saved(page)).toEqual(before);
  await change(page, "Variable value", "32");
  await button(page, "Save variable").click();
  await expect(stamp).toHaveCSS("width", "32px");
  await expect(stamp).toHaveCSS("height", "32px");
  const after = await saved(page);
  expect(after.numberVariables).toEqual([{ id, name: "Ticket rhythm", value: 32 }]);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual(before);
  await button(page, "Redo").click();
  expect(await saved(page)).toEqual(after);
  await page.reload();
  await expect(stamp).toHaveCSS("width", "32px");
  const download = page.waitForEvent("download");
  await button(page, "Download document").click();
  const path = await (await download).path();
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(path);
  await expect(stamp).toBeVisible();
  expect(await saved(page)).toEqual(after);
  await button(page, "Switch to Canvas").click();
  await expect(frame(page).locator(":scope > .contents")).toHaveCSS("column-gap", "32px");
  await expect(frame(page).locator(":scope > .contents")).toHaveCSS("padding", "32px");
  await expect(frame(page)).toHaveCSS("border-radius", "32px");
  await expect(page.locator('[data-name="Pass"]')).toHaveJSProperty("offsetLeft", 164);
  await button(page, "Slip").click();
  await page.setViewportSize({ width: 900, height: 780 });
  await binding(page).evaluate((node) => node.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("slip-gap-narrow.png") });
  await expect(field(page, "Property")).toHaveValue("gap");
  await binding(page).selectOption({ label: "Detach" });
  await expect(field(page, "Property")).toHaveValue("gap");
  await expect(binding(page)).toHaveValue("");
  await field(page, "Property").selectOption("padding");
  await expect(binding(page)).toHaveValue(id);
});

test("local overrides detach just one link and deleting a variable preserves appearance", async ({
  page,
}, info) => {
  const id = await start(page);
  await bind(page, "padding", id);
  await bind(page, "radius", id);
  await change(page, "Padding", "26");
  await field(page, "Property").selectOption("padding");
  await expect(binding(page)).toHaveValue("");
  await field(page, "Property").selectOption("radius");
  await expect(binding(page)).toHaveValue(id);
  await button(page, "Edit number variable").click();
  await change(page, "Variable value", "12.5");
  await button(page, "Cancel").click();
  await expect(frame(page).locator(":scope > .contents")).toHaveCSS("gap", "18px");
  await button(page, "Edit number variable").click();
  await change(page, "Variable value", "12.5");
  await button(page, "Save variable").click();
  await expect(frame(page).locator(":scope > .contents")).toHaveCSS("padding", "26px");
  await expect(frame(page).locator(":scope > .contents")).toHaveCSS("gap", "12.5px");
  await expect(frame(page)).toHaveCSS("border-radius", "12.5px");
  await binding(page).selectOption({ label: "Detach" });
  await field(page, "Property").selectOption("gap");
  await button(page, "Edit number variable").click();
  await field(page, "Variable value").evaluate((node) => node.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("slip-gap-edit.png") });
  await button(page, "Delete number variable").click();
  await expect(binding(page)).toHaveCount(0);
  await expect(frame(page).locator(":scope > .contents")).toHaveCSS("gap", "12.5px");
  await expect(frame(page)).toHaveCSS("border-radius", "12.5px");
  await button(page, "Undo").click();
  await button(page, "Slip").click();
  await expect(binding(page)).toHaveValue(id);
});

test("copied CSS switches the correct wrapped gap axis with live number overrides", async ({
  page,
  browser,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await start(page);
  await bind(page, "padding", id);
  await bind(page, "radius", id);
  await field(page, "Wrap lines").check();
  await change(page, "Row gap", "9");
  await button(page, "Inspect CSS").click();
  await button(page, "Copy CSS").click();
  await expect(page.locator("output.status")).toHaveText("Copied CSS");
  const css = await page.evaluate(() => navigator.clipboard.readText());
  const variable = "--number-" + id;
  expect(css).toContain("gap: 9px var(" + variable + ", 18px)");
  const offline = await browser.newPage();

  try {
    await offline.context().setOffline(true);
    await offline.setContent('<div class="layer-slip"></div>');
    await offline.addStyleTag({ content: css });
    const node = offline.locator(".layer-slip");
    await expect(node).toHaveCSS("column-gap", "18px");
    await offline.addStyleTag({ content: ":root { " + variable + ": 30px; }" });
    await expect(node).toHaveCSS("row-gap", "9px");
    await expect(node).toHaveCSS("column-gap", "30px");
    await expect(node).toHaveCSS("padding", "30px");
    await expect(node).toHaveCSS("border-radius", "30px");
    await field(page, "Direction").selectOption("column");
    const gap = "var(" + variable + ", 18px)";
    expect(await field(page, "Layer CSS").inputValue()).toContain("gap: " + gap + " 9px");
    await bind(page, "lineGap", id);
    expect(await field(page, "Layer CSS").inputValue()).toContain("gap: " + gap + " " + gap);
  } finally {
    await offline.close();
  }
});

test("separate corners retain independent links in clockwise CSS order", async ({ page }) => {
  const id = await start(page);
  await button(page, "Independent corners").click();
  await bind(page, "bottomLeft", id);
  await bind(page, "topRight", id);
  await button(page, "Edit number variable").click();
  await change(page, "Variable value", "40");
  await button(page, "Save variable").click();
  await change(page, "Top right radius", "10");
  await expect(frame(page)).toHaveCSS("border-radius", "18px 10px 18px 40px");
  await button(page, "Inspect CSS").click();
  expect(await field(page, "Layer CSS").inputValue()).toContain(
    "border-radius: 18px 10px 18px var(--number-" + id + ", 40px)",
  );
  await button(page, "Independent corners").click();
  await expect(frame(page)).toHaveCSS("border-radius", "18px");
  await expect(field(page, "Layer CSS")).not.toHaveValue(/border-radius: .*var/);
  await button(page, "Undo").click();
  await expect(frame(page)).toHaveCSS("border-radius", "18px 10px 18px 40px");
});

test("a frame size variable moves pinned children and honors independently bound sizes", async ({
  page,
}) => {
  const id = await start(page);
  await button(page, "Stamp").click();
  await field(page, "Position").selectOption("absolute");
  await field(page, "Horizontal pin").selectOption("end");
  await field(page, "Vertical pin").selectOption("stretch");
  await bind(page, "height", id);
  const stamp = page.locator('[data-name="Stamp"]');
  await expect(stamp).toHaveCSS("left", "24px");
  await button(page, "Slip").click();
  await field(page, "Property").selectOption("width");
  await button(page, "Create number variable").click();
  await field(page, "Number variable name").fill("Page size");
  await button(page, "Save variable").click();
  const size = await binding(page).inputValue();
  await bind(page, "height", size);
  await expect(stamp).toHaveCSS("height", "18px");
  await button(page, "Edit number variable").click();
  await change(page, "Variable value", "500");
  await button(page, "Save variable").click();
  await expect(stamp).toHaveCSS("left", "104px");
  await expect(stamp).toHaveCSS("height", "18px");
  await button(page, "Undo").click();
  await expect(stamp).toHaveCSS("left", "24px");
});
