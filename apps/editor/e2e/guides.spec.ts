import { buffer } from "node:stream/consumers";
import { activePage, LayerId, newLayer, readDesign, type Sheet } from "@draftroom/core";
import { Effect } from "effect";
import { expect, test, type Page, type Locator } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

const buoy = {
  ...newLayer(LayerId.make("buoy"), "Rectangle", { x: 0, y: 0, width: 80, height: 80 }),
  fill: "#12757f",
  name: "Buoy",
  radius: 10,
};

const marker = {
  ...buoy,
  id: LayerId.make("target"),
  x: 180,
  y: 100,
  fill: "#dd7438",
  name: "Marker",
};

const dock = {
  ...newLayer(LayerId.make("dock"), "Frame", { x: 0, y: 0, width: 360, height: 280 }),
  name: "Dock",
  fill: "#193642",
};

const guides = (page: Page) => page.getByRole("img", { name: "Smart guides" });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function open(page: Page, layers: Sheet["layers"] = [buoy, marker]) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "buoys.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Buoys", layers })),
  });
  const first = page.locator('[data-id="buoy"]');
  await expect(first).toBeVisible();

  return first;
}

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing Buoys file");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function startDrag(page: Page, node: Locator, dx: number, dy: number) {
  const bounds = await node.boundingBox();

  if (!bounds) throw new Error("Missing Buoy");

  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });

  return { x, y };
}

test("sibling guides bypass and resume with a stationary pointer, then commit once", async ({
  page,
}, info) => {
  const first = await open(page);
  await startDrag(page, first, 0, 98);
  await expect(first).toHaveCSS("top", "100px");
  await expect(guides(page).locator("line")).toHaveCount(3);
  expect(await saved(page)).toEqual([buoy, marker]);
  await page.screenshot({ path: info.outputPath("buoy-align.png") });
  await page.keyboard.down("Control");
  await expect(first).toHaveCSS("top", "98px");
  await expect(guides(page)).toHaveCount(0);
  await page.keyboard.up("Control");
  await expect(first).toHaveCSS("top", "100px");
  await page.mouse.up();
  await expect(guides(page)).toHaveCount(0);
  expect(await saved(page)).toEqual([{ ...buoy, y: 100 }, marker]);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual([buoy, marker]);
  await button(page, "Redo").click();
  await page.reload();
  await expect(first).toHaveCSS("top", "100px");
});

test("aligns the middle of a selection to the parent and its edge to a sibling", async ({
  page,
}, info) => {
  const source = { ...buoy, x: 20, y: 20, parent: dock.id };
  const other = { ...marker, x: 260, y: 120, parent: dock.id, height: 40 };
  const first = await open(page, [dock, source, other]);
  await button(page, "Buoy").click();
  await startDrag(page, first, 117, 102);
  await expect(first).toHaveCSS("left", "140px");
  await expect(first).toHaveCSS("top", "120px");
  await expect(guides(page)).toBeVisible();
  await page.screenshot({ path: info.outputPath("buoy-parent.png") });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(guides(page)).toHaveCount(0);
  expect(await saved(page)).toEqual([dock, source, other]);
});

test("a resize edge locks to a sibling, respects size limits and bypasses with Command", async ({
  page,
}, info) => {
  const first = await open(page);
  await first.click();
  await startDrag(page, page.locator('[data-handle="e"]'), 97, 25);
  await expect(first).toHaveCSS("width", "180px");
  await expect(guides(page).locator("line")).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("buoy-resize.png") });
  await page.keyboard.down("Meta");
  await expect(first).toHaveCSS("width", "177px");
  await page.mouse.up();
  await page.keyboard.up("Meta");
  expect(await saved(page)).toEqual([{ ...buoy, width: 177 }, marker]);
  await button(page, "Undo").click();
  const limited = { ...buoy, widthSizing: { mode: "fixed", max: 179, min: null } as const };
  await open(page, [limited, marker]);
  await first.click();
  await startDrag(page, page.locator('[data-handle="e"]'), 97, 0);
  await expect(guides(page)).toHaveCount(0);
  await page.mouse.up();
  expect(await saved(page)).toEqual([{ ...limited, width: 177 }, marker]);
});

test("threshold tracks zoom, hidden targets are skipped and a rotated sibling uses visible bounds", async ({
  page,
}) => {
  const hidden = { ...marker, id: LayerId.make("hidden"), hidden: true, y: 96 };
  const rotated = { ...marker, height: 40, rotation: 90, y: 120 };
  const first = await open(page, [buoy, hidden, rotated]);
  await zoomBy(page, 1.25);
  await button(page, "Snap to pixels").click();
  const { x, y } = await startDrag(page, first, 0, 120);
  await expect(first).toHaveCSS("top", "96px");
  await expect(guides(page)).toHaveCount(0);
  await page.mouse.move(x, y + 122);
  await expect(first).toHaveCSS("top", "100px");
  await expect(guides(page)).toBeVisible();
  await page.mouse.up();
  expect((await saved(page))[0]).toMatchObject({ y: 100 });
});

test("a rotated frame guides an Alt copy along its own axes", async ({ page }, info) => {
  const frame = { ...dock, rotation: 90 };
  const source = { ...buoy, x: 20, y: 20, parent: dock.id };
  const first = await open(page, [frame, source]);
  await button(page, "Buoy").click();
  await page.keyboard.down("Alt");
  await startDrag(page, first, 0, 118);
  await expect(guides(page)).toBeVisible();
  await page.screenshot({ path: info.outputPath("buoy-rotated.png") });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const layers = await saved(page);
  expect(layers[1]).toEqual(source);
  expect(layers[2]).toMatchObject({ x: 140, y: 20, parent: dock.id });
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual([frame, source]);
});

