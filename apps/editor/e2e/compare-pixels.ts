import { expect, type Page } from "@playwright/test";

export async function comparePixels(
  page: Page,
  expected: Buffer,
  actual: Buffer,
  width: number,
  height: number,
) {
  const difference = await page.evaluate(
    async ([reference, result, w, h]) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");

      if (!ctx) throw new Error("Missing canvas");

      const pixels = async (data: string) => {
        const img = new Image();
        img.src = "data:image/png;base64," + data;
        await img.decode();

        if (img.naturalWidth !== w || img.naturalHeight !== h)
          throw new Error("Unexpected image dimensions");
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0);

        return ctx.getImageData(0, 0, w, h).data;
      };

      const a = await pixels(reference);
      const b = await pixels(result);

      return a.reduce(
        (max, channel, index) => Math.max(max, Math.abs(channel - (b[index] ?? -255))),
        0,
      );
    },
    [expected.toString("base64"), actual.toString("base64"), width, height] as const,
  );

  // Chromium rounds antialiased corners and shadow edges differently across surfaces.
  expect(difference).toBeLessThanOrEqual(2);
}
