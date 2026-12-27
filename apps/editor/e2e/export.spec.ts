import { Scanner } from "@tailwindcss/oxide";
import { compile } from "tailwindcss";
import { pathToFileURL } from "node:url";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { build, transformWithOxc } from "vite";
import { zoomBy } from "./zoom.ts";
import { menuItem, pick } from "./menu.ts";

const card = {
  ...newLayer(LayerId.make("label"), "Frame", { x: 0, y: 0, width: 320, height: 128 }),
  name: "Canal pass",
  fill: "#183653",
  layout: { direction: "row", padding: 20, gap: 20, align: "center", justify: "start" } as const,
};

const stamp = {
  ...newLayer(LayerId.make("stamp"), "Rectangle", { x: 0, y: 0, width: 52, height: 68 }, card.id),
  name: "Ink",
  fill: "#fdac53",
};

const title = {
  ...newLayer(LayerId.make("title"), "Text", { x: 0, y: 0, width: 120, height: 78 }, card.id),
  name: 'Gate "<east>"',
  widthSizing: { mode: "fill", min: null, max: null } as const,
  fill: "#fff9df",
  fontSize: 18,
  text: 'Ferry {"A"} · 水\n</script> & `Pier`',
};

const design: Sheet = {
  version: 1,
  name: "Canal",
  layers: [
    card,
    stamp,
    title,
    { ...stamp, id: LayerId.make("unused"), name: "Hidden mark", hidden: true },
  ],
};

const format = (page: Page) => page.getByLabel("Export format");

const scale = (page: Page) => page.getByLabel("Export scale");

async function open(page: Page, sheet: Sheet = design) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "canal.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await page.getByRole("button", { name: card.name, exact: true }).click();
  await expect(format(page)).toHaveValue("png");
  await expect(scale(page)).toHaveValue("2");
  await page.evaluate(() => document.fonts.ready);
}

async function save(page: Page, label: string, filename: string) {
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download " + label, exact: true }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe(filename);
  const path = test.info().outputPath(filename);
  await file.saveAs(path);

  return path;
}

for (const [name, value, extension, ratio] of [
  ["PNG", "png", "png", 1],
  ["WebP", "webp", "webp", 2],
  ["JPEG", "jpeg", "jpg", 3],
] as const) {
  test(
    name + " preserves scaled dimensions and the intended background",
    async ({ page }, info) => {
      await open(page, { ...design, layers: [{ ...card, radius: 26 }, stamp, title] });
      await zoomBy(page, 1.25);
      await format(page).selectOption(value);
      await scale(page).selectOption(String(ratio));
      await page.locator(".export-controls").scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath("export-" + value + ".png") });
      const file = await save(page, name, "Canal pass." + extension);
      const binary = await page.evaluateHandle(() => document.createElement("input"));

      try {
        await binary.evaluate((input) => {
          input.type = "file";
        });
        await binary.setInputFiles(file);

        const header = await binary.evaluate(async (input) => {
          const image = input.files?.item(0);

          if (!image) throw new Error("Missing exported file");

          return Array.from(new Uint8Array(await image.slice(0, 12).arrayBuffer()));
        });

        if (value === "webp") expect(String.fromCharCode(...header.slice(8))).toBe("WEBP");

        if (value === "png") expect(header.slice(0, 4)).toEqual([137, 80, 78, 71]);

        if (value === "jpeg") expect(header.slice(0, 3)).toEqual([255, 216, 255]);
      } finally {
        await binary.dispose();
      }

      const image = await page.context().newPage();

      try {
        await image.goto(pathToFileURL(file).href);

        const pixels = await image.locator("img").evaluate(async (img, multiplier) => {
          if (!(img instanceof HTMLImageElement)) throw new Error("Image missing");
          await img.decode();
          const canvas = document.createElement("canvas");
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext("2d");

          if (ctx === null) throw new Error("No image context");
          ctx.drawImage(img, 0, 0);

          const sample = (x: number, y: number) =>
            Array.from(ctx.getImageData(x * multiplier, y * multiplier, 1, 1).data);

          return {
            width: canvas.width,
            height: canvas.height,
            corner: sample(0, 0),
            ink: sample(40, 64),
            background: sample(280, 104),
          };
        }, ratio);

        expect(pixels.width).toBe(320 * ratio);
        expect(pixels.height).toBe(128 * ratio);

        if (value === "jpeg") expect(pixels.corner.every((c) => c >= 250)).toBe(true);
        else expect(pixels.corner[3]).toBe(0);
        expect(pixels.ink[0]).toBeGreaterThan(246);
        expect(pixels.ink[2]).toBeLessThan(90);
        expect(pixels.background[2]).toBeGreaterThan(75);
        expect(pixels.background[0]).toBeLessThan(30);
      } finally {
        await image.close();
      }

      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await expect(page.locator('[data-id="label"]')).toHaveCount(0);
    },
  );
}

