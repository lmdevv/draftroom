import { expect, test, type Page } from "@playwright/test";
import { addPage } from "./menu.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const pageTab = (page: Page, name: string) => button(page, "Switch to " + name);

async function fixture(page: Page, width: number, height: number, name: string) {
  const url = await page.evaluate(
    ({ w, h }) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");

      if (!ctx) throw new Error("Canvas unavailable");
      ctx.fillStyle = "#133f4e";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#e6a04d";
      ctx.fillRect(Math.floor(w / 2), 0, Math.ceil(w / 2), h);

      return canvas.toDataURL("image/png");
    },
    { w: width, h: height },
  );

  return {
    name: name + ".png",
    mimeType: "image/png",
    buffer: Buffer.from(url.slice(url.indexOf(",") + 1), "base64"),
  };
}

async function installDecodeGate(page: Page) {
  await page.evaluate(() => {
    document.body.dataset["holdDecode"] = "true";
    window.Image = class extends Image {
      override async decode() {
        await super.decode();

        if (document.body.dataset["holdDecode"] !== "true") return;
        await new Promise<void>((resolve) =>
          window.addEventListener("finish-decode", () => resolve(), { once: true }),
        );
      }
    };
  });
}

async function releaseDecodeGate(page: Page) {
  await page.evaluate(() => {
    delete document.body.dataset["holdDecode"];
    window.dispatchEvent(new Event("finish-decode"));
  });
}

async function holdDecodeGate(page: Page) {
  await page.evaluate(() => {
    document.body.dataset["holdDecode"] = "true";
  });
}

async function transferFiles(
  page: Page,
  files: ReadonlyArray<{
    readonly name: string;
    readonly mimeType: string;
    readonly buffer: Buffer;
  }>,
) {
  return page.evaluateHandle(
    (entries) => {
      const dt = new DataTransfer();

      for (const entry of entries) {
        dt.items.add(new File([Uint8Array.from(entry.data)], entry.name, { type: entry.mimeType }));
      }

      return dt;
    },
    files.map((file) => ({
      name: file.name,
      mimeType: file.mimeType,
      data: Array.from(file.buffer),
    })),
  );
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.goto("/");
  await button(page, "New document").click();
});

test("dropped picture shows a sized placeholder at the pointer without entering document or undo", async ({
  page,
}, info) => {
  await page.reload();
  await expect(button(page, "Undo")).toBeDisabled();
  const kite = await fixture(page, 240, 144, "Kite");
  await installDecodeGate(page);

  const stage = page.locator(".stage");
  const box = await stage.boundingBox();

  if (!box) throw new Error("Canvas unavailable");
  const x = Math.round(box.x + box.width * 0.45);
  const y = Math.round(box.y + box.height * 0.48);

  await stage.dispatchEvent("drop", {
    dataTransfer: await transferFiles(page, [kite]),
    clientX: x,
    clientY: y,
  });

  const placeholder = page.getByTestId("image-placeholder");
  await expect(placeholder).toHaveCount(1);
  await expect(placeholder).toHaveAttribute("data-measured", "true");
  await expect(placeholder).toHaveCSS("width", "240px");
  await expect(placeholder).toHaveCSS("height", "144px");

  const placeholderBox = await placeholder.boundingBox();

  if (!placeholderBox) throw new Error("Missing placeholder box");
  expect(placeholderBox.x + placeholderBox.width / 2).toBeCloseTo(x, 0);
  expect(placeholderBox.y + placeholderBox.height / 2).toBeCloseTo(y, 0);

  const animationName = await placeholder.evaluate((el) => getComputedStyle(el).animationName);
  expect(animationName).not.toBe("none");

  // Placeholder is never a layer and never enters undo history.
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
  await expect(button(page, "Undo")).toBeDisabled();

  await page.screenshot({ path: info.outputPath("image-placeholder-loading.png") });

  await releaseDecodeGate(page);

  await expect(placeholder).toHaveCount(0);
  const placedLayer = page.locator('[data-name="Kite"]');
  await expect(placedLayer).toBeVisible();
  const placedBox = await placedLayer.boundingBox();

  if (!placedBox) throw new Error("Missing placed image");
  expect(placedBox.x).toBeCloseTo(placeholderBox.x, 0);
  expect(placedBox.y).toBeCloseTo(placeholderBox.y, 0);
  expect(placedBox.width).toBeCloseTo(placeholderBox.width, 0);
  expect(placedBox.height).toBeCloseTo(placeholderBox.height, 0);

  await button(page, "Undo").click();
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
});

