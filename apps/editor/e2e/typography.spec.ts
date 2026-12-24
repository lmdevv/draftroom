import { expect, test, type Locator, type Page } from "@playwright/test";
import { LayerId, newLayer, typographyOf, type Sheet, type Layer } from "@draftroom/core";

const hug = { mode: "hug", min: null, max: null } as const;

const placard = {
  ...newLayer(LayerId.make("placard"), "Frame", { x: 0, y: 0, width: 380, height: 180 }),
  name: "Placard",
  fill: "#fff9eb",
  widthSizing: hug,
  heightSizing: hug,
  layout: { direction: "column", gap: 8, padding: 30, align: "start", justify: "start" } as const,
};

const line = {
  ...newLayer(LayerId.make("line"), "Text", { x: 0, y: 0, width: 200, height: 60 }, placard.id),
  name: "Title",
  text: "Old mill",
  bold: false,
  fontSize: 24,
  fill: "#173f37",
  heightSizing: hug,
  widthSizing: hug,
};

const style = { ...typographyOf(line), lineHeight: "30px", letterSpacing: "0" };

const title = { ...line, typography: style };

const paragraph = "Linen and cotton from the old mill on the river. Open every Saturday until six.";

async function open(page: Page, first: Layer = title, others: readonly Layer[] = []) {
  const sheet: Sheet = { version: 1, name: "Mill study", layers: [placard, first, ...others] };
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "mill.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await page.getByRole("button", { name: "Title", exact: true }).click();
  await page.evaluate(async () => document.fonts.ready.then(() => true));

  return page.locator('[data-id="line"]');
}

async function dimensions(node: Locator) {
  const bounds = await node.boundingBox();

  if (bounds === null) throw new Error("Expected visible typography");

  return bounds;
}

async function change(page: Page, label: string, value: string) {
  const field = page.getByLabel(label, { exact: true });
  await field.fill(value);
  await field.press("Enter");
}

test("hug preserves explicit newlines and wraps to a fixed width without losing trailing lines", async ({
  page,
}) => {
  const item = await open(page);
  const initial = await dimensions(item);
  expect(initial.height).toBe(30);
  await page.keyboard.press("Enter");
  const input = page.getByLabel("Edit on canvas");
  await input.fill("Open on Saturdays\nOld mill\n");
  expect((await dimensions(item)).height).toBe(90);
  await input.press("Escape");
  const edited = await dimensions(item);
  expect(edited.height).toBe(90);
  expect(edited.width).toBeGreaterThan(initial.width);
  await page.getByLabel("Width sizing").selectOption("fixed");
  await change(page, "width", "110");
  const wrapped = await dimensions(item);
  expect(wrapped.width).toBe(110);
  expect(wrapped.height).toBeGreaterThan(90);
  await page.reload();
  await expect(item).toHaveCSS("height", String(wrapped.height) + "px");
  await item.dblclick();
  await input.fill("Mill");
  await input.press("Escape");
  expect((await dimensions(item)).height).toBe(30);
  await page.keyboard.press("Control+z");
  expect((await dimensions(item)).height).toBe(wrapped.height);
});

test("fixed boxes clip, ellipsize and clamp without deleting hidden text", async ({
  page,
}, info) => {
  const fixed = { mode: "fixed", min: null, max: null } as const;

  const item = await open(page, {
    ...title,
    text: paragraph,
    widthSizing: fixed,
    heightSizing: fixed,
    typography: { ...style, overflow: "clip" },
  });

  const copy = item.locator(".copy");
  await expect(copy).toHaveCSS("overflow", "hidden");
  expect((await dimensions(copy)).height).toBe(60);
  await page.getByLabel("Text overflow").selectOption("ellipsis");
  await expect(copy).toHaveCSS("text-overflow", "ellipsis");
  expect(await copy.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("ellipsis.png") });
  await page.getByLabel("Text overflow").selectOption("clamp");
  await change(page, "Max lines", "1");
  await expect(copy).toHaveCSS("-webkit-line-clamp", "1");
  expect((await dimensions(copy)).height).toBe(30);
  await change(page, "Max lines", "2");
  expect((await dimensions(copy)).height).toBe(60);
  await page.screenshot({ path: info.outputPath("clamp.png") });
  await page.reload();
  await expect(copy).toHaveCSS("-webkit-line-clamp", "2");
  await item.dblclick();
  const input = page.getByLabel("Edit on canvas");
  await expect(input).toHaveValue(paragraph);
  await input.fill("Market");
  await input.press("Escape");
  await expect(copy).toHaveText("Market");
  await page.keyboard.press("Control+z");
  await expect(copy).toHaveText(paragraph);
});

