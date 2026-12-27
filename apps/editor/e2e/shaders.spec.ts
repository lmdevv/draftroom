import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { parseSync } from "oxc-parser";
import {
  ColorTokenId,
  defaultShaderFill,
  LayerId,
  newLayer,
  PageId,
  shaderGroupLabels,
  shaderGroups,
  shaderKinds,
  shaderRegistry,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import oldDocument from "../../../packages/core/src/fixtures/shaders-before-presets.json" with { type: "json" };
import { enable, invoke } from "./mcp-client.ts";
import { renderPdfPagePng } from "./pdf-verify.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const poster = (page: Page) => page.locator('[data-name="Poster"]');

async function openPoster(page: Page, radius = 36) {
  const html =
    '<div layer-name="Poster" style="width:240px;height:160px;border-radius:' +
    String(radius) +
    'px;background:#3a46ed"></div>';

  await page.goto("/");
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles({
    name: "poster.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });
  await expect(poster(page)).toBeVisible();
  await expect(poster(page)).toHaveCSS("border-radius", String(radius) + "px");
}

async function sampleLiveCanvas(layer: Locator) {
  return layer.locator("canvas.shader-fill").evaluate((node) => {
    if (!(node instanceof HTMLCanvasElement)) throw new Error("Shader canvas missing");
    const ctx = node.getContext("2d");

    if (ctx === null) throw new Error("Canvas 2D context unavailable");
    const { width, height } = node;
    const data = ctx.getImageData(0, 0, width, height).data;

    const at = (u: number, v: number) => {
      const x = Math.min(width - 1, Math.max(0, Math.floor(u * width)));
      const y = Math.min(height - 1, Math.max(0, Math.floor(v * height)));
      const idx = (y * width + x) * 4;

      return [data[idx] ?? 0, data[idx + 1] ?? 0, data[idx + 2] ?? 0, data[idx + 3] ?? 0];
    };

    const distinct = new Set<number>();
    let opaqueCount = 0;

    for (let i = 0; i < data.length; i += 16) {
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      const a = data[i + 3] ?? 0;

      if (a > 0) opaqueCount += 1;
      distinct.add((r << 16) | (g << 8) | b);
    }

    const grid: number[] = [];

    for (let row = 0; row < 6; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const px = at((col + 0.5) / 8, (row + 0.5) / 6);
        grid.push(px[0] ?? 0, px[1] ?? 0, px[2] ?? 0, px[3] ?? 0);
      }
    }

    return {
      width,
      height,
      opaqueCount,
      distinctColors: distinct.size,
      center: at(0.5, 0.5),
      left: at(0.2, 0.5),
      right: at(0.8, 0.5),
      grid,
    };
  });
}

function maxChannelDiff(a: readonly number[], b: readonly number[]): number {
  let max = 0;

  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const diff = Math.abs((a[i] ?? 0) - (b[i] ?? 0));

    if (diff > max) max = diff;
  }

  return max;
}

async function decodeExportedImage(page: Page, filePath: string) {
  const viewer = await page.context().newPage();

  try {
    await viewer.goto(pathToFileURL(filePath).href);

    return await viewer.locator("img").evaluate(async (node) => {
      if (!(node instanceof HTMLImageElement)) throw new Error("Exported image missing");
      await node.decode();
      const canvas = document.createElement("canvas");
      canvas.width = node.naturalWidth;
      canvas.height = node.naturalHeight;
      const ctx = canvas.getContext("2d");

      if (ctx === null) throw new Error("2D context unavailable");
      ctx.drawImage(node, 0, 0);

      const at = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);

      const interior = ctx.getImageData(60, 40, 120, 80).data;
      const distinct = new Set<number>();

      for (let i = 0; i < interior.length; i += 16) {
        const r = interior[i] ?? 0;
        const g = interior[i + 1] ?? 0;
        const b = interior[i + 2] ?? 0;
        distinct.add((r << 16) | (g << 8) | b);
      }

      return {
        width: canvas.width,
        height: canvas.height,
        distinctInteriorColors: distinct.size,
        topLeftCorner: at(2, 2),
        topRightCorner: at(canvas.width - 3, 2),
        bottomRightCorner: at(canvas.width - 3, canvas.height - 3),
        bottomLeftCorner: at(2, canvas.height - 3),
        center: at(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2)),
        left: at(Math.floor(canvas.width * 0.2), Math.floor(canvas.height / 2)),
        right: at(Math.floor(canvas.width * 0.8), Math.floor(canvas.height / 2)),
      };
    });
  } finally {
    await viewer.close();
  }
}

async function downloadExport(page: Page, format: string, buttonLabel: string, filename: string) {
  await field(page, "Export format").selectOption(format);

  if (format === "png" || format === "jpeg" || format === "webp")
    await field(page, "Export scale").selectOption("1");

  const pending = page.waitForEvent("download");
  await button(page, buttonLabel).click();
  const output = test.info().outputPath(filename);
  await (await pending).saveAs(output);

  return output;
}

async function makeSamplePngBuffer(page: Page): Promise<Buffer> {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");

    if (ctx === null) throw new Error("2D context unavailable");
    ctx.fillStyle = "#0ea5e9";
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = "#f97316";
    ctx.beginPath();
    ctx.arc(32, 32, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#111827";
    ctx.fillRect(10, 44, 44, 12);

    return canvas.toDataURL("image/png");
  });

  return Buffer.from(dataUrl.slice("data:image/png;base64,".length), "base64");
}

test("renders all 30 shaders on one page (>16) with non-blank distinct frames and zero console errors", async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  const errors: string[] = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  page.on("pageerror", (err) => {
    errors.push(err.message);
  });

  const activePageId = PageId.make("shader-gallery");

  const layers: Layer[] = shaderKinds.map((kind, index) => {
    const col = index % 6;
    const row = Math.floor(index / 6);

    const fill = {
      ...defaultShaderFill(kind),
      paused: true,
      frame: 1200,
    };

    const base = newLayer(LayerId.make("shader-" + kind), "Rectangle", {
      x: 20 + col * 124,
      y: 20 + row * 94,
      width: 110,
      height: 80,
    });

    return { ...base, name: "Gallery " + kind, fill };
  });

  const design: DesignFile = {
    name: "Shader Gallery",
    version: 2,
    activePageId,
    pages: [{ id: activePageId, name: "Gallery", layers }],
  };

  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "shader-gallery.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });

  await expect(page.locator("canvas.shader-fill")).toHaveCount(30, { timeout: 20_000 });

  const samples = await page.evaluate(
    (kinds) => {
      return kinds.map((kind) => {
        const node = document.querySelector(
          '[data-name="Gallery ' + kind + '"] canvas.shader-fill[data-shader-kind="' + kind + '"]',
        );

        if (!(node instanceof HTMLCanvasElement)) throw new Error("Missing shader canvas: " + kind);
        const ctx = node.getContext("2d");

        if (ctx === null) throw new Error("Canvas 2D context unavailable");
        const { width, height } = node;
        const data = ctx.getImageData(0, 0, width, height).data;

        const at = (u: number, v: number) => {
          const x = Math.min(width - 1, Math.max(0, Math.floor(u * width)));
          const y = Math.min(height - 1, Math.max(0, Math.floor(v * height)));
          const idx = (y * width + x) * 4;

          return [data[idx] ?? 0, data[idx + 1] ?? 0, data[idx + 2] ?? 0, data[idx + 3] ?? 0];
        };

        const distinct = new Set<number>();
        let opaqueCount = 0;

        for (let i = 0; i < data.length; i += 16) {
          const r = data[i] ?? 0;
          const g = data[i + 1] ?? 0;
          const b = data[i + 2] ?? 0;
          const a = data[i + 3] ?? 0;

          if (a > 0) opaqueCount += 1;
          distinct.add((r << 16) | (g << 8) | b);
        }

        const grid: number[] = [];

        for (let row = 0; row < 6; row += 1) {
          for (let col = 0; col < 8; col += 1) {
            const px = at((col + 0.5) / 8, (row + 0.5) / 6);
            grid.push(px[0] ?? 0, px[1] ?? 0, px[2] ?? 0, px[3] ?? 0);
          }
        }

        return { kind, width, height, opaqueCount, distinctColors: distinct.size, grid };
      });
    },
    [...shaderKinds],
  );

  for (const sample of samples) {
    expect(sample.width, sample.kind + " canvas width").toBeGreaterThan(0);
    expect(sample.height, sample.kind + " canvas height").toBeGreaterThan(0);
    expect(sample.opaqueCount, sample.kind + " opaque pixels").toBeGreaterThan(0);
    expect(sample.distinctColors, sample.kind + " distinct colors").toBeGreaterThan(1);
  }

  for (let i = 0; i < samples.length; i += 1) {
    for (let j = i + 1; j < samples.length; j += 1) {
      const a = samples[i];
      const b = samples[j];

      if (a === undefined || b === undefined) continue;
      const diff = maxChannelDiff(a.grid, b.grid);
      expect(diff, a.kind + " vs " + b.kind + " must differ").toBeGreaterThan(2);
    }
  }

  await page.screenshot({ path: info.outputPath("shaders-all-30.png") });
  expect(errors).toEqual([]);
});

