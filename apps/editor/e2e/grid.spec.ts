import { pathToFileURL } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";

const source =
  '<section layer-name="Harbor" style="box-sizing:border-box;display:grid;width:420px;height:220px;grid-template-columns:96px 1fr 2fr;grid-template-rows:80px 1fr;padding:12px;gap:8px 12px;background:#f4eee3"><div layer-name="Jetty" style="grid-column:span 2;background:#0d6573"></div><div layer-name="Beacon" style="grid-row:span 2;background:#ee966a"></div><div layer-name="Bay" style="background:#86b3bf"></div><div layer-name="Sail" style="background:#fffaf0"></div></section>';

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const grid = (page: Page) => page.locator('[data-name="Harbor"] > .contents');

function positions(parent: Locator) {
  return parent.evaluate((el) => {
    const box = el.getBoundingClientRect();

    return Array.from(el.children, (item) => {
      const rect = item.getBoundingClientRect();

      return [rect.x - box.x, rect.y - box.y, rect.width, rect.height];
    });
  });
}

async function change(page: Page, name: string, value: string) {
  const input = field(page, name);
  await input.fill(value);
  await input.press("Enter");
}

async function save(page: Page, action: string, ext: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();
  const path = test.info().outputPath("Harbor." + ext);
  await (await pending).saveAs(path);

  return path;
}

async function open(page: Page, html = source) {
  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "Harbor.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(grid(page)).toBeVisible();
}

test("Harbor matches native tracks and spans through resize, explicit placement, export and reopen", async ({
  page,
}, info) => {
  const native = await page.context().newPage();
  await native.setContent(source);
  const reference = native.locator("section");
  const expected = await positions(reference);
  expect(expected).toEqual([
    [12, 12, 200, 80],
    [224, 12, 184, 196],
    [12, 100, 96, 108],
    [120, 100, 92, 108],
  ]);
  await open(page);
  await expect(field(page, "Direction")).toHaveValue("grid");
  await expect(field(page, "Grid columns")).toHaveValue("96px 1fr 2fr");
  expect(await positions(grid(page))).toEqual(expected);
  await change(page, "Grid columns", "repeat(3, minmax(0, 1fr))");
  await change(page, "Grid rows", "2fr 1fr");
  await change(page, "Row gap", "10");
  await change(page, "Column gap", "18");
  await change(page, "width", "516");
  await field(page, "Grid rows").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("harbor-grid.png") });
  await native.setContent(
    source
      .replace("420px", "516px")
      .replace("96px 1fr 2fr", "repeat(3, minmax(0, 1fr))")
      .replace("80px 1fr", "2fr 1fr")
      .replace("8px 12px", "10px 18px"),
  );
  expect(await positions(grid(page))).toEqual(await positions(reference));
  await button(page, "Beacon").click();
  await expect(field(page, "Grid row")).toHaveValue("span 2");
  await change(page, "Grid column", "1");
  await change(page, "Grid row", "1 / -1");
  await native.locator('[layer-name="Beacon"]').evaluate((el) => {
    if (!(el instanceof HTMLElement)) throw new Error("Missing marker");
    el.style.gridColumn = "1";
    el.style.gridRow = "1 / -1";
  });
  const placed = await positions(reference);
  expect(await positions(grid(page))).toEqual(placed);
  await page.screenshot({ path: info.outputPath("harbor-cell.png") });
  await page.reload();
  expect(await positions(grid(page))).toEqual(placed);
  await button(page, "Harbor").click();
  const html = await save(page, "Export HTML", "html");
  await native.goto(pathToFileURL(html).href);
  expect(await positions(native.locator('[layer-name="Harbor"]'))).toEqual(placed);
  await native.close();
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(html);
  expect(await positions(grid(page))).toEqual(placed);
  await button(page, "Beacon").click();
  await expect(field(page, "Grid row")).toHaveValue("1 / -1");
});

test("edit a grid from the inspector, undo tracks, reject invalid values and freeze measured cells", async ({
  page,
}) => {
  await open(page, source.replace("display:grid", "display:flex"));
  await field(page, "Direction").selectOption("grid");
  await expect(grid(page)).toHaveCSS("display", "grid");
  await expect(field(page, "Grid columns")).toHaveValue("repeat(2, 1fr)");
  await change(page, "Grid columns", "110px 1fr");
  await change(page, "Grid columns", "1fr; color: red");
  await expect(page.getByRole("alert")).toContainText("Kept the previous value");
  await expect(field(page, "Grid columns")).toHaveValue("110px 1fr");
  await button(page, "Undo").click();
  await button(page, "Harbor").click();
  await expect(field(page, "Grid columns")).toHaveValue("repeat(2, 1fr)");
  await change(page, "Grid columns", "repeat(auto-fit, minmax(120px, 1fr))");
  await field(page, "Auto flow").selectOption("dense");
  await expect(grid(page)).toHaveCSS("grid-auto-flow", "dense");
  await field(page, "Direction").selectOption("column");
  await field(page, "Direction").selectOption("grid");
  await expect(field(page, "Grid columns")).toHaveValue("repeat(auto-fit, minmax(120px, 1fr))");
  await button(page, "Jetty").click();
  await change(page, "Grid column", "span 0");
  await expect(field(page, "Grid column")).toHaveValue("auto");
  await change(page, "Grid column", "span 2");
  await change(page, "Grid row", "2");
  await button(page, "Harbor").click();
  const before = await positions(grid(page));
  await button(page, "Remove grid").click();
  await expect(field(page, "Direction")).toHaveValue("free");
  expect(await positions(grid(page))).toEqual(before);
  await button(page, "Undo").click();
  await expect(grid(page)).toHaveCSS("display", "grid");
  expect(await positions(grid(page))).toEqual(before);
});

