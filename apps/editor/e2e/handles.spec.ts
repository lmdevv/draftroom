import { activePage, LayerId, newLayer, readDesign, type Sheet } from "@draftroom/core";
import { Effect } from "effect";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

const leaf = {
  ...newLayer(LayerId.make("leaf"), "Rectangle", { x: 0, y: 0, width: 160, height: 80 }),
  name: "Leaf",
  fill: "#108775",
  radius: 16,
};

const bud = {
  ...newLayer(LayerId.make("bud"), "Ellipse", { x: 200, y: 0, width: 80, height: 80 }),
  name: "Bud",
  fill: "#e36c32",
};

async function open(page: Page, layers: Sheet["layers"] = [leaf]) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "petal.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Petal", layers })),
  });
  const target = page.locator('[data-id="leaf"]');
  await target.click();

  return target;
}

async function stored(page: Page) {
  const source = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (source === null) throw new Error("Missing Petal");

  return activePage(await Effect.runPromise(readDesign(source))).layers;
}

async function center(node: Locator) {
  const box = await node.boundingBox();

  if (!box) throw new Error("Missing control");

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const grip = (page: Page, handle: string) => page.locator('[data-handle="' + handle + '"]');

/** Drag the ring outside the southeast corner around the middle of the selection. */
async function turn(page: Page, degrees: number) {
  const box = await page.locator(".bounds, .group-bounds").last().boundingBox();

  if (!box) throw new Error("Missing selection");
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const start = { x: box.x + box.width + 12, y: box.y + box.height + 12 };
  const angle = (degrees * Math.PI) / 180;
  const dx = start.x - middle.x;
  const dy = start.y - middle.y;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(
    middle.x + dx * Math.cos(angle) - dy * Math.sin(angle),
    middle.y + dx * Math.sin(angle) + dy * Math.cos(angle),
    { steps: 5 },
  );
}

async function drag(page: Page, handle: string, dx: number, dy: number) {
  const start = await center(grip(page, handle));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 5 });
}

for (const handle of ["nw", "n", "ne", "w", "e", "sw", "s", "se"]) {
  test(
    handle + " anchors the opposite side and undoes in a single step",
    async ({ page }, info) => {
      await open(page);
      await expect(page.locator("[data-resize]")).toHaveCount(8);

      if (handle === "nw") await page.screenshot({ path: info.outputPath("petal-single.png") });
      await drag(page, handle, 24, 12);
      await page.mouse.up();
      expect((await stored(page))[0], handle).toMatchObject({
        x: handle.includes("w") ? 24 : 0,
        y: handle.includes("n") ? 12 : 0,
        width: handle.includes("w") ? 136 : handle.includes("e") ? 184 : 160,
        height: handle.includes("n") ? 68 : handle.includes("s") ? 92 : 80,
      });
      await page.keyboard.press("Control+z");
      expect(await stored(page)).toEqual([leaf]);
    },
  );
}

test("center and ratio modifiers change a stationary preview without creating copies", async ({
  page,
}, info) => {
  const target = await open(page);
  const before = await center(target);
  await drag(page, "se", 30, 10);
  await expect(target).toHaveCSS("width", "190px");
  await page.keyboard.down("Alt");
  await expect(target).toHaveCSS("width", "220px");
  await expect(target).toHaveCSS("height", "100px");
  expect(await center(target)).toEqual(before);
  await page.keyboard.down("Shift");
  await expect(target).toHaveCSS("height", "110px");
  expect(await stored(page)).toEqual([leaf]);
  await page.screenshot({ path: info.outputPath("petal-center.png") });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await page.keyboard.up("Alt");
  expect(await stored(page)).toEqual([{ ...leaf, x: -30, y: -15, width: 220, height: 110 }]);
  await page.reload();
  await expect(target).toHaveCSS("width", "220px");
});

test("rotation snaps to 15 degree steps, cancels and preserves the center through undo", async ({
  page,
}, info) => {
  const target = await open(page);
  const before = await center(target);
  await turn(page, 50);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await stored(page)).toEqual([leaf]);
  await page.keyboard.down("Shift");
  await turn(page, 43);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  expect(await stored(page)).toEqual([{ ...leaf, rotation: 45 }]);
  const after = await center(target);
  expect(after.x).toBeCloseTo(before.x, 2);
  expect(after.y).toBeCloseTo(before.y, 2);
  await page.screenshot({ path: info.outputPath("petal-rotate.png") });
  await page.keyboard.press("Control+z");
  expect(await stored(page)).toEqual([leaf]);
});

