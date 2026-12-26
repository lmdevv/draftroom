import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { zoomBy } from "./zoom.ts";

const panel = {
  ...newLayer(LayerId.make("ticket"), "Frame", { x: 0, y: 0, width: 480, height: 224 }),
  name: "Night market",
  fill: "#153b33",
  layout: { direction: "row", gap: 24, padding: 24, align: "center", justify: "start" } as const,
};

const icon = {
  ...newLayer(LayerId.make("seal"), "Ellipse", { x: 0, y: 0, width: 100, height: 100 }, panel.id),
  fill: "#f8c467",
  name: "Seal",
};

const details = {
  ...panel,
  id: LayerId.make("details"),
  parent: panel.id,
  name: "Details",
  fillEnabled: false,
  widthSizing: { mode: "fill", min: null, max: null } as const,
  heightSizing: { mode: "hug", min: null, max: null } as const,
  layout: {
    ...panel.layout,
    direction: "column" as const,
    padding: 0,
    gap: 8,
    align: "start" as const,
  },
};

const heading = {
  ...newLayer(LayerId.make("heading"), "Text", { x: 0, y: 0, width: 300, height: 46 }, details.id),
  name: "Headline",
  fontSize: 34,
  bold: true,
  fill: "#ffefd0",
  text: "Café & кино",
};

const caption = {
  ...heading,
  id: LayerId.make("caption"),
  name: "Dates",
  height: 52,
  fontSize: 18,
  bold: false,
  text: "Fri 18:00  ·  Sat 20:00\nEast hall <door 3>",
  typography: {
    family: "Inter Variable",
    weight: 450,
    italic: true,
    lineHeight: "1.35",
    letterSpacing: "0.5px",
    align: "left",
    transform: "none",
    decoration: "none",
    overflow: "clip",
    lines: 2,
  } as const,
};

const badge = {
  ...icon,
  id: LayerId.make("stamp"),
  x: 442,
  y: 15,
  width: 18,
  height: 18,
  name: 'Badge "A" & B',
  pins: { horizontal: "end", vertical: "start" } as const,
  opacity: 0.8,
  fill: "#95bfc0",
};

const fixture: Sheet = {
  version: 1,
  name: "Market poster",
  layers: [
    panel,
    icon,
    details,
    heading,
    caption,
    badge,
    { ...badge, id: LayerId.make("old"), name: "Old edition", hidden: true },
    { ...icon, id: LayerId.make("other"), parent: null, name: "Separate study", x: 550 },
  ],
};

async function open(page: Page, doc: Sheet = fixture) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "poster.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  await expect(page.getByLabel("Document name")).toHaveValue(doc.name);
  await page.evaluate(() => document.fonts.ready);
}

