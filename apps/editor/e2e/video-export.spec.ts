import { readFile } from "node:fs/promises";
import { defaultShaderFill, LayerId, newLayer, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { encodeGif } from "../src/gif-encoder.ts";
import { packed, stackItems, stackLayer } from "./overlap-fixture.ts";

const format = (page: Page) => page.getByLabel("Export format");

const scale = (page: Page) => page.getByLabel("Export scale");

const durationField = (page: Page) => page.getByLabel("Video duration");

const fpsField = (page: Page) => page.getByLabel("Frame rate");

type SamplePoint = { readonly x: number; readonly y: number };

type DecodedFrameSample = {
  readonly time: number;
  readonly pixels: readonly (readonly [number, number, number, number])[];
  readonly averageRgb: readonly [number, number, number];
};

type VideoInspection = {
  readonly width: number;
  readonly height: number;
  readonly duration: number;
  readonly readyState: number;
  readonly samples: readonly DecodedFrameSample[];
};

async function openAndSelect(page: Page, sheet: Sheet, targetName: string) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "video-fixture.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await page.getByRole("button", { name: targetName, exact: true }).click();
  await expect(format(page)).toHaveValue("png");
  await page.evaluate(() => document.fonts.ready);
}

async function downloadMp4(page: Page, filename: string): Promise<string> {
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download MP4", exact: true }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe(filename);
  const path = test.info().outputPath(filename);
  await download.saveAs(path);

  return path;
}

async function inspectVideoFile(
  page: Page,
  filePath: string,
  times: readonly number[],
  points: readonly SamplePoint[],
): Promise<VideoInspection> {
  const bytes = await readFile(filePath);
  // Check top-level ISO-BMFF ftyp box signature
  expect(bytes.subarray(4, 8).toString("ascii")).toBe("ftyp");

  return page.evaluate(
    async ({ base64, probeTimes, probePoints }) => {
      const binary = atob(base64);
      const data = new Uint8Array(binary.length);

      for (let i = 0; i < binary.length; i += 1) data[i] = binary.charCodeAt(i);

      const blob = new Blob([data], { type: "video/mp4" });
      const url = URL.createObjectURL(blob);
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      video.style.position = "fixed";
      video.style.left = "-9999px";
      video.style.width = "1px";
      video.style.height = "1px";
      video.style.opacity = "0";
      video.style.pointerEvents = "none";
      document.body.append(video);
      video.src = url;

      try {
        await new Promise<void>((resolve, reject) => {
          video.addEventListener("loadeddata", () => resolve(), { once: true });
          video.addEventListener("error", () => reject(new Error("Video playback failed")), {
            once: true,
          });
        });

        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });

        if (ctx === null) throw new Error("2D context missing");

        const samples: DecodedFrameSample[] = [];

        const drawPresentedFrame = async (): Promise<Uint8ClampedArray> => {
          const readFrame = async (attempt: number): Promise<Uint8ClampedArray> => {
            if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
              await new Promise<void>((resolve) => {
                video.addEventListener("canplay", () => resolve(), { once: true });
              });
            }

            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(video, 0, 0);
            const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

            if ((pixels[3] ?? 0) > 0 || attempt >= 30) return pixels;

            await new Promise<void>((resolve) => {
              requestAnimationFrame(() => resolve());
            });

            return readFrame(attempt + 1);
          };

          return readFrame(0);
        };

        const captureAt = async (index: number): Promise<void> => {
          const t = probeTimes[index];

          if (t === undefined) return;
          const targetTime = Math.min(Math.max(0, t), Math.max(0, video.duration - 0.01));

          if (Math.abs(video.currentTime - targetTime) > 0.002) {
            await new Promise<void>((resolve, reject) => {
              video.addEventListener("seeked", () => resolve(), { once: true });
              video.addEventListener("error", () => reject(new Error("Video seek failed")), {
                once: true,
              });
              video.currentTime = targetTime;
            });
          }

          const img = await drawPresentedFrame();
          let sumR = 0;
          let sumG = 0;
          let sumB = 0;
          const totalPx = canvas.width * canvas.height;

          for (let i = 0; i < img.length; i += 4) {
            sumR += img[i] ?? 0;
            sumG += img[i + 1] ?? 0;
            sumB += img[i + 2] ?? 0;
          }

          const picked: (readonly [number, number, number, number])[] = probePoints.map((pt) => {
            const px = Math.min(canvas.width - 1, Math.max(0, Math.round(pt.x)));
            const py = Math.min(canvas.height - 1, Math.max(0, Math.round(pt.y)));
            const idx = (py * canvas.width + px) * 4;

            return [
              img[idx] ?? 0,
              img[idx + 1] ?? 0,
              img[idx + 2] ?? 0,
              img[idx + 3] ?? 0,
            ] as const;
          });

          samples.push({
            time: targetTime,
            pixels: picked,
            averageRgb: [sumR / totalPx, sumG / totalPx, sumB / totalPx],
          });

          await captureAt(index + 1);
        };

        await captureAt(0);

        return {
          width: video.videoWidth,
          height: video.videoHeight,
          duration: video.duration,
          readyState: video.readyState,
          samples,
        };
      } finally {
        video.remove();
        URL.revokeObjectURL(url);
      }
    },
    { base64: bytes.toString("base64"), probeTimes: times, probePoints: points },
  );
}

