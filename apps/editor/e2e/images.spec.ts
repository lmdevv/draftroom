import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const kite = (page: Page) => page.locator('[data-name="Kite"]');

async function fixture(page: Page, format = "png", name = "Kite") {
  const mimeType = "image/" + format;

  const url = await page.evaluate((mime) => {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 144;
    const ctx = canvas.getContext("2d");

    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#133f4e";
    ctx.fillRect(0, 0, 240, 144);
    ctx.fillStyle = "#e6a04d";
    ctx.fillRect(120, 0, 120, 144);
    ctx.fillStyle = "#f8edc6";
    ctx.beginPath();
    ctx.arc(120, 72, 32, 0, Math.PI * 2);
    ctx.fill();

    return canvas.toDataURL(mime, 1);
  }, mimeType);

  expect(url.startsWith("data:" + mimeType + ";base64,")).toBe(true);

  return {
    name: name + "." + format,
    mimeType,
    buffer: Buffer.from(url.slice(url.indexOf(",") + 1), "base64"),
  };
}

async function transfer(page: Page, format: string) {
  const image = await fixture(page, format);

  return page.evaluateHandle(
    ({ name, mimeType, data }) => {
      const clipboard = new DataTransfer();
      clipboard.items.add(new File([Uint8Array.from(data)], name, { type: mimeType }));

      return clipboard;
    },
    { name: image.name, mimeType: image.mimeType, data: Array.from(image.buffer) },
  );
}

async function save(page: Page, name: string, extension: string) {
  const pending = page.waitForEvent("download");
  await button(page, name).click();
  const output = test.info().outputPath("Kite." + extension);
  await (await pending).saveAs(output);

  return output;
}

async function pixels(page: Page) {
  await field(page, "Export scale").selectOption("1");
  const file = await save(page, "Download PNG", "png");
  const output = await page.context().newPage();
  await output.goto(pathToFileURL(file).href);

  const result = await output.locator("img").evaluate(async (el) => {
    if (!(el instanceof HTMLImageElement)) throw new Error("Image missing");
    await el.decode();
    const canvas = document.createElement("canvas");
    canvas.width = el.naturalWidth;
    canvas.height = el.naturalHeight;
    const ctx = canvas.getContext("2d");

    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(el, 0, 0);
    const sample = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);

    return {
      width: canvas.width,
      height: canvas.height,
      left: sample(15, 72),
      mark: sample(60, 72),
      right: sample(162, 72),
      top: sample(20, 4),
    };
  });

  await output.close();

  return result;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await button(page, "New document").click();
});

test("drop anchors the natural image at the pointer and pasting JPEG works after undo", async ({
  page,
}) => {
  const stage = page.locator(".stage");
  const box = await stage.boundingBox();

  if (!box) throw new Error("Canvas unavailable");
  const x = Math.round(box.x + box.width * 0.4);
  const y = Math.round(box.y + box.height * 0.45);
  await stage.dispatchEvent("drop", {
    dataTransfer: await transfer(page, "png"),
    clientX: x,
    clientY: y,
  });
  await expect(kite(page)).toHaveCSS("width", "240px");
  await expect(kite(page)).toHaveCSS("height", "144px");
  const placed = await kite(page).boundingBox();

  if (!placed) throw new Error("Missing image");
  expect(placed.x + placed.width / 2).toBeCloseTo(x, 0);
  expect(placed.y + placed.height / 2).toBeCloseTo(y, 0);
  await button(page, "Undo").click();
  await expect(kite(page)).toHaveCount(0);
  const data = await transfer(page, "jpeg");
  await page.evaluate(
    (clipboardData) =>
      window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true })),
    data,
  );
  await expect(kite(page)).toHaveCSS("background-image", /^url\("data:image\/jpeg;base64,/);
  await expect(field(page, "Image fit")).toHaveValue("cover");
});

