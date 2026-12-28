import { expect, test, type Locator, type Page } from "@playwright/test";
import { activePage, LayerId, newLayer, readDesign, type Layer, type Sheet } from "@draftroom/core";
import { Effect, Struct } from "effect";
import { selectLayer } from "./color-picker-page.ts";
import { savedText } from "./menu.ts";

test.use({ viewport: { width: 1484, height: 1066 } });

const iconId = LayerId.make("Icon");

/** An SVG or a plain frame with the same box, look and path. */
function board(group: boolean, extra: Partial<Layer>): readonly Layer[] {
  return [
    {
      ...newLayer(iconId, "Frame", { x: -260, y: -120, width: 200, height: 140 }),
      name: "Icon",
      ...(group && { group: true }),
      overflow: "hidden",
      fillEnabled: true,
      radius: 12,
      ...extra,
    },
    {
      ...newLayer(LayerId.make("Leaf"), "Path", { x: 70, y: 45, width: 60, height: 50 }, iconId),
      name: "Leaf",
      fill: "#0f766e",
      fillEnabled: true,
      path: {
        width: 60,
        height: 50,
        closed: true,
        nodes: [
          { x: 30, y: 0 },
          { x: 60, y: 50 },
          { x: 0, y: 50 },
        ],
      },
    },
    {
      ...newLayer(LayerId.make("Tile"), "Rectangle", { x: 60, y: -40, width: 80, height: 60 }),
      name: "Tile",
    },
  ];
}

async function open(page: Page, layers: readonly Layer[]) {
  await page.goto("/");
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: "Tools.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Tools", layers } satisfies Sheet)),
  });
  await expect(page.locator('.camera [data-id="Tile"]')).toBeVisible();
}

async function saved(page: Page, name: string) {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Missing saved document");
  const { layers } = activePage(await Effect.runPromise(readDesign(raw)));
  const layer = layers.find((item) => item.name === name);

  if (layer === undefined) throw new Error("Missing " + name);

  return layer;
}

async function center(item: Locator) {
  const box = await item.boundingBox();

  if (box === null) throw new Error("Missing bounds");

  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}

async function drag(page: Page, item: Locator, by: { readonly x: number; readonly y: number }) {
  const from = await center(item);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x / 2, from.y + by.y / 2);
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 4 });
  await page.mouse.up();
}

test("gradient handles on a turned SVG lie and act as on a frame", async ({ page }, info) => {
  const extra: Partial<Layer> = {
    rotation: 30,
    fill: {
      kind: "linear",
      angle: 90,
      stops: [
        { color: "#193548", position: 10, opacity: 1 },
        { color: "#f5c65f", position: 50, opacity: 1 },
        { color: "#c23b3f", position: 90, opacity: 1 },
      ],
    },
  };

  const edit = async (group: boolean) => {
    await open(page, board(group, extra));
    await selectLayer(page, "Icon");
    await page.keyboard.press("g");
    const stops = page.locator(".stage [data-gradient-stop]");
    await expect(stops).toHaveCount(3);
    const angle = page.locator('[data-gradient-handle="angle"]');

    const places = [
      await center(stops.nth(0)),
      await center(stops.nth(1)),
      await center(stops.nth(2)),
      await center(angle),
    ];

    if (group) await page.screenshot({ path: info.outputPath("turned-svg-gradient.png") });
    await drag(page, stops.nth(1), { x: 43, y: 25 });
    await drag(page, angle, { x: 30, y: 55 });

    return { places, layer: Struct.omit(await saved(page, "Icon"), ["group"]) };
  };

  const frame = await edit(false);
  const icon = await edit(true);
  expect(icon).toEqual(frame);
  expect(icon.layer.fill).not.toEqual(extra.fill);
});

test("another layer snaps to a styled SVG as to a frame", async ({ page }) => {
  const extra: Partial<Layer> = { fill: "#ffeecc" };

  const move = async (group: boolean) => {
    await open(page, board(group, extra));
    await selectLayer(page, "Tile");
    await drag(page, page.locator('.camera [data-id="Tile"]'), { x: 20, y: -77 });

    return saved(page, "Tile");
  };

  const beside = await move(false);
  const tile = await move(true);
  expect(tile).toEqual(beside);
  // The top edges are 3 pixels apart when the drag ends.
  expect(tile.y).toBe(-120);
});