test("two roots scale and rotate about one measured selection in separate edits", async ({
  page,
}, info) => {
  const first = await open(page, [leaf, bud]);
  const other = page.locator('[data-id="bud"]');
  await other.click({ modifiers: ["Shift"] });
  await expect(page.locator(".group-bounds")).toHaveCSS("width", "280px");
  await expect(page.locator("[data-handle]")).toHaveCount(12);
  await drag(page, "se", 140, 40);
  await page.mouse.up();
  expect(await stored(page)).toEqual([
    { ...leaf, width: 240, height: 120 },
    { ...bud, x: 300, width: 120, height: 120 },
  ]);
  await page.screenshot({ path: info.outputPath("petal-group.png") });
  await page.keyboard.down("Shift");
  await turn(page, 88);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  const result = await stored(page);
  expect(result.map((item) => item.rotation)).toEqual([90, 90]);

  const a = await center(first),
    b = await center(other);

  expect(b.x).toBeCloseTo(a.x, 2);
  expect(b.y - a.y).toBeCloseTo(240, 2);
  await page.screenshot({ path: info.outputPath("petal-vertical.png") });
  await page.keyboard.press("Control+z");
  await expect(first).toHaveCSS("width", "240px");
  await page.keyboard.press("Control+z");
  expect(await stored(page)).toEqual([leaf, bud]);
});

test("a projected west handle follows a rotated parent at fractional zoom", async ({
  page,
}, info) => {
  const board = {
    ...newLayer(LayerId.make("garden"), "Frame", { x: 0, y: 0, width: 340, height: 240 }),
    rotation: 90,
    name: "Garden",
    fill: "#153b45",
  };

  const child = { ...leaf, x: 90, y: 80, parent: board.id, opacity: 0.5 };
  await open(page, [board, child]);
  await page.getByRole("button", { name: "Leaf", exact: true }).click();
  await zoomBy(page, 1.25);
  const anchor = await center(grip(page, "e"));
  await expect(grip(page, "w")).toHaveCSS("cursor", "ns-resize");
  await drag(page, "w", 0, -25);
  await page.mouse.up();
  expect((await stored(page))[1]).toMatchObject({ width: 180, x: 70, height: 80, y: 80 });
  const after = await center(grip(page, "e"));
  expect(after.x).toBeCloseTo(anchor.x, 2);
  expect(after.y).toBeCloseTo(anchor.y, 2);
  await page.screenshot({ path: info.outputPath("petal-nested.png") });
});

test("dragging a west handle past its opposite edge continues there and respects limits", async ({
  page,
}) => {
  const limited = { ...leaf, widthSizing: { mode: "fixed", min: 36, max: 240 } as const };
  const target = await open(page, [limited]);
  await drag(page, "w", 180, 0);
  await page.mouse.up();
  await expect(target).toHaveCSS("width", "36px");
  expect(await stored(page)).toEqual([{ ...limited, width: 36, x: 160 }]);
  await page.keyboard.press("Control+z");
  expect(await stored(page)).toEqual([limited]);
});

test("small shapes remain draggable from the center", async ({ page }, info) => {
  const small = { ...leaf, width: 16, height: 10, radius: 3 };
  const target = await open(page, [small]);
  await page.screenshot({ path: info.outputPath("petal-small.png") });
  const point = await center(target);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + 60, point.y + 20, { steps: 6 });
  await page.mouse.up();
  expect(await stored(page)).toEqual([{ ...small, x: 60, y: 20 }]);
});

test("a group crosses its opposite corner without shrinking below a single member's minimum", async ({
  page,
}) => {
  const limited = { ...leaf, widthSizing: { mode: "fixed", min: 80, max: null } as const };
  await open(page, [limited, bud]);
  await page.locator('[data-id="bud"]').click({ modifiers: ["Shift"] });
  await drag(page, "nw", 350, 100);
  await page.mouse.up();
  expect(await stored(page)).toEqual([
    { ...limited, x: 280, y: 80, width: 80, height: 20 },
    { ...bud, x: 380, y: 80, width: 40, height: 20 },
  ]);
  await page.keyboard.press("Control+z");
  expect(await stored(page)).toEqual([limited, bud]);
});
