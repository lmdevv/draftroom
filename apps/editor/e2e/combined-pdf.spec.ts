import { buffer } from "node:stream/consumers";
import { expect, test, type Download, type Page } from "@playwright/test";
import { LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { PDFDocument } from "pdf-lib";

function artboard(
  id: string,
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fill: string,
  options?: { readonly hidden?: boolean; readonly empty?: boolean },
): readonly Layer[] {
  const frameId = LayerId.make(id);

  const frame: Layer = {
    ...newLayer(frameId, "Frame", { x, y, width, height }),
    name,
    fill,
    ...(options?.hidden === true && { hidden: true }),
  };

  if (options?.empty === true) return [frame];

  const badge: Layer = {
    ...newLayer(
      LayerId.make(id + "-badge"),
      "Rectangle",
      { x: 20, y: 20, width: 60, height: 40 },
      frameId,
    ),
    name: name + " badge",
    fill: "#f9c74f",
  };

  return [frame, badge];
}

const deck: Sheet = {
  version: 1,
  name: "Field Guide",
  layers: [
    // Stored out of canvas order on purpose to verify canvas ordering (top-to-bottom, left-to-right).
    ...artboard("sky", "Sky", 0, 260, 260, 180, "#153367"),
    ...artboard("sage", "Sage", 320, 0, 220, 150, "#1d6f5c"),
    ...artboard("elm", "Elm", 0, 0, 200, 140, "#173e31"),
    ...artboard("blank", "Blank", 600, 0, 180, 120, "#ffffff", { empty: true }),
    ...artboard("ghost", "Ghost", 320, 260, 240, 160, "#883745", { hidden: true }),
    {
      ...newLayer(LayerId.make("stray"), "Rectangle", { x: 600, y: 260, width: 80, height: 80 }),
      name: "Stray",
      fill: "#e2694a",
    },
    {
      ...newLayer(LayerId.make("chip"), "Rectangle", { x: 720, y: 260, width: 80, height: 80 }),
      name: "Chip",
      fill: "#3a46ed",
    },
  ],
};

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const status = (page: Page) => page.locator("output.status");

async function openDeck(page: Page) {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "field-guide.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(deck)),
  });
  await expect(button(page, "Elm")).toBeVisible();
}

async function collectDownloads(
  page: Page,
  count: number,
  trigger: () => Promise<void>,
): Promise<readonly { readonly name: string; readonly bytes: Buffer }[]> {
  const pending: Download[] = [];

  const handler = (download: Download) => {
    pending.push(download);
  };

  page.on("download", handler);

  try {
    await trigger();
    await expect.poll(() => pending.length, { timeout: 20_000 }).toBe(count);

    return await Promise.all(
      pending.map(async (item) => ({
        name: item.suggestedFilename(),
        bytes: await buffer(await item.createReadStream()),
      })),
    );
  } finally {
    page.off("download", handler);
  }
}

test("exports multiple selected frames as one canvas-ordered PDF or separate files and reports hidden and empty frames", async ({
  page,
}, info) => {
  await openDeck(page);

  // Select three frames in reverse canvas order: Sky, Sage, Elm.
  await button(page, "Sky").click();
  await button(page, "Sage").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Elm").click({ modifiers: ["ControlOrMeta"] });

  await field(page, "Export format").selectOption("pdf");
  await expect(field(page, "PDF files")).toHaveValue("combined");
  await expect(button(page, "Download combined PDF")).toBeVisible();
  await page.locator(".export-controls").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("combined-pdf-controls-1484x1066.png") });

  const combined = await collectDownloads(page, 1, () =>
    button(page, "Download combined PDF").click(),
  );

  expect(combined[0]?.name).toBe("Field Guide.pdf");
  const pdf = await PDFDocument.load(combined[0]?.bytes ?? new Uint8Array());
  expect(pdf.getPageCount()).toBe(3);

  // Pages follow canvas order: Elm (200x140 at 0,0), Sage (220x150 at 320,0), Sky (260x180 at 0,260).
  const sizes = pdf.getPages().map((pdfPage) => {
    const { width, height } = pdfPage.getSize();

    return [Math.round(width), Math.round(height)];
  });

  // PDF points are 72/96 (0.75) of CSS pixels.
  expect(sizes).toEqual([
    [150, 105],
    [165, 113],
    [195, 135],
  ]);
  await expect(status(page)).toContainText("Field Guide.pdf (3 pages)");

  // Switching PDF files to Separate PDFs downloads three individual files.
  await field(page, "PDF files").selectOption("separate");
  await expect(button(page, "Export 3 elements")).toBeVisible();

  const separate = await collectDownloads(page, 3, () => button(page, "Export 3 elements").click());
  expect(separate.map((file) => file.name).toSorted()).toEqual(["Elm.pdf", "Sage.pdf", "Sky.pdf"]);

  // Hidden and empty frames are reported clearly when exporting a combined PDF.
  await button(page, "Elm").click();
  await button(page, "Blank").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Ghost").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Replace mixed export settings").click();
  await field(page, "Export format").selectOption("pdf");
  await field(page, "PDF files").selectOption("combined");

  const withWarnings = await collectDownloads(page, 1, () =>
    button(page, "Download combined PDF").click(),
  );

  const warnedPdf = await PDFDocument.load(withWarnings[0]?.bytes ?? new Uint8Array());
  expect(warnedPdf.getPageCount()).toBe(2);
  await expect(status(page)).toContainText("Skipped hidden frame: Ghost.");
  await expect(status(page)).toContainText("Empty frame: Blank.");

  // Layers that are not artboards cannot share a PDF, so each one downloads as its own file.
  await button(page, "Stray").click();
  await button(page, "Chip").click({ modifiers: ["ControlOrMeta"] });
  await field(page, "Export format").selectOption("pdf");
  await expect(field(page, "PDF files")).toHaveCount(0);
  const single = await collectDownloads(page, 2, () => button(page, "Export 2 elements").click());
  expect(single.map((file) => file.name).toSorted()).toEqual(["Chip.pdf", "Stray.pdf"]);
});
