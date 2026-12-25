import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";

const board = {
  ...newLayer(LayerId.make("jetty"), "Frame", { x: 0, y: 0, width: 320, height: 160 }),
  name: "Jetty",
  radius: 20,
  fill: {
    kind: "linear",
    angle: 90,
    stops: [
      { color: "#102438", opacity: 1, position: 0 },
      { color: "#276476", opacity: 1, position: 100 },
    ],
  },
} as const;

async function open(page: Page) {
  await page.goto("/");

  const src = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 100;
    canvas.height = 100;
    const ctx = canvas.getContext("2d");

    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#ffa761";
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = "#fff5d8";
    ctx.beginPath();
    ctx.arc(50, 44, 25, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#298b98";
    ctx.fillRect(0, 53, 100, 47);
    ctx.fillStyle = "#146178";
    ctx.fillRect(0, 69, 100, 31);

    return canvas.toDataURL();
  });

  const sheet: Sheet = {
    version: 1,
    name: "Sunrise",
    layers: [
      board,
      {
        ...newLayer(
          LayerId.make("sun"),
          "Rectangle",
          { x: 30, y: 30, width: 100, height: 100 },
          board.id,
        ),
        name: "Sun",
        radius: 20,
        fill: { kind: "image", src, width: 100, height: 100, fit: "cover" },
        shadows: [
          {
            x: 8,
            y: 10,
            blur: 8,
            spread: 0,
            inset: false,
            visible: true,
            color: "#000000",
            opacity: 0.8,
          },
        ],
      },
      {
        ...newLayer(
          LayerId.make("pass"),
          "Text",
          { x: 162, y: 55, width: 145, height: 55 },
          board.id,
        ),
        name: "Pass",
        fontSize: 32,
        fill: "#ffffff",
        text: "Jetty 04",
        bold: true,
      },
    ],
  };

  await page.getByLabel("Open file").setInputFiles({
    name: "Jetty.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  const select = page.getByRole("button", { name: "Jetty", exact: true });
  await select.click();
  await page.keyboard.press("Escape");
  await page.mouse.move(2, 2);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  expect(await page.evaluate(() => document.fonts.check('800 32px "Inter Variable"'))).toBe(true);
  await expect(page.locator('[data-name="Pass"] .copy')).toHaveCSS(
    "font-family",
    '"Inter Variable"',
  );

  return select;
}

async function measure(page: Page, image: Buffer, scale: number) {
  return page.evaluate(
    async ({ data, k }) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(data)]));
      const { width, height } = bitmap;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");

      if (!ctx) throw new Error("Canvas unavailable");
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const pixel = (x: number, y: number) => Array.from(ctx.getImageData(x * k, y * k, 1, 1).data);
      const ink = ctx.getImageData(155 * k, 42 * k, 158 * k, 80 * k).data;
      // The white label is the only light content in this region.
      const glyphs = [];

      for (let i = 0; i < ink.length; i += 4) if ((ink[i] ?? 0) > 160) glyphs.push(i / 4);

      return {
        width,
        height,
        corner: pixel(0, 0),
        glyphs,
        sun: pixel(80, 70),
        water: pixel(80, 110),
        shadow: pixel(138, 90),
        clear: pixel(138, 20),
        left: pixel(150, 20),
        right: pixel(290, 20),
      };
    },
    { data: image.toString("base64"), k: scale },
  );
}

for (const scale of [1, 2, 3]) {
  test.describe("Jetty at " + String(scale) + "×", () => {
    test.use({ deviceScaleFactor: scale });

    for (const [format, label] of [
      ["png", "PNG"],
      ["jpeg", "JPEG"],
      ["webp", "WebP"],
    ] as const) {
      test(
        label + " matches the live gradient, bitmap, shadow and Inter lettering",
        async ({ page }, info) => {
          const select = await open(page);

          const reference = await measure(
            page,
            await page
              .locator(".camera > [data-id]")
              .screenshot({ path: info.outputPath("jetty-canvas.png") }),
            scale,
          );

          expect(reference.glyphs.length).toBeGreaterThan(0);
          expect(reference.sun).toEqual([255, 245, 216, 255]);
          expect(reference.water).toEqual([20, 97, 120, 255]);
          expect(reference.left).not.toEqual(reference.right);
          expect(reference.shadow[1]).toBeLessThan((reference.clear[1] ?? 0) - 15);
          await select.click();

          await page.getByLabel("Export format").selectOption(format);
          await page.getByLabel("Export scale").selectOption(String(scale));
          const pending = page.waitForEvent("download");
          await page.getByRole("button", { name: "Download " + label, exact: true }).click();
          const download = await pending;
          const path = info.outputPath(download.suggestedFilename());
          await download.saveAs(path);
          const result = await measure(page, await readFile(path), scale);
          expect(result.width).toBe(320 * scale);
          expect(result.height).toBe(160 * scale);

          if (format === "jpeg")
            expect(result.corner.every((channel) => channel >= 250)).toBe(true);
          else expect(result.corner[3]).toBe(0);
          const referenceMask = new Set(reference.glyphs);
          const overlap = result.glyphs.filter((position) => referenceMask.has(position)).length;
          const union = result.glyphs.length + referenceMask.size - overlap;
          const colors = ["sun", "water", "shadow", "clear", "left", "right"] as const;

          const difference = Math.max(
            ...colors.flatMap((key) =>
              reference[key].map((value, i) => Math.abs(value - (result[key][i] ?? -255))),
            ),
          );

          // Lossy encoders move antialiased glyph edges and shift nearby sRGB values.
          expect(overlap / union).toBeGreaterThan(0.98);
          expect(difference).toBeLessThanOrEqual(format === "png" ? 2 : 6);
        },
      );
    }
  });
}