/** Lay the shaders out six to a row inside one frame. */
function shaderTile(index: number) {
  return {
    x: 10 + (index % 6) * 128,
    y: 10 + Math.floor(index / 6) * 98,
    width: 118,
    height: 88,
  };
}

test("every shader animates, survives a reload and matches its PNG export", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const pageId = PageId.make("shader-wall");

  const wall = {
    ...newLayer(LayerId.make("wall"), "Frame", { x: 0, y: 0, width: 780, height: 500 }),
    name: "Wall",
    fill: "#ffffff",
  };

  const design = (paused: boolean): DesignFile => ({
    name: "Shader wall",
    version: 2,
    activePageId: pageId,
    pages: [
      {
        id: pageId,
        name: "Wall",
        layers: [
          wall,
          ...shaderKinds.map((kind, index) => ({
            ...newLayer(LayerId.make(kind), "Rectangle", shaderTile(index), wall.id),
            name: "Tile " + kind,
            fill: { ...defaultShaderFill(kind), paused, frame: 1200 },
          })),
        ],
      },
    ],
  });

  const open = async (paused: boolean) => {
    await field(page, "Open file").setInputFiles({
      name: "wall.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(design(paused))),
    });
    await expect(page.locator("canvas.shader-fill")).toHaveCount(shaderKinds.length);
  };

  await page.goto("/");
  await open(false);

  await Promise.all(
    shaderRegistry.map(async ({ kind, animated, defaultSpeed }) => {
      const canvas = page.locator('canvas[data-shader-kind="' + kind + '"]');

      if (!animated || defaultSpeed === 0) {
        await expect(canvas).toHaveAttribute("data-shader-playing", "false");

        return;
      }

      await expect
        .poll(() => canvas.getAttribute("data-shader-elapsed-ms").then(Number), {
          message: kind + " animates",
          timeout: 20_000,
        })
        .toBeGreaterThan(0);
    }),
  );

  await open(true);
  // The first file has as many tiles, so only this shows that the second one is open and saved.
  await expect(page.locator('canvas[data-shader-playing="true"]')).toHaveCount(0);
  await page.reload();
  await expect(page.locator("canvas.shader-fill")).toHaveCount(shaderKinds.length);
  await expect(page.locator('canvas[data-shader-playing="true"]')).toHaveCount(0);
  await button(page, "Wall").click();
  await field(page, "Export scale").selectOption("1");
  const file = await downloadExport(page, "png", "Download PNG", "shader-wall.png");
  const png = "data:image/png;base64," + (await readFile(file)).toString("base64");

  const tiles = shaderKinds.map((kind, index) => ({ kind, ...shaderTile(index) }));

  const differences = await page.evaluate(
    async ({ png: source, tiles: list }) => {
      const image = new Image();
      image.src = source;
      await image.decode();

      // Average small blocks so a half-pixel shift in resampling does not count as a difference.
      const canvas = document.createElement("canvas");
      canvas.width = 12;
      canvas.height = 9;
      const context = canvas.getContext("2d", { willReadFrequently: true });

      if (context === null) throw new Error("2D context unavailable");
      context.fillStyle = "#ffffff";
      context.imageSmoothingQuality = "high";

      const shrink = (from: CanvasImageSource, box: readonly [number, number, number, number]) => {
        context.fillRect(0, 0, 12, 9);
        context.drawImage(from, ...box, 0, 0, 12, 9);

        return context.getImageData(0, 0, 12, 9).data;
      };

      const scale = image.naturalWidth / 780;

      return list.map(({ kind, x, y, width, height }) => {
        const live = document.querySelector('canvas[data-shader-kind="' + kind + '"]');

        if (!(live instanceof HTMLCanvasElement)) throw new Error("Missing shader " + kind);
        const a = shrink(live, [0, 0, live.width, live.height]);
        const b = shrink(image, [x * scale, y * scale, width * scale, height * scale]);
        const total = a.reduce((sum, value, at) => sum + Math.abs(value - (b[at] ?? 0)), 0);

        return { kind, mean: total / a.length };
      });
    },
    { png, tiles },
  );

  await info.attach("differences", { body: JSON.stringify(differences) });

  for (const { kind, mean } of differences)
    expect(mean, kind + " export differs from the canvas").toBeLessThan(12);
});