test("exports an animated shader as playable MP4 honoring duration, size, fps, and exact-time motion", async ({
  page,
}, info) => {
  const shaderLayer = {
    ...newLayer(LayerId.make("shader-box"), "Rectangle", { x: 40, y: 40, width: 200, height: 140 }),
    name: "Aurora",
    fill: { ...defaultShaderFill("mesh-gradient"), speed: 3 },
  };

  await openAndSelect(page, { version: 1, name: "ShaderVideo", layers: [shaderLayer] }, "Aurora");

  // Capture static t=0 PNG reference first
  await scale(page).selectOption("1");
  const refPending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PNG", exact: true }).click();
  const refPath = info.outputPath("Aurora-t0.png");
  await (await refPending).saveAs(refPath);
  const refPngBytes = await readFile(refPath);

  await format(page).selectOption("mp4");
  await durationField(page).fill("1");
  await durationField(page).press("Enter");
  await fpsField(page).selectOption("24");
  await page.locator(".export-controls").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("video-export-panel.png") });

  const mp4Path = await downloadMp4(page, "Aurora.mp4");
  await expect(page.getByRole("status").filter({ hasText: "Downloaded Aurora.mp4" })).toBeVisible();

  const points: SamplePoint[] = [
    { x: 40, y: 35 },
    { x: 100, y: 70 },
    { x: 160, y: 105 },
    { x: 50, y: 110 },
    { x: 150, y: 30 },
  ];

  const video = await inspectVideoFile(page, mp4Path, [0, 0.85], points);
  expect(video.width).toBe(200);
  expect(video.height).toBe(140);
  expect(video.duration).toBeGreaterThanOrEqual(0.95);
  expect(video.duration).toBeLessThanOrEqual(1.06);
  expect(video.readyState).toBeGreaterThanOrEqual(2);

  // Compare frame at t=0 against static t=0 PNG pixels
  const refPixels = await page.evaluate(
    async ({ base64, probePoints }) => {
      const img = new Image();
      img.src = "data:image/png;base64," + base64;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");

      if (ctx === null) throw new Error("No 2D context");
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

      return probePoints.map((pt) => {
        const idx = (pt.y * canvas.width + pt.x) * 4;

        return [data[idx] ?? 0, data[idx + 1] ?? 0, data[idx + 2] ?? 0] as const;
      });
    },
    { base64: refPngBytes.toString("base64"), probePoints: points },
  );

  const frame0 = video.samples[0];
  const frameLater = video.samples[1];
  expect(frame0).toBeDefined();
  expect(frameLater).toBeDefined();

  let totalT0Diff = 0;

  for (let i = 0; i < points.length; i += 1) {
    const a = frame0?.pixels[i];
    const b = refPixels[i];

    if (a === undefined || b === undefined) continue;
    totalT0Diff += Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  }

  // Video compression introduces slight YUV 4:2:0 variance, so mean channel delta stays small.
  expect(totalT0Diff / (points.length * 3)).toBeLessThan(18);

  // Verify animation progressed between t=0 and t=0.85s.
  let motionDiff = 0;

  for (let i = 0; i < points.length; i += 1) {
    const a = frame0?.pixels[i];
    const b = frameLater?.pixels[i];

    if (a === undefined || b === undefined) continue;
    motionDiff = Math.max(
      motionDiff,
      Math.abs(a[0] - b[0]),
      Math.abs(a[1] - b[1]),
      Math.abs(a[2] - b[2]),
    );
  }

  expect(motionDiff).toBeGreaterThan(8);
});