const printedPass: Sheet = {
  ...design,
  layers: [
    card,
    { ...stamp, radius: 9, border: { width: 2, color: "#fff9df" }, rotation: -12, opacity: 0.85 },
    {
      ...title,
      typography: {
        family: "Inter Variable",
        weight: 650,
        italic: true,
        lineHeight: "125%",
        letterSpacing: "0.25px",
        align: "center",
        transform: "none",
        decoration: "underline",
        overflow: "clamp",
        lines: 2,
      },
    },
    { ...stamp, id: LayerId.make("unused"), name: "Hidden mark", hidden: true },
  ],
};

for (const mode of ["tsx", "tailwind"] as const) {
  test(
    "the downloaded " + mode + " component matches the source offline",
    async ({ page, context }, info) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await open(page, mode === "tailwind" ? printedPass : design);
      let css = "";

      if (mode === "tailwind") {
        const copy = page.getByRole("button", { name: "Copy Tailwind", exact: true });
        await copy.click();
        await expect(page.locator("output.status")).toHaveText("Copied Tailwind");
        const source = await page.evaluate(() => navigator.clipboard.readText());
        expect(source).toContain("className=");
        expect(source).not.toContain("style={");
        expect(source).toContain("flex-row");
        expect(source).not.toContain("Hidden mark");
        await transformWithOxc("export default () => (" + source + ")", "copied.tsx");

        const candidates = new Scanner({ sources: [] }).scanFiles([
          { extension: "tsx", content: source },
        ]);

        const tailwind = await compile("@tailwind utilities;");
        css = tailwind.build(candidates);
        expect(css).toContain("display: flex");
        await page.evaluate(() => navigator.clipboard.writeText("before shortcut"));
        await page.getByRole("button", { name: card.name, exact: true }).click();
        await page.keyboard.press("Alt+t");
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(source);
      }

      await format(page).selectOption(mode);
      await expect(scale(page)).toHaveCount(0);
      const file = await save(page, "TSX", "Canal pass.tsx");
      const entry = info.outputPath("mount.ts");

      const built = await build({
        configFile: false,
        define: { "process.env.NODE_ENV": JSON.stringify("production") },
        logLevel: "error",
        plugins: [
          {
            name: "mount-component",
            resolveId(id) {
              return id === entry ? entry : null;
            },
            load(id) {
              if (id !== entry) return null;

              return [
                'import { createRoot } from "react-dom/client";',
                'import { createElement } from "react";',
                "import Component from " + JSON.stringify(file) + ";",
                "createRoot(document.body).render(createElement(Component));",
              ].join("\n");
            },
          },
        ],
        build: { write: false, lib: { entry, name: "Canal", formats: ["iife"] } },
      });

      const result = Array.isArray(built) ? built[0] : built;

      if (result === undefined || !("output" in result)) throw new Error("Missing React build");

      const offline = await page
        .context()
        .browser()
        ?.newPage({ offline: true, viewport: { width: 1440, height: 900 } });

      if (offline === undefined) throw new Error("Missing browser");

      try {
        if (mode === "tailwind") await offline.addStyleTag({ content: css });
        await offline.addScriptTag({ content: result.output[0].code });
        const exported = offline.locator('[layer-name="Canal pass"]');
        await expect(exported).toBeVisible();

        if (mode === "tailwind") {
          await expect(exported.locator("[style]")).toHaveCount(0);
          expect(await exported.getAttribute("style")).toBeNull();
          await expect(exported.locator("p")).toHaveCSS("font-weight", "650");
          await expect(exported.locator("p")).toHaveCSS("font-style", "italic");
          await expect(exported.locator("p")).toHaveCSS("letter-spacing", "0.25px");
          await expect(exported.locator("span")).toHaveCSS("-webkit-line-clamp", "2");
          await page.locator(".export-controls").scrollIntoViewIfNeeded();
          await page.screenshot({ path: info.outputPath("tailwind-controls.png") });
        }

        await expect(exported.locator("p")).toHaveText(title.text);
        expect(await exported.locator("p").getAttribute("layer-name")).toBe(title.name);
        await expect(exported.locator("[layer-name]")).toHaveCount(2);
        await expect(exported.locator("p")).toHaveCSS("width", "208px");
        await expect(exported.locator("[id]")).toHaveCount(0);
        await offline.evaluate(() => document.fonts.ready);
        expect(await offline.content()).toContain("SIL OPEN FONT LICENSE");
        await page.locator(".stage").click({ position: { x: 12, y: 60 } });
        const original = page.locator('[data-id="label"]');
        const bounds = await original.boundingBox();

        if (bounds === null) throw new Error("Missing pass");
        await offline.evaluate(({ x, y }) => {
          document.body.style.margin = "0";
          document.body.style.padding = String(y) + "px 0 0 " + String(x) + "px";
        }, bounds);
        const source = await original.screenshot({ path: info.outputPath("source.png") });
        const output = await exported.screenshot({ path: info.outputPath("component.png") });
        expect(output.equals(source)).toBe(true);
      } finally {
        await offline.close();
      }
    },
  );
}