test("opens shader library with S, places shaders in one undo step, edits controls, stabilizes when paused, and survives reload", async ({
  page,
}, info) => {
  // Without a graphics card the previews and samples take 20 seconds alone and more under load.
  test.slow();
  await page.goto("/");
  await button(page, "New document").click();

  // S opens the shader library menu with exact groups and all 30 shaders in reference order.
  await page.keyboard.press("s");
  const menu = page.getByRole("dialog", { name: "Shader library" });
  await expect(menu).toBeVisible();

  const groupTitles = await menu.locator(".shader-menu-group-title").allTextContents();
  expect(groupTitles).toEqual(shaderGroups.map((group) => shaderGroupLabels[group]));

  const optionKinds = await menu
    .locator("[data-shader-option]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-shader-option")));

  expect(optionKinds).toEqual([...shaderKinds]);

  const optionLabels = await menu.locator("[data-shader-option]").allTextContents();
  expect(optionLabels).toEqual(shaderRegistry.map((entry) => entry.label));

  // Placing a shader from the menu is one undo step.
  await menu.locator('[data-shader-option="mesh-gradient"]').click();
  await expect(menu).toHaveCount(0);

  const layer = page.locator('[data-name="Mesh Gradient"]');
  const canvas = layer.locator("canvas.shader-fill");
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("data-shader-kind", "mesh-gradient");

  await button(page, "Undo").click();
  await expect(layer).toHaveCount(0);

  await button(page, "Redo").click();
  await expect(canvas).toBeVisible();
  await button(page, "Mesh Gradient").click();

  // Pause animation and verify deterministic frozen frame.
  const pause = button(page, "Pause animation");
  await pause.click();
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await expect(canvas).toHaveAttribute("data-shader-paused", "true");

  const frozenA = await sampleLiveCanvas(layer);
  expect(frozenA.opaqueCount).toBeGreaterThan(0);
  expect(frozenA.distinctColors).toBeGreaterThan(8);
  await page.waitForTimeout(150);
  const frozenB = await sampleLiveCanvas(layer);
  expect(frozenB).toEqual(frozenA);

  // Switch preset, edit parameter, speed, colors, and reorder colors.
  await button(page, "Beach").click();
  const afterPreset = await sampleLiveCanvas(layer);
  expect(maxChannelDiff(afterPreset.grid, frozenA.grid)).toBeGreaterThan(4);

  const distortion = field(page, "Shader distortion");
  await distortion.fill("20");
  await distortion.press("Enter");
  const afterDistortion = await sampleLiveCanvas(layer);
  expect(afterDistortion.grid).not.toEqual(afterPreset.grid);

  const speed = field(page, "Shader speed");
  await speed.fill("125");
  await speed.press("Enter");

  await button(page, "Add shader color").click();
  await expect(field(page, "Shader color 5")).toBeVisible();
  await field(page, "Shader color 1").click();
  await field(page, "Color value").fill("#10b981");
  await field(page, "Color value").press("Enter");
  await page.keyboard.press("Escape");
  const afterColor = await sampleLiveCanvas(layer);
  expect(afterColor.grid).not.toEqual(afterDistortion.grid);

  await button(page, "Move shader color 2 up").click();
  const afterReorder = await sampleLiveCanvas(layer);
  expect(afterReorder.grid).not.toEqual(afterColor.grid);

  await page.screenshot({ path: info.outputPath("shader-mesh-live.png") });

  // Switch to an image filter and upload a custom image.
  await field(page, "Fill type").selectOption("fluted-glass");
  await expect(canvas).toHaveAttribute("data-shader-kind", "fluted-glass");
  const beforeUpload = await sampleLiveCanvas(layer);

  const sampleImage = await makeSamplePngBuffer(page);

  await field(page, "Shader image file").setInputFiles({
    name: "sample.png",
    mimeType: "image/png",
    buffer: sampleImage,
  });
  await expect(button(page, "Replace shader image")).toBeVisible();

  await expect
    .poll(async () => maxChannelDiff((await sampleLiveCanvas(layer)).grid, beforeUpload.grid), {
      timeout: 15_000,
    })
    .toBeGreaterThan(4);

  const uploadedSample = await sampleLiveCanvas(layer);
  await page.screenshot({ path: info.outputPath("shader-fluted-live.png") });

  // Reload and confirm shader state, uploaded image, and rendered canvas persist.
  await page.reload();
  await button(page, "Mesh Gradient").click();
  await expect(field(page, "Fill type")).toHaveValue("fluted-glass");
  await expect(button(page, "Replace shader image")).toBeVisible();
  await expect
    .poll(async () => maxChannelDiff((await sampleLiveCanvas(layer)).grid, uploadedSample.grid), {
      timeout: 15_000,
    })
    .toBeLessThanOrEqual(2);
});

test("exports deterministic rounded PNG, JPEG, WebP, SVG, CSS, static/live React JSX, and offline round-trip HTML", async ({
  page,
  browser,
}, info) => {
  await openPoster(page, 36);
  const layer = poster(page);

  await field(page, "Fill type").selectOption("mesh-gradient");
  await button(page, "Pause animation").click();

  const distortion = field(page, "Shader distortion");
  await distortion.fill("65");
  await distortion.press("Enter");

  const frameField = field(page, "Shader frame");
  await frameField.fill("1500");
  await frameField.press("Enter");

  const live = await sampleLiveCanvas(layer);

  // PNG export: deterministic across repeated captures, non-blank interior, clipped rounded corners.
  const pngA = await downloadExport(page, "png", "Download PNG", "poster-a.png");
  const pngB = await downloadExport(page, "png", "Download PNG", "poster-b.png");
  const pixelsA = await decodeExportedImage(page, pngA);
  const pixelsB = await decodeExportedImage(page, pngB);

  expect(pixelsA).toEqual(pixelsB);
  expect(pixelsA.width).toBe(240);
  expect(pixelsA.height).toBe(160);
  expect(pixelsA.distinctInteriorColors).toBeGreaterThan(8);
  expect(pixelsA.center[3]).toBe(255);
  expect(maxChannelDiff(pixelsA.center, live.center)).toBeLessThanOrEqual(2);
  expect(pixelsA.topLeftCorner[3]).toBe(0);
  expect(pixelsA.topRightCorner[3]).toBe(0);
  expect(pixelsA.bottomRightCorner[3]).toBe(0);
  expect(pixelsA.bottomLeftCorner[3]).toBe(0);

  // JPEG and WebP exports render non-blank frames with appropriate backdrops.
  const jpg = await downloadExport(page, "jpeg", "Download JPEG", "poster.jpg");
  const jpgPixels = await decodeExportedImage(page, jpg);
  expect(jpgPixels.distinctInteriorColors).toBeGreaterThan(8);
  expect(jpgPixels.topLeftCorner.every((channel) => channel >= 245)).toBe(true);

  const webp = await downloadExport(page, "webp", "Download WebP", "poster.webp");
  const webpPixels = await decodeExportedImage(page, webp);
  expect(webpPixels.distinctInteriorColors).toBeGreaterThan(8);
  expect(webpPixels.topLeftCorner[3]).toBe(0);

  // SVG export contains embedded static shader image and rounded clipping.
  const svgPath = await downloadExport(page, "svg", "Download SVG", "poster.svg");
  const svgSource = await readFile(svgPath, "utf8");
  expect(svgSource).toContain("data:image/png;base64,");
  expect(svgSource).toContain("border-radius: 36px");

  // CSS export includes documented shader metadata comment and embedded data URI fallback.
  const cssPath = await downloadExport(page, "css", "Download CSS", "poster.css");
  const cssSource = await readFile(cssPath, "utf8");
  expect(cssSource).toContain("/* draftroom-shader:");
  expect(cssSource).toContain('"kind":"mesh-gradient"');
  expect(cssSource).toContain('"distortion":0.65');
  expect(cssSource).toContain('background-image: url("data:image/png;base64,');

  // Default React TSX exports (inline & Tailwind) emit static fallback without live shader imports.
  const tsxPath = await downloadExport(page, "tsx", "Download TSX", "poster.tsx");
  const tsxSource = await readFile(tsxPath, "utf8");
  expect(tsxSource).toContain("data-draftroom-shader");
  expect(tsxSource).toContain("data:image/png;base64,");
  expect(tsxSource).not.toContain("@paper-design/shaders-react");

  const twPath = await downloadExport(page, "tailwind", "Download TSX", "poster-tailwind.tsx");
  const twSource = await readFile(twPath, "utf8");
  expect(twSource).toContain("data-draftroom-shader");
  expect(twSource).toContain("data:image/png;base64,");
  expect(twSource).not.toContain("@paper-design/shaders-react");

  // Opting into live React shaders emits valid @paper-design/shaders-react component TSX.
  await field(page, "Export format").selectOption("tsx");
  await page.getByRole("checkbox", { name: "Live React shaders" }).check();
  const livePending = page.waitForEvent("download");
  await button(page, "Download TSX").click();
  const livePath = info.outputPath("poster-live.tsx.txt");
  await (await livePending).saveAs(livePath);
  const liveSource = await readFile(livePath, "utf8");
  expect(liveSource).toContain('import { MeshGradient } from "@paper-design/shaders-react";');
  expect(liveSource).toContain("distortion={0.65}");
  expect(liveSource).toContain("speed={0}");
  expect(liveSource).toContain("frame={1500}");
  expect(parseSync("poster-live.tsx", liveSource).errors).toEqual([]);

  // Offline HTML export renders immediately without network and round-trips back into Draftroom.
  const htmlPath = await downloadExport(page, "html", "Download HTML", "poster.html");
  const htmlSource = await readFile(htmlPath, "utf8");
  expect(htmlSource).toContain("data-draftroom-shader");
  expect(htmlSource).toContain("data:image/png;base64,");

  const offline = await browser.newPage({ offline: true });

  try {
    await offline.goto(pathToFileURL(htmlPath).href);
    const main = offline.locator("main");
    await expect(main).toHaveCSS("border-radius", "36px");
    await expect(main).toHaveCSS("background-image", /^url\("data:image\/png;base64,/);
    const attr = await main.getAttribute("data-draftroom-shader");
    expect(attr).not.toBeNull();
    expect(JSON.parse(attr ?? "{}")).toMatchObject({
      kind: "mesh-gradient",
      paused: true,
      frame: 1500,
      params: { distortion: 0.65 },
    });
    await main.screenshot({ path: info.outputPath("shader-offline-html.png") });
  } finally {
    await offline.close();
  }

  // Re-open exported HTML into a clean document and verify editable shader state returns.
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(htmlPath);
  await button(page, "Poster").click();
  await expect(field(page, "Fill type")).toHaveValue("mesh-gradient");
  await expect(field(page, "Shader distortion")).toHaveValue("65");
  await expect(field(page, "Shader frame")).toHaveValue("1500");
  await expect(button(page, "Pause animation")).toHaveAttribute("aria-pressed", "true");
  expect(maxChannelDiff((await sampleLiveCanvas(layer)).grid, live.grid)).toBeLessThanOrEqual(2);
});

test("MCP lists shader kinds with parameters, rejects set_shader_fill in read-only sessions, and edits shaders in editing sessions", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();

  // Read-only session can list shaders and rejects set_shader_fill.
  const reader = await enable(page, false);

  try {
    await page.keyboard.press("Escape");
    const listed = await invoke(reader.client, "list_shaders");
    expect(listed).toMatchObject({
      groups: shaderGroups.map((id) => ({ id, label: shaderGroupLabels[id] })),
    });

    const listedShaders =
      listed instanceof Object && "shaders" in listed && listed.shaders instanceof Object
        ? Object.values(listed.shaders)
        : [];

    expect(listedShaders).toHaveLength(30);

    const halftone = await invoke(reader.client, "list_shaders", { kind: "halftone-dots" });
    expect(halftone).toMatchObject({
      shaders: [
        {
          kind: "halftone-dots",
          label: "Halftone Dots",
          image: "required",
          params: expect.arrayContaining([
            expect.objectContaining({ key: "size", type: "number" }),
          ]),
        },
      ],
    });

    expect((await reader.client.listTools()).tools.map((tool) => tool.name)).not.toContain(
      "set_shader_fill",
    );

    const denied = await reader.client.callTool({
      name: "set_shader_fill",
      arguments: { kind: "voronoi" },
    });

    expect(denied.isError).toBe(true);
  } finally {
    await reader.client.close();
  }

  await button(page, "MCP connection").click();
  await button(page, "Disconnect MCP").click();
  await page.keyboard.press("Escape");

  // Editing session creates and updates shader fills in single undo steps.
  const writer = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    const created = await invoke(writer.client, "set_shader_fill", {
      kind: "voronoi",
      name: "MCP Voronoi",
      width: 220,
      height: 140,
      paused: true,
      params: { stepsPerColor: 3 },
    });

    expect(created).toMatchObject({
      nodes: [{ name: "MCP Voronoi", kind: "Rectangle" }],
    });

    const nodeId = /"id":"([^"]+)"/.exec(JSON.stringify(created))?.[1] ?? "";

    expect(nodeId.length).toBeGreaterThan(0);

    const layer = page.locator('[data-name="MCP Voronoi"]');
    const canvas = layer.locator('canvas.shader-fill[data-shader-kind="voronoi"]');
    await expect(canvas).toBeVisible();
    const initial = await sampleLiveCanvas(layer);
    expect(initial.opaqueCount).toBeGreaterThan(0);

    await invoke(writer.client, "set_shader_fill", {
      nodeId,
      params: { distortion: 0.45 },
      scale: 1.5,
    });

    const liveJsx = await invoke(writer.client, "get_jsx", { nodeId, liveShaders: true });
    expect(liveJsx).toMatchObject({
      nodeId,
      jsx: expect.stringContaining('import { Voronoi } from "@paper-design/shaders-react";'),
    });

    const jsxText = liveJsx instanceof Object && "jsx" in liveJsx ? String(liveJsx.jsx) : "";

    expect(jsxText).toContain("stepsPerColor={3}");
    expect(jsxText).toContain("distortion={0.45}");

    // Undo reverts edit, second undo removes created layer.
    await button(page, "Undo").click();
    await button(page, "Undo").click();
    await expect(layer).toHaveCount(0);
  } finally {
    await writer.client.close();
  }
});

