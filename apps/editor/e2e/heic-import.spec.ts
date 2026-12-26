import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { button, enable, invoke } from "./mcp-client.ts";

const fixturesDir = resolve(import.meta.dirname, "fixtures");

async function loadFixture(name: string) {
  return readFile(resolve(fixturesDir, name));
}

type QuadrantSamples = {
  readonly width: number;
  readonly height: number;
  readonly tl: readonly [number, number, number];
  readonly tr: readonly [number, number, number];
  readonly bl: readonly [number, number, number];
  readonly br: readonly [number, number, number];
};

/** Inspect the decoded PNG data URL stored on a layer's background image at all four quadrants. */
async function sampleLayerImage(page: Page, layerName: string): Promise<QuadrantSamples> {
  const locator = page.locator('[data-name="' + layerName + '"]');
  await expect(locator).toBeVisible();

  return locator.evaluate(async (el) => {
    const bg = getComputedStyle(el).backgroundImage;
    const match = /data:image\/png;base64,[A-Za-z0-9+/]+=*/.exec(bg);

    if (match === null) throw new Error("Expected decoded PNG image fill, got: " + bg.slice(0, 80));

    const img = new Image();
    img.src = match[0];
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");

    if (ctx === null) throw new Error("Missing 2D context");
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

    const at = (x: number, y: number): readonly [number, number, number] => {
      const idx = (y * canvas.width + x) * 4;

      return [data[idx] ?? 0, data[idx + 1] ?? 0, data[idx + 2] ?? 0];
    };

    return {
      width: canvas.width,
      height: canvas.height,
      tl: at(10, 10),
      tr: at(canvas.width - 10, 10),
      bl: at(10, canvas.height - 10),
      br: at(canvas.width - 10, canvas.height - 10),
    };
  });
}

function expectRotatedUpright(samples: QuadrantSamples) {
  // quad-rot90-exif.heic: coded 64x48, irot=1 (90 CCW) + EXIF=8 -> 48x64:
  // TL=Green, TR=Yellow, BL=Red, BR=Blue
  expect(samples.width).toBe(48);
  expect(samples.height).toBe(64);
  expect(samples.tl[1]).toBeGreaterThan(150);
  expect(samples.tl[0]).toBeLessThan(80);
  expect(samples.tr[0]).toBeGreaterThan(180);
  expect(samples.tr[1]).toBeGreaterThan(160);
  expect(samples.bl[0]).toBeGreaterThan(170);
  expect(samples.bl[2]).toBeLessThan(80);
  expect(samples.br[2]).toBeGreaterThan(170);
  expect(samples.br[0]).toBeLessThan(80);
}

test("imports HEIC via file open with single-applied orientation, survives reload, and loads decoder lazily", async ({
  page,
}, info) => {
  const workerRequests: string[] = [];

  page.on("request", (req) => {
    if (req.url().includes("heic-worker") || req.url().includes("libheif")) {
      workerRequests.push(req.url());
    }
  });

  await page.goto("/");
  await button(page, "New document").click();

  // Before any HEIC file is imported, the HEIC decoder must not be loaded.
  expect(workerRequests).toHaveLength(0);

  const rotatedBytes = await loadFixture("quad-rot90-exif.heic");

  await page.getByLabel("Open file").setInputFiles({
    name: "PortraitShot.heic",
    mimeType: "image/heic",
    buffer: rotatedBytes,
  });

  const beforeReload = await sampleLayerImage(page, "PortraitShot");
  expectRotatedUpright(beforeReload);
  expect(workerRequests.length).toBeGreaterThan(0);

  await page.screenshot({ path: info.outputPath("heic-imported.png") });

  // Reload and confirm decoded image survives with identical orientation and pixels.
  await page.reload();
  const afterReload = await sampleLayerImage(page, "PortraitShot");
  expectRotatedUpright(afterReload);
  await page.screenshot({ path: info.outputPath("heic-reloaded.png") });
});

