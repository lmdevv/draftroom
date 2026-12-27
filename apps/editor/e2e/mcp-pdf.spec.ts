import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { LayerId, PageId, newLayer, type DesignFile, type Layer } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import type { Schema } from "effect";
import {
  PDFDocument,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  decodePDFRawStream,
} from "pdf-lib";
import { button, enable, invoke } from "./mcp-client.ts";
import { decodeMcpPdfResponse } from "./pdf-schema.ts";
import {
  collectPageImages,
  extractPdfText,
  inspectPdfInfo,
  measurePngScanline,
  readPdfArtifact,
  renderPdfPagePng,
  writePdfArtifact,
} from "./pdf-verify.ts";

function card(name: string, index: number, fill: string, ink: string) {
  const id = LayerId.make(name);
  const width = 240 + index * 20;
  const height = 144 + index * 12;
  const x = (index % 2) * 340;
  const y = Math.floor(index / 2) * 220;

  return [
    { ...newLayer(id, "Frame", { x, y, width, height }), name, fill },
    {
      ...newLayer(
        LayerId.make(name + "-sun"),
        "Ellipse",
        { x: width - 64, y: 18, width: 46, height: 46 },
        id,
      ),
      fill: ink,
    },
    {
      ...newLayer(
        LayerId.make(name + "-label"),
        "Text",
        { x: 18, y: 17, width: 135, height: 24 },
        id,
      ),
      fill: ink,
      text: "ATLAS   /   0" + String(index + 1),
      bold: true,
      fontSize: 13,
    },
    {
      ...newLayer(
        LayerId.make(name + "-title"),
        "Text",
        { x: 16, y: height - 76, width: width - 32, height: 66 },
        id,
      ),
      fill: ink,
      text: name,
      bold: true,
      fontSize: 54,
    },
  ];
}