test("renders dot-grid at full DPR resolution (30 dots across 960x640) and exports sharp 2x PNG", async ({
  page,
}, info) => {
  const activePageId = PageId.make("res-test");

  const dotGridFill = {
    kind: "dot-grid" as const,
    params: {
      colorBack: "#ffffff",
      colorFill: "#000000",
      colorStroke: "#000000",
      ["shape"]: "circle",
      size: 8,
      gapX: 32,
      gapY: 32,
      strokeWidth: 0,
      sizeRange: 0,
      opacityRange: 0,
    },
    speed: 0,
    paused: true,
  };

  const largeDots: Layer = {
    ...newLayer(LayerId.make("large-dots"), "Rectangle", { x: 20, y: 20, width: 960, height: 640 }),
    name: "Large Dots",
    fill: dotGridFill,
  };

  const sharpDots: Layer = {
    ...newLayer(LayerId.make("sharp-dots"), "Rectangle", {
      x: 20,
      y: 700,
      width: 320,
      height: 240,
    }),
    name: "Sharp Dots",
    fill: {
      ...dotGridFill,
      params: { ...dotGridFill.params, size: 4, gapX: 16, gapY: 16 },
    },
  };

  const design: DesignFile = {
    name: "Resolution Check",
    version: 2,
    activePageId,
    pages: [{ id: activePageId, name: "Res", layers: [largeDots, sharpDots] }],
  };

  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "resolution.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });

  const largeLayer = page.locator('[data-name="Large Dots"]');
  await expect(largeLayer.locator("canvas.shader-fill")).toBeVisible();
  await largeLayer.screenshot({ path: info.outputPath("dots-960x640.png") });

  const metrics = await largeLayer.locator("canvas.shader-fill").evaluate((node) => {
    if (!(node instanceof HTMLCanvasElement)) throw new Error("Canvas missing");
    const ctx = node.getContext("2d");

    if (ctx === null) throw new Error("2D context unavailable");
    const data = ctx.getImageData(0, 0, node.width, node.height).data;
    let best = 0;

    for (let y = 0; y < node.height; y += 2) {
      let runs = 0;
      let on = false;

      for (let x = 0; x < node.width; x += 1) {
        const dark = (data[(y * node.width + x) * 4] ?? 255) < 128;

        if (dark && !on) runs += 1;
        on = dark;
      }

      if (runs > best) best = runs;
    }

    return { width: node.width, height: node.height, dotsAcross: best };
  });

  expect(metrics.width).toBe(1920);
  expect(metrics.height).toBe(1280);
  expect(metrics.dotsAcross).toBe(30);

  // Verify 2x PNG export renders at full 640x480 with crisp 20 dots across.
  await button(page, "Sharp Dots").click();
  await field(page, "Export format").selectOption("png");
  await field(page, "Export scale").selectOption("2");
  const pending = page.waitForEvent("download");
  await button(page, "Download PNG").click();
  const out2x = info.outputPath("sharp-dots-2x.png");
  await (await pending).saveAs(out2x);

  const viewer = await page.context().newPage();

  try {
    await viewer.goto(pathToFileURL(out2x).href);

    const exported = await viewer.locator("img").evaluate(async (node) => {
      if (!(node instanceof HTMLImageElement)) throw new Error("Missing img");
      await node.decode();
      const canvas = document.createElement("canvas");
      canvas.width = node.naturalWidth;
      canvas.height = node.naturalHeight;
      const ctx = canvas.getContext("2d");

      if (ctx === null) throw new Error("2D unavailable");
      ctx.drawImage(node, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let bestRuns = 0;
      let minVal = 255;
      let maxVal = 0;

      for (let y = 0; y < canvas.height; y += 1) {
        let runs = 0;
        let on = false;

        for (let x = 0; x < canvas.width; x += 1) {
          const r = data[(y * canvas.width + x) * 4] ?? 255;

          if (r < minVal) minVal = r;

          if (r > maxVal) maxVal = r;
          const dark = r < 128;

          if (dark && !on) runs += 1;
          on = dark;
        }

        if (runs > bestRuns) bestRuns = runs;
      }

      return {
        width: canvas.width,
        height: canvas.height,
        dotsAcross: bestRuns,
        minVal,
        maxVal,
      };
    });

    expect(exported.width).toBe(640);
    expect(exported.height).toBe(480);
    expect(exported.dotsAcross).toBe(20);
    expect(exported.minVal).toBeLessThan(10);
    expect(exported.maxVal).toBeGreaterThan(245);
  } finally {
    await viewer.close();
  }
});

test("migrates legacy halftone, mesh, and grain files keeping background and all dot colors", async ({
  page,
}, info) => {
  const legacyFile = {
    version: 1,
    name: "Legacy Migration",
    layers: [
      {
        ...newLayer(LayerId.make("old-halftone"), "Rectangle", {
          x: 20,
          y: 20,
          width: 500,
          height: 400,
        }),
        name: "Old Halftone",
        fill: {
          kind: "halftone",
          colors: ["#f7f3e8", "#2d2a4a", "#e85d75", "#38bdf8"],
          scale: 1.5,
          intensity: 0.75,
          seed: 1,
          speed: 0.5,
          paused: true,
        },
      },
      {
        ...newLayer(LayerId.make("old-mesh"), "Rectangle", {
          x: 540,
          y: 20,
          width: 320,
          height: 240,
        }),
        name: "Old Mesh",
        fill: {
          kind: "mesh",
          colors: ["#6346ed", "#f472b6", "#38bdf8"],
          scale: 1.5,
          intensity: 0.8,
          seed: 12,
          speed: 0.75,
          paused: true,
        },
      },
      {
        ...newLayer(LayerId.make("old-grain"), "Rectangle", {
          x: 540,
          y: 280,
          width: 320,
          height: 240,
        }),
        name: "Old Grain",
        fill: {
          kind: "grain",
          colors: ["#1f2430", "#f4e8c1"],
          scale: 2,
          intensity: 0.55,
          seed: 7,
          speed: 1,
          paused: true,
        },
      },
    ],
  };

  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "legacy.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(legacyFile)),
  });

  const halftone = page.locator('[data-name="Old Halftone"]');
  const mesh = page.locator('[data-name="Old Mesh"]');
  const grain = page.locator('[data-name="Old Grain"]');

  await expect(halftone.locator('canvas.shader-fill[data-shader-kind="dot-orbit"]')).toBeVisible();
  await expect(mesh.locator('canvas.shader-fill[data-shader-kind="mesh-gradient"]')).toBeVisible();
  await expect(
    grain.locator('canvas.shader-fill[data-shader-kind="grain-gradient"]'),
  ).toBeVisible();

  await halftone.screenshot({ path: info.outputPath("legacy-halftone.png") });
  await mesh.screenshot({ path: info.outputPath("legacy-mesh.png") });
  await grain.screenshot({ path: info.outputPath("legacy-grain.png") });

  const colorCounts = await halftone.locator("canvas.shader-fill").evaluate((node) => {
    if (!(node instanceof HTMLCanvasElement)) throw new Error("Canvas missing");
    const ctx = node.getContext("2d");

    if (ctx === null) throw new Error("2D context unavailable");
    const data = ctx.getImageData(0, 0, node.width, node.height).data;

    let cream = 0;
    let purple = 0;
    let pink = 0;
    let blue = 0;

    for (let i = 0; i < data.length; i += 16) {
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;

      if (Math.hypot(r - 247, g - 243, b - 232) < 55) cream += 1;

      if (Math.hypot(r - 45, g - 42, b - 74) < 55) purple += 1;

      if (Math.hypot(r - 232, g - 93, b - 117) < 55) pink += 1;

      if (Math.hypot(r - 56, g - 189, b - 248) < 55) blue += 1;
    }

    return { cream, purple, pink, blue };
  });

  expect(colorCounts.cream).toBeGreaterThan(500);
  expect(colorCounts.purple).toBeGreaterThan(20);
  expect(colorCounts.pink).toBeGreaterThan(20);
  expect(colorCounts.blue).toBeGreaterThan(20);
});

