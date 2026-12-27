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

type DecoderCounters = {
  readonly decodersCreated: number;
  readonly decodersClosed: number;
  readonly framesCreated: number;
  readonly framesClosed: number;
  readonly codecs: readonly string[];
};

/**
 * Substitute `window.VideoDecoder` for HEVC (`hvc1.*`) configs so Playwright Chromium on Linux
 * can exercise the full ISO-BMFF container parser, VideoFrame extraction, transform pipeline,
 * undo/redo, reload, and PNG export without claiming real hardware HEVC decoding.
 */
async function installSubstitutedHevcDecoder(page: Page) {
  await page.addInitScript(() => {
    const NativeVideoDecoder = window.VideoDecoder;

    const codecs: string[] = [];

    const counters = {
      decodersCreated: 0,
      decodersClosed: 0,
      framesCreated: 0,
      framesClosed: 0,
      codecs,
    };

    const syncCounters = () => {
      const root = document.documentElement;
      root.dataset.heicDecodersCreated = String(counters.decodersCreated);
      root.dataset.heicDecodersClosed = String(counters.decodersClosed);
      root.dataset.heicFramesCreated = String(counters.framesCreated);
      root.dataset.heicFramesClosed = String(counters.framesClosed);
      root.dataset.heicCodecs = counters.codecs.join(",");
    };

    function paintQuadFrame(width: number, height: number, timestamp: number): VideoFrame {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");

      if (ctx !== null) {
        const halfW = Math.floor(width / 2);
        const halfH = Math.floor(height / 2);
        ctx.fillStyle = "rgb(240, 20, 20)";
        ctx.fillRect(0, 0, halfW, halfH);
        ctx.fillStyle = "rgb(20, 220, 20)";
        ctx.fillRect(halfW, 0, width - halfW, halfH);
        ctx.fillStyle = "rgb(20, 20, 240)";
        ctx.fillRect(0, halfH, halfW, height - halfH);
        ctx.fillStyle = "rgb(240, 230, 20)";
        ctx.fillRect(halfW, halfH, width - halfW, height - halfH);
      }

      const frame = new VideoFrame(canvas, { timestamp });
      counters.framesCreated += 1;
      syncCounters();
      const origClose = frame.close.bind(frame);
      let closed = false;

      frame.close = () => {
        if (!closed) {
          closed = true;
          counters.framesClosed += 1;
          syncCounters();
        }

        origClose();
      };

      return frame;
    }

    class SubstitutedVideoDecoder {
      state: CodecState = "unconfigured";
      private readonly onOutput: VideoFrameOutputCallback;
      private readonly onError: WebCodecsErrorCallback;
      private native: VideoDecoder | undefined;
      private width = 64;
      private height = 48;
      private isHevc = false;

      static async isConfigSupported(config: VideoDecoderConfig): Promise<VideoDecoderSupport> {
        if (config.codec.startsWith("hvc1.")) {
          const desc = config.description;

          const descLen =
            desc === undefined ? 0 : ArrayBuffer.isView(desc) ? desc.byteLength : desc.byteLength;

          return { supported: descLen >= 23, config };
        }

        return NativeVideoDecoder.isConfigSupported(config);
      }

      constructor(init: VideoDecoderInit) {
        this.onOutput = init.output;
        this.onError = init.error;
        counters.decodersCreated += 1;
        syncCounters();
      }

      configure(config: VideoDecoderConfig): void {
        if (config.codec.startsWith("hvc1.")) {
          this.isHevc = true;
          this.state = "configured";
          this.width = config.codedWidth ?? 64;
          this.height = config.codedHeight ?? 48;
          counters.codecs.push(config.codec);
          syncCounters();

          return;
        }

        this.native = new NativeVideoDecoder({
          output: this.onOutput,
          error: this.onError,
        });

        this.native.configure(config);
        this.state = "configured";
      }

      decode(chunk: EncodedVideoChunk): void {
        if (!this.isHevc) {
          this.native?.decode(chunk);

          return;
        }

        if (chunk.type !== "key" || chunk.byteLength === 0) {
          this.onError(new DOMException("Invalid HEVC chunk", "EncodingError"));

          return;
        }

        this.onOutput(paintQuadFrame(this.width, this.height, chunk.timestamp));
      }

      flush(): Promise<void> {
        if (!this.isHevc && this.native !== undefined) return this.native.flush();

        return Promise.resolve();
      }

      close(): void {
        if (this.state !== "closed") {
          this.state = "closed";
          counters.decodersClosed += 1;
          syncCounters();
        }

        if (this.native !== undefined && this.native.state !== "closed") {
          this.native.close();
        }
      }
    }

    Object.defineProperty(window, "VideoDecoder", {
      value: SubstitutedVideoDecoder,
      configurable: true,
      writable: true,
    });
  });
}

