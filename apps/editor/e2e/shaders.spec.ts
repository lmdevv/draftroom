import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { parseSync } from "oxc-parser";
import {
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
import { enable, invoke } from "./mcp-client.ts";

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

  await expect(page.locator("canvas.shader-fill")).toHaveCount(30);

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

test("opens shader library with S, places shaders in one undo step, edits controls, stabilizes when paused, and survives reload", async ({
  page,
}, info) => {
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
  await field(page, "Shader preset").selectOption("Sunset Silk");
  const afterPreset = await sampleLiveCanvas(layer);
  expect(maxChannelDiff(afterPreset.grid, frozenA.grid)).toBeGreaterThan(4);

  const distortion = field(page, "Shader distortion");
  await distortion.fill("0.2");
  await distortion.press("Enter");
  const afterDistortion = await sampleLiveCanvas(layer);
  expect(afterDistortion.grid).not.toEqual(afterPreset.grid);

  const speed = field(page, "Shader speed");
  await speed.fill("1.25");
  await speed.press("Enter");

  await button(page, "Add shader color").click();
  await expect(field(page, "Shader color 5")).toBeVisible();
  await field(page, "Shader color 1").fill("#10b981");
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
    .poll(async () => maxChannelDiff((await sampleLiveCanvas(layer)).grid, beforeUpload.grid))
    .toBeGreaterThan(4);

  const uploadedSample = await sampleLiveCanvas(layer);
  await page.screenshot({ path: info.outputPath("shader-fluted-live.png") });

  // Reload and confirm shader state, uploaded image, and rendered canvas persist.
  await page.reload();
  await button(page, "Mesh Gradient").click();
  await expect(field(page, "Fill type")).toHaveValue("fluted-glass");
  await expect(button(page, "Replace shader image")).toBeVisible();
  await expect
    .poll(async () => maxChannelDiff((await sampleLiveCanvas(layer)).grid, uploadedSample.grid))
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
  await distortion.fill("0.65");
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
  await expect(field(page, "Shader distortion")).toHaveValue("0.65");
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