test("export rejects a browser format fallback and recovers without history changes", async ({
  page,
}) => {
  await open(page);
  const saved = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const files: string[] = [];
  page.on("download", (file) => files.push(file.suggestedFilename()));
  await page.evaluate(() => {
    const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "toBlob");

    if (original === undefined) throw new Error("Canvas encoder unavailable");
    HTMLCanvasElement.prototype.toBlob = function (ready) {
      Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", original);
      this.toBlob(ready, "image/png");
    };
  });
  await format(page).selectOption("webp");
  await page.getByRole("button", { name: "Download WebP" }).click();
  await expect(page.locator("output.status")).toHaveText(
    "Image export failed. Try another format.",
  );
  await format(page).selectOption("png");
  await save(page, "PNG", "Canal pass.png");
  await expect(page.locator("output.status")).toHaveText("Downloaded Canal pass.png");
  expect(files).toEqual(["Canal pass.png"]);
  expect(await page.evaluate(() => localStorage.getItem("draftroom.document.v1"))).toBe(saved);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator('[data-id="label"]')).toHaveCount(0);
});

test("oversized exports report an actionable error and a smaller scale works", async ({ page }) => {
  await open(page, { ...design, layers: [{ ...card, width: 8300, height: 50 }] });
  await page.getByRole("button", { name: "Download PNG" }).click();
  await expect(page.locator("output.status")).toHaveText(
    "Image too large. Reduce the scale or layer size.",
  );
  await scale(page).selectOption("1");
  await save(page, "PNG", "Canal pass.png");
  await expect(page.locator("output.status")).toHaveText("Downloaded Canal pass.png");
});