async function openAtlas(page: Page) {
  const active = PageId.make("land");

  const file: DesignFile = {
    version: 2,
    name: "Atlas",
    activePageId: active,
    pages: [
      {
        name: "Land",
        id: active,
        layers: [
          ...card("Berry", 3, "#883745", "#ffd6c2"),
          ...card("Sky", 2, "#153367", "#a6cefc"),
          ...card("Sage", 1, "#cce7b5", "#184537"),
          ...card("Elm", 0, "#173e31", "#ffe6a6"),
        ],
      },
      {
        name: "Sea",
        id: PageId.make("sea"),
        layers: [
          ...card("Cove", 0, "#38cbc5", "#123438"),
          {
            ...newLayer(LayerId.make("hidden"), "Frame", { x: 500, y: 0, width: 220, height: 144 }),
            hidden: true,
          },
          {
            ...newLayer(LayerId.make("large"), "Frame", {
              x: 0,
              y: 300,
              width: 6200,
              height: 6200,
            }),
          },
        ],
      },
    ],
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "atlas.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(button(page, "Elm")).toBeVisible();
}

const readPdf = decodeMcpPdfResponse;

function maxImageWidth(images: readonly { readonly width: number }[]): number {
  return Math.max(...images.map((item) => item.width));
}

function makeTestRasterInBrowser(withAlpha: boolean): string {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 480;
  const ctx = canvas.getContext("2d");

  if (ctx === null) throw new Error("Canvas unavailable");

  for (let y = 0; y < 480; y += 8) {
    for (let x = 0; x < 960; x += 8) {
      const r = (x * 7 + y * 3) % 256;
      const g = (x * 5 + y * 11) % 256;
      const b = (x * 13 + y * 2) % 256;

      if (withAlpha && x > 480) {
        ctx.clearRect(x, y, 8, 8);
      } else {
        ctx.fillStyle = "rgb(" + String(r) + "," + String(g) + "," + String(b) + ")";
        ctx.fillRect(x, y, 8, 8);
      }
    }
  }

  return canvas.toDataURL("image/png");
}

const elm = { name: "Elm", width: 240, height: 144, fill: "173e31", ink: "ffe6a6" };

const sage = { name: "Sage", width: 260, height: 156, fill: "cce7b5", ink: "184537" };

const sky = { name: "Sky", width: 280, height: 168, fill: "153367", ink: "a6cefc" };

const berry = { name: "Berry", width: 300, height: 180, fill: "883745", ink: "ffd6c2" };

const cove = { name: "Cove", width: 240, height: 144, fill: "38cbc5", ink: "123438" };

async function verifyVectorPages(
  result: Awaited<ReturnType<Client["callTool"]>>,
  expected: readonly (typeof elm)[],
  filePath: string,
) {
  const { resource } = readPdf(result).content[0];
  expect(resource.uri).toMatch(/\.pdf$/);
  const bytes = Buffer.from(resource.blob, "base64");
  await writePdfArtifact(filePath, bytes);

  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBe(expected.length);

  pdf.getPages().forEach((item, index) => {
    const target = expected[index];

    if (target === undefined) throw new Error("Unexpected page index");
    const size = item.getSize();
    expect(Math.abs(size.width - target.width * 0.75)).toBeLessThan(1);
    expect(Math.abs(size.height - target.height * 0.75)).toBeLessThan(1);
  });

  // Vector-only artboards must produce zero raster image XObjects (no full-page rasterization).
  expect(collectPageImages(pdf)).toEqual(expected.map(() => []));

  const infoText = inspectPdfInfo(filePath);
  expect(infoText).toMatch(new RegExp("Pages:\\s+" + String(expected.length)));

  const extracted = extractPdfText(filePath);
  const pageTexts = extracted.split("\f").slice(0, expected.length);

  expected.forEach((target, index) => {
    const pageText = pageTexts[index] ?? "";
    expect(pageText).toContain(target.name);
    expect(pageText).toContain("ATLAS");
  });

  return bytes;
}

async function verifyRasterPages(
  result: Awaited<ReturnType<Client["callTool"]>>,
  expected: readonly (typeof elm)[],
  scale: number,
) {
  const { resource } = readPdf(result).content[0];
  expect(resource.uri).toMatch(/\.pdf$/);
  const bytes = Buffer.from(resource.blob, "base64");
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPages().map((item) => item.getSize())).toEqual(
    expected.map(({ width, height }) => ({ width: width * 0.75, height: height * 0.75 })),
  );

  const images = pdf.getPages().map((item) => {
    const resources = item.node.Resources()?.lookup(PDFName.of("XObject"), PDFDict);
    const key = resources?.keys()[0];

    if (!resources || !key) throw new Error("Missing page artwork");
    const image = resources.lookup(key);

    if (!(image instanceof PDFRawStream)) throw new Error("Missing image stream");

    const width = image.dict.lookup(PDFName.of("Width"), PDFNumber).asNumber();
    const height = image.dict.lookup(PDFName.of("Height"), PDFNumber).asNumber();
    const pixels = Buffer.from(decodePDFRawStream(image).decode());
    const center = (41 * scale * width + width - 41 * scale) * 3;

    return {
      width,
      height,
      fill: pixels.toString("hex", 0, 3),
      ink: pixels.toString("hex", center, center + 3),
    };
  });

  expect(images).toEqual(
    expected.map(({ width, height, fill, ink }) => ({
      width: width * scale,
      height: height * scale,
      fill,
      ink,
    })),
  );

  return bytes;
}

const name = "export_combined_pdf";