test("typography shortcuts edit selected text together and leave inline input alone", async ({
  page,
}) => {
  const second = { ...title, name: "Date", text: "12 August", id: LayerId.make("date") };
  const first = await open(page, title, [second]);
  const label = first.locator(".copy");
  const date = page.locator('[data-id="date"] .copy');
  await page.getByRole("button", { name: "Date", exact: true }).click({ modifiers: ["Shift"] });
  await page.keyboard.press("Control+b");
  await expect(label).toHaveCSS("font-weight", "800");
  await expect(date).toHaveCSS("font-weight", "800");
  await page.keyboard.press("Control+z");
  await expect(label).toHaveCSS("font-weight", "400");
  await expect(date).toHaveCSS("font-weight", "400");
  await first.click();
  await page.keyboard.press("Control+i");
  await page.keyboard.press("Control+Shift+Period");
  await page.keyboard.press("Alt+Shift+Period");
  await page.keyboard.press("Alt+Comma");
  await page.keyboard.press("Control+Alt+Period");
  await page.keyboard.press("Control+Alt+t");
  await expect(label).toHaveCSS("font-style", "italic");
  await expect(label).toHaveCSS("font-size", "25px");
  await expect(label).toHaveCSS("line-height", "31px");
  await expect(label).toHaveCSS("letter-spacing", "-1px");
  await expect(label).toHaveCSS("font-weight", "500");
  await expect(label).toHaveCSS("text-align", "center");
  await expect(date).toHaveCSS("font-style", "normal");
  await page.keyboard.press("Enter");
  const input = page.getByLabel("Edit on canvas");
  await input.press("Control+b");
  await expect(input).toHaveCSS("font-weight", "500");
  await expect(input).toHaveCSS("font-style", "italic");
  await input.press("Escape");
  await expect(label).toHaveCSS("font-weight", "500");
});

test("underline shortcut edits only selected text and restores each decoration on undo", async ({
  page,
}, info) => {
  const price = {
    ...title,
    id: LayerId.make("price"),
    name: "Price",
    text: "$24",
    typography: { ...style, decoration: "line-through" as const },
  };

  const rule = {
    ...newLayer(
      LayerId.make("rule"),
      "Rectangle",
      { x: 0, y: 0, width: 90, height: 4 },
      placard.id,
    ),
    name: "Rule",
  };

  const first = await open(page, title, [price, rule]);
  const label = first.locator(".copy");
  const amount = page.locator('[data-id="price"] .copy');
  const bar = page.locator('[data-id="rule"]');
  await page.getByRole("button", { name: "Price", exact: true }).click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Rule", exact: true }).click({ modifiers: ["Shift"] });
  await page.evaluate(() =>
    window.addEventListener("keydown", (event) => {
      if (event.code === "KeyU") document.body.dataset.handled = String(event.defaultPrevented);
    }),
  );
  await page.keyboard.press("Control+u");
  await expect(page.locator("body")).toHaveAttribute("data-handled", "true");
  await expect(label).toHaveCSS("text-decoration-line", "underline");
  await expect(amount).toHaveCSS("text-decoration-line", "underline");
  await expect(bar).toHaveCSS("text-decoration-line", "none");
  await page.screenshot({ path: info.outputPath("underlined.png") });
  await page.keyboard.press("Control+z");
  await expect(label).toHaveCSS("text-decoration-line", "none");
  await expect(amount).toHaveCSS("text-decoration-line", "line-through");
  await page.keyboard.press("Control+Shift+z");
  await expect(amount).toHaveCSS("text-decoration-line", "underline");
  await first.click();
  await page.keyboard.press("Meta+u");
  await expect(label).toHaveCSS("text-decoration-line", "none");
  await expect(amount).toHaveCSS("text-decoration-line", "underline");
  await page.keyboard.press("Enter");
  const input = page.getByLabel("Edit on canvas");
  await input.press("Control+u");
  await expect(page.locator("body")).toHaveAttribute("data-handled", "false");
  await input.press("Shift+Escape");
  await expect(page.getByLabel("Text decoration")).toHaveValue("none");
});