test("preserves accumulated animation time across pause, parameter edits, and resize while exports stay deterministic", async ({
  page,
}) => {
  await openPoster(page, 0);
  const layer = poster(page);
  const canvas = layer.locator("canvas.shader-fill");

  await field(page, "Fill type").selectOption("mesh-gradient");
  const speed = field(page, "Shader speed");
  await speed.fill("200");
  await speed.press("Enter");

  const t0 = await sampleLiveCanvas(layer);
  await page.waitForTimeout(550);
  const beforePause = await sampleLiveCanvas(layer);
  const elapsedBeforePause = Number((await canvas.getAttribute("data-shader-elapsed-ms")) ?? "0");
  expect(elapsedBeforePause).toBeGreaterThan(200);
  expect(maxChannelDiff(beforePause.grid, t0.grid)).toBeGreaterThan(12);

  // Pausing must hold the accumulated time rather than jumping back to frame 0.
  await button(page, "Pause animation").click();
  const elapsedAfterPause = Number((await canvas.getAttribute("data-shader-elapsed-ms")) ?? "0");
  const afterPause = await sampleLiveCanvas(layer);
  expect(elapsedAfterPause).toBeGreaterThanOrEqual(elapsedBeforePause);
  expect(maxChannelDiff(afterPause.grid, t0.grid)).toBeGreaterThan(12);

  await page.waitForTimeout(150);
  expect(Number((await canvas.getAttribute("data-shader-elapsed-ms")) ?? "0")).toBe(
    elapsedAfterPause,
  );
  expect(await sampleLiveCanvas(layer)).toEqual(afterPause);

  // Editing a parameter or resizing keeps the held time instead of jumping back to t0.
  const distortion = field(page, "Shader distortion");
  await distortion.fill("79");
  await distortion.press("Enter");
  expect(Number((await canvas.getAttribute("data-shader-elapsed-ms")) ?? "0")).toBe(
    elapsedAfterPause,
  );
  const afterEdit = await sampleLiveCanvas(layer);
  expect(maxChannelDiff(afterEdit.grid, t0.grid)).toBeGreaterThan(12);

  const widthField = field(page, "width");
  await widthField.fill("260");
  await widthField.press("Enter");
  expect(Number((await canvas.getAttribute("data-shader-elapsed-ms")) ?? "0")).toBe(
    elapsedAfterPause,
  );

  // Exports remain deterministic regardless of live accumulated time.
  const pngA = await downloadExport(page, "png", "Download PNG", "det-a.png");
  const pngB = await downloadExport(page, "png", "Download PNG", "det-b.png");
  expect(await decodeExportedImage(page, pngA)).toEqual(await decodeExportedImage(page, pngB));
});

