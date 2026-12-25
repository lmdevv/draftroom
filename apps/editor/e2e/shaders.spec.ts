import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";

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

    return {
      width,
      height,
      opaqueCount,
      distinctColors: distinct.size,
      center: at(0.5, 0.5),
      left: at(0.2, 0.5),
      right: at(0.8, 0.5),
    };
  });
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

test("switches between mesh, grain, and halftone shaders, updates live pixels, pauses, undoes, and survives reload", async ({
  page,
}, info) => {
  await openPoster(page, 36);
  const layer = poster(page);

  await field(page, "Fill type").selectOption("mesh");
  const canvas = layer.locator("canvas.shader-fill");
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("data-shader-kind", "mesh");
  await expect(canvas).toHaveCSS("border-radius", "36px");

  // Pause animation and verify deterministic frozen frame.
  const pause = button(page, "Pause animation");
  await pause.click();
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  await expect(canvas).toHaveAttribute("data-shader-paused", "true");

  const frozenA = await sampleLiveCanvas(layer);
  expect(frozenA.opaqueCount).toBeGreaterThan(0);
  expect(frozenA.distinctColors).toBeGreaterThan(8);
  await page.waitForTimeout(120);
  const frozenB = await sampleLiveCanvas(layer);
  expect(frozenB).toEqual(frozenA);

  // Edit parameters and verify live pixel updates.
  const seed = field(page, "Shader seed");
  await seed.fill("77");
  await seed.press("Enter");
  const afterSeed = await sampleLiveCanvas(layer);
  expect(afterSeed.center).not.toEqual(frozenA.center);

  const scale = field(page, "Shader scale");
  await scale.fill("2.5");
  await scale.press("Enter");
  const afterScale = await sampleLiveCanvas(layer);
  expect(afterScale).not.toEqual(afterSeed);

  const intensity = field(page, "Shader intensity");
  await intensity.fill("0.95");
  await intensity.press("Enter");

  const speed = field(page, "Shader speed");
  await speed.fill("1.25");
  await speed.press("Enter");

  await button(page, "Add shader color").click();
  await expect(field(page, "Shader color 4")).toBeVisible();
  await field(page, "Shader color 1").fill("#10b981");
  const afterColor = await sampleLiveCanvas(layer);
  expect(afterColor).not.toEqual(afterScale);

  await page.screenshot({ path: info.outputPath("shader-mesh-live.png") });

  // Switch to grain and halftone and confirm live rendering updates.
  await field(page, "Fill type").selectOption("grain");
  await expect(canvas).toHaveAttribute("data-shader-kind", "grain");
  const grainSample = await sampleLiveCanvas(layer);
  expect(grainSample.distinctColors).toBeGreaterThan(8);
  expect(grainSample).not.toEqual(afterColor);

  await field(page, "Fill type").selectOption("halftone");
  await expect(canvas).toHaveAttribute("data-shader-kind", "halftone");
  const halftoneSample = await sampleLiveCanvas(layer);
  expect(halftoneSample.distinctColors).toBeGreaterThan(2);
  expect(halftoneSample).not.toEqual(grainSample);

  await page.screenshot({ path: info.outputPath("shader-halftone-live.png") });

  // Verify single-step undo and redo.
  await button(page, "Undo").click();
  await expect(canvas).toHaveAttribute("data-shader-kind", "grain");
  expect(await sampleLiveCanvas(layer)).toEqual(grainSample);
  await button(page, "Poster").click();
  await expect(field(page, "Fill type")).toHaveValue("grain");

  await button(page, "Redo").click();
  await expect(canvas).toHaveAttribute("data-shader-kind", "halftone");
  expect(await sampleLiveCanvas(layer)).toEqual(halftoneSample);
  await button(page, "Poster").click();
  await expect(field(page, "Fill type")).toHaveValue("halftone");

  // Reload and confirm shader state and rendered canvas pixels persist.
  await page.reload();
  await button(page, "Poster").click();
  await expect(field(page, "Fill type")).toHaveValue("halftone");
  await expect(field(page, "Shader seed")).toHaveValue("77");
  await expect(field(page, "Shader scale")).toHaveValue("2.5");
  await expect(field(page, "Shader intensity")).toHaveValue("0.95");
  await expect(field(page, "Shader speed")).toHaveValue("1.25");
  await expect(button(page, "Pause animation")).toHaveAttribute("aria-pressed", "true");
  expect(await sampleLiveCanvas(layer)).toEqual(halftoneSample);
});

test("exports deterministic rounded PNG, JPEG, WebP, SVG, CSS, React JSX, and offline round-trip HTML", async ({
  page,
  browser,
}, info) => {
  await openPoster(page, 36);
  const layer = poster(page);

  await field(page, "Fill type").selectOption("mesh");
  await button(page, "Pause animation").click();

  const seed = field(page, "Shader seed");
  await seed.fill("19");
  await seed.press("Enter");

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
  expect(pixelsA.center).toEqual(live.center);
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
  expect(cssSource).toContain('"kind":"mesh"');
  expect(cssSource).toContain('"seed":19');
  expect(cssSource).toContain('background-image: url("data:image/png;base64,');

  // React TSX exports (inline & Tailwind) include data-draftroom-shader and embedded data URI fallback.
  const tsxPath = await downloadExport(page, "tsx", "Download TSX", "poster.tsx");
  const tsxSource = await readFile(tsxPath, "utf8");
  expect(tsxSource).toContain("data-draftroom-shader");
  expect(tsxSource).toContain("data:image/png;base64,");

  const twPath = await downloadExport(page, "tailwind", "Download TSX", "poster-tailwind.tsx");
  const twSource = await readFile(twPath, "utf8");
  expect(twSource).toContain("data-draftroom-shader");
  expect(twSource).toContain("data:image/png;base64,");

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
    expect(JSON.parse(attr ?? "{}")).toMatchObject({ kind: "mesh", seed: 19, paused: true });
    await main.screenshot({ path: info.outputPath("shader-offline-html.png") });
  } finally {
    await offline.close();
  }

  // Re-open exported HTML into a clean document and verify editable shader state returns.
  await button(page, "New document").click();
  await field(page, "Open file").setInputFiles(htmlPath);
  await button(page, "Poster").click();
  await expect(field(page, "Fill type")).toHaveValue("mesh");
  await expect(field(page, "Shader seed")).toHaveValue("19");
  await expect(button(page, "Pause animation")).toHaveAttribute("aria-pressed", "true");
  expect(await sampleLiveCanvas(layer)).toEqual(live);
});
