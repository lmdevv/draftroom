import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function selectionPixels(page: Page, path?: string) {
  const canvas = page.getByTestId("canvas");
  const screenshot = await canvas.screenshot(path === undefined ? {} : { path });

  return page.evaluate(async (encoded) => {
    const image = new Image();
    image.src = "data:image/png;base64," + encoded;
    await image.decode();
    const surface = document.createElement("canvas");
    surface.width = image.width;
    surface.height = image.height;
    const context = surface.getContext("2d");

    if (!context) throw new Error("Cannot sample selection pixels");
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, surface.width, surface.height).data;
    let count = 0;

    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 99 && pixels[i + 1] === 70 && pixels[i + 2] === 237) count += 1;
    }

    return count;
  }, screenshot.toString("base64"));
}

test("a zero-opacity text layer keeps the same selection outline and resize grip", async ({
  page,
}, info) => {
  await page.goto("/");
  await button(page, "FORMA").click();
  await page.keyboard.press("Control+Period");
  await page.mouse.move(20, 90);
  const baseline = await selectionPixels(page);
  expect(baseline).toBeGreaterThan(400);
  await page.keyboard.type("00");
  await expect(page.locator('[data-id="FORMA"]')).toHaveCSS("opacity", "0");
  const transparent = await selectionPixels(page, info.outputPath("clear-title.png"));
  expect(transparent).toBe(baseline);
});
