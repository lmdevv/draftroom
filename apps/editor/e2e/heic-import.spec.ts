import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { button, enable, invoke } from "./mcp-client.ts";

const fixturesDir = resolve(import.meta.dirname, "fixtures");

async function loadFixture(name: string) {
  return readFile(resolve(fixturesDir, name));
}

/** What the substitute decoder saw. A test reads it to check setup and cleanup. */
type DecoderLog = {
  readonly codecs: string[];
  readonly chunks: { readonly type: string; readonly bytes: number }[];
  framesMade: number;
  framesClosed: number;
  decodersOpen: number;
};

declare global {
  var heicDecoderLog: DecoderLog;
}

type SubstituteMode = "paint" | "fail" | "stall";

/**
 * Replace the browser's VideoDecoder before the page loads. No HEVC is decoded: the substitute
 * ignores the bitstream and paints the picture the fixtures were encoded from, red and green above
 * blue and yellow. Everything around it is real, including the file reader, frames and canvas.
 * `fail` reports a decoding error after one frame. `stall` delivers one frame and never finishes.
 */
async function substituteDecoder(page: Page, mode: SubstituteMode = "paint") {
  await page.addInitScript((behavior) => {
    const log: DecoderLog = {
      codecs: [],
      chunks: [],
      framesMade: 0,
      framesClosed: 0,
      decodersOpen: 0,
    };

    globalThis.heicDecoderLog = log;

    class CountedFrame extends VideoFrame {
      override close() {
        log.framesClosed += 1;
        super.close();
      }
    }

    class SubstituteDecoder {
      static isConfigSupported(config: VideoDecoderConfig) {
        return Promise.resolve({ supported: config.codec.startsWith("hvc1."), config });
      }

      state: CodecState = "unconfigured";
      // Not #private: the test compiler rewrites those to helpers that the page does not have.
      readonly init: VideoDecoderInit;
      size = { width: 0, height: 0 };

      constructor(init: VideoDecoderInit) {
        this.init = init;
        log.decodersOpen += 1;
      }

      configure(config: VideoDecoderConfig) {
        this.state = "configured";
        this.size = { width: config.codedWidth ?? 0, height: config.codedHeight ?? 0 };
        log.codecs.push(config.codec);
      }

      decode(chunk: EncodedVideoChunk) {
        const { width, height } = this.size;
        const { timestamp } = chunk;
        log.chunks.push({ type: chunk.type, bytes: chunk.byteLength });
        const pixels = new Uint8Array(width * height * 4);

        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const right = x >= width / 2;
            const upper = right ? [0, 255, 0, 255] : [255, 0, 0, 255];
            const lower = right ? [255, 255, 0, 255] : [0, 0, 255, 255];
            pixels.set(y < height / 2 ? upper : lower, (y * width + x) * 4);
          }
        }

        setTimeout(() => {
          if (this.state === "closed") return;
          log.framesMade += 1;

          this.init.output(
            new CountedFrame(pixels, {
              format: "RGBA",
              codedWidth: width,
              codedHeight: height,
              timestamp,
            }),
          );
        }, 0);
      }

      flush() {
        if (behavior === "stall") return new Promise<void>(() => undefined);

        return new Promise<void>((finish, reject) => {
          setTimeout(() => {
            if (behavior === "paint") {
              finish();

              return;
            }

            // Browsers close the decoder and refuse the flush before they report the error.
            this.close();
            reject(new DOMException("Aborted", "AbortError"));
            this.init.error(new DOMException("Decoding error", "EncodingError"));
          }, 0);
        });
      }

      close() {
        if (this.state === "closed") throw new DOMException("Closed", "InvalidStateError");
        this.state = "closed";
        log.decodersOpen -= 1;
      }
    }

    Object.defineProperty(globalThis, "VideoDecoder", { value: SubstituteDecoder });
  }, mode);
}

/** Every frame and decoder that was opened must be closed again. */
async function expectReleased(page: Page) {
  const log = await page.evaluate(() => globalThis.heicDecoderLog);
  expect(log.framesMade).toBeGreaterThan(0);
  expect(log.framesClosed).toBe(log.framesMade);
  expect(log.decodersOpen).toBe(0);

  return log;
}

const damagedMessage = "Could not decode HEIC image. The file appears damaged or unsupported.";

async function openHeic(page: Page, name: string, buffer: Buffer) {
  await page.getByLabel("Open file").setInputFiles({ name, mimeType: "image/heic", buffer });
}

type QuadrantSamples = {
  readonly width: number;
  readonly height: number;
  readonly tl: readonly [number, number, number];
  readonly tr: readonly [number, number, number];
  readonly bl: readonly [number, number, number];
  readonly br: readonly [number, number, number];
};