test("exports an animated GIF layer at exact frame timestamps", async ({ page }) => {
  const gifBytes = encodeGif({
    width: 64,
    height: 64,
    frames: 2,
    delay: 500,
    palette: [
      "#e02424",
      "#1d4ed8",
      "#000000",
      "#ffffff",
      "#00ff00",
      "#ffff00",
      "#ff00ff",
      "#00ffff",
    ],
    render: (index) => new Uint8Array(64 * 64).fill(index),
  });

  const gifSrc = "data:image/gif;base64," + Buffer.from(gifBytes).toString("base64");

  const frame = {
    ...newLayer(LayerId.make("gif-frame"), "Frame", { x: 20, y: 20, width: 120, height: 120 }),
    name: "GifCard",
    fill: "#ffffff",
  };

  const gifLayer = {
    ...newLayer(
      LayerId.make("gif-tile"),
      "Rectangle",
      { x: 10, y: 10, width: 100, height: 100 },
      frame.id,
    ),
    name: "Blink",
    fill: { kind: "image" as const, src: gifSrc, width: 64, height: 64, fit: "fill" as const },
  };

  await openAndSelect(page, { version: 1, name: "GifVideo", layers: [frame, gifLayer] }, "GifCard");

  await format(page).selectOption("mp4");
  await scale(page).selectOption("1");
  await durationField(page).fill("1");
  await durationField(page).press("Enter");
  await fpsField(page).selectOption("24");

  const mp4Path = await downloadMp4(page, "GifCard.mp4");
  const video = await inspectVideoFile(page, mp4Path, [0.1, 0.75], [{ x: 60, y: 60 }]);

  expect(video.width).toBe(120);
  expect(video.height).toBe(120);
  expect(video.duration).toBeGreaterThanOrEqual(0.95);

  const early = video.samples[0]?.pixels[0];
  const late = video.samples[1]?.pixels[0];
  expect(early).toBeDefined();
  expect(late).toBeDefined();

  // First 500ms is red (#e02424); second 500ms is blue (#1d4ed8).
  expect(early?.[0] ?? 0).toBeGreaterThan(170);
  expect(early?.[2] ?? 255).toBeLessThan(80);
  expect(late?.[2] ?? 0).toBeGreaterThan(160);
  expect(late?.[0] ?? 255).toBeLessThan(80);
});

test("exports odd-sized and tall frames cleanly without distortion", async ({ page }) => {
  const oddFrame = {
    ...newLayer(LayerId.make("odd"), "Frame", { x: 0, y: 0, width: 151, height: 103 }),
    name: "OddPoster",
    fill: "#16a34a",
  };

  const oddAccent = {
    ...newLayer(
      LayerId.make("odd-box"),
      "Rectangle",
      { x: 80, y: 50, width: 71, height: 53 },
      oddFrame.id,
    ),
    name: "Accent",
    fill: "#dc2626",
  };

  const tallFrame = {
    ...newLayer(LayerId.make("tall"), "Frame", { x: 220, y: 0, width: 180, height: 1280 }),
    name: "TallLanding",
    fill: "#1e3a8a",
  };

  const midBand = {
    ...newLayer(
      LayerId.make("tall-mid"),
      "Rectangle",
      { x: 0, y: 500, width: 180, height: 300 },
      tallFrame.id,
    ),
    name: "MidBand",
    fill: "#f59e0b",
  };

  const bottomBand = {
    ...newLayer(
      LayerId.make("tall-bot"),
      "Rectangle",
      { x: 0, y: 1000, width: 180, height: 280 },
      tallFrame.id,
    ),
    name: "BottomBand",
    fill: "#10b981",
  };

  await openAndSelect(
    page,
    {
      version: 1,
      name: "OddTall",
      layers: [oddFrame, oddAccent, tallFrame, midBand, bottomBand],
    },
    "OddPoster",
  );

  await format(page).selectOption("mp4");
  await scale(page).selectOption("1");
  await expect(page.getByText("Encoded as 152 × 104 px")).toBeVisible();
  await durationField(page).fill("0.5");
  await durationField(page).press("Enter");
  await fpsField(page).selectOption("24");

  const oddPath = await downloadMp4(page, "OddPoster.mp4");

  const oddVideo = await inspectVideoFile(
    page,
    oddPath,
    [0],
    [
      { x: 30, y: 25 },
      { x: 115, y: 76 },
    ],
  );

  expect(oddVideo.width).toBe(152);
  expect(oddVideo.height).toBe(104);
  expect(oddVideo.duration).toBeGreaterThanOrEqual(0.45);
  // Top-left is green (#16a34a), bottom-right is red (#dc2626)
  expect(oddVideo.samples[0]?.pixels[0]?.[1] ?? 0).toBeGreaterThan(130);
  expect(oddVideo.samples[0]?.pixels[0]?.[0] ?? 255).toBeLessThan(80);
  expect(oddVideo.samples[0]?.pixels[1]?.[0] ?? 0).toBeGreaterThan(170);
  expect(oddVideo.samples[0]?.pixels[1]?.[1] ?? 255).toBeLessThan(80);

  // Now select and export the tall frame (180 × 1280)
  await page.getByRole("button", { name: "TallLanding", exact: true }).click();
  await format(page).selectOption("mp4");
  await scale(page).selectOption("1");
  await durationField(page).fill("0.5");
  await durationField(page).press("Enter");
  await fpsField(page).selectOption("24");

  const tallPath = await downloadMp4(page, "TallLanding.mp4");

  const tallVideo = await inspectVideoFile(
    page,
    tallPath,
    [0],
    [
      { x: 90, y: 120 },
      { x: 90, y: 640 },
      { x: 90, y: 1180 },
    ],
  );

  expect(tallVideo.width).toBe(180);
  expect(tallVideo.height).toBe(1280);
  expect(tallVideo.duration).toBeGreaterThanOrEqual(0.45);
  // Top blue (#1e3a8a), middle amber (#f59e0b), bottom emerald (#10b981)
  expect(tallVideo.samples[0]?.pixels[0]?.[2] ?? 0).toBeGreaterThan(110);
  expect(tallVideo.samples[0]?.pixels[1]?.[0] ?? 0).toBeGreaterThan(200);
  expect(tallVideo.samples[0]?.pixels[1]?.[1] ?? 0).toBeGreaterThan(130);
  expect(tallVideo.samples[0]?.pixels[2]?.[1] ?? 0).toBeGreaterThan(150);
});