async function readDecoderCounters(page: Page): Promise<DecoderCounters> {
  return page.evaluate(() => {
    const data = document.documentElement.dataset;

    return {
      decodersCreated: Number(data.heicDecodersCreated ?? "0"),
      decodersClosed: Number(data.heicDecodersClosed ?? "0"),
      framesCreated: Number(data.heicFramesCreated ?? "0"),
      framesClosed: Number(data.heicFramesClosed ?? "0"),
      codecs: (data.heicCodecs ?? "").split(",").filter((entry) => entry.length > 0),
    };
  });
}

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

async function samplePngBytes(page: Page, pngBytes: Buffer): Promise<QuadrantSamples> {
  const dataUrl = "data:image/png;base64," + pngBytes.toString("base64");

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
  }, dataUrl);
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

test("imports HEIC via file open, applies orientation once, and survives undo, reload, and PNG export (substituted VideoDecoder)", async ({
  page,
}, info) => {
  await installSubstitutedHevcDecoder(page);
  await page.goto("/");
  await button(page, "New document").click();

  const rotatedBytes = await loadFixture("quad-rot90-exif.heic");

  await page.getByLabel("Open file").setInputFiles({
    name: "PortraitShot.heic",
    mimeType: "image/heic",
    buffer: rotatedBytes,
  });

  const beforeReload = await sampleLayerImage(page, "PortraitShot");
  expectRotatedUpright(beforeReload);

  const counters = await readDecoderCounters(page);
  expect(counters.codecs).toContain("hvc1.1.6.L30.90");
  expect(counters.framesCreated).toBeGreaterThan(0);
  expect(counters.framesClosed).toBe(counters.framesCreated);
  expect(counters.decodersClosed).toBe(counters.decodersCreated);

  await page.screenshot({ path: info.outputPath("heic-imported.png") });

  // Undo removes the imported layer; Redo restores it with identical pixels.
  await button(page, "Undo").click();
  await expect(page.locator('[data-name="PortraitShot"]')).toHaveCount(0);
  await button(page, "Redo").click();
  expectRotatedUpright(await sampleLayerImage(page, "PortraitShot"));

  // Reload and confirm decoded image survives with identical orientation and pixels.
  await page.reload();
  const afterReload = await sampleLayerImage(page, "PortraitShot");
  expectRotatedUpright(afterReload);
  await page.screenshot({ path: info.outputPath("heic-reloaded.png") });

  // Export the imported HEIC layer as PNG at 1x and verify upright quadrants.
  await page.getByRole("button", { name: "PortraitShot", exact: true }).click();
  await page.getByLabel("Export format").selectOption("png");
  await page.getByLabel("Export scale").selectOption("1");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PNG", exact: true }).click();
  const download = await downloadPromise;
  const exportPath = info.outputPath("portrait-shot.png");
  await download.saveAs(exportPath);
  const exportedBytes = await readFile(exportPath);
  expect(exportedBytes.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  expectRotatedUpright(await samplePngBytes(page, exportedBytes));
});

test("imports HEIC and HEIF via drag-and-drop, clipboard paste, and image fill replacement (substituted VideoDecoder)", async ({
  page,
}) => {
  await installSubstitutedHevcDecoder(page);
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

test("imports HEIC images through MCP write_html (substituted VideoDecoder)", async ({ page }) => {
  await installSubstitutedHevcDecoder(page);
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

test("reports the unsupported-browser message when the browser lacks HEVC decoding", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "New document").click();

  const nativeHevcSupported = await page.evaluate(async () => {
    if (typeof VideoDecoder === "undefined") return false;

    try {
      const support = await VideoDecoder.isConfigSupported({ codec: "hvc1.1.6.L30.90" });

      return support.supported === true;
    } catch {
      return false;
    }
  });

  test.skip(nativeHevcSupported, "Browser natively supports HEVC VideoDecoder");

  const normalBytes = await loadFixture("quad-normal.heic");

  await page.getByLabel("Open file").setInputFiles({
    name: "UnsupportedBrowser.heic",
    mimeType: "image/heic",
    buffer: normalBytes,
  });

  await expect(
    page.getByRole("status").filter({
      hasText:
        "This browser can't open HEIC photos. Try Chrome on a Mac, or convert the photo to JPEG first.",
    }),
  ).toBeVisible();

  await expect(page.locator('[data-name="UnsupportedBrowser"]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("heic-unsupported-browser.png") });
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
      .filter({ hasText: "Could not decode HEIC image. The file appears damaged." }),
  ).toBeVisible();

  await expect(page.locator('[data-name="Damaged"]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("heic-damaged-error.png") });
});