/** Read all four quadrants of an image data URL. */
async function sampleImage(page: Page, source: string): Promise<QuadrantSamples> {
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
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
  }, source);
}

/** Inspect the decoded JPEG data URL stored on a layer's background image at all four quadrants. */
async function sampleLayerImage(page: Page, layerName: string): Promise<QuadrantSamples> {
  const locator = page.locator('[data-name="' + layerName + '"]');
  await expect(locator).toBeVisible();
  const background = await locator.evaluate((el) => getComputedStyle(el).backgroundImage);
  const match = /data:image\/jpeg;base64,[A-Za-z0-9+/]+=*/.exec(background);

  if (match === null)
    throw new Error("Expected a decoded JPEG image fill, got: " + background.slice(0, 80));

  return sampleImage(page, match[0]);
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

test("imports a HEIC photo upright, then undoes, reloads and exports it as PNG", async ({
  page,
}, info) => {
  await substituteDecoder(page);
  await page.goto("/");
  await button(page, "New document").click();
  await openHeic(page, "PortraitShot.heic", await loadFixture("quad-rot90-exif.heic"));
  expectRotatedUpright(await sampleLayerImage(page, "PortraitShot"));

  const log = await expectReleased(page);
  expect(log.codecs).toEqual(["hvc1.1.6.L30.90"]);
  expect(log.chunks).toHaveLength(1);
  expect(log.chunks[0]?.type).toBe("key");
  await page.screenshot({ path: info.outputPath("heic-imported.png") });

  const layer = page.locator('[data-name="PortraitShot"]');
  await button(page, "Undo").click();
  await expect(layer).toHaveCount(0);
  await button(page, "Redo").click();
  expectRotatedUpright(await sampleLayerImage(page, "PortraitShot"));

  // The stored picture is a JPEG, so reopening the document needs no HEIC decoder.
  await page.reload();
  expectRotatedUpright(await sampleLayerImage(page, "PortraitShot"));
  expect(await page.evaluate(() => globalThis.heicDecoderLog.codecs)).toEqual([]);

  await layer.click();
  await page.getByLabel("Export scale").selectOption("1");
  const pending = page.waitForEvent("download");
  await button(page, "Download PNG").click();
  const output = info.outputPath("PortraitShot.png");
  await (await pending).saveAs(output);
  const png = "data:image/png;base64," + (await readFile(output)).toString("base64");
  expectRotatedUpright(await sampleImage(page, png));
});

test("imports HEIC and HEIF via drag-and-drop, clipboard paste, and image fill replacement", async ({
  page,
}) => {
  await substituteDecoder(page);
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
  await substituteDecoder(page);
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

  await openHeic(page, "Damaged.heic", damagedBytes);
  await expect(page.getByRole("status").filter({ hasText: damagedMessage })).toBeVisible();
  await expect(page.locator('[data-name="Damaged"]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("heic-damaged-error.png") });
});

test("releases the decoder and reports damage when decoding fails partway", async ({ page }) => {
  await substituteDecoder(page, "fail");
  await page.goto("/");
  await button(page, "New document").click();
  await openHeic(page, "Broken.heic", await loadFixture("quad-normal.heic"));
  await expect(page.getByRole("status").filter({ hasText: damagedMessage })).toBeVisible();
  await expect(page.locator('[data-name="Broken"]')).toHaveCount(0);
  await expectReleased(page);
});

test("stops and releases a decoder that never finishes", async ({ page }) => {
  await substituteDecoder(page, "stall");
  await page.goto("/");
  await button(page, "New document").click();
  await openHeic(page, "Stalled.heic", await loadFixture("quad-normal.heic"));

  // The real time limit is 15 seconds.
  await expect(
    page.getByRole("status").filter({ hasText: "Timed out decoding HEIC image." }),
  ).toBeVisible({ timeout: 25_000 });

  await expect(page.locator('[data-name="Stalled"]')).toHaveCount(0);
  await expectReleased(page);
});

test("says the browser cannot open HEIC when it has no HEVC decoder", async ({ page }, info) => {
  await page.goto("/");

  const supported = await page.evaluate(async () => {
    if (!("VideoDecoder" in globalThis)) return false;
    const support = await VideoDecoder.isConfigSupported({ codec: "hvc1.1.6.L30.90" });

    return support.supported === true;
  });

  test.skip(supported, "This browser has a real HEVC decoder.");
  await button(page, "New document").click();
  await openHeic(page, "Unsupported.heic", await loadFixture("quad-normal.heic"));

  await expect(
    page.getByRole("status").filter({
      hasText:
        "This browser can't open HEIC photos. Try Chrome on a Mac, or convert the photo to JPEG first.",
    }),
  ).toBeVisible();

  await expect(page.locator('[data-name="Unsupported"]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("heic-unsupported.png") });
});
