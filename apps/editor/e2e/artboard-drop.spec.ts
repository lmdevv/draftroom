import { Effect } from "effect";
import { activePage, readDesign, LayerId, newLayer, type Sheet } from "@draftroom/core";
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
  // Each snapped axis can move by half a pixel. Chromium rounds the rendered offsets again.
  expect(Math.hypot(a.x - drop.x, a.y - drop.y)).toBeLessThanOrEqual(Math.SQRT1_2);
  expect(Math.hypot(b.x - a.x - stamp.x, b.y - a.y)).toBeLessThan(Math.SQRT2 / 64);
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing Harbor file");
  const { layers } = activePage(await Effect.runPromise(readDesign(raw)));
  const left = layers.find((layer) => layer.id === tag.id);
  const right = layers.find((layer) => layer.id === stamp.id);

  if (!left || !right) throw new Error("Missing Harbor pair");
  const angle = (harbor.rotation * Math.PI) / 180;
  expect(right.x - left.x).toBeCloseTo(stamp.x * Math.cos(angle), 10);
  expect(right.y - left.y).toBeCloseTo(-stamp.x * Math.sin(angle), 10);
  expect(left.rotation).toBe(-harbor.rotation);
  expect(right.rotation).toBe(left.rotation);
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

test("a clipped single drop stops at the artboard edge and detaches at the pointer", async ({
  page,
}, info) => {
  const target = { ...harbor, rotation: 0 };

  const neighbor = {
    ...target,
    id: LayerId.make("pier"),
    name: "Pier",
    x: 610,
    width: 130,
    fill: "#37475d",
  };

  const { board, first } = await open(page, [tag, target, neighbor]);
  const from = await center(first);
  const middle = await center(board);
  const drop = { x: middle.x + target.width / 2 - 20, y: middle.y };
  await drag(page, first, drop);
  await expect(board).toHaveAttribute("data-drop-target", "true");
  await page.mouse.up();
  await expect(board.locator('[data-id="tag"]')).toHaveCount(1);
  expect((await center(first)).x).toBeCloseTo(drop.x, 2);

  const hit = await page.evaluate(
    ({ x, y }) =>
      [x, x + 30].map(
        (left) => document.elementFromPoint(left, y)?.closest<HTMLElement>("[data-id]")?.dataset.id,
      ),
    drop,
  );

  expect(hit).toEqual(["tag", "pier"]);
  await page.screenshot({ path: info.outputPath("drop-clip.png") });
  await drag(page, first, from);
  await page.mouse.up();
  await expect(page.locator('.camera > [data-id="tag"]')).toHaveCount(1);
  expect((await center(first)).x).toBeCloseTo(from.x, 2);
  expect((await center(first)).y).toBeCloseTo(from.y, 2);
});