async function download(page: Page, name: string) {
  await page.getByRole("button", { name, exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export HTML", exact: true }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe(name + ".html");

  const offline = await page
    .context()
    .browser()
    ?.newPage({ offline: true, javaScriptEnabled: false });

  if (offline === undefined) throw new Error("No browser for standalone export");
  const path = test.info().outputPath(file.suggestedFilename());
  await file.saveAs(path);
  await offline.goto(pathToFileURL(path).href);
  await offline.evaluate(() => document.fonts.ready);

  return offline;
}

test("downloaded HTML reproduces the selected branch offline using native flex and embedded type", async ({
  page,
}, info) => {
  await open(page);
  const output = await download(page, "Night market");

  try {
    await page.screenshot({ path: info.outputPath("export-action.png") });
    await page.keyboard.press("Escape");
    await page.mouse.move(2, 2);
    const source = page.locator('[data-id="ticket"]');
    const result = output.locator('[layer-name="Night market"]');
    await expect(result).toHaveCSS("display", "flex");
    await expect(result).toHaveCSS("gap", "24px");
    await expect(output.locator('[layer-name="Details"]')).toHaveCSS("flex-direction", "column");
    await expect(output.locator('[layer-name="Dates"]')).toHaveText(caption.text);
    await expect(output.locator('[layer-name="Headline"]')).toHaveCSS("font-weight", "800");
    await expect(output.locator('[layer-name="Seal"]')).toHaveCSS("border-radius", "50%");
    await expect(output.locator('[layer-name="Details"]')).toHaveCSS("width", "308px");
    await expect(output.locator("[layer-name]").last()).toHaveAttribute("layer-name", badge.name);
    await expect(output.locator("[layer-name]")).toHaveCount(6);
    await expect(output.locator("script,button,textarea,input")).toHaveCount(0);
    const html = await output.content();
    expect(html).toContain("SIL OPEN FONT LICENSE");
    expect(html).not.toContain("Separate study");
    expect(html).not.toContain("Old edition");
    // Match viewport coordinates so Chromium rasterizes curved edges at the same tile offset.
    const bounds = await source.boundingBox();

    if (bounds === null) throw new Error("Missing canvas ticket");
    expect(await result.boundingBox()).toEqual({
      x: 0,
      y: 0,
      width: bounds.width,
      height: bounds.height,
    });
    await output.setViewportSize({ width: 1440, height: 900 });
    await output.evaluate(({ x, y }) => {
      document.documentElement.style.padding = String(y) + "px 0 0 " + String(x) + "px";
    }, bounds);
    expect(await result.boundingBox()).toEqual(bounds);
    const before = await source.screenshot({ path: info.outputPath("html-source.png") });
    const after = await result.screenshot({ path: info.outputPath("html-export.png") });
    expect(after.equals(before)).toBe(true);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(source).toHaveCount(0);
  } finally {
    await output.close();
  }
});

test("exporting a nested Fill layer uses its actual size and escapes names and text", async ({
  page,
}) => {
  const literal = '</title><script>fake</script> & "title"';
  await open(page, {
    ...fixture,
    layers: [panel, icon, details, { ...heading, name: literal, text: literal }],
  });
  await zoomBy(page, 1.25);
  const fonts: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());

    // Vite serves inline font requests in development and bundles them by style in production.
    const inline = url.pathname.endsWith(".woff2") && url.searchParams.has("inline");
    const bundled = /\/inter-(normal|italic)-[^/]+\.js$/.test(url.pathname);

    if (inline || bundled) fonts.push(url.pathname);
  });
  const output = await download(page, "Details");

  try {
    const root = output.locator('[layer-name="Details"]');
    await expect(root).toHaveCSS("width", "308px");
    await expect(root).toHaveCSS("height", "46px");
    await expect(output.locator("script")).toHaveCount(0);
    await expect(output.locator("[layer-name]").last()).toHaveAttribute("layer-name", literal);
    await expect(root).toHaveText(literal);
    const html = await output.content();
    expect(html).not.toContain("Night market");
    expect(html).toContain("@font-face");
    expect(html).not.toContain("font-style: italic");
    expect(
      await output.evaluate(() =>
        Array.from(document.fonts).some(
          (face) => face.style === "normal" && face.status === "loaded",
        ),
      ),
    ).toBe(true);
    expect(fonts.some((url) => url.includes("normal"))).toBe(true);
    expect(fonts.some((url) => url.includes("italic"))).toBe(false);
  } finally {
    await output.close();
  }
});

test("a freeform frame exports rounded clipping and rotated children without font assets", async ({
  page,
}) => {
  const board = {
    ...newLayer(LayerId.make("board"), "Frame", { x: -50, y: 20, width: 200, height: 100 }),
    radius: 20,
    name: "Stamp",
    overflow: "hidden" as const,
    fillEnabled: false,
  };

  const tiltedSeal = { ...icon, rotation: 25, x: -20, y: -10, parent: board.id, locked: true };
  await open(page, { ...fixture, layers: [board, tiltedSeal] });
  const output = await download(page, "Stamp");

  try {
    const root = output.locator("main");
    await expect(root).toHaveCSS("border-radius", "20px");
    await expect(root).toHaveCSS("overflow", "hidden");
    await expect(root).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const seal = output.locator("[data-paper-locked]");
    await expect(seal).toHaveCSS("left", "-20px");
    await expect(seal).toHaveCSS("position", "absolute");
    await expect(seal).toHaveCSS(
      "transform",
      await page.locator('[data-id="seal"]').evaluate((node) => getComputedStyle(node).transform),
    );
    expect(await output.content()).not.toContain("@font-face");
  } finally {
    await output.close();
  }
});