test("typography controls change the stack, validate metrics and persist through reload", async ({
  page,
}, info) => {
  const item = await open(page);
  const copy = item.locator(".copy");
  const frame = page.locator('[data-id="placard"]');
  const before = await dimensions(frame);
  await change(page, "fontSize", "32");
  await page.getByLabel("Font family").selectOption("monospace");
  await page.getByLabel("Font weight").selectOption("700");
  await change(page, "Line height", "1.5");
  await expect(copy).toHaveCSS("line-height", "48px");
  await change(page, "Line height", "125%");
  await change(page, "Line height", "-2px");
  await expect(page.getByLabel("Line height")).toHaveValue("125%");
  await change(page, "Letter spacing", "1.5px");
  await expect(copy).toHaveCSS("letter-spacing", "1.5px");
  await change(page, "Letter spacing", "5%");
  await change(page, "Letter spacing", "oops");
  await expect(page.getByLabel("Letter spacing")).toHaveValue("5%");
  await page.getByLabel("Text align").selectOption("right");
  await page.getByLabel("Text transform").selectOption("uppercase");
  await page.getByLabel("Text decoration").selectOption("underline");
  const after = await dimensions(frame);
  expect(after.width).toBeGreaterThan(before.width);
  expect(after.height - before.height).toBe(10);
  await page.screenshot({ path: info.outputPath("type.png") });
  await page.reload();
  await expect(copy).toHaveCSS("font-family", "monospace");
  await expect(copy).toHaveCSS("font-weight", "700");
  await expect(copy).toHaveCSS("text-align", "right");
  await expect(copy).toHaveCSS("text-decoration-line", "underline");
  await expect(copy).toHaveCSS("text-transform", "uppercase");
  await expect(copy).toHaveCSS("line-height", "40px");
  await expect(copy).toHaveCSS("letter-spacing", "1.6px");
  await expect(copy).toHaveText(title.text);
  await item.dblclick();
  const input = page.getByLabel("Edit on canvas");
  await expect(input).toHaveCSS("text-transform", "uppercase");
  await expect(input).toHaveCSS("letter-spacing", "1.6px");
  await expect(input).toHaveCSS("line-height", "40px");
  await expect(input).toHaveValue(title.text);
});

test("imported custom weight stays exact through italic edits and Bold undo", async ({ page }) => {
  const item = await open(page, { ...title, typography: { ...style, weight: 475 } });
  const copy = item.locator(".copy");
  const weight = page.getByLabel("Font weight");
  await expect(weight).toHaveValue("475");
  await page.getByRole("button", { name: "Italic", exact: true }).click();
  await expect(copy).toHaveCSS("font-style", "italic");
  await expect(copy).toHaveCSS("font-weight", "475");
  await page.getByRole("button", { name: "Bold", exact: true }).click();
  await expect(weight).toHaveValue("800");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(copy).toHaveCSS("font-weight", "475");
  await expect(copy).toHaveCSS("font-style", "italic");
});