test("imports HEIC and HEIF via drag-and-drop, clipboard paste, and image fill replacement", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "New document").click();

  const normalBytes = await loadFixture("quad-normal.heic");
  const mirrorBytes = await loadFixture("quad-mirror.heif");
  const rotatedBytes = await loadFixture("quad-rot90-exif.heic");

  // 1. Drag and drop quad-normal.heic onto the canvas
  const stage = page.locator(".stage");
  const box = await stage.boundingBox();

  if (box === null) throw new Error("Stage missing");

  const dropTransfer = await page.evaluateHandle(
    ({ data }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(data)], "DroppedPhoto.heic", { type: "image/heic" }));

      return dt;
    },
    { data: Array.from(normalBytes) },
  );

  await stage.dispatchEvent("drop", {
    dataTransfer: dropTransfer,
    clientX: Math.round(box.x + box.width * 0.45),
    clientY: Math.round(box.y + box.height * 0.45),
  });

  const dropped = await sampleLayerImage(page, "DroppedPhoto");
  expect(dropped.width).toBe(64);
  expect(dropped.height).toBe(48);
  expect(dropped.tl[0]).toBeGreaterThan(170); // Red TL
  expect(dropped.tr[1]).toBeGreaterThan(150); // Green TR
  expect(dropped.bl[2]).toBeGreaterThan(170); // Blue BL
  expect(dropped.br[0]).toBeGreaterThan(180); // Yellow BR

  // 2. Clipboard paste quad-mirror.heif
  const pasteTransfer = await page.evaluateHandle(
    ({ data }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(data)], "PastedMirror.heif", { type: "image/heif" }));

      return dt;
    },
    { data: Array.from(mirrorBytes) },
  );

  await page.evaluate((dt) => {
    const event = new ClipboardEvent("paste", {
      clipboardData: dt,
      bubbles: true,
      cancelable: true,
    });

    window.dispatchEvent(event);
  }, pasteTransfer);

  const pasted = await sampleLayerImage(page, "PastedMirror");
  expect(pasted.width).toBe(64);
  expect(pasted.height).toBe(48);
  expect(pasted.tl[1]).toBeGreaterThan(150); // Green TL (mirrored)
  expect(pasted.tr[0]).toBeGreaterThan(170); // Red TR (mirrored)

  // 3. Replace image fill on the selected layer using Image fill file picker
  await page.getByLabel("Image fill file").setInputFiles({
    name: "ReplacedFill.heic",
    mimeType: "image/heic",
    buffer: rotatedBytes,
  });

  await expect(page.getByText("48 × 64 px")).toBeVisible();
  const replaced = await sampleLayerImage(page, "PastedMirror");
  expectRotatedUpright(replaced);
});

test("imports HEIC images through MCP write_html", async ({ page }) => {
  await page.goto("/");
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    const rotatedBytes = await loadFixture("quad-rot90-exif.heic");
    const dataUrl = "data:image/heic;base64," + rotatedBytes.toString("base64");

    await invoke(client, "write_html", {
      mode: "insert-children",
      targetNodeId: "poster",
      html:
        '<img layer-name="McpHeicPhoto" src="' + dataUrl + '" style="width:48px;height:64px" />',
    });

    const sampled = await sampleLayerImage(page, "McpHeicPhoto");
    expectRotatedUpright(sampled);
  } finally {
    await client.close();
  }
});

test("reports a clear error for damaged HEIC files without adding a broken layer", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();

  // Truncated valid ftyp header followed by garbage bytes
  const damagedBytes = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0x00, 0x00, 0x00, 0x00,
    0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63, 0xff, 0x00, 0xde, 0xad, 0xbe, 0xef,
  ]);

  await page.getByLabel("Open file").setInputFiles({
    name: "Damaged.heic",
    mimeType: "image/heic",
    buffer: damagedBytes,
  });

  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Could not decode HEIC image. The file appears damaged or unsupported." }),
  ).toBeVisible();

  await expect(page.locator('[data-name="Damaged"]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("heic-damaged-error.png") });
});