test("copy React and PNG preserve the live selection, layout and history", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const saved = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const status = page.locator("output.status");
  const react = page.getByRole("button", { name: "Copy React", exact: true });
  const png = page.getByRole("button", { name: "Copy PNG", exact: true });
  await react.click();
  await expect(status).toHaveText("Copied React");
  const source = await page.evaluate(() => navigator.clipboard.readText());
  expect(source).toContain("Canal pass");
  expect(source).toContain("Ferry");
  expect(source).not.toContain("Hidden mark");
  expect(source).not.toContain("</script>");
  expect(source).not.toContain("base64");

  const compiled = await transformWithOxc(
    "export default () => (" + source + ")",
    "clipboard.tsx",
    { jsx: { runtime: "classic" } },
  );

  expect(compiled.code).toContain("React.createElement");
  await scale(page).selectOption("3");
  await png.click();
  await expect(status).toHaveText("Copied PNG");

  const pixels = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();

    if (item === undefined) throw new Error("No clipboard items");
    const image = await createImageBitmap(await item.getType("image/png"));

    try {
      const ctx = document.createElement("canvas").getContext("2d");

      if (ctx === null) throw new Error("No canvas");
      ctx.drawImage(image, 0, 0, image.width, image.height, 0, 0, 320, 128);

      return {
        width: image.width,
        height: image.height,
        ink: Array.from(ctx.getImageData(40, 64, 1, 1).data),
      };
    } finally {
      image.close();
    }
  });

  expect(pixels).toEqual({ width: 960, height: 384, ink: [253, 172, 83, 255] });
  await page.screenshot({ path: info.outputPath("clipboard.png") });
  await expect(page.getByRole("button", { name: card.name, exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(await page.evaluate(() => localStorage.getItem("draftroom.document.v1"))).toBe(saved);
  await page.getByRole("button", { name: title.name, exact: true }).click();
  await page.keyboard.press("Alt+r");
  await expect(status).toHaveText("Copied React");
  const child = await page.evaluate(() => navigator.clipboard.readText());
  expect(child).toContain("Ferry");
  expect(child).toContain('"width":208');
  expect(child).not.toContain("Canal pass");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator('[data-id="label"]')).toHaveCount(0);
});

async function clipboardPng(page: Page) {
  const bytes = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();

    if (item === undefined) throw new Error("Empty clipboard");
    const png = await item.getType("image/png");

    return Array.from(new Uint8Array(await png.arrayBuffer()));
  });

  return Buffer.from(bytes);
}