test("canceling a group drop restores the roots and leaves the previous edit next to undo", async ({
  page,
}) => {
  const { board, first, second } = await open(page);
  await first.click();
  await page.keyboard.press("ArrowRight");
  const start = await center(first);
  await second.click({ modifiers: ["Shift"] });
  await drag(page, first, await center(board));
  await expect(board.locator("[data-id]")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(board.locator("[data-id]")).toHaveCount(0);
  expect(await center(first)).toEqual(start);
  await page.keyboard.press("Control+z");
  expect((await center(first)).x).toBeCloseTo(start.x - 1, 2);
});

test("crossing into a selected sibling's frame keeps fractional offsets and one copy of each layer", async ({
  page,
}) => {
  const target = { ...harbor, x: 100, rotation: 0, width: 560 };
  const local = { ...stamp, x: 12.375, parent: target.id };
  const { board, first, second } = await open(page, [tag, target, local]);
  await first.click();
  await second.click({ modifiers: ["Shift"] });
  const dx = (await center(second)).x - (await center(first)).x;
  await drag(page, first, await center(board));
  await page.mouse.up();
  await expect(board.locator("[data-id]")).toHaveCount(2);
  await expect(first).toHaveCount(1);
  await expect(second).toHaveCount(1);
  expect((await center(second)).x - (await center(first)).x).toBeCloseTo(dx, 2);
  await page.keyboard.press("Control+z");
  await expect(board.locator("[data-id]")).toHaveCount(1);
  await expect(page.locator('.camera > [data-id="tag"]')).toHaveCount(1);
});

test("holding Space during a drag keeps the parent and releasing restores the drop at rest", async ({
  page,
}, info) => {
  const { board, first } = await open(page, [{ ...harbor, rotation: 0 }, tag]);
  const target = await center(board);
  await drag(page, first, target);
  await expect(board.locator("[data-id]")).toHaveCount(1);
  await page.keyboard.down("Space");
  await expect(board.locator("[data-id]")).toHaveCount(0);
  await expect(board).not.toHaveAttribute("data-drop-target", "true");
  expect(await center(first)).toEqual(target);
  await page.screenshot({ path: info.outputPath("drop-space.png") });
  await page.keyboard.up("Space");
  await expect(board.locator("[data-id]")).toHaveCount(1);
  await page.keyboard.down("Space");
  await page.mouse.move(target.x + 10, target.y + 10);
  await page.mouse.up();
  await page.keyboard.up("Space");
  await expect(page.locator('.camera > [data-id="tag"]')).toHaveCount(1);
  expect(await center(first)).toEqual({ x: target.x + 10, y: target.y + 10 });
  await page.keyboard.press("Control+z");
  await drag(page, first, target);
  await page.mouse.up();
  await expect(board.locator("[data-id]")).toHaveCount(1);
});

test("dropping a frame and shape into a stack joins the flow in layer order and keeps the subtree intact", async ({
  page,
}, info) => {
  const stack = {
    ...harbor,
    rotation: 0,
    layout: { direction: "row", gap: 10, padding: 20, align: "start", justify: "start" } as const,
  };

  const tile = {
    ...tag,
    id: LayerId.make("flow"),
    name: "Flow",
    parent: harbor.id,
    fill: "#254065",
  };

  const branch = { ...stamp, kind: "Frame" as const };

  const inset = {
    ...tag,
    id: LayerId.make("inset"),
    parent: branch.id,
    x: 10,
    y: 10,
    width: 20,
    height: 20,
    name: "Inset",
    fill: "#fff6de",
  };

  const { board, first, second } = await open(page, [stack, tile, tag, branch, inset]);
  const flow = page.locator('[data-id="flow"]');
  const initial = await center(flow);
  await first.click();
  await page
    .getByTestId("canvas")
    .getByText("Stamp", { exact: true })
    .click({ modifiers: ["Shift"] });
  const drop = await center(board);
  await drag(page, second, drop);
  await expect(board).toHaveAttribute("data-drop-target", "true");
  await expect(flow).toHaveAttribute("data-insertion", "row-end");
  expect(await center(flow)).toEqual(initial);
  expect(await center(second)).toEqual(drop);
  await page.mouse.up();
  await expect(board.locator('[data-id="stamp"] [data-id="inset"]')).toHaveCount(1);
  await expect(first).toHaveCSS("position", "relative");
  await expect(second).toHaveCSS("position", "relative");
  await expect(board.locator("> .contents > [data-id]")).toHaveCount(3);
  expect(
    await board
      .locator("> .contents > [data-id]")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-id"))),
  ).toEqual(["flow", "tag", "stamp"]);
  expect(await center(flow)).toEqual(initial);
  expect((await center(first)).x).toBeCloseTo(initial.x + 90, 1);
  expect((await center(second)).x).toBeCloseTo(initial.x + 180, 1);
  await page.screenshot({ path: info.outputPath("drop-stack.png") });
  await page.keyboard.press("Control+z");
  await expect(board.locator("[data-id]")).toHaveCount(1);
  await expect(second.locator('[data-id="inset"]')).toHaveCount(1);
});
