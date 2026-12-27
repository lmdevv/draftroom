import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import {
  changeComponent,
  changePage,
  defaultShaderFill,
  fromSheet,
  LayerId,
  newLayer,
  PageId,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { showTab } from "./menu.ts";

const viewport = { width: 1484, height: 1066 } as const;

function frame(
  name: string,
  box: { x: number; y: number; width: number; height: number },
  extra: Partial<Layer> = {},
): Layer {
  return {
    ...newLayer(LayerId.make(name), "Frame", box),
    name,
    fill: "#0f766e",
    ...extra,
  };
}

function child(id: string, parent: string, box: Parameters<typeof newLayer>[2]): Layer {
  return {
    ...newLayer(LayerId.make(id), "Rectangle", box, LayerId.make(parent)),
    name: id,
    fill: "#e11d74",
  };
}

function shader(name: string, x: number) {
  return frame(
    name,
    { x, y: 0, width: 1200, height: 800 },
    { fill: defaultShaderFill("mesh-gradient") },
  );
}

/** Put the layers on a second page, so that only the list draws them. */
function library(layers: readonly Layer[], mains: readonly string[]): DesignFile {
  let file = fromSheet({ version: 1, name: "Pictures", layers });

  for (const id of mains)
    file = Effect.runSync(changeComponent(file, { kind: "promote", id: LayerId.make(id) }));

  return changePage(file, { kind: "add", id: PageId.make("empty"), name: "Empty" });
}

async function openList(page: Page, design: DesignFile) {
  await page.setViewportSize(viewport);
  await page.goto("/");
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: "pictures.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(design)),
  });
  await expect(page.locator(".camera [data-id]")).toHaveCount(0);
  await showTab(page, "Components");
}

/** Where a part of a picture is, measured from the corner of the area inside its 40 px box. */
function placeIn(page: Page, main: string, part: string) {
  return page
    .locator('[data-component-layer="' + main + '"] .component-thumb')
    .evaluate((thumb, selector) => {
      const svg = thumb.querySelector("svg");
      const drawn = thumb.querySelector(selector);

      if (svg === null || drawn === null) throw new Error("Nothing matches " + selector);
      const area = svg.getBoundingClientRect();
      const box = drawn.getBoundingClientRect();

      const [width = 0, height = 0, x = 0, y = 0, ...size] = [
        box.width,
        box.height,
        box.x - area.x,
        box.y - area.y,
        area.width,
        area.height,
      ].map((value) => Math.round(value * 10) / 10);

      return { area: size, x, y, width, height };
    }, part);
}

function expectInside(place: Awaited<ReturnType<typeof placeIn>>) {
  expect(place.x).toBeGreaterThanOrEqual(-0.2);
  expect(place.y).toBeGreaterThanOrEqual(-0.2);
  expect(place.x + place.width).toBeLessThanOrEqual(32.2);
  expect(place.y + place.height).toBeLessThanOrEqual(32.2);
}

test("a picture uses the whole area inside its box and shows everything the main draws", async ({
  page,
}, info) => {
  const orange = { color: "#f97316", enabled: true, placement: "outside" } as const;
  const fill = { mode: "fill", min: null, max: null } as const;

  const host = frame(
    "host",
    { x: 900, y: 0, width: 400, height: 200 },
    { layout: { direction: "row", gap: 0, padding: 20, align: "start", justify: "start" } },
  );

  await openList(
    page,
    library(
      [
        frame("wide", { x: 0, y: 0, width: 160, height: 80 }),
        frame("turned", { x: 0, y: 200, width: 200, height: 60 }, { rotation: 45 }),
        frame(
          "edged",
          { x: 300, y: 0, width: 100, height: 100 },
          { border: { ...orange, width: 20 } },
        ),
        frame("open", { x: 300, y: 200, width: 100, height: 100 }, { overflow: "visible" }),
        child("sticker", "open", { x: 60, y: -40, width: 80, height: 80 }),
        frame("closed", { x: 600, y: 200, width: 100, height: 100 }, { overflow: "hidden" }),
        child("cut", "closed", { x: 60, y: -40, width: 80, height: 80 }),
        host,
        {
          ...frame("filling", { x: 0, y: 0, width: 50, height: 50 }),
          parent: host.id,
          widthSizing: fill,
          heightSizing: fill,
        },
      ],
      ["wide", "turned", "edged", "open", "closed", "filling"],
    ),
  );

  await expect(page.locator(".component-thumb .object")).toHaveCount(8);

  // The picture is 32 px wide inside the 40 px box, not the size of an icon.
  expect(await placeIn(page, "wide", ".object")).toEqual({
    area: [32, 32],
    x: 0,
    y: 8,
    width: 32,
    height: 16,
  });

  // A turned main stays turned: its bounds are square, and the layer itself is not.
  const turned = await placeIn(page, "turned", ".object");
  expectInside(turned);
  expect(turned.width).toBeGreaterThan(31);
  expect(turned.height).toBeGreaterThan(31);

  // The border around the main and the child outside of it are inside the picture.
  const edge = await placeIn(page, "edged", "[data-border]");
  expectInside(edge);
  expect(edge.width).toBeGreaterThan(31);
  expect((await placeIn(page, "edged", ".object")).width).toBeLessThan(24);
  expectInside(await placeIn(page, "open", '[data-id$="/sticker"]'));
  expectInside(await placeIn(page, "open", ".object"));

  // A frame that clips keeps its own bounds.
  expect((await placeIn(page, "closed", ".object")).width).toBeCloseTo(32, 0);

  // The main fills 360 by 160 px of its stack. Its stored size is a square.
  await expect
    .poll(async () => {
      const { width, height } = await placeIn(page, "filling", ".object");

      return width / height;
    })
    .toBeCloseTo(360 / 160, 1);
  await page.locator(".left").screenshot({ path: info.outputPath("component-pictures.png") });
});

test("pictures of shaders are small, stand still, and are drawn only while the list is open", async ({
  page,
}) => {
  await openList(page, library([shader("one", 0), shader("two", 1300)], ["one", "two"]));
  const pictures = page.locator(".component-thumb canvas");
  await expect(pictures).toHaveCount(2);

  const look = () =>
    pictures.evaluateAll((all) =>
      all.map((canvas) => {
        if (!(canvas instanceof HTMLCanvasElement)) throw new Error("Expected a canvas");
        const { width, height, dataset } = canvas;

        return { width, height, playing: dataset.shaderPlaying, at: dataset.shaderElapsedMs };
      }),
    );

  const first = await look();

  for (const { width, height, playing } of first) {
    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThanOrEqual(64);
    expect(height).toBeLessThanOrEqual(64);
    expect(playing).toBe("false");
  }

  await page.waitForTimeout(400);
  expect(await look()).toEqual(first);

  await showTab(page, "Design");
  await expect(page.locator(".component-thumb")).toHaveCount(2);
  await expect(page.locator(".component-thumb canvas, .component-thumb .object")).toHaveCount(0);

  await showTab(page, "Components");
  await expect(pictures).toHaveCount(2);
});