test("right-click copies the selected frame exactly like the inspector", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const saved = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const status = page.locator("output.status");
  const stampLayer = page.locator('[data-id="stamp"]');
  const menu = page.getByRole("menu", { name: "Layer menu" });
  const copy = (name: string) => page.getByRole("button", { name: "Copy " + name, exact: true });
  const text = () => page.evaluate(() => navigator.clipboard.readText());
  await scale(page).selectOption("1");
  await copy("PNG").click();
  await expect(status).toHaveText("Copied PNG");
  const image = await clipboardPng(page);
  expect(image.readUInt32BE(16)).toBe(card.width);
  await copy("React").click();
  await expect(status).toHaveText("Copied React");
  const react = await text();
  await copy("Tailwind").click();
  await expect(status).toHaveText("Copied Tailwind");
  const tailwind = await text();
  expect(react).not.toBe(tailwind);
  await stampLayer.click({ button: "right" });
  await expect(menuItem(page, "Select layer")).toBeFocused();
  await pick(page, "Copy as");
  await expect(menuItem(page, "Copy as PNG")).toBeFocused();
  await page.screenshot({ path: info.outputPath("selection-copy.png") });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await stampLayer.click({ button: "right" });
  await pick(page, "Copy as", "Copy as React CSS");
  await expect(menu).toBeHidden();
  await expect(status).toHaveText("Copied React");
  expect(await text()).toBe(react);
  await stampLayer.click({ button: "right" });
  await pick(page, "Copy as");
  await expect(menuItem(page, "Copy as PNG")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menuItem(page, "Copy as Tailwind")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("Copied Tailwind");
  expect(await text()).toBe(tailwind);
  await stampLayer.click({ button: "right" });
  await pick(page, "Copy as", "Copy as PNG");
  await expect(status).toHaveText("Copied PNG");
  expect((await clipboardPng(page)).equals(image)).toBe(true);
  await stampLayer.click({ button: "right" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Alt+t");
  await expect(menu).toBeHidden();
  await expect(status).toHaveText("Copied Tailwind");
  expect(await text()).toBe(tailwind);
  await expect(page.getByRole("button", { name: card.name, exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(await page.evaluate(() => localStorage.getItem("draftroom.document.v1"))).toBe(saved);
  await page.keyboard.press("Control+z");
  await expect(stampLayer).toHaveCount(0);
});

test("right-click takes over an unrelated layer, keeps a multiple selection and leaves inline editing alone", async ({
  page,
}) => {
  await open(page);
  const titleLayer = page.locator('[data-id="title"]');
  const stampLayer = page.locator('[data-id="stamp"]');
  const menu = page.getByRole("menu", { name: "Layer menu" });
  const ink = page.getByRole("button", { name: "Ink", exact: true });
  await ink.click();
  await titleLayer.click({ button: "right" });
  await expect(menu).toBeVisible();
  await expect(ink).toHaveAttribute("aria-pressed", "false");
  const words = page.getByRole("button", { name: title.name, exact: true });
  await expect(words).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await ink.click({ modifiers: ["ControlOrMeta"] });
  await stampLayer.click({ button: "right" });
  await expect(menuItem(page, "Copy 2 layers")).toBeVisible();
  await expect(words).toHaveAttribute("aria-pressed", "true");
  await expect(ink).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await titleLayer.dblclick();
  const input = page.getByLabel("Edit on canvas");
  await input.click({ button: "right" });
  await expect(menu).toHaveCount(0);
  await expect(input).toBeFocused();
});

test("copy shortcuts respect text editing and selection boundaries, and denied writes report an error", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  await page.evaluate(() => navigator.clipboard.writeText("untouched"));
  await page.locator('[data-id="title"]').dblclick();
  const editing = page.getByLabel("Edit on canvas");
  await editing.press("Alt+r");
  await editing.press("Alt+t");
  await editing.press("Control+Shift+c");
  await editing.press("Meta+Shift+c");
  await editing.press("Escape");
  await page
    .getByRole("button", { name: "Ink", exact: true })
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByRole("button", { name: "Copy React" })).toHaveCount(0);
  await page.keyboard.press("Alt+r");
  await page.keyboard.press("Alt+t");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("untouched");
  // One picture can hold several layers, unlike the code formats.
  await page.keyboard.press("Control+Shift+c");
  await expect(page.locator("output.status")).toHaveText("Copied PNG");
  await page.evaluate(() => navigator.clipboard.writeText("untouched"));
  await page.route("/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "permissions-policy": "clipboard-write=()" },
    });
  });
  await page.reload();
  await page.getByRole("button", { name: "Ink", exact: true }).click();
  const status = page.locator("output.status");
  await page.getByRole("button", { name: "Copy React", exact: true }).click();
  await expect(status).toHaveText("Clipboard unavailable. Download the layer instead.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("untouched");
  await save(page, "PNG", "Ink.png");
  await expect(status).toHaveText("Downloaded Ink.png");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });
  await page.getByRole("button", { name: "Copy PNG", exact: true }).click();
  await expect(status).toHaveText("Clipboard unavailable. Download the layer instead.");
});

