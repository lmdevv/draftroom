import { buffer } from "node:stream/consumers";
import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function selectionPixels(page: Page, path?: string) {
  const canvas = page.getByTestId("canvas");
  const screenshot = await canvas.screenshot(path === undefined ? {} : { path });

  return accentPixels(page, screenshot);
}

async function accentPixels(page: Page, screenshot: Buffer) {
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
  const grip = page.locator('.grip[data-handle="se"]');
  await grip.hover();
  const handle = await grip.boundingBox();

  if (handle === null) throw new Error("Missing resize grip");
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 50, handle.y + handle.height / 2 + 12);
  await page.mouse.up();
  await expect(page.locator('[data-id="FORMA"]')).toHaveCSS("width", "430px");
  await page.keyboard.press("Control+z");
  await expect(page.locator('[data-id="FORMA"]')).toHaveCSS("width", "380px");
  await page.keyboard.press("Control+Period");
  await button(page, "FORMA").click();
  const pending = page.waitForEvent("download");
  await button(page, "Download PNG").click();
  const png = await buffer(await (await pending).createReadStream());
  expect(await accentPixels(page, png)).toBe(0);
});

test("an outline follows a rotated child of a transparent scroller at fractional zoom, even out of view", async ({
  page,
}, info) => {
  const board = {
    ...newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 360, height: 240 }),
    name: "Window",
    rotation: 12,
    radius: 16,
    border: { width: 4, color: "#333333" },
    overflow: "scroll" as const,
    opacity: 0.2,
  };

  const ticket = {
    ...newLayer(
      LayerId.make("ticket"),
      "Rectangle",
      { x: 60, y: 300, width: 180, height: 96 },
      board.id,
    ),
    rotation: -29,
    name: "Ticket",
    fill: "#de6845",
  };

  const sheet: Sheet = { version: 1, name: "Tickets", layers: [board, ticket] };
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "tickets.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await button(page, "Ticket").click();
  await zoomBy(page, 1.25);
  await page.keyboard.press("Control+Period");
  await page.mouse.move(20, 90);
  const scroller = page.locator('[data-id="board"] > .contents');
  const item = page.locator('[data-id="ticket"]');
  const bounds = page.locator(".bounds");
  expect(await bounds.boundingBox()).toEqual(await item.boundingBox());
  expect(await selectionPixels(page)).toBeGreaterThan(50);
  await scroller.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await expect.poll(() => bounds.boundingBox()).toEqual(await item.boundingBox());
  await page.screenshot({ path: info.outputPath("clear-scroll.png") });
  await scroller.evaluate((node) => {
    node.scrollTop = 0;
  });
  await expect.poll(() => bounds.boundingBox()).toEqual(await item.boundingBox());
});

test("selections follow flex sizing across opacity changes and undo", async ({ page }) => {
  const board = {
    ...newLayer(LayerId.make("track"), "Frame", { x: 0, y: 0, width: 420, height: 280 }),
    name: "Track",
    layout: { direction: "row", padding: 20, gap: 12, align: "center", justify: "start" } as const,
  };

  const label = {
    ...newLayer(
      LayerId.make("ribbon"),
      "Rectangle",
      { x: 0, y: 0, width: 20, height: 80 },
      board.id,
    ),
    name: "Ribbon",
    widthSizing: { mode: "fill", min: null, max: null } as const,
    fill: "#8764bc",
  };

  const badge = {
    ...newLayer(
      LayerId.make("badge"),
      "Ellipse",
      { x: 0, y: 0, width: 100, height: 100 },
      board.id,
    ),
    name: "Badge",
  };

  const sheet: Sheet = { version: 1, name: "Relay", layers: [board, badge, label] };
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "relay.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await button(page, "Ribbon").click();
  const ribbon = page.locator('[data-id="ribbon"]');
  await expect(ribbon).toHaveCSS("width", "268px");
  const bounds = page.locator(".bounds");
  const position = await ribbon.boundingBox();
  await page.keyboard.type("05");
  await expect(ribbon).toHaveCSS("opacity", "0.05");
  expect(await bounds.boundingBox()).toEqual(position);
  await button(page, "Badge").click({ modifiers: ["ControlOrMeta"] });
  await expect(bounds).toHaveCount(2);
  await button(page, "Undo").click();
  await expect(ribbon).toHaveCSS("opacity", "1");
  // Undo brings back the selection that the edit was made with.
  await expect(bounds).toHaveCount(1);
  expect(await bounds.boundingBox()).toEqual(position);
});
