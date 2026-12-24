import { buffer } from "node:stream/consumers";
import { expect, test, type Locator, type Page } from "@playwright/test";

const colors = ["#103544", "#0a8178", "#ef9634", "#e16247", "#732947"];

function palette(direction: "row" | "column", width = 300, extra = "") {
  const items = colors
    .map(
      (color, i) =>
        '<div layer-name="Chip ' +
        String(i) +
        '" style="width:120px;height:64px;border-radius:8px;background:' +
        color +
        '"></div>',
    )
    .join("");

  return (
    '<div layer-name="Swatches" style="box-sizing:border-box;display:flex;flex-direction:' +
    direction +
    ";flex-wrap:wrap;align-content:start;width:" +
    String(width) +
    'px;height:300px;padding:20px;gap:16px 12px;background:#f7eed9;border-radius:16px">' +
    items +
    extra +
    "</div>"
  );
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const frame = (page: Page) => page.locator('[data-name="Swatches"]');

async function open(page: Page, html: string) {
  await page.goto("/");
  await button(page, "New document").click();
  await page.evaluate((source) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", source);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
  }, html);
  await expect(frame(page)).toBeVisible();
}

async function positions(root: Locator) {
  return root.evaluate((element) => {
    const box = element.getBoundingClientRect();

    return Array.from(
      element.querySelectorAll('[layer-name^="Chip "],[data-name^="Chip "]'),
      (item) => {
        const rect = item.getBoundingClientRect();

        return [rect.left - box.left, rect.top - box.top, rect.width, rect.height];
      },
    );
  });
}

async function edit(page: Page, label: string, value: string) {
  const field = page.getByLabel(label, { exact: true });
  await field.fill(value);
  await field.press("Enter");
}

for (const axis of ["row", "column"] as const) {
  test("pasted " + axis + " wraps and exported HTML match native CSS", async ({ page }, info) => {
    const html = palette(axis);
    await open(page, html);
    const reference = await page.context().newPage();

    try {
      await reference.setContent(html);
      const root = reference.locator('[layer-name="Swatches"]');
      const expected = await positions(root);
      expect(await positions(frame(page))).toEqual(expected);
      await expect(page.getByLabel("Wrap lines")).toBeChecked();
      await expect(page.getByLabel("Row gap")).toHaveValue("16");
      await expect(page.getByLabel("Column gap")).toHaveValue("12");
      await page.screenshot({ path: info.outputPath("swatch-" + axis + ".png") });
      await page.getByLabel("Export format").selectOption("html");
      const download = page.waitForEvent("download");
      await button(page, "Download HTML").click();
      const saved = await buffer(await (await download).createReadStream());
      await reference.setContent(saved.toString());
      expect(await positions(root)).toEqual(expected);
      await button(page, "New document").click();
      await page
        .getByLabel("Open file")
        .setInputFiles({ name: "swatches.html", mimeType: "text/html", buffer: saved });
      await expect(frame(page)).toBeVisible();
      expect(await positions(frame(page))).toEqual(expected);
    } finally {
      await reference.close();
    }
  });
}

test("reflow follows width and separate gaps, respects line packing and survives reload", async ({
  page,
}, info) => {
  await open(page, palette("row", 430));
  expect((await positions(frame(page)))[2]).toEqual([284, 20, 120, 64]);
  await edit(page, "width", "300");
  expect((await positions(frame(page)))[2]).toEqual([20, 100, 120, 64]);
  await edit(page, "Row gap", "8");
  await edit(page, "Column gap", "20");
  await page.getByLabel("Pack lines").selectOption("center");

  const expected = [
    [20, 46, 120, 64],
    [160, 46, 120, 64],
    [20, 118, 120, 64],
    [160, 118, 120, 64],
    [20, 190, 120, 64],
  ];

  expect(await positions(frame(page))).toEqual(expected);
  await page.getByLabel("Wrap lines").uncheck();
  expect((await positions(frame(page)))[4]).toEqual([580, 20, 120, 64]);
  await button(page, "Undo").click();
  expect(await positions(frame(page))).toEqual(expected);
  await button(page, "Redo").click();
  await button(page, "Swatches").click();
  await page.getByLabel("Wrap lines").check();
  await page.reload();
  await button(page, "Swatches").click();
  expect(await positions(frame(page))).toEqual(expected);
  await expect(page.getByLabel("Pack lines")).toHaveValue("center");
  await page.screenshot({ path: info.outputPath("swatch-center.png") });
  await button(page, "Remove flex").click();
  expect(await positions(frame(page))).toEqual(expected);
});

test("drag into a later line reorders one item and undo restores the original", async ({
  page,
}, info) => {
  await open(page, palette("row"));
  await button(page, "Chip 0").click();
  const first = page.locator('[data-name="Chip 0"]');
  const last = page.locator('[data-name="Chip 4"]');
  const start = await first.boundingBox();
  const end = await last.boundingBox();

  if (!start || !end) throw new Error("Missing swatch");
  await page.mouse.move(start.x + 60, start.y + 32);
  await page.mouse.down();
  await page.mouse.move(end.x + 90, end.y + 32, { steps: 8 });
  await page.screenshot({ path: info.outputPath("swatch-move.png") });
  await page.mouse.up();
  await expect(first).toHaveCSS("width", "120px");
  expect(await first.boundingBox()).toEqual(end);
  await button(page, "Undo").click();
  expect(await first.boundingBox()).toEqual(start);
});

test("Alt-drag copies into the second column and leaves the source intact", async ({
  page,
}, info) => {
  await open(page, palette("column"));
  await button(page, "Chip 0").click();
  const original = page.locator('[data-name="Chip 0"]');
  const start = await original.boundingBox();
  const end = await page.locator('[data-name="Chip 4"]').boundingBox();

  if (!start || !end) throw new Error("Missing swatch");
  await page.keyboard.down("Alt");
  await page.mouse.move(start.x + 60, start.y + 32);
  await page.mouse.down();
  await page.mouse.move(end.x + 60, end.y + 10, { steps: 6 });
  await expect(original).toHaveCount(2);
  expect(await original.nth(1).boundingBox()).toEqual(end);
  await page.screenshot({ path: info.outputPath("swatch-copy.png") });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  expect(await original.first().boundingBox()).toEqual(start);
  expect(await original.nth(1).boundingBox()).toEqual(end);
  await button(page, "Undo").click();
  await expect(original).toHaveCount(1);
  expect(await original.boundingBox()).toEqual(start);
});

test("a hugging stack remeasures wrapped lines and excludes pinned artwork", async ({ page }) => {
  const corner =
    '<div layer-name="Pin" style="position:absolute;left:8px;top:8px;width:16px;height:16px;border-radius:8px;background:#ad5c16"></div>';

  await open(page, palette("row", 300, corner));
  const pin = page.locator('[data-name="Pin"]');
  await page.getByLabel("Height sizing").selectOption("hug");
  await expect(frame(page)).toHaveCSS("height", "264px");
  await edit(page, "width", "430");
  await expect(frame(page)).toHaveCSS("height", "184px");
  expect((await positions(frame(page)))[3]).toEqual([20, 100, 120, 64]);
  await expect(pin).toHaveCSS("position", "absolute");
  await expect(pin).toHaveCSS("left", "8px");
  await expect(pin).toHaveCSS("top", "8px");
});