test("PNG copy shortcut uses the selected scale on canvas and from the copy menu", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const saved = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const status = page.locator("output.status");
  const stampLayer = page.locator('[data-id="stamp"]');
  const menu = page.getByRole("menu", { name: "Layer menu" });
  const inspectorPng = page.getByRole("button", { name: "Copy PNG", exact: true });
  const pngTitle = "Copy PNG at 3× (Ctrl or Command + Shift + C)";
  const pngShortcuts = "Control+Shift+C Meta+Shift+C";

  const hasClipboardPng = () =>
    page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();

      return item?.types.includes("image/png") ?? false;
    });

  await scale(page).selectOption("3");
  await expect(inspectorPng).toHaveAttribute("aria-keyshortcuts", pngShortcuts);
  await expect(inspectorPng).toHaveAttribute("title", pngTitle);
  await inspectorPng.click();
  await expect(status).toHaveText("Copied PNG");
  const expected = await clipboardPng(page);
  expect(expected.readUInt32BE(16)).toBe(card.width * 3);
  expect(expected.readUInt32BE(20)).toBe(card.height * 3);

  await page.evaluate(() => navigator.clipboard.writeText("before shortcut"));
  await page.keyboard.press("Control+Shift+c");
  await expect.poll(hasClipboardPng).toBe(true);
  await expect(status).toHaveText("Copied PNG");
  expect((await clipboardPng(page)).equals(expected)).toBe(true);

  await page.evaluate(() => navigator.clipboard.writeText("before menu shortcut"));
  await page.keyboard.press("Control+Alt+Shift+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("before menu shortcut");

  await stampLayer.click({ button: "right" });
  await expect(menu).toBeVisible();
  await pick(page, "Copy as");
  const menuPng = menuItem(page, "Copy as PNG");
  await expect(menuPng).toHaveAttribute("aria-keyshortcuts", pngShortcuts);
  await expect(menuPng).toContainText("PNG");
  await expect(menuPng).toContainText("3×");
  await page.screenshot({ path: info.outputPath("keys-png.png") });
  await page.keyboard.press("Meta+Shift+c");
  await expect(menu).toBeHidden();
  await expect.poll(hasClipboardPng).toBe(true);
  await expect(status).toHaveText("Copied PNG");
  expect((await clipboardPng(page)).equals(expected)).toBe(true);

  await expect(page.getByRole("button", { name: card.name, exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(await page.evaluate(() => localStorage.getItem("draftroom.document.v1"))).toBe(saved);

  await page.evaluate(() => navigator.clipboard.writeText("editing guard"));
  const nameInput = page.getByLabel("Layer name");
  await nameInput.focus();
  await nameInput.press("Control+Shift+c");
  await nameInput.press("Meta+Shift+c");
  await nameInput.press("Escape");
  await page.locator('[data-id="title"]').dblclick();
  const editing = page.getByLabel("Edit on canvas");
  await editing.press("Control+Shift+c");
  await editing.press("Meta+Shift+c");
  await editing.press("Escape");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("editing guard");

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator('[data-id="label"]')).toHaveCount(0);
});

test("ordered layer and backdrop filters survive HTML, React, Tailwind, SVG and PNG pixel export", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  const board = {
    ...newLayer(LayerId.make("label"), "Frame", { x: 0, y: 0, width: 240, height: 120 }),
    name: "Canal pass",
    fill: "#183653",
  };

  const firstOrder = {
    ...newLayer(
      LayerId.make("order-a"),
      "Rectangle",
      { x: 16, y: 20, width: 88, height: 80 },
      board.id,
    ),
    name: "Invert first",
    fill: "#cc6633",
    filters: [
      {
        kind: "invert" as const,
        target: "layer" as const,
        visible: true,
        value: 100,
        unit: "%" as const,
      },
      {
        kind: "brightness" as const,
        target: "layer" as const,
        visible: true,
        value: 50,
        unit: "%" as const,
      },
      {
        kind: "blur" as const,
        target: "backdrop" as const,
        visible: true,
        value: 8,
        unit: "px" as const,
      },
      {
        kind: "saturate" as const,
        target: "backdrop" as const,
        visible: true,
        value: 160,
        unit: "%" as const,
      },
    ],
  };

  const secondOrder = {
    ...newLayer(
      LayerId.make("order-b"),
      "Rectangle",
      { x: 136, y: 20, width: 88, height: 80 },
      board.id,
    ),
    name: "Bright first",
    fill: "#cc6633",
    filters: [
      {
        kind: "brightness" as const,
        target: "layer" as const,
        visible: true,
        value: 50,
        unit: "%" as const,
      },
      {
        kind: "invert" as const,
        target: "layer" as const,
        visible: true,
        value: 100,
        unit: "%" as const,
      },
    ],
  };

  await open(page, {
    version: 1,
    name: "Ordered filters",
    layers: [board, firstOrder, secondOrder],
  });

  // React JSX inline export preserves exact order and WebkitBackdropFilter
  await page.getByRole("button", { name: "Copy React", exact: true }).click();
  const react = await page.evaluate(() => navigator.clipboard.readText());
  expect(react).toContain('"filter":"invert(100%) brightness(50%)"');
  expect(react).toContain('"filter":"brightness(50%) invert(100%)"');
  expect(react).toContain('"backdropFilter":"blur(8px) saturate(160%)"');
  expect(react).toContain('"WebkitBackdropFilter":"blur(8px) saturate(160%)"');

  // Tailwind export preserves order and compiles with Tailwind v4
  await page.getByRole("button", { name: "Copy Tailwind", exact: true }).click();
  const tw = await page.evaluate(() => navigator.clipboard.readText());
  expect(tw).toContain("[filter:invert(100%)_brightness(50%)]");
  expect(tw).toContain("[filter:brightness(50%)_invert(100%)]");
  expect(tw).toContain("[backdrop-filter:blur(8px)_saturate(160%)]");
  expect(tw).toContain("[-webkit-backdrop-filter:blur(8px)_saturate(160%)]");

  const candidates = new Scanner({ sources: [] }).scanFiles([{ extension: "tsx", content: tw }]);
  const builtCss = (await compile("@tailwind utilities;")).build(candidates);
  expect(builtCss).toContain("filter: invert(100%) brightness(50%)");
  expect(builtCss).toContain("-webkit-backdrop-filter: blur(8px) saturate(160%)");

  // Standalone HTML export preserves order and -webkit-backdrop-filter
  const htmlPending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export HTML", exact: true }).click();
  const htmlFile = await htmlPending;
  const htmlPath = test.info().outputPath("ordered-filters.html");
  await htmlFile.saveAs(htmlPath);
  const htmlPage = await page.context().newPage();

  try {
    await htmlPage.goto(pathToFileURL(htmlPath).href);
    const htmlContent = await htmlPage.content();
    expect(htmlContent).toContain("-webkit-backdrop-filter: blur(8px) saturate(160%)");
    await expect(htmlPage.locator('[layer-name="Invert first"]')).toHaveCSS(
      "filter",
      "invert(1) brightness(0.5)",
    );
    await expect(htmlPage.locator('[layer-name="Bright first"]')).toHaveCSS(
      "filter",
      "brightness(0.5) invert(1)",
    );
  } finally {
    await htmlPage.close();
  }

  // SVG export keeps foreignObject filters in order
  await format(page).selectOption("svg");
  const svgPath = await save(page, "SVG", "Canal pass.svg");
  const svgPage = await page.context().newPage();

  try {
    await svgPage.goto(pathToFileURL(svgPath).href);
    const svgText = await svgPage.content();
    expect(svgText).toContain("invert(100%) brightness(50%)");
    expect(svgText).toContain("brightness(50%) invert(100%)");
  } finally {
    await svgPage.close();
  }

  // PNG raster export pixels reflect filter order (dark teal vs light sky blue)
  await format(page).selectOption("png");
  await scale(page).selectOption("1");
  const pngPath = await save(page, "PNG", "Canal pass.png");
  const imgPage = await page.context().newPage();

  try {
    await imgPage.goto(pathToFileURL(pngPath).href);

    const sampled = await imgPage.locator("img").evaluate(async (img) => {
      if (!(img instanceof HTMLImageElement)) throw new Error("Missing image");
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");

      if (ctx === null) throw new Error("No 2d context");
      ctx.drawImage(img, 0, 0);

      return {
        invertFirst: Array.from(ctx.getImageData(60, 60, 1, 1).data),
        brightFirst: Array.from(ctx.getImageData(180, 60, 1, 1).data),
      };
    });

    // #cc6633 (204,102,51) -> invert(100%) -> (51,153,204) -> brightness(50%) -> (~26,77,102)
    expect(sampled.invertFirst[0]).toBeLessThan(45);
    expect(sampled.invertFirst[2]).toBeGreaterThan(80);
    expect(sampled.invertFirst[2]).toBeLessThan(125);

    // #cc6633 (204,102,51) -> brightness(50%) -> (102,51,26) -> invert(100%) -> (~153,204,230)
    expect(sampled.brightFirst[0]).toBeGreaterThan(135);
    expect(sampled.brightFirst[2]).toBeGreaterThan(210);
  } finally {
    await imgPage.close();
  }
});