test("absolute overrides release grid cells, obey pins and keep authored spans when restored", async ({
  page,
}) => {
  await open(page);
  const original = await positions(grid(page));
  await button(page, "Jetty").click();
  await field(page, "Position").selectOption("absolute");
  const absolute = await positions(grid(page));
  // An absolute layer moves above its siblings, so it is the last one now.
  expect(absolute.at(-1)).toEqual(original[0]);
  expect(absolute[0]?.[0]).toBe(12);
  await expect(field(page, "Grid column")).toHaveCount(0);
  await field(page, "Horizontal pin").selectOption("end");
  await button(page, "Harbor").click();
  await change(page, "width", "520");
  expect((await positions(grid(page))).at(-1)).toEqual([112, 12, 200, 80]);
  await change(page, "width", "420");
  await button(page, "Jetty").click();
  await field(page, "Position").selectOption("flow");
  await expect(field(page, "Grid column")).toHaveValue("span 2");
  await page.keyboard.press("Escape");
  await button(page, "Jetty").click();
  await page.keyboard.press("BracketLeft");
  expect(await positions(grid(page))).toEqual(original);
});

test("one variable drives independent grid gaps across undo, saved files and CSS overrides", async ({
  page,
}) => {
  await open(page);
  const property = field(page, "Property");
  const variable = field(page, "Number variable");
  await property.selectOption("gap");
  await button(page, "Create number variable").click();
  await field(page, "Number variable name").fill("Harbor space");
  await button(page, "Save variable").click();
  const id = await variable.inputValue();
  await property.selectOption("lineGap");
  await variable.selectOption(id);
  await expect(grid(page)).toHaveCSS("row-gap", "12px");
  await button(page, "Edit number variable").click();
  await change(page, "Variable value", "24");
  await button(page, "Save variable").click();
  await expect(grid(page)).toHaveCSS("gap", "24px");
  expect((await positions(grid(page)))[2]?.[1]).toBe(116);
  await button(page, "Undo").click();
  await expect(grid(page)).toHaveCSS("gap", "12px");
  await button(page, "Redo").click();
  const doc = await save(page, "Download document", "json");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(doc);
  await button(page, "Harbor").click();
  await expect(grid(page)).toHaveCSS("gap", "24px");
  await property.selectOption("lineGap");
  await expect(variable).toHaveValue(id);
  await button(page, "Inspect CSS").click();
  const css = await field(page, "Layer CSS").inputValue();
  const ref = "var(--number-" + id + ", 24px)";
  expect(css).toContain("gap: " + ref + " " + ref);
  const output = await page.context().newPage();
  await output.setContent('<section class="layer-harbor"></section>');
  await output.addStyleTag({ content: css });
  await expect(output.locator("section")).toHaveCSS("gap", "24px");
  await output.addStyleTag({ content: ":root{--number-" + id + ": 32px}" });
  await expect(output.locator("section")).toHaveCSS("gap", "32px");
  await output.close();
});

test("implicit rows, placement longhands and auto-fit follow the browser at two frame widths", async ({
  page,
}, info) => {
  const html = source
    .replace("96px 1fr 2fr", "repeat(auto-fit, minmax(115px, 1fr))")
    .replace("grid-template-rows:80px 1fr", "grid-auto-rows:48px 62px")
    .replace("grid-column:span 2", "grid-column-start:2")
    .replace("grid-row:span 2", "grid-row-end:span 2");

  const native = await page.context().newPage();
  await native.setContent(html);
  await open(page, html);
  expect(await positions(grid(page))).toEqual(await positions(native.locator("section")));
  await change(page, "width", "284");
  await native.setContent(html.replace("420px", "284px"));
  expect(await positions(grid(page))).toEqual(await positions(native.locator("section")));
  await native.close();
  await page.getByText("Implicit tracks", { exact: true }).click();
  await expect(field(page, "Auto rows")).toHaveValue("48px 62px");
  await change(page, "Auto rows", "42px");
  await expect(grid(page)).toHaveCSS("grid-auto-rows", "42px");
  await page.setViewportSize({ width: 1100, height: 740 });
  await field(page, "Auto rows").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("harbor-implicit.png") });
  await button(page, "Jetty").click();
  await expect(field(page, "Grid column")).toHaveValue("2");
  await button(page, "Beacon").click();
  await expect(field(page, "Grid row")).toHaveValue("auto / span 2");
});

test("automatic tracks stretch by default and can be packed independently", async ({ page }) => {
  const html = source.replace("96px 1fr 2fr", "auto auto auto").replace("80px 1fr", "auto auto");
  const native = await page.context().newPage();
  await native.setContent(html);
  const reference = native.locator("section");
  await open(page, html);
  expect(await positions(grid(page))).toEqual(await positions(reference));
  await change(page, "Grid columns", "70px 80px 90px");
  await change(page, "Grid rows", "40px 64px");
  await field(page, "Pack columns").selectOption("space-between");
  await field(page, "Pack rows").selectOption("center");
  await native.setContent(
    html
      .replace("auto auto auto", "70px 80px 90px")
      .replace("auto auto", "40px 64px;place-content:center space-between"),
  );
  const packed = await positions(reference);
  expect(await positions(grid(page))).toEqual(packed);
  const file = await save(page, "Export HTML", "html");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(file);
  expect(await positions(grid(page))).toEqual(packed);
  await native.close();
});