test("cancel the picker, leave out a corrupt picture, then place two images in one undo step", async ({
  page,
}) => {
  const layers = page.locator(".camera [data-id]");

  const pick = async () => {
    const pending = page.waitForEvent("filechooser");
    await page.keyboard.press("Control+Shift+k");

    return pending;
  };

  await (await pick()).setFiles([]);
  await expect(layers).toHaveCount(0);
  const webp = await fixture(page, "webp");
  const png = await fixture(page, "png", "Wind");
  await (await pick()).setFiles([webp, { ...png, buffer: png.buffer.subarray(0, 12) }]);
  await expect(
    page.getByText("Wind.png: Choose a readable PNG, JPEG, GIF, WebP, HEIC or HEIF image."),
  ).toBeVisible();
  await expect(layers).toHaveCount(1);
  await expect(kite(page)).toHaveCount(1);
  await button(page, "Undo").click();
  await expect(layers).toHaveCount(0);
  await (await pick()).setFiles([webp, png]);
  await expect(layers).toHaveCount(2);
  await expect(kite(page)).toHaveCSS("background-image", /^url\("data:image\/webp;base64,/);
  await button(page, "Undo").click();
  await expect(layers).toHaveCount(0);
});

test("crop without scaling and keep the same pixels through undo, reload, document and HTML", async ({
  page,
}, info) => {
  await field(page, "Image files").setInputFiles(await fixture(page));
  const grip = page.locator('[data-handle="w"]');
  await expect(grip).toBeVisible();
  const box = await grip.boundingBox();

  if (!box) throw new Error("Missing grip");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.keyboard.down("Control");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  await expect(kite(page)).toHaveCSS("width", "180px");
  await expect(button(page, "Reset crop")).toBeVisible();
  await button(page, "Undo").click();
  await expect(kite(page)).toHaveCSS("width", "240px");
  await button(page, "Redo").click();
  await expect(kite(page)).toHaveCSS("width", "180px");
  await page.reload();
  await button(page, "Kite").click();
  await button(page, "Reset crop").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("kite-crop.png") });

  const cropped = {
    width: 180,
    height: 144,
    left: [19, 63, 78, 255],
    mark: [248, 237, 198, 255],
    right: [230, 160, 77, 255],
    top: [19, 63, 78, 255],
  };

  expect(await pixels(page)).toEqual(cropped);
  const file = await save(page, "Download document", "json");
  const html = await save(page, "Export HTML", "html");

  async function reopen(path: string) {
    await button(page, "New document").click();
    await field(page, "Open file").setInputFiles(path);
    await button(page, "Kite").click();
    await expect(button(page, "Reset crop")).toBeVisible();
    expect(await pixels(page)).toEqual(cropped);
  }

  await reopen(file);
  await reopen(html);
  await button(page, "Reset crop").click();
  await expect(kite(page)).toHaveCSS("background-size", "cover");
  await field(page, "Image fit").selectOption("contain");
  expect((await pixels(page)).top).toEqual([0, 0, 0, 0]);
  await field(page, "Image fit").selectOption("fill");
  expect((await pixels(page)).top).toEqual(cropped.top);
  const opacity = field(page, "Fill opacity");
  await opacity.fill("50");
  await opacity.press("Enter");
  expect([127, 128]).toContain((await pixels(page)).mark[3]);
  const chooser = page.waitForEvent("filechooser");
  await button(page, "Replace image").click();
  await (await chooser).setFiles(await fixture(page, "webp"));
  await expect(button(page, "Replace image").locator("img")).toHaveAttribute(
    "src",
    /^data:image\/webp/,
  );
  await expect(kite(page)).toHaveCSS("width", "180px");
  await expect(field(page, "Image fit")).toHaveValue("fill");
  await page.setViewportSize({ width: 1100, height: 740 });
  await field(page, "Image fit").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("kite-narrow.png") });
});

test("a pending decoder cannot append to the next document", async ({ page }) => {
  const image = await fixture(page);
  await page.evaluate(() => {
    window.Image = class extends Image {
      override async decode() {
        await super.decode();
        document.body.dataset["decoding"] = "true";
        await new Promise<void>((resolve) =>
          window.addEventListener("finish-decode", () => resolve(), { once: true }),
        );
      }
    };
  });
  await field(page, "Image files").setInputFiles(image);
  await expect(page.locator("body")).toHaveAttribute("data-decoding", "true");
  await button(page, "New document").click();
  await page.evaluate(() => window.dispatchEvent(new Event("finish-decode")));
  await expect(page.getByText("Document changed. Import the image again.")).toBeVisible();
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
});

test("a fill shows a sample picture until one is chosen and undo restores its color", async ({
  page,
}) => {
  await field(page, "Open file").setInputFiles({
    name: "tile.html",
    mimeType: "text/html",
    buffer: Buffer.from(
      '<div layer-name="Tile" style="width:144px;height:100px;background:#f8edc6"></div>',
    ),
  });
  const tile = page.locator('[data-name="Tile"]');
  await expect(tile).toHaveCSS("background-color", "rgb(248, 237, 198)");
  await field(page, "Fill type").selectOption("image");
  await expect(tile).toHaveCSS("background-size", "cover");
  const sample = await tile.evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(sample).toContain("data:image/png");
  const picker = page.waitForEvent("filechooser");
  await button(page, "Replace image").click();
  await (await picker).setFiles({ ...(await fixture(page)), mimeType: "application/octet-stream" });
  await expect(tile).not.toHaveCSS("background-image", sample);
  await expect(tile).toHaveCSS("background-size", "cover");
  await expect(tile).toHaveCSS("width", "144px");
  await button(page, "Show fill").click();
  await expect(tile).toHaveCSS("background-image", "none");
  await button(page, "Undo").click();
  await expect(tile).toHaveCSS("background-size", "cover");
  await button(page, "Undo").click();
  await expect(tile).toHaveCSS("background-image", sample);
  await button(page, "Undo").click();
  await expect(tile).toHaveCSS("background-image", "none");
  await expect(tile).toHaveCSS("background-color", "rgb(248, 237, 198)");
});