test("a failed download leaves selection, autosave and history intact", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Seal", exact: true }).click();
  await page.evaluate(() => {
    URL.createObjectURL = () => {
      throw new Error("Download unavailable");
    };
  });
  await page.getByRole("button", { name: "Export HTML", exact: true }).click();
  await expect(page.locator("output.status")).toHaveText("Download failed");
  await expect(page.getByRole("button", { name: "Seal", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Control+ArrowRight");
  await expect(page.locator("output.status")).toHaveText("Saved locally");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect(page.locator('[data-id="ticket"]')).toHaveCount(0);
});

test("an exported poster pastes back as independent editable native layers", async ({
  page,
}, info) => {
  await open(page);
  const output = await download(page, "Night market");
  const source = await output.content();
  await output.close();
  await page.getByRole("button", { name: "New document" }).click();
  await page.evaluate((markup) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", markup);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, source);
  const card = page.locator('[data-name="Night market"]');
  await expect(card).toBeVisible();
  await expect(page.locator(".camera [data-id]")).toHaveCount(6);
  await expect(page.locator('[data-name="Seal"]')).toHaveAttribute("data-kind", "Ellipse");
  await expect(page.locator('[data-name="Details"]')).toHaveCSS("width", "308px");
  await expect(page.locator('[data-name="Dates"] .copy')).toHaveCSS("font-style", "italic");
  await expect(page.locator('[data-name="Dates"] .copy')).toHaveCSS("letter-spacing", "0.5px");
  await expect(page.locator('[data-name="Headline"] .copy')).toHaveCSS("font-weight", "800");
  await expect(page.locator('[data-name="Dates"]')).toHaveText(caption.text);
  await expect(page.locator('[data-name="Details"]')).toHaveCSS("height", "106px");
  await page.screenshot({ path: info.outputPath("roundtrip.png") });
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await expect(page.getByLabel("Width sizing")).toHaveValue("fill");
  await expect(page.getByLabel("Height sizing")).toHaveValue("hug");
  await page.getByLabel("Direction").selectOption("row");
  await expect(page.locator('[data-name="Details"] > .contents')).toHaveCSS(
    "flex-direction",
    "row",
  );
  await page.keyboard.press("Control+z");
  await expect(page.locator('[data-name="Details"] > .contents')).toHaveCSS(
    "flex-direction",
    "column",
  );
  await page.keyboard.press("Control+z");
  await expect(card).toHaveCount(0);
});

test("outline-only paints return from HTML as editable strokes without changing layer kinds", async ({
  page,
}, info) => {
  const outlined = {
    ...heading,
    width: 228,
    fillEnabled: false,
    textStroke: { color: "#f8c467", width: 1.5 },
    border: { color: "#809c86", width: 2 },
  };

  const stamp = { ...icon, fillEnabled: false, border: { color: "#f8c467", width: 8 } };

  const strip = {
    ...stamp,
    id: LayerId.make("strip"),
    name: "Strip",
    kind: "Rectangle" as const,
    width: 26,
  };

  const doc = { ...fixture, layers: [panel, stamp, details, outlined, caption, strip] };
  await open(page, doc);
  await page.mouse.move(2, 2);
  await page.keyboard.press("Shift+1");
  const source = page.locator('[data-id="ticket"]');
  const sourceBounds = await source.boundingBox();
  const before = await source.screenshot({ path: info.outputPath("import-original.png") });
  const output = await download(page, "Night market");
  const markup = await output.content();
  await output.close();
  await page.getByRole("button", { name: "New document" }).click();
  await page.getByLabel("Open file").setInputFiles({
    name: "outlines.html",
    mimeType: "text/html",
    buffer: Buffer.from(markup),
  });
  const label = page.locator('[data-name="Headline"]');
  await expect(label).toHaveAttribute("data-kind", "Text");
  await expect(label).toHaveText(heading.text);
  await expect(label).toHaveCSS("color", "rgba(0, 0, 0, 0)");
  await expect(label).toHaveCSS("-webkit-text-stroke-width", "1.5px");
  await expect(label).toHaveCSS("-webkit-text-stroke-color", "rgb(248, 196, 103)");
  await expect(label).toHaveCSS("border", "2px solid rgb(128, 156, 134)");

  async function checkOutline(name: string, kind: "Rectangle" | "Ellipse") {
    const item = page.locator('[data-name="' + name + '"]');
    await expect(item).toHaveAttribute("data-kind", kind);
    await expect(item).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(item).toHaveCSS("border", "8px solid rgb(248, 196, 103)");
  }

  await checkOutline("Seal", "Ellipse");
  await checkOutline("Strip", "Rectangle");
  await expect(page.locator(".camera [data-id]")).toHaveCount(6);
  await page.keyboard.press("Escape");
  await page.mouse.move(2, 2);
  // Match viewport coordinates for Chromium’s antialiasing of the curved border.
  await page.keyboard.press("Shift+1");
  await page.screenshot({ path: info.outputPath("import-roundtrip.png") });
  const restored = page.locator('[data-name="Night market"]');
  expect(await restored.boundingBox()).toEqual(sourceBounds);
  const after = await restored.screenshot({ path: info.outputPath("import-restored.png") });
  expect(after.equals(before)).toBe(true);
  await page.getByRole("button", { name: "Headline", exact: true }).click();
  await page.keyboard.press("Shift+x");
  await expect(label).toHaveCSS("color", "rgb(248, 196, 103)");
  await expect(label).toHaveCSS("-webkit-text-stroke-width", "0px");
  await expect(label).toHaveCSS("border", "2px solid rgb(128, 156, 134)");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(label).toHaveCount(0);
});
