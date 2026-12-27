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

/**
 * Share of pixels that differ clearly between two pictures of the same artboard.
 *
 * A PDF viewer smooths edges in its own way and may place a line of text up to one pixel away, so
 * the smallest share within one pixel counts. A real difference stays visible at every offset.
 */
export async function differentShare(page: Page, expected: Buffer, actual: Buffer) {
  return page.evaluate(
    async ([reference, result]) => {
      const [first, second] = await Promise.all(
        [reference, result].map(async (data) => {
          const image = new Image();
          image.src = "data:image/png;base64," + data;
          await image.decode();

          return image;
        }),
      );

      if (first === undefined || second === undefined) throw new Error("Missing image");
      const { naturalWidth: width, naturalHeight: height } = first;

      if (Math.abs(second.naturalWidth - width) > 1 || Math.abs(second.naturalHeight - height) > 1)
        throw new Error("Unexpected image dimensions");

      const pixels = (image: HTMLImageElement) => {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");

        if (context === null) throw new Error("Missing canvas");
        context.drawImage(image, 0, 0);

        return context.getImageData(0, 0, width, height).data;
      };

      const a = pixels(first);
      const b = pixels(second);

      const shareAt = (dx: number, dy: number) => {
        let different = 0;

        for (let y = 1; y < height - 1; y += 1)
          for (let x = 1; x < width - 1; x += 1) {
            const from = (y * width + x) * 4;
            const to = ((y + dy) * width + x + dx) * 4;

            const gaps = [0, 1, 2].map((channel) =>
              Math.abs((a[from + channel] ?? 0) - (b[to + channel] ?? 0)),
            );

            if (Math.max(...gaps) > 48) different += 1;
          }

        return different / (width * height);
      };

      const offsets = [-1, 0, 1];

      return Math.min(...offsets.flatMap((dx) => offsets.map((dy) => shareAt(dx, dy))));
    },
    [expected.toString("base64"), actual.toString("base64")] as const,
  );
}