test("a turned photo with a long header gets a placeholder of the size it is shown at", async ({
  page,
}) => {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 144;
    canvas.getContext("2d")?.fillRect(0, 0, 240, 144);

    return canvas.toDataURL("image/jpeg");
  });

  const plain = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");

  // Exif data with orientation 6, which means a quarter turn, then 130 KB of a color profile.
  const exif = Buffer.from(
    "ffe100224578696600004d4d002a000000080001011200030000000100060000" + "00".repeat(4),
    "hex",
  );

  const block = Buffer.alloc(65_537);
  block.set([0xff, 0xe2, 0xff, 0xff]);
  await installDecodeGate(page);
  await page.locator(".stage").dispatchEvent("drop", {
    dataTransfer: await transferFiles(page, [
      {
        name: "Pier.jpg",
        mimeType: "image/jpeg",
        buffer: Buffer.concat([plain.subarray(0, 2), exif, block, block, plain.subarray(2)]),
      },
    ]),
    clientX: 700,
    clientY: 500,
  });

  const placeholder = page.getByTestId("image-placeholder");
  await expect(placeholder).toHaveAttribute("data-measured", "true");
  await expect(placeholder).toHaveCSS("width", "144px");
  await expect(placeholder).toHaveCSS("height", "240px");
  await releaseDecodeGate(page);
  const placed = page.locator('[data-name="Pier"]');
  await expect(placed).toHaveCSS("width", "144px");
  await expect(placed).toHaveCSS("height", "240px");
});

test("multiple chosen pictures each get a placeholder and failure clears them with the error message", async ({
  page,
}) => {
  const first = await fixture(page, 180, 120, "North");
  const second = await fixture(page, 140, 100, "South");
  await installDecodeGate(page);

  await field(page, "Image files").setInputFiles([first, second]);

  const placeholders = page.getByTestId("image-placeholder");
  await expect(placeholders).toHaveCount(2);
  await expect(placeholders.nth(0)).toHaveCSS("width", "180px");
  await expect(placeholders.nth(1)).toHaveCSS("width", "140px");

  await releaseDecodeGate(page);
  await expect(placeholders).toHaveCount(0);
  await expect(page.locator(".camera [data-id]")).toHaveCount(2);

  // Corrupt file clears its placeholder and keeps the error message.
  await holdDecodeGate(page);
  await field(page, "Image files").setInputFiles([
    { name: "Broken.png", mimeType: "image/png", buffer: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]) },
  ]);
  await expect(
    page.getByText("Choose a readable PNG, JPEG, GIF, WebP, HEIC or HEIF image."),
  ).toBeVisible();
  await expect(placeholders).toHaveCount(0);
});

test("the readable pictures of a batch are placed and one message names the others", async ({
  page,
}, info) => {
  const picture = await fixture(page, 60, 40, "Pier");
  const broken = Buffer.from("this is not a picture at all");

  const files = Array.from({ length: 30 }, (_, index) =>
    index === 0 || index === 17
      ? { name: `Torn ${String(index)}.png`, mimeType: "image/png", buffer: broken }
      : { ...picture, name: `Pier ${String(index)}.png` },
  );

  await field(page, "Image files").setInputFiles(files);
  const layers = page.locator(".camera [data-id]");
  await expect(layers).toHaveCount(28);
  await expect(page.locator("header .status")).toContainText(
    "Could not read Torn 0.png, Torn 17.png",
  );
  await expect(page.getByTestId("image-placeholder")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("partial-import.png") });

  // The row has no holes where the two others would have been.
  const boxes = await Promise.all(
    [16, 18].map((index) => page.locator(`[data-name="Pier ${String(index)}"]`).boundingBox()),
  );

  const [before, after] = boxes;

  if (!before || !after) throw new Error("Missing pictures");
  expect((after.x - before.x) / before.width).toBeCloseTo((60 + 24) / 60, 1);
  await button(page, "Undo").click();
  await expect(layers).toHaveCount(0);
});

test("switching pages clears the placeholder and reduced motion stops the animation", async ({
  page,
}) => {
  await addPage(page);
  await pageTab(page, "Canvas").click();

  const photo = await fixture(page, 220, 140, "Harbor");
  await installDecodeGate(page);

  const data = await transferFiles(page, [photo]);
  await page.evaluate(
    (clipboardData) =>
      window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true })),
    data,
  );

  const placeholder = page.getByTestId("image-placeholder");
  await expect(placeholder).toHaveCount(1);

  await pageTab(page, "Page 2").click();
  await expect(placeholder).toHaveCount(0);

  await releaseDecodeGate(page);
  await expect(page.getByText("Document changed. Import the image again.")).toBeVisible();
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);

  // Reduced motion disables the placeholder shimmer animation.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await holdDecodeGate(page);
  const data2 = await transferFiles(page, [photo]);
  await page.evaluate(
    (clipboardData) =>
      window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true })),
    data2,
  );
  await expect(placeholder).toHaveCount(1);
  const reducedAnimation = await placeholder.evaluate((el) => getComputedStyle(el).animationName);
  expect(reducedAnimation).toBe("none");
  await releaseDecodeGate(page);
  await expect(placeholder).toHaveCount(0);
});