test("Atlas exports vector PDFs in canvas and request order with selectable text and exact page sizes", async ({
  page,
}, info) => {
  await openAtlas(page);
  await button(page, "Sage").click();
  await button(page, "Elm").click({ modifiers: ["ControlOrMeta"] });
  const { client } = await enable(page);

  try {
    await page.keyboard.press("Escape");
    const manifest = (await client.listTools()).tools.find((item) => item.name === name);
    expect(manifest?.annotations?.readOnlyHint).toBe(true);
    const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
    const before = await saved();
    const view = await invoke(client, "get_selection");
    await page.screenshot({ path: info.outputPath("atlas-canvas.png") });
    const nodeIds = ["Sage", "Elm", "Berry", "Sky"];
    const result = await client.callTool({ name, arguments: { nodeIds, quality: "high" } });
    expect(result.structuredContent).toMatchObject({
      pages: ["Elm", "Sage", "Sky", "Berry"].map((nodeId) => ({ nodeId, pageId: "land" })),
      order: "canvas",
      quality: "high",
      mode: "vector",
    });

    const bytes = await verifyVectorPages(
      result,
      [elm, sage, sky, berry],
      info.outputPath("atlas-vector.pdf"),
    );

    await info.attach("atlas.pdf", { body: bytes, contentType: "application/pdf" });

    const requested = await client.callTool({
      name,
      arguments: { nodeIds: ["Cove", ...nodeIds], order: "request" },
    });

    expect(requested.structuredContent).toMatchObject({
      pages: [{ nodeId: "Cove", pageId: "sea" }, ...nodeIds.map((nodeId) => ({ nodeId }))],
      order: "request",
      mode: "vector",
    });

    const alternate = await verifyVectorPages(
      requested,
      [cove, sage, elm, berry, sky],
      info.outputPath("atlas-request-vector.pdf"),
    );

    await info.attach("atlas-request.pdf", { body: alternate, contentType: "application/pdf" });
    const selected = await client.callTool({ name, arguments: {} });
    expect(selected.structuredContent).toMatchObject({
      pages: [{ nodeId: "Elm" }, { nodeId: "Sage" }],
      mode: "vector",
    });
    await verifyVectorPages(selected, [elm, sage], info.outputPath("atlas-selected.pdf"));
    expect(await invoke(client, "get_selection")).toEqual(view);
    expect(await saved()).toBe(before);
    await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test("Inspector PDF export downsamples embedded rasters across High/Medium/Low while preserving alpha and vector text", async ({
  page,
}, info) => {
  await page.goto("/");

  // Generate two high-resolution test PNGs inside the browser: one opaque photo-like pattern, one with alpha.
  const opaquePng = await page.evaluate(makeTestRasterInBrowser, false);
  const alphaPng = await page.evaluate(makeTestRasterInBrowser, true);

  const boardId = LayerId.make("poster");
  const pageId = PageId.make("p1");

  const file: DesignFile = {
    version: 2,
    name: "Poster",
    activePageId: pageId,
    pages: [
      {
        id: pageId,
        name: "Page 1",
        layers: [
          {
            ...newLayer(boardId, "Frame", { x: 0, y: 0, width: 320, height: 240 }),
            name: "Poster",
            fill: "#ffffff",
          },
          {
            ...newLayer(
              LayerId.make("photo"),
              "Rectangle",
              { x: 16, y: 16, width: 136, height: 96 },
              boardId,
            ),
            name: "Photo",
            fill: { kind: "image", src: opaquePng, width: 960, height: 480, fit: "cover" },
          },
          {
            ...newLayer(
              LayerId.make("badge"),
              "Rectangle",
              { x: 168, y: 16, width: 136, height: 96 },
              boardId,
            ),
            name: "Badge",
            fill: { kind: "image", src: alphaPng, width: 960, height: 480, fit: "contain" },
          },
          {
            ...newLayer(
              LayerId.make("headline"),
              "Text",
              { x: 16, y: 140, width: 288, height: 64 },
              boardId,
            ),
            name: "Headline",
            fill: "#112233",
            text: "Vector Headline 2026",
            bold: true,
            fontSize: 22,
          },
        ],
      },
    ],
  };

  await page.getByLabel("Open file").setInputFiles({
    name: "poster.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await button(page, "Poster").click();

  await page.getByLabel("Export format").selectOption("pdf");
  const qualitySelect = page.getByLabel("PDF quality");
  await expect(qualitySelect).toBeVisible();
  await expect(page.getByText(/Raster PDF \(browser fallback\)/i)).toHaveCount(0);

  async function downloadAt(quality: "high" | "medium" | "low") {
    await qualitySelect.selectOption(quality);
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download PDF", exact: true }).click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe("Poster.pdf");
    const outPath = info.outputPath("poster-" + quality + ".pdf");
    await download.saveAs(outPath);

    const bytes = await readPdfArtifact(outPath);
    const pdf = await PDFDocument.load(bytes);
    const size = pdf.getPages()[0]?.getSize();
    expect(size).toBeDefined();
    expect(Math.abs((size?.width ?? 0) - 320 * 0.75)).toBeLessThan(1);
    expect(Math.abs((size?.height ?? 0) - 240 * 0.75)).toBeLessThan(1);

    // Selectable text must remain extractable at every quality level.
    expect(extractPdfText(outPath)).toContain("Vector Headline 2026");

    const images = collectPageImages(pdf)[0] ?? [];

    return { bytes, images };
  }

  const high = await downloadAt("high");
  const medium = await downloadAt("medium");
  const low = await downloadAt("low");

  // Quality tiers downsample the embedded 960px raster relative to the 320px page width (640 / 480 / 320).
  expect(maxImageWidth(high.images)).toBeGreaterThan(maxImageWidth(medium.images));
  expect(maxImageWidth(medium.images)).toBeGreaterThan(maxImageWidth(low.images));
  expect(low.bytes.length).toBeLessThan(high.bytes.length);

  // Alpha image must preserve its soft mask in the PDF rather than flattening to opaque JPEG.
  expect(high.images.some((item) => item.hasSoftMask)).toBe(true);
  expect(low.images.some((item) => item.hasSoftMask)).toBe(true);
});

test("Plain browser without print host shows explicit labelled raster fallback and enforces PDF error guards", async ({
  page,
}, info) => {
  // Simulate a plain browser with no print host available.
  await page.route("**/print-pdf", (route) => route.fulfill({ status: 404 }));

  await openAtlas(page);

  // Inspector must explicitly label the raster browser fallback.
  await button(page, "Elm").click();
  await page.getByLabel("Export format").selectOption("pdf");
  await expect(page.getByText(/Raster PDF \(browser fallback\)/i)).toBeVisible();

  const fallbackDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF", exact: true }).click();
  const downloaded = await fallbackDownload;
  expect(downloaded.suggestedFilename()).toBe("Elm.pdf");
  const fallbackPath = info.outputPath("elm-fallback.pdf");
  await downloaded.saveAs(fallbackPath);
  expect(inspectPdfInfo(fallbackPath)).toMatch(/Pages:\s+1/);

  await page.keyboard.press("Escape");
  const { client } = await enable(page);

  try {
    const reject = async (args: Schema.JsonObject, code: string) => {
      const response = await client.callTool({ name, arguments: args });
      expect(response.isError).toBe(true);
      expect(response.structuredContent).toMatchObject({ code });
      expect(response.content).toEqual([expect.objectContaining({ type: "text" })]);
      await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
    };

    await reject({}, "NoArtboards");
    await reject({ nodeIds: [] }, "InvalidArguments");
    await reject({ nodeIds: ["Elm"], scale: 0 }, "InvalidArguments");
    await reject({ nodeIds: ["Elm", "Elm"] }, "DuplicateArtboard");
    await reject({ nodeIds: ["Elm", "unknown"] }, "NodeNotFound");
    await reject({ nodeIds: ["Elm", "Cove-sun"] }, "NotArtboard");
    await reject({ nodeIds: ["Elm", "hidden"] }, "NodeHidden");
    await reject({ nodeIds: ["Elm", "large"] }, "PdfTooLarge");

    const rasterResult = await client.callTool({
      name,
      arguments: { nodeIds: ["Sage", "Elm"], scale: 2 },
    });

    expect(rasterResult.structuredContent).toMatchObject({
      pages: [{ nodeId: "Elm" }, { nodeId: "Sage" }],
      order: "canvas",
      scale: 2,
      mode: "raster",
    });
    await verifyRasterPages(rasterResult, [elm, sage], 2);

    await page.context().route("**/pdf-worker.ts*", (route) => route.abort(), { times: 1 });
    await reject({ nodeIds: ["Cove"] }, "PdfFailed");
    await verifyRasterPages(
      await client.callTool({ name, arguments: { nodeIds: ["Cove"], scale: 3 } }),
      [cove],
      3,
    );
  } finally {
    await client.close();
  }
});

test("Vector PDF keeps selectable text with ordered filters, shadows, gradients and blend modes", async ({
  page,
}, info) => {
  const pageId = PageId.make("effects-page");
  const boardId = LayerId.make("effects-board");

  const file: DesignFile = {
    version: 2,
    name: "Effects PDF",
    activePageId: pageId,
    pages: [
      {
        id: pageId,
        name: "Effects",
        layers: [
          {
            ...newLayer(boardId, "Frame", { x: 0, y: 0, width: 320, height: 200 }),
            name: "Effects Board",
            fill: {
              kind: "linear",
              angle: 120,
              stops: [
                { position: 0, color: "#14213d", opacity: 1 },
                { position: 100, color: "#3a506b", opacity: 1 },
              ],
            },
            shadows: [
              {
                inset: false,
                visible: true,
                x: 0,
                y: 8,
                blur: 16,
                spread: 0,
                color: "#000000",
                opacity: 0.4,
              },
              {
                inset: true,
                visible: true,
                x: 0,
                y: 2,
                blur: 4,
                spread: 0,
                color: "#ffffff",
                opacity: 0.25,
              },
            ],
          },
          {
            ...newLayer(
              LayerId.make("effects-orb"),
              "Ellipse",
              { x: 210, y: 18, width: 90, height: 90 },
              boardId,
            ),
            fill: {
              kind: "radial",
              contour: "circle",
              x: 50,
              y: 50,
              stops: [
                { position: 0, color: "#fca311", opacity: 1 },
                { position: 100, color: "#e63946", opacity: 0.85 },
              ],
            },
            blendMode: "screen",
            filters: [
              { kind: "brightness", target: "layer", visible: true, value: 110, unit: "%" },
              { kind: "contrast", target: "layer", visible: true, value: 115, unit: "%" },
              { kind: "saturate", target: "layer", visible: true, value: 125, unit: "%" },
            ],
          },
          {
            ...newLayer(
              LayerId.make("effects-accent"),
              "Rectangle",
              { x: 20, y: 74, width: 64, height: 10 },
              boardId,
            ),
            fill: "#fca311",
            blendMode: "multiply",
          },
          {
            ...newLayer(
              LayerId.make("effects-glass"),
              "Frame",
              { x: 16, y: 80, width: 288, height: 100 },
              boardId,
            ),
            name: "Frosted Glass",
            fill: "#ffffff",
            fillOpacity: 0.2,
            filters: [{ kind: "blur", target: "backdrop", visible: true, value: 8, unit: "px" }],
          },
          {
            ...newLayer(LayerId.make("effects-unsupported-board"), "Frame", {
              x: 360,
              y: 0,
              width: 280,
              height: 160,
            }),
            name: "Blend Glass Board",
            fill: "#14213d",
          },
          {
            ...newLayer(
              LayerId.make("effects-blend-glass"),
              "Frame",
              { x: 24, y: 68, width: 220, height: 68 },
              LayerId.make("effects-unsupported-board"),
            ),
            name: "Multiply Glass",
            fill: "#ffffff",
            fillOpacity: 0.2,
            blendMode: "multiply",
            filters: [{ kind: "blur", target: "backdrop", visible: true, value: 8, unit: "px" }],
          },
          {
            ...newLayer(
              LayerId.make("effects-unsupported-text"),
              "Text",
              { x: 24, y: 20, width: 220, height: 34 },
              LayerId.make("effects-unsupported-board"),
            ),
            fill: "#ffffff",
            text: "Unsupported Backdrop Selectable",
            bold: true,
            fontSize: 15,
          },
          {
            ...newLayer(
              LayerId.make("effects-heading"),
              "Text",
              { x: 20, y: 24, width: 180, height: 52 },
              boardId,
            ),
            fill: "#ffffff",
            text: "Filter Gradient Headline",
            bold: true,
            fontSize: 20,
          },
          {
            ...newLayer(
              LayerId.make("effects-caption"),
              "Text",
              { x: 28, y: 118, width: 260, height: 42 },
              boardId,
            ),
            fill: "#ffffff",
            text: "Shadow Blend Selectable Copy",
            fontSize: 14,
          },
        ],
      },
    ],
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "effects.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(button(page, "Effects Board")).toBeVisible();

  const { client } = await enable(page);

  try {
    const response = await client.callTool({
      name,
      arguments: { nodeIds: [boardId], quality: "high" },
    });

    expect(response.isError).toBe(false);
    expect(response.structuredContent).toMatchObject({
      pages: [{ nodeId: boardId, width: 320, height: 200 }],
      mode: "vector",
    });

    const { resource } = readPdf(response).content[0];
    const bytes = Buffer.from(resource.blob, "base64");
    const outPath = info.outputPath("effects-vector.pdf");
    await writePdfArtifact(outPath, bytes);

    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    const size = pdf.getPages()[0]?.getSize();
    expect(Math.abs((size?.width ?? 0) - 320 * 0.75)).toBeLessThan(1);
    expect(Math.abs((size?.height ?? 0) - 200 * 0.75)).toBeLessThan(1);
    expect(inspectPdfInfo(outPath)).toMatch(/Pages:\s+1/);

    const extracted = extractPdfText(outPath).replaceAll(/\s+/g, " ");
    expect(extracted).toContain("Filter Gradient Headline");
    expect(extracted).toContain("Shadow Blend Selectable Copy");

    // Verify rendered PDF pixels: sharp sun above Frosted Glass (y=58), blurred inside (y=94).
    const renderedPng = renderPdfPagePng(outPath, 1, info.outputPath("effects-pdf-page1"), 192);

    const pngDataUrl =
      "data:image/png;base64," + (await readPdfArtifact(renderedPng)).toString("base64");

    const sharpRow = await page.evaluate(measurePngScanline, {
      dataUrl: pngDataUrl,
      yRatio: 58 / 200,
      xStartRatio: 180 / 320,
      xEndRatio: 255 / 320,
    });

    const blurredRow = await page.evaluate(measurePngScanline, {
      dataUrl: pngDataUrl,
      yRatio: 94 / 200,
      xStartRatio: 180 / 320,
      xEndRatio: 255 / 320,
    });

    expect(sharpRow.redSpan).toBeGreaterThan(80);
    expect(sharpRow.maxStep).toBeGreaterThan(35);
    expect(blurredRow.redSpan).toBeGreaterThan(40);
    expect(blurredRow.maxStep).toBeLessThan(sharpRow.maxStep * 0.45);

    // Unsupported backdrop filter (blend mode) reports a warning in MCP result and Inspector status.
    const warnResponse = await client.callTool({
      name,
      arguments: { nodeIds: ["effects-unsupported-board"], quality: "high" },
    });

    expect(warnResponse.isError).toBe(false);
    expect(warnResponse.structuredContent).toMatchObject({
      mode: "vector",
      warnings: [
        expect.stringContaining(
          "Backdrop filter on “Multiply Glass” could not be flattened for PDF (blend mode)",
        ),
      ],
    });

    const warnPdf = info.outputPath("effects-unsupported.pdf");
    await writePdfArtifact(
      warnPdf,
      Buffer.from(readPdf(warnResponse).content[0].resource.blob, "base64"),
    );
    expect(extractPdfText(warnPdf).replaceAll(/\s+/g, " ")).toContain(
      "Unsupported Backdrop Selectable",
    );
  } finally {
    await client.close();
  }

  await button(page, "Blend Glass Board").click();
  await page.getByLabel("Export format").selectOption("pdf");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF", exact: true }).click();
  const downloaded = await downloadPromise;
  const inspectorPdf = info.outputPath("effects-inspector-warning.pdf");
  await downloaded.saveAs(inspectorPdf);
  expect(extractPdfText(inspectorPdf).replaceAll(/\s+/g, " ")).toContain(
    "Unsupported Backdrop Selectable",
  );
  await expect(page.locator("output.status")).toContainText(
    "Backdrop filter on “Multiply Glass” could not be flattened for PDF (blend mode)",
  );
});

test("a PDF shows gradients in the colors of the canvas", async ({ page }, info) => {
  const board = LayerId.make("mixes");

  const strip = (label: string, y: number, fill: Layer["fill"]): Layer => ({
    ...newLayer(LayerId.make(label), "Rectangle", { x: 0, y, width: 300, height: 40 }, board),
    name: label,
    fill,
  });

  const ends = [
    { position: 0, color: "#ffff00", opacity: 1 },
    { position: 100, color: "#0000ff", opacity: 1 },
  ];

  const [yellow, blue] = ends;

  if (yellow === undefined || blue === undefined) throw new Error("Missing stops");

  const layers: readonly Layer[] = [
    { ...newLayer(board, "Frame", { x: 0, y: 0, width: 300, height: 240 }), name: "Mixes" },
    strip("sRGB", 0, { kind: "linear", angle: 90, stops: ends }),
    strip("OKLAB", 40, { kind: "linear", angle: 90, mix: "oklab", stops: ends }),
    strip("OKLCH", 80, {
      kind: "linear",
      angle: 90,
      mix: "oklch",
      stops: [{ ...yellow, hint: 30 }, blue],
    }),
    strip("Fade", 120, {
      kind: "linear",
      angle: 90,
      mix: "oklab",
      stops: [yellow, { ...blue, opacity: 0 }],
    }),
    strip("Wide color", 160, {
      kind: "linear",
      angle: 90,
      stops: [{ ...yellow, color: "oklch(0.96 0.2 109)" }, blue],
    }),
    {
      ...strip("Rings", 200, "#ffffff"),
      fillStack: {
        above: [
          {
            fillEnabled: true,
            fillOpacity: 1,
            fill: {
              kind: "radial",
              radius: { x: 50, y: 50 },
              x: 50,
              y: 50,
              mix: "oklab",
              stops: ends,
            },
          },
        ],
        below: [],
      },
    },
  ];

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "mixes.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Mixes", layers })),
  });
  await button(page, "Mixes").click();
  await page.keyboard.press("Escape");
  await page.mouse.move(2, 2);

  const shown = await page
    .locator(".camera > [data-id]")
    .screenshot({ path: info.outputPath("canvas.png") });

  await button(page, "Mixes").click();
  await page.getByLabel("Export format").selectOption("pdf");
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF", exact: true }).click();
  const file = info.outputPath("mixes.pdf");
  await (await pending).saveAs(file);
  const printed = renderPdfPagePng(file, 1, info.outputPath("mixes"), 96);

  const read = (png: Buffer) =>
    page.evaluate(async (data) => {
      const image = new Image();
      image.src = "data:image/png;base64," + data;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 300;
      canvas.height = 240;
      const ctx = canvas.getContext("2d");

      if (ctx === null) throw new Error("Missing canvas");
      ctx.drawImage(image, 0, 0, 300, 240);

      // The very middle of the rings is a point, which half a pixel moves.
      return [20, 60, 100, 140, 180, 220].flatMap((y) =>
        [50, 100, 140, 200, 250].flatMap((x) => Array.from(ctx.getImageData(x, y, 1, 1).data)),
      );
    }, png.toString("base64"));

  const canvas = await read(shown);
  const pdf = await read(await readPdfArtifact(printed));
  const worst = Math.max(...canvas.map((value, index) => Math.abs(value - (pdf[index] ?? 255))));
  expect(worst).toBeLessThanOrEqual(8);
});