const west = { ...marker, x: 0, y: 0, name: "West" };

const east = { ...marker, id: LayerId.make("east"), x: 280, y: 0, name: "East" };

const middle = { ...buoy, x: 140, y: 150 };

test("two 60 px gap labels follow the centered selection and leave the saved file clean", async ({
  page,
}, info) => {
  const first = await open(page, [{ ...middle, x: 80 }, west, east]);
  await startDrag(page, first, 57, -150);
  await expect(first).toHaveCSS("left", "140px");
  await expect(guides(page).locator("text")).toHaveText(["60", "60"]);
  await page.screenshot({ path: info.outputPath("buoy-middle.png") });
  await page.keyboard.down("Control");
  await expect(first).toHaveCSS("left", "137px");
  await expect(guides(page)).toHaveCount(0);
  await page.keyboard.up("Control");
  await page.mouse.up();
  expect(await saved(page)).toEqual([{ ...middle, y: 0 }, west, east]);
  await page.reload();
  await expect(guides(page)).toHaveCount(0);
  await expect(first).toHaveCSS("left", "140px");
});

test("extend a column using measured spacing and ignore hidden siblings", async ({
  page,
}, info) => {
  const north = { ...west, y: 0 };
  const south = { ...east, x: 0, y: 108 };
  const hidden = { ...south, id: LayerId.make("hidden"), y: 193, hidden: true };
  const first = await open(page, [{ ...buoy, x: 150 }, north, south, hidden]);
  await startDrag(page, first, -150, 219);
  await expect(first).toHaveCSS("top", "216px");
  await expect(guides(page).locator("text")).toHaveText(["28", "28"]);
  await page.screenshot({ path: info.outputPath("buoy-column.png") });
  await page.mouse.up();
  expect((await saved(page))[0]).toEqual({ ...buoy, y: 216 });
});

test("resizing toward two neighbors repeats their interval without moving the opposite edge", async ({
  page,
}) => {
  const a = { ...west, x: 180 },
    b = { ...east, x: 300 };

  const first = await open(page, [buoy, a, b]);
  await first.click();
  await startDrag(page, page.locator('[data-handle="e"]'), 57, 0);
  await expect(first).toHaveCSS("width", "140px");
  await expect(guides(page).locator("text")).toHaveText(["40", "40"]);
  await page.mouse.up();
  expect((await saved(page))[0]).toEqual({ ...buoy, width: 140 });
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual([buoy, a, b]);
});

test("Shift moves a pair to the sibling edge without changing its cross-axis offset", async ({
  page,
}) => {
  const second = { ...buoy, id: LayerId.make("second"), name: "Beacon", x: 100, y: 3 };
  const other = { ...marker, x: 300, y: 100 };
  const first = await open(page, [buoy, second, other]);
  await first.click();
  await page.locator('[data-id="second"]').click({ modifiers: ["Shift"] });
  await startDrag(page, first, 118, 6);
  await page.keyboard.down("Shift");
  await expect(first).toHaveCSS("left", "120px");
  await expect(first).toHaveCSS("top", "0px");
  await page.mouse.up();
  await page.keyboard.up("Shift");
  expect(await saved(page)).toEqual([{ ...buoy, x: 120 }, { ...second, x: 220 }, other]);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual([buoy, second, other]);
});

test("a drag copy repeats the interval between the source and its neighbor", async ({
  page,
}, info) => {
  const source = { ...buoy, x: 120 };
  const first = await open(page, [west, source]);
  await page.keyboard.down("Alt");
  await startDrag(page, first, 117, 0);
  await expect(guides(page).locator("text")).toHaveText(["40", "40"]);
  await page.screenshot({ path: info.outputPath("buoy-repeat.png") });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const layers = await saved(page);
  expect(layers.slice(0, 2)).toEqual([west, source]);
  expect(layers[2]).toMatchObject({ x: 240, y: 0 });
  await page.keyboard.press("Control+d");
  expect((await saved(page))[3]).toMatchObject({ x: 360, y: 0 });
});

test("alignment leaves the exported selection pixels unchanged", async ({ page }) => {
  const first = await open(page);
  await first.click();

  async function exportLayer() {
    const download = page.waitForEvent("download");
    await button(page, "Download PNG").click();

    return buffer(await (await download).createReadStream());
  }

  const before = await exportLayer();
  await startDrag(page, first, 0, 98);
  await expect(guides(page)).toBeVisible();
  await page.mouse.up();
  await expect(first).toHaveCSS("top", "100px");
  expect(await exportLayer()).toEqual(before);
});

test("a Shift resize honors the ratio while snapping to a frame center", async ({ page }) => {
  const start = { ...buoy, x: 20, y: 20, parent: dock.id };
  const first = await open(page, [dock, start]);
  await button(page, "Buoy").click();
  await page.keyboard.down("Shift");
  await startDrag(page, page.locator('[data-handle="se"]'), 77, 32);
  await expect(first).toHaveCSS("width", "160px");
  await expect(first).toHaveCSS("height", "160px");
  await expect(guides(page)).toBeVisible();
  await page.mouse.up();
  await page.keyboard.up("Shift");
  expect(await saved(page)).toEqual([dock, { ...start, width: 160, height: 160 }]);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual([dock, start]);
});
