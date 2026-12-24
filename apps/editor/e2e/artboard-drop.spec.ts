import { LayerId, newLayer, type Sheet } from "@draftroom/core";
import { expect, test, type Page, type Locator } from "@playwright/test";

const harbor = {
  ...newLayer(LayerId.make("harbor"), "Frame", { x: 240, y: 0, width: 370, height: 360 }),
  name: "Harbor",
  rotation: 18,
  fill: "#e5dbc4",
  radius: 32,
};

const tag = {
  ...newLayer(LayerId.make("tag"), "Rectangle", { x: 0, y: 135, width: 80, height: 70 }),
  fill: "#d74724",
  name: "Tag",
};

const stamp = { ...tag, id: LayerId.make("stamp"), name: "Stamp", x: 105, fill: "#339482" };

async function open(page: Page, layers: Sheet["layers"] = [tag, stamp, harbor]) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "harbor.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Harbor", layers })),
  });
  const board = page.locator('[data-id="harbor"]');
  await expect(board).toBeVisible();

  return {
    board,
    first: page.locator('[data-id="tag"]'),
    second: page.locator('[data-id="stamp"]'),
  };
}

async function center(node: Locator) {
  const box = await node.boundingBox();

  if (!box) throw new Error("Missing Harbor layer");

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function drag(page: Page, node: Locator, to: { x: number; y: number }) {
  const from = await center(node);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 7 });
}

test("two selected layers enter and leave a rotated artboard together in document order", async ({
  page,
}, info) => {
  const { board, first, second } = await open(page);
  await second.click();
  await first.click({ modifiers: ["Shift"] });
  const from = await center(first);
  const target = await center(board);
  const drop = { x: target.x - 60, y: target.y };
  await drag(page, first, drop);
  await page.screenshot({ path: info.outputPath("drop-preview.png") });
  await page.mouse.up();
  const inside = board.locator("[data-id]");
  await expect(inside).toHaveCount(2);
  await expect(inside.first()).toHaveAttribute("data-id", "tag");
  await expect(inside.last()).toHaveAttribute("data-id", "stamp");
  const a = await center(first);
  const b = await center(second);
  expect(Math.hypot(a.x - drop.x, a.y - drop.y)).toBeLessThan(0.71);
  expect(b.x - a.x).toBeCloseTo(105, 2);
  expect(b.y - a.y).toBeCloseTo(0, 2);
  await page.screenshot({ path: info.outputPath("drop-inside.png") });
  await drag(page, first, from);
  await page.mouse.up();
  await expect(inside).toHaveCount(0);
  await expect(page.locator(".camera > [data-id]")).toHaveCount(3);
  expect((await center(first)).x).toBeCloseTo(from.x, 2);
  expect((await center(second)).x).toBeCloseTo(from.x + 105, 2);
  await page.keyboard.press("Control+z");
  await expect(inside).toHaveCount(2);
  await page.keyboard.press("Control+z");
  await expect(inside).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await page.reload();
  await expect(inside).toHaveCount(2);
});
