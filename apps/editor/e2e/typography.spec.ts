import { pathToFileURL } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { LayerId, newLayer, typographyOf, type Sheet, type Layer } from "@draftroom/core";
import { comparePixels } from "./compare-pixels.ts";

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

async function pickFont(page: Page, query: string, familyValue?: string) {
  await page.getByRole("button", { name: "Font family", exact: true }).click();
  const search = page.getByRole("combobox", { name: "Search fonts" });
  await search.fill(query);

  const option =
    familyValue !== undefined
      ? page.locator('[role="menuitemradio"][data-family="' + familyValue + '"]').first()
      : page.getByRole("menuitemradio").filter({ hasText: query }).first();

  await option.click();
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
  await page
    .getByRole("button", { name: "Date", exact: true })
    .click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Control+b");
  await expect(label).toHaveCSS("font-weight", "700");
  await expect(date).toHaveCSS("font-weight", "700");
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
  await page
    .getByRole("button", { name: "Price", exact: true })
    .click({ modifiers: ["ControlOrMeta"] });
  await page
    .getByRole("button", { name: "Rule", exact: true })
    .click({ modifiers: ["ControlOrMeta"] });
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
  await input.press("ArrowLeft");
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
  await pickFont(page, "Monospace", "monospace");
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

test("a delayed variable face resizes the title and its hug frame and keeps exact weights", async ({
  page,
}, info) => {
  const item = await open(page, {
    ...line,
    text: "Orchard Index",
    fontSize: 52,
    typography: { ...typographyOf(line), weight: 475, italic: true },
  });

  const frame = page.locator('[data-id="placard"]');
  const family = page.getByRole("button", { name: "Font family", exact: true });
  const weight = page.getByLabel("Variable weight");
  const face = /source-serif-4-latin-wght-italic.*\.woff2/;
  const requested = page.waitForRequest(face);
  const gate = Promise.withResolvers<void>();
  await page.route(face, async (route) => {
    await gate.promise;
    await route.continue();
  });
  let fallback;

  try {
    await pickFont(page, "Source Serif 4", "Source Serif 4 Variable");
    await requested;
    await expect(weight).toHaveValue("475");
    await expect(weight).toHaveAttribute("aria-valuemin", "200");
    fallback = await dimensions(item);
    expect((await dimensions(frame)).width).toBe(fallback.width + 2 * placard.layout.padding);
  } finally {
    gate.resolve();
  }

  await page.evaluate(() => document.fonts.ready);
  await expect(item.locator(".copy")).toHaveCSS("font-family", '"Source Serif 4 Variable", serif');
  await expect(item.locator(".copy")).toHaveCSS("font-style", "italic");
  const loaded = await dimensions(item);
  expect(loaded.width).not.toBe(fallback.width);
  expect((await dimensions(frame)).width).toBe(loaded.width + 2 * placard.layout.padding);
  await change(page, "Variable weight", "635");
  await expect(page.getByLabel("Font weight")).toHaveValue("635");
  await expect(item.locator(".copy")).toHaveCSS("font-weight", "635");
  await page.screenshot({ path: info.outputPath("orchard.png") });
  await page.setViewportSize({ width: 900, height: 900 });
  await page.getByLabel("Variable weight").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("orchard-narrow.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press("Control+z");
  await expect(item.locator(".copy")).toHaveCSS("font-weight", "475");
  await page.getByRole("button", { name: "Title", exact: true }).click();
  await expect(weight).toHaveValue("475");
  await page.keyboard.press("Control+Shift+z");
  await expect(item.locator(".copy")).toHaveCSS("font-weight", "635");
  await page.reload();
  await expect(item.locator(".copy")).toHaveCSS("font-weight", "635");
  await page.getByRole("button", { name: "Title", exact: true }).click();
  await expect(family).toHaveAttribute("data-value", "Source Serif 4 Variable");
  await page.getByLabel("Font weight").selectOption("900");
  await pickFont(page, "JetBrains Mono", "JetBrains Mono Variable");
  await expect(weight).toHaveValue("800");
  await expect(page.getByLabel("Font weight").locator('option[value="900"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Title", exact: true }).click();
  await page.keyboard.press("Control+Alt+Period");
  await expect(weight).toHaveValue("800");
  await page.keyboard.press("Control+z");
  await expect(item.locator(".copy")).toHaveCSS("font-family", '"Source Serif 4 Variable", serif');
  await expect(item.locator(".copy")).toHaveCSS("font-weight", "900");
  await page.getByRole("button", { name: "Title", exact: true }).click();
  await expect(family).toHaveAttribute("data-value", "Source Serif 4 Variable");
  await expect(weight).toHaveValue("900");
});

test("exported HTML, CSS and reimport preserve bundled web font stacks and offline faces", async ({
  page,
}, info) => {
  const headline = {
    ...line,
    text: "Orchard Index",
    fontSize: 44,
    typography: {
      ...typographyOf(line),
      family: "Source Serif 4 Variable" as const,
      weight: 635,
      italic: true,
      lineHeight: "52px",
      letterSpacing: "0px",
    },
  };

  const code = {
    ...line,
    id: LayerId.make("code"),
    name: "Catalogue",
    text: "LOT-042 · 550",
    fontSize: 18,
    typography: {
      ...typographyOf(line),
      family: "JetBrains Mono Variable" as const,
      weight: 550,
      italic: false,
      lineHeight: "24px",
      letterSpacing: "0px",
    },
  };

  await open(page, headline, [code]);
  await page.getByRole("button", { name: "Inspect CSS", exact: true }).click();
  await expect(page.getByLabel("Layer CSS")).toHaveValue(
    /font-family: "Source Serif 4 Variable", serif;/,
  );
  await expect(page.getByLabel("Layer CSS")).toHaveValue(/font-weight: 635;/);

  await page.getByRole("button", { name: "Placard", exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export HTML", exact: true }).click();
  const file = await pending;
  const path = info.outputPath("placard-webfonts.html");
  await file.saveAs(path);

  const offline = await page
    .context()
    .browser()
    ?.newPage({ offline: true, javaScriptEnabled: false, viewport: { width: 1440, height: 900 } });

  if (offline === undefined) throw new Error("No browser for offline web font check");

  let markup = "";

  try {
    await offline.goto(pathToFileURL(path).href);
    await offline.evaluate(() => document.fonts.ready);
    markup = await offline.content();

    expect(markup).toContain("SIL OPEN FONT LICENSE");
    expect(markup).toContain("Source Serif 4 Variable");
    expect(markup).toContain("JetBrains Mono Variable");
    expect(markup).not.toContain("Inter Variable");

    const loaded = await offline.evaluate(() =>
      Array.from(document.fonts)
        .filter((face) => face.status === "loaded")
        .map((face) => ({ family: face.family.replace(/^["']|["']$/g, ""), style: face.style })),
    );

    expect(loaded).toEqual(
      expect.arrayContaining([
        { family: "Source Serif 4 Variable", style: "italic" },
        { family: "JetBrains Mono Variable", style: "normal" },
      ]),
    );

    await expect(offline.locator('[layer-name="Title"]')).toHaveCSS(
      "font-family",
      /^"?Source Serif 4 Variable"?, serif$/,
    );
    await expect(offline.locator('[layer-name="Title"]')).toHaveCSS("font-weight", "635");
    await expect(offline.locator('[layer-name="Title"]')).toHaveCSS("font-style", "italic");
    await expect(offline.locator('[layer-name="Catalogue"]')).toHaveCSS(
      "font-family",
      /^"?JetBrains Mono Variable"?, monospace$/,
    );
    await expect(offline.locator('[layer-name="Catalogue"]')).toHaveCSS("font-weight", "550");

    await page.keyboard.press("Escape");
    await page.mouse.move(2, 2);
    const source = page.locator('[data-id="placard"]');
    const result = offline.locator('[layer-name="Placard"]');
    const bounds = await source.boundingBox();

    if (bounds === null) throw new Error("Missing canvas placard");
    await offline.evaluate(({ x, y }) => {
      document.documentElement.style.padding = String(y) + "px 0 0 " + String(x) + "px";
    }, bounds);
    const exportedBounds = await result.boundingBox();
    expect(exportedBounds).not.toBeNull();
    expect(exportedBounds?.width).toBeCloseTo(bounds.width, 1);
    expect(exportedBounds?.height).toBeCloseTo(bounds.height, 1);

    // Clip to whole interior pixels so the editor's artboard shadow on fractional hug edges stays out.
    const clip = {
      x: Math.ceil(bounds.x),
      y: Math.ceil(bounds.y),
      width: Math.floor(bounds.x + bounds.width) - Math.ceil(bounds.x),
      height: Math.floor(bounds.y + bounds.height) - Math.ceil(bounds.y),
    };

    const before = await page.screenshot({ clip, path: info.outputPath("webfonts-canvas.png") });
    const after = await offline.screenshot({ clip, path: info.outputPath("webfonts-offline.png") });
    await comparePixels(page, before, after, clip.width, clip.height);
  } finally {
    await offline.close();
  }

  await page.getByRole("button", { name: "New document" }).click();
  await page.getByLabel("Open file").setInputFiles({
    name: "placard-webfonts.html",
    mimeType: "text/html",
    buffer: Buffer.from(markup),
  });
  await expect(page.locator('[data-name="Title"] .copy')).toHaveCSS(
    "font-family",
    /^"?Source Serif 4 Variable"?, serif$/,
  );
  await expect(page.locator('[data-name="Title"] .copy')).toHaveCSS("font-weight", "635");
  await expect(page.locator('[data-name="Title"] .copy')).toHaveCSS("font-style", "italic");
  await expect(page.locator('[data-name="Catalogue"] .copy')).toHaveCSS(
    "font-family",
    /^"?JetBrains Mono Variable"?, monospace$/,
  );
  await expect(page.locator('[data-name="Catalogue"] .copy')).toHaveCSS("font-weight", "550");
});