test("a video draws the overlap of a gap below zero", async ({ page }) => {
  const fixed = { mode: "fixed", min: null, max: null } as const;

  const people = stackLayer(
    "People",
    { x: 0, y: 0 },
    { ...packed, direction: "row", gap: -20 },
    { width: 200, height: 100, widthSizing: fixed, heightSizing: fixed },
  );

  const boxes = stackItems("People", 3, { width: 60, height: 80 });
  await openAndSelect(page, { version: 1, name: "People", layers: [people, ...boxes] }, "People");
  await format(page).selectOption("mp4");
  await scale(page).selectOption("1");
  await durationField(page).fill("0.5");
  await durationField(page).press("Enter");
  await fpsField(page).selectOption("24");
  const path = await downloadMp4(page, "People.mp4");

  // The boxes start at 10, 50 and 90. Each covers the last 20 pixels of the one before it.
  const { samples } = await inspectVideoFile(
    page,
    path,
    [0],
    [30, 64, 80, 104, 130, 170].map((x) => ({ x, y: 50 })),
  );

  const [blue, green, red, back] = [
    [51, 102, 204],
    [34, 136, 68],
    [204, 85, 51],
    [238, 242, 255],
  ] as const;

  const far = [blue, green, green, red, red, back].map((color, index) =>
    Math.max(
      ...color.map((channel, at) =>
        Math.abs(channel - (samples[0]?.pixels[index]?.[at] ?? Number.NaN)),
      ),
    ),
  );

  expect(Math.max(...far)).toBeLessThan(24);
});

test("shows progress and cancels an active video export cleanly", async ({ page }) => {
  const shaderLayer = {
    ...newLayer(LayerId.make("cancel-shader"), "Rectangle", {
      x: 0,
      y: 0,
      width: 240,
      height: 180,
    }),
    name: "LongClip",
    fill: { ...defaultShaderFill("mesh-gradient"), speed: 2 },
  };

  await openAndSelect(page, { version: 1, name: "CancelVideo", layers: [shaderLayer] }, "LongClip");

  await format(page).selectOption("mp4");
  await scale(page).selectOption("2");
  await durationField(page).fill("12");
  await durationField(page).press("Enter");
  await fpsField(page).selectOption("30");

  let downloaded = false;
  page.on("download", () => {
    downloaded = true;
  });

  await page.getByRole("button", { name: "Download MP4", exact: true }).click();
  const cancelButton = page.getByRole("button", { name: "Cancel video export", exact: true });
  await expect(cancelButton).toBeVisible();
  await cancelButton.click();

  await expect(
    page.getByRole("status").filter({ hasText: "Video export cancelled." }),
  ).toBeVisible();
  await expect(cancelButton).toBeHidden();
  expect(downloaded).toBe(false);
});

test("reports a clear message when the browser lacks WebCodecs VideoEncoder", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "VideoEncoder", {
      value: undefined,
      configurable: true,
      writable: true,
    });
  });

  const frame = {
    ...newLayer(LayerId.make("no-codec"), "Frame", { x: 0, y: 0, width: 200, height: 150 }),
    name: "StaticCard",
    fill: "#334155",
  };

  await openAndSelect(page, { version: 1, name: "NoCodec", layers: [frame] }, "StaticCard");
  await format(page).selectOption("mp4");
  await page.locator(".export-controls").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("video-export-unsupported.png") });

  await expect(
    page.getByText(
      "Video export requires WebCodecs (VideoEncoder), which is unavailable in this browser.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Download MP4", exact: true })).toBeDisabled();
});