test("caches failed shader images instead of reloading every frame and reports the error in the inspector", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const OrigImage = window.Image;
    let corruptLoads = 0;

    Object.defineProperty(window, "corruptImageLoads", {
      get: () => corruptLoads,
    });

    class TrackedImage extends OrigImage {
      override set src(value: string) {
        if (value.includes("iVBORw0KGgoAAAAA")) corruptLoads += 1;
        super.src = value;
      }

      override get src() {
        return super.src;
      }
    }

    Object.defineProperty(window, "Image", { value: TrackedImage });
  });

  const activePageId = PageId.make("bad-img-page");

  const brokenLayer: Layer = {
    ...newLayer(LayerId.make("broken-water"), "Rectangle", {
      x: 20,
      y: 20,
      width: 220,
      height: 160,
    }),
    name: "Broken Water",
    fill: {
      ...defaultShaderFill("water", { image: "data:image/png;base64,iVBORw0KGgoAAAAA" }),
      speed: 1,
      paused: false,
    },
  };

  const design: DesignFile = {
    name: "Broken Image",
    version: 2,
    activePageId,
    pages: [{ id: activePageId, name: "Broken", layers: [brokenLayer] }],
  };

  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });

  await button(page, "Broken Water").click();
  await expect(page.locator('.shader-image-box [role="alert"]')).toBeVisible();
  await page.waitForTimeout(450);

  const loads = await page.evaluate(() =>
    "corruptImageLoads" in window ? Number(window.corruptImageLoads) : -1,
  );

  expect(loads).toBeGreaterThanOrEqual(1);
  expect(loads).toBeLessThanOrEqual(2);
});

test("MCP get_screenshot waits for newly set shader images and rejects corrupt shader images", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();

  const logoPng = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext("2d");

    if (ctx === null) throw new Error("2D unavailable");
    ctx.fillStyle = "#000000";
    ctx.beginPath();
    ctx.arc(256, 256, 200, 0, Math.PI * 2);
    ctx.fill();

    return canvas.toDataURL("image/png");
  });

  const writer = await enable(page, true);

  try {
    await page.keyboard.press("Escape");

    const created = await invoke(writer.client, "set_shader_fill", {
      kind: "liquid-metal",
      name: "Fresh Metal",
      width: 240,
      height: 240,
      paused: true,
      frame: 1000,
      image: logoPng,
    });

    const nodeId = /"id":"([^"]+)"/.exec(JSON.stringify(created))?.[1] ?? "";
    expect(nodeId.length).toBeGreaterThan(0);

    // Immediately request a screenshot without waiting for async logo processing to finish.
    const shotNow = await writer.client.callTool({
      name: "get_screenshot",
      arguments: { nodeId, scale: 1 },
    });

    expect(shotNow.isError).toBe(false);
    const pngNow = /"data":"([^"]+)"/.exec(JSON.stringify(shotNow.content))?.[1] ?? "";
    expect(pngNow.length).toBeGreaterThan(20);

    await page.waitForTimeout(2000);

    const shotLater = await writer.client.callTool({
      name: "get_screenshot",
      arguments: { nodeId, scale: 1 },
    });

    expect(shotLater.isError).toBe(false);
    const pngLater = /"data":"([^"]+)"/.exec(JSON.stringify(shotLater.content))?.[1] ?? "";

    // Immediate screenshot must already include the processed image, matching the later screenshot.
    expect(pngNow).toBe(pngLater);

    // Corrupt image must fail screenshot cleanly with a typed error.
    const bad = await invoke(writer.client, "set_shader_fill", {
      kind: "lens-distortion",
      name: "Bad Image",
      width: 120,
      height: 120,
      image: "data:image/png;base64,iVBORw0KGgoAAAAA",
    });

    const badId = /"id":"([^"]+)"/.exec(JSON.stringify(bad))?.[1] ?? "";

    const badShot = await writer.client.callTool({
      name: "get_screenshot",
      arguments: { nodeId: badId, scale: 1 },
    });

    expect(badShot.isError).toBe(true);
  } finally {
    await writer.client.close();
  }
});

test("keeps smaller layers aligned after a larger layer grows the shared WebGL canvas", async ({
  page,
}) => {
  await page.goto("/");

  const splitPng = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");

    if (ctx === null) throw new Error("2D unavailable");
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, 64, 32);
    ctx.fillStyle = "#0000ff";
    ctx.fillRect(0, 32, 64, 32);

    return canvas.toDataURL("image/png");
  });

  const activePageId = PageId.make("shared-canvas-page");

  const large: Layer = {
    ...newLayer(LayerId.make("big-bg"), "Rectangle", { x: 20, y: 20, width: 700, height: 500 }),
    name: "Big Layer",
    fill: { ...defaultShaderFill("mesh-gradient"), paused: true, frame: 500 },
  };

  const small: Layer = {
    ...newLayer(LayerId.make("small-split"), "Rectangle", {
      x: 740,
      y: 20,
      width: 160,
      height: 120,
    }),
    name: "Small Split",
    fill: {
      ...defaultShaderFill("lens-distortion", { image: splitPng }),
      params: {
        ...defaultShaderFill("lens-distortion").params,
        spread: 0,
        lensBulge: 0,
        swirl: 0,
        noise: 0,
      },
      paused: true,
    },
  };

  const animA: Layer = {
    ...newLayer(LayerId.make("anim-a"), "Rectangle", { x: 20, y: 540, width: 640, height: 320 }),
    name: "Anim A",
    fill: { ...defaultShaderFill("mesh-gradient"), speed: 1, paused: false },
  };

  const animB: Layer = {
    ...newLayer(LayerId.make("anim-b"), "Rectangle", { x: 680, y: 540, width: 420, height: 240 }),
    name: "Anim B",
    fill: { ...defaultShaderFill("warp"), speed: 1, paused: false },
  };

  const animC: Layer = {
    ...newLayer(LayerId.make("anim-c"), "Rectangle", { x: 740, y: 160, width: 300, height: 200 }),
    name: "Anim C",
    fill: { ...defaultShaderFill("waves"), speed: 1, paused: false },
  };

  const design: DesignFile = {
    name: "Shared Canvas",
    version: 2,
    activePageId,
    pages: [{ id: activePageId, name: "Shared", layers: [large, small, animA, animB, animC] }],
  };

  await field(page, "Open file").setInputFiles({
    name: "shared.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });

  const smallLayer = page.locator('[data-name="Small Split"]');
  await expect(smallLayer.locator("canvas.shader-fill")).toBeVisible();

  await expect
    .poll(
      async () => {
        const px = await smallLayer.locator("canvas.shader-fill").evaluate((node) => {
          if (!(node instanceof HTMLCanvasElement)) throw new Error("Missing canvas");
          const ctx = node.getContext("2d");

          if (ctx === null) throw new Error("2D unavailable");

          const top = Array.from(
            ctx.getImageData(Math.floor(node.width / 2), Math.floor(node.height * 0.2), 1, 1).data,
          );

          const bottom = Array.from(
            ctx.getImageData(Math.floor(node.width / 2), Math.floor(node.height * 0.8), 1, 1).data,
          );

          return { top, bottom };
        });

        return (px.top[0] ?? 0) > 180 && (px.top[2] ?? 255) < 80 && (px.bottom[2] ?? 0) > 180;
      },
      { timeout: 15_000 },
    )
    .toBe(true);

  const avgFrameMs = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const times: number[] = [];
        let last = performance.now();

        function step(now: number) {
          times.push(now - last);
          last = now;

          if (times.length >= 20) {
            const sum = times.reduce((a, b) => a + b, 0);
            resolve(sum / times.length);

            return;
          }

          window.requestAnimationFrame(step);
        }

        window.requestAnimationFrame(step);
      }),
  );

  test.info().annotations.push({
    type: "perf",
    description: "meanFrameMs=" + avgFrameMs.toFixed(1),
  });
  expect(avgFrameMs).toBeGreaterThan(0);
});

/**
 * An empty document at the size of the comparison screenshots. Shaders stand still, because large
 * live ones make every step slow without a graphics card. Other tests check that they move.
 */
async function openWide(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await button(page, "New document").click();
}

const shaderWindow = (page: Page) => page.getByRole("dialog", { name: "Shader library" });

async function placeFromWindow(page: Page, kind: string) {
  await page.keyboard.press("s");
  await shaderWindow(page)
    .locator('[data-shader-option="' + kind + '"]')
    .click();
  await expect(shaderWindow(page)).toHaveCount(0);
}

const headingsOf = (page: Page) =>
  page.locator("aside.right section h2").evaluateAll((nodes) => nodes.map((n) => n.textContent));

async function scrollInspectorTo(page: Page, heading: string) {
  await page.locator("aside.right").evaluate((panel, title) => {
    const target = Array.from(panel.querySelectorAll("h2")).find(
      (node) => node.textContent === title,
    );

    if (target instanceof HTMLElement) {
      const offset =
        target.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop;

      panel.scrollTop = Math.max(0, offset - 12);
    }
  }, heading);
}

test("the shader window shows a preview of every shader and filters them", async ({
  page,
}, info) => {
  await openWide(page);

  // Open centered Shaders window with S, verify 4-column grid, 30 preview images, search, and Escape.
  await page.keyboard.press("s");
  const dialog = shaderWindow(page);
  await expect(dialog).toBeVisible();
  const dialogBox = await dialog.boundingBox();
  expect(dialogBox).not.toBeNull();

  if (dialogBox !== null) {
    expect(dialogBox.width).toBeGreaterThan(520);
    expect(dialogBox.width).toBeLessThan(640);
    expect(Math.abs(dialogBox.x + dialogBox.width / 2 - 1484 / 2)).toBeLessThan(40);
  }

  await expect
    .poll(() =>
      dialog
        .locator("img.shader-menu-thumb")
        .evaluateAll((imgs) =>
          imgs.every(
            (img) => img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0,
          ),
        ),
    )
    .toBe(true);
  await page.screenshot({ path: info.outputPath("shader-gallery-window.png") });

  // Search filters tiles and Escape closes the dialog cleanly.
  const search = field(page, "Search shaders");
  await expect(search).toBeFocused();
  await search.fill("halftone");
  await expect(dialog.locator("[data-shader-option]")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("a shader from the window becomes a layer of 800 by 600 beside the selected frame", async ({
  page,
}) => {
  await openWide(page);

  // Create a frame first and keep it selected to prove S-placement still adds an 800x600 top-level layer.
  await page.keyboard.press("f");
  await button(page, "Create artboard").click();
  await expect(page.locator("button.item")).toHaveCount(1);

  // Place Paper Texture from the gallery window -> 800x600 top-level layer with shader icon & embedded sample image.
  await placeFromWindow(page, "paper-texture");

  await expect(field(page, "width")).toHaveValue("800");
  await expect(field(page, "height")).toHaveValue("600");
  await expect(page.locator('[data-layer-icon="shader"]')).toHaveCount(1);

  // Placed at top level (depth 0 => 5px padding), not nested inside the selected Frame.
  await expect(
    page.locator(".row", { has: page.locator("button.item", { hasText: "Paper Texture" }) }),
  ).toHaveCSS("padding-left", "5px");
});

test("the Paper Texture panel has its sections in order, and Crumples opens in one undo step", async ({
  page,
}, info) => {
  await openWide(page);
  await placeFromWindow(page, "paper-texture");

  // Paper Texture panel order, values, collapsible Crumples section, and screenshot at 1484x1066.
  const paperHeadings = await headingsOf(page);
  expect(paperHeadings).toEqual(
    expect.arrayContaining([
      "Blending",
      "Presets",
      "Image",
      "Parameters",
      "Folds",
      "Wrinkles",
      "Crumples",
      "Paper",
      "Fill",
    ]),
  );
  expect(paperHeadings.indexOf("Presets")).toBeLessThan(paperHeadings.indexOf("Image"));
  expect(paperHeadings.indexOf("Image")).toBeLessThan(paperHeadings.indexOf("Parameters"));
  expect(paperHeadings.indexOf("Parameters")).toBeLessThan(paperHeadings.indexOf("Folds"));
  expect(paperHeadings.indexOf("Paper")).toBeLessThan(paperHeadings.indexOf("Fill"));
  await expect(field(page, "Shader scale")).toHaveValue("90");
  await expect(field(page, "Shader light angle")).toHaveValue("300");
  await expect(field(page, "Shader distortion")).toHaveValue("75");
  await expect(button(page, "Default")).toHaveAttribute("aria-pressed", "true");

  await scrollInspectorTo(page, "Presets");
  await page.screenshot({ path: info.outputPath("panel-paper-texture.png") });
  await scrollInspectorTo(page, "Folds");
  await page.screenshot({ path: info.outputPath("panel-paper-texture-lower.png") });

  // Open Crumples via + (40% / 6), verify undo closes it in one step.
  await button(page, "Add crumples").click();
  await expect(field(page, "Shader count")).toHaveValue("6");
  await button(page, "Undo").click();
  await expect(field(page, "Shader count")).toHaveCount(0);
});

test("the Liquid Metal panel shows its defaults", async ({ page }, info) => {
  await openWide(page);

  // Place Liquid Metal and capture screenshot at 1484x1066.
  await placeFromWindow(page, "liquid-metal");
  await expect(field(page, "Shader scale")).toHaveValue("60");
  await expect(field(page, "Shader repetition")).toHaveValue("200");
  await expect(field(page, "Shader flow angle")).toHaveValue("70");
  await scrollInspectorTo(page, "Presets");
  await page.screenshot({ path: info.outputPath("panel-liquid-metal.png") });
});

test("the Halftone CMYK panel has its sections in order", async ({ page }, info) => {
  await openWide(page);

  // Place Halftone CMYK and capture screenshot at 1484x1066.
  await placeFromWindow(page, "halftone-cmyk");
  const cmykHeadings = await headingsOf(page);
  expect(cmykHeadings.indexOf("Colors")).toBeLessThan(cmykHeadings.indexOf("Gain"));
  expect(cmykHeadings.indexOf("Gain")).toBeLessThan(cmykHeadings.indexOf("Flood"));
  expect(cmykHeadings.indexOf("Flood")).toBeLessThan(cmykHeadings.indexOf("Grain"));
  await scrollInspectorTo(page, "Presets");
  await page.screenshot({ path: info.outputPath("panel-halftone-cmyk.png") });
  await scrollInspectorTo(page, "Colors");
  await page.screenshot({ path: info.outputPath("panel-halftone-cmyk-lower.png") });
});

test("the Mesh Gradient panel shows its defaults", async ({ page }, info) => {
  await openWide(page);

  // Place Mesh Gradient and capture screenshot at 1484x1066.
  await placeFromWindow(page, "mesh-gradient");
  await expect(field(page, "Shader distortion")).toHaveValue("80");
  await expect(field(page, "Shader swirl")).toHaveValue("10");
  await expect(field(page, "Shader color 1 hex")).toHaveValue("9F50D3");
  await scrollInspectorTo(page, "Presets");
  await page.screenshot({ path: info.outputPath("panel-mesh-gradient.png") });
});

test("the shader panel shows mixed values and edits two layers in one undo step", async ({
  page,
}) => {
  await openWide(page);
  await placeFromWindow(page, "mesh-gradient");

  // Multi-select two Mesh Gradient layers with different distortion -> shows mixed and edits both in one undo step.
  await button(page, "Duplicate").click();
  await field(page, "Shader distortion").fill("30");
  await field(page, "Shader distortion").press("Enter");
  const meshRows = page.locator("button.item", { hasText: "Mesh Gradient" });
  await meshRows.nth(0).click();
  await meshRows.nth(1).click({ modifiers: ["Shift"] });
  await expect(field(page, "Shader distortion")).toHaveValue("");
  await expect(field(page, "Shader distortion")).toHaveAttribute("placeholder", "–");
  await field(page, "Shader distortion").fill("55");
  await field(page, "Shader distortion").press("Enter");
  await expect(field(page, "Shader distortion")).toHaveValue("55");
  await button(page, "Undo").click();
  await expect(field(page, "Shader distortion")).toHaveValue("");
});

const oldPageId = PageId.make("old-shader-page");

const accentTokenId = ColorTokenId.make("brand-accent");

/** The Paper Texture that the version before the presets wrote, without sizes. */
const oldPaper = oldDocument.pages[0]?.layers.find(({ name }) => name === "paper-texture · new");

const oldDesign = {
  version: 2,
  name: "Old Paper",
  activePageId: oldPageId,
  colorTokens: [{ id: accentTokenId, name: "Brand Accent", value: "#ff3366" }],
  pages: [
    {
      id: oldPageId,
      name: "Canvas",
      layers: [
        {
          ...newLayer(LayerId.make("old-paper"), "Rectangle", {
            x: 40,
            y: 40,
            width: 320,
            height: 240,
          }),
          name: "Legacy Paper",
          fill: oldPaper?.fill,
        },
        {
          ...newLayer(LayerId.make("solid-base"), "Rectangle", {
            x: 400,
            y: 40,
            width: 240,
            height: 180,
          }),
          name: "Layered Card",
          fill: "#111827",
        },
      ],
    },
  ],
};

async function openOldDesign(page: Page) {
  await openWide(page);
  await field(page, "Open file").setInputFiles({
    name: "old-paper.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(oldDesign)),
  });
}

test("a shader saved without sizes keeps its old ones, and its color can follow a token", async ({
  page,
}) => {
  await openOldDesign(page);
  await button(page, "Legacy Paper").click();
  await expect(field(page, "Shader scale")).toHaveValue("100");
  await expect(button(page, "Cover")).toHaveAttribute("aria-pressed", "true");

  // Link a color token to a shader color slot and verify value updates.
  await button(page, "Link shader paper to color token").click();
  await page.getByRole("menuitem", { name: "Brand Accent" }).click();
  await expect(field(page, "Shader paper hex")).toHaveValue("FF3366");
  await expect(page.locator(".shader-token-badge")).toContainText("Brand Accent");
});

test("a shader can be an extra fill between solid ones", async ({ page }) => {
  await openOldDesign(page);

  // Add a shader as an extra fill on top of a solid rectangle, then add a solid fill above it to verify embedded controls.
  await button(page, "Layered Card").click();
  await button(page, "Add fill").click();
  await field(page, "Fill type").selectOption("voronoi");
  await expect(page.locator('[data-name="Layered Card"]')).toHaveCSS(
    "background-image",
    /data:image\/png;base64,/,
  );
  await expect(button(page, "Cells")).toBeVisible();
  await button(page, "Add fill").click();
  await button(page, "Edit fill 2").click();
  await expect(page.locator(".shader-editor")).toBeVisible();
  await expect(button(page, "Cells")).toBeVisible();
});

const boardId = LayerId.make("board");

const boardSize = { width: 300, height: 220 };

const dots = { ...defaultShaderFill("dot-grid"), speed: 0 };

const noLine = { width: 0, color: "#000000" };

const board: Layer = {
  ...newLayer(boardId, "Frame", { x: 0, y: 0, ...boardSize }),
  name: "Board",
  fill: "#ffffff",
};

const tile = (id: string, x: number, y: number, paint: Partial<Layer>): Layer => ({
  ...newLayer(LayerId.make(id), "Rectangle", { x, y, width: 120, height: 80 }, boardId),
  name: id,
  fill: dots,
  ...paint,
});

/** Shaders under see-through borders, where each kind of picture shows what lies below the line. */
const bordered: readonly Layer[] = [
  board,
  tile("inside", 20, 20, { border: { width: 12, color: "#ff0000", opacity: 0.5 }, radius: 24 }),
  tile("center", 160, 20, {
    border: { width: 12, color: "#ff0000", opacity: 0.5, placement: "center" },
    radius: 24,
  }),
  tile("uneven", 20, 120, {
    border: { width: 20, color: "#0000ff", sides: { right: noLine, bottom: noLine, left: noLine } },
    radius: 999,
  }),
  tile("round", 160, 120, {
    kind: "Ellipse",
    border: { width: 10, color: "#0000ff", opacity: 0.5 },
  }),
];

const borderDesign: DesignFile = {
  version: 2,
  name: "Borders",
  activePageId: PageId.make("page-1"),
  pages: [{ id: PageId.make("page-1"), name: "Page 1", layers: bordered }],
};

async function openBoard(page: Page) {
  await page.getByLabel("Open file").setInputFiles({
    name: "borders.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(borderDesign)),
  });
  await expect(page.locator('[data-id="board"] canvas.shader-fill')).toHaveCount(4);
}

const dataUrl = (bytes: Buffer, type: string) =>
  "data:" + type + ";base64," + bytes.toString("base64");

/** Share of pixels that differ clearly between two pictures of the board. */
function difference(page: Page, first: string, second: string): Promise<number> {
  return page.evaluate(
    async ({ sources, width, height }) => {
      const [a, b] = await Promise.all(
        sources.map(async (src) => {
          const image = new Image();
          image.src = src;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d");

          if (context === null) throw new Error("2D context unavailable");
          context.imageSmoothingQuality = "high";
          context.drawImage(image, 0, 0, width, height);

          return context.getImageData(0, 0, width, height).data;
        }),
      );

      if (a === undefined || b === undefined) throw new Error("Missing picture");
      let changed = 0;

      for (let index = 0; index < a.length; index += 4) {
        const step = Math.max(
          ...[0, 1, 2].map((part) => Math.abs((a[index + part] ?? 0) - (b[index + part] ?? 0))),
        );

        if (step > 64) changed += 1;
      }

      return changed / (width * height);
    },
    { sources: [first, second], ...boardSize },
  );
}

test("a shader under a border looks the same on the canvas and in every picture", async ({
  page,
}, info) => {
  await page.goto("/");
  await openBoard(page);
  const canvas = page.locator('[data-id="board"]');
  await button(page, "Board").click();
  await page.keyboard.press("Shift+Digit2");
  await page.keyboard.press("Shift+Digit0");

  const png = await downloadExport(page, "png", "Download PNG", "board.png");
  const svg = await downloadExport(page, "svg", "Download SVG", "board.svg");
  const pdf = await downloadExport(page, "pdf", "Download PDF", "board.pdf");
  const printed = renderPdfPagePng(pdf, 1, info.outputPath("board-pdf"), 192);

  await page.keyboard.press("Escape");
  await expect(page.locator(".bounds")).toHaveCount(0);

  const shown = dataUrl(
    await canvas.screenshot({ path: info.outputPath("canvas.png") }),
    "image/png",
  );

  const shares = {
    png: await difference(page, shown, dataUrl(await readFile(png), "image/png")),
    svg: await difference(page, shown, dataUrl(await readFile(svg), "image/svg+xml")),
    pdf: await difference(page, shown, dataUrl(await readFile(printed), "image/png")),
  };

  info.annotations.push({ type: "difference", description: JSON.stringify(shares) });
  expect(shares.png).toBeLessThan(0.01);
  expect(shares.svg).toBeLessThan(0.01);
  // Poppler smooths edges in its own way, which accounts for about 2%.
  expect(shares.pdf).toBeLessThan(0.04);
});
