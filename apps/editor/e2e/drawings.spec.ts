import { pathToFileURL } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { activePage, LayerId, newLayer, readDesign, type Layer, type Sheet } from "@draftroom/core";
import { Effect } from "effect";
import { inTurn } from "./in-turn.ts";
import { enable, invoke } from "./mcp-client.ts";
import { savedText } from "./menu.ts";
import { timedClicks } from "./timed-clicks.ts";

test.use({ viewport: { width: 1484, height: 1066 } });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const layerName = (page: Page) => page.getByLabel("Layer name", { exact: true });

const container = (page: Page) => page.locator('[data-name="SVG"][data-group="true"]');

const card: Layer = {
  ...newLayer(LayerId.make("card"), "Rectangle", { x: 80, y: 700, width: 160, height: 90 }),
  name: "Card",
  fill: "#2563eb",
};

async function openLayers(page: Page, layers: readonly Layer[]) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "drawings.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Drawings", layers } satisfies Sheet)),
  });
  await expect(page.locator(".camera > [data-id]").first()).toBeVisible();
}

async function savedLayers(page: Page) {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Missing saved document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();

  if (box === null) throw new Error("Expected a visible layer");

  return box;
}

async function drag(page: Page, from: readonly [number, number], to: readonly [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 6 });
  await page.mouse.up();
}

async function draw(page: Page, ...points: readonly (readonly [number, number])[]) {
  await page.keyboard.press("p");

  await inTurn(points, (point) => page.mouse.click(...point));

  await page.keyboard.press("Enter");
}

test("a new drawing is selected and moves as one, however far it goes", async ({ page }, info) => {
  await openLayers(page, [card]);
  await draw(page, [600, 420], [700, 480]);
  await expect(layerName(page)).toHaveValue("SVG");
  const before = await boxOf(container(page));

  await drag(page, [650, 450], [800, 600]);
  await expect.poll(async () => (await boxOf(container(page))).x).toBeCloseTo(before.x + 150, 0);
  await expect(layerName(page)).toHaveValue("SVG");
  await expect(container(page).locator('[data-kind="Path"]')).toHaveCount(1);

  // Also when it was not selected before.
  await page.keyboard.press("Shift+Escape");
  await drag(page, [800, 600], [760, 560]);
  await expect.poll(async () => (await boxOf(container(page))).x).toBeCloseTo(before.x + 110, 0);
  await expect(container(page).locator('[data-kind="Path"]')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("drawing-moved.png") });
});

test("a path of an opened drawing leaves it only when it is dropped clearly elsewhere", async ({
  page,
}) => {
  await openLayers(page, [card]);
  await draw(page, [600, 420], [700, 480]);
  await draw(page, [640, 470], [660, 430]);
  const paths = container(page).locator('[data-kind="Path"]');
  await expect(paths).toHaveCount(2);

  await page.keyboard.press("Shift+Escape");
  await page.mouse.dblclick(620, 432);
  await expect(layerName(page)).toHaveValue("Path");

  await drag(page, [620, 432], [600, 420]);
  await expect(paths).toHaveCount(2);

  const [box, first] = await Promise.all([boxOf(container(page)), boxOf(paths.first())]);
  expect(first.x).toBeCloseTo(box.x, 0);

  await drag(page, [first.x + first.width / 2, first.y + first.height / 2], [1000, 760]);
  await expect(paths).toHaveCount(1);
  await expect(page.locator('.camera > [data-kind="Path"]')).toHaveCount(1);

  await page.keyboard.press("Control+z");
  await expect(paths).toHaveCount(2);
});

test("a drawing goes away with its last path in one undo step", async ({ page }) => {
  await openLayers(page, [card]);
  await draw(page, [600, 420], [700, 480]);

  await button(page, "Path").click();
  await page.keyboard.press("Delete");
  await expect(container(page)).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(container(page).locator('[data-kind="Path"]')).toHaveCount(1);

  await button(page, "Path").click();
  await drag(page, [650, 450], [1000, 760]);
  await expect(container(page)).toHaveCount(0);
  await expect(page.locator('.camera > [data-kind="Path"]')).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await expect(container(page).locator('[data-kind="Path"]')).toHaveCount(1);
});

test("the pen draws into the frame that is seen, not into a covered drawing", async ({
  page,
}, info) => {
  const svg = LayerId.make("svg");
  await openLayers(page, [
    {
      ...newLayer(svg, "Frame", { x: 200, y: 150, width: 200, height: 200 }),
      name: "SVG",
      group: true,
      fillEnabled: false,
      overflow: "visible",
    },
    {
      ...newLayer(LayerId.make("old"), "Path", { x: 0, y: 0, width: 200, height: 200 }, svg),
      name: "Old",
      fillEnabled: false,
      border: { color: "#111111", width: 2, placement: "center" },
      path: {
        width: 200,
        height: 200,
        closed: false,
        nodes: [
          { x: 0, y: 0 },
          { x: 200, y: 200 },
        ],
      },
    },
    {
      ...newLayer(LayerId.make("cover"), "Frame", { x: 150, y: 100, width: 400, height: 400 }),
      name: "Cover",
      fill: "#ffedd5",
    },
  ]);
  const cover = await boxOf(page.locator('[data-id="cover"]'));
  await draw(page, [cover.x + 80, cover.y + 90], [cover.x + 200, cover.y + 180]);

  await expect(page.locator('[data-id="cover"] [data-kind="Path"]')).toHaveCount(1);
  await expect(page.locator('[data-id="svg"] [data-kind="Path"]')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("pen-over-covered-drawing.png") });
});

test("the container and every export follow the points of a path", async ({ page }, info) => {
  await openLayers(page, [card]);
  await draw(page, [600, 420], [700, 420]);
  await page.keyboard.press("Enter");

  // P goes on from the last point.
  await page.keyboard.press("p");
  await page.mouse.click(800, 520);
  await expect(page.locator('[data-pen="node"]')).toHaveCount(3);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  const saved = await savedLayers(page);
  const drawing = saved.find((layer) => layer.name === "SVG");
  const path = saved.find((layer) => layer.kind === "Path");
  expect(drawing).toMatchObject({ width: 200, height: 100 });
  expect(path).toMatchObject({ x: 0, y: 0, width: 200, height: 100 });
  expect(path?.path?.nodes.map(({ x, y }) => [x, y])).toEqual([
    [0, 0],
    [100, 0],
    [200, 100],
  ]);

  await page.keyboard.press("Shift+Escape");
  await button(page, "SVG").click();
  await expect(page.getByLabel("width", { exact: true })).toHaveValue("200");
  await page.screenshot({ path: info.outputPath("fitted-container.png") });

  // Everything shows the whole line, with the half of its stroke outside the points.
  const viewer = await page.context().newPage();

  await inTurn(["png", "jpeg", "webp", "svg"], async (format) => {
    await page.getByLabel("Export format", { exact: true }).selectOption(format);
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Download (PNG|JPEG|JPG|WebP|SVG)$/i }).click();
    const file = info.outputPath("drawing." + format);
    await (await pending).saveAs(file);
    await viewer.goto(pathToFileURL(file).href);

    if (format === "svg") {
      await expect(viewer.locator("svg").first()).toHaveAttribute("viewBox", "-0.5 -0.5 201 101");

      return;
    }

    const ratio = await viewer.locator("img").evaluate((image) => {
      if (!(image instanceof HTMLImageElement)) throw new Error("Missing image");

      return image.naturalWidth / image.naturalHeight;
    });

    expect(ratio, format).toBeCloseTo(201 / 101, 2);
  });

  await page.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await page.getByLabel("Export scale", { exact: true }).selectOption("1");
  await expect(page.getByText("Encoded as 202 × 102 px")).toBeVisible();
});

test("P continues from the end point that is selected", async ({ page }) => {
  await openLayers(page, [card]);
  await draw(page, [600, 420], [700, 420]);
  await page.keyboard.press("Enter");
  await page.mouse.click(600, 420);
  await page.keyboard.press("p");
  await page.mouse.click(520, 480);
  await expect(page.locator('[data-pen="node"]')).toHaveCount(3);

  await expect
    .poll(async () =>
      (await savedLayers(page))
        .find((layer) => layer.kind === "Path")
        ?.path?.nodes.map(({ x, y }) => [x, y]),
    )
    .toEqual([
      [0, 60],
      [80, 0],
      [180, 0],
    ]);
});

for (const [name, layout, margin] of [
  ["stack", { direction: "row" }, 0],
  ["stack, with a margin", { direction: "row" }, 12],
  [
    "grid",
    {
      direction: "grid",
      grid: { columns: "repeat(2, 100px)", rows: "100px 100px", rowGap: 8, autoFlow: "row" },
    },
    0,
  ],
] as const)
  test("Control takes a layer out of the flow of its own " + name, async ({ page }) => {
    const parent = LayerId.make("parent");
    const size = { x: 0, y: 0, width: 60, height: 40 };

    await openLayers(page, [
      {
        ...newLayer(parent, "Frame", { x: 60, y: 60, width: 300, height: 260 }),
        name: "Parent",
        fill: "#eeeeee",
        layout: { padding: 10, gap: 8, align: "start", justify: "start", ...layout },
      },
      {
        ...newLayer(LayerId.make("one"), "Rectangle", size, parent),
        name: "One",
        fill: "#6346ed",
        ...(margin > 0 && { otherStyles: { "margin-left": `${margin}px` } }),
      },
      { ...newLayer(LayerId.make("two"), "Rectangle", size, parent), name: "Two", fill: "#f59e0b" },
    ]);
    const child = page.locator('[data-id="one"]');
    const sibling = page.locator('[data-id="two"]');
    const start = await boxOf(child);
    const next = await boxOf(sibling);

    await button(page, "One").click();
    await page.mouse.move(start.x + 10, start.y + 10);
    await page.mouse.down();
    await page.mouse.move(start.x + 20, start.y + 20, { steps: 2 });
    await page.keyboard.down("Control");
    await page.mouse.move(start.x + 90, start.y + 160, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up("Control");

    await expect.poll(async () => Math.round((await boxOf(child)).x - start.x)).toBe(80);
    expect((await boxOf(child)).y - start.y).toBeCloseTo(150, 0);

    // The other one takes the free place.
    expect((await boxOf(sibling)).x).toBeCloseTo(start.x - margin, 0);
    expect((await savedLayers(page)).find((layer) => layer.id === "one")).toMatchObject({
      parent: "parent",
      width: 60,
      height: 40,
      pins: { horizontal: "start", vertical: "start" },
    });

    await page.keyboard.press("Control+z");
    await expect.poll(async () => (await boxOf(child)).x).toBeCloseTo(start.x, 0);
    expect((await boxOf(sibling)).x).toBeCloseTo(next.x, 0);
  });

function nested(depth: number): Layer[] {
  return Array.from({ length: depth + 1 }, (_, level): Layer => {
    const size = 420 - level * 40;

    return {
      ...newLayer(
        LayerId.make("level-" + String(level)),
        "Frame",
        { x: level === 0 ? 200 : 20, y: level === 0 ? 150 : 20, width: size, height: size },
        level === 0 ? null : LayerId.make("level-" + String(level - 1)),
      ),
      name: level === 0 ? "Board" : "Level " + String(level),
      fill: level % 2 === 0 ? "#ffffff" : "#dbeafe",
    };
  });
}

test("fast clicks go as deep as before, and a held second press moves what it opened", async ({
  page,
}) => {
  await openLayers(page, nested(5));
  const deepest = await boxOf(page.locator('[data-id="level-5"]'));
  const x = deepest.x + deepest.width / 2;
  const y = deepest.y + deepest.height / 2;
  const clicks = await timedClicks(page);

  await inTurn(
    [...["Level 1", "Level 2", "Level 2", "Level 3"].entries()],
    async ([index, name]) => {
      await page.keyboard.press("Shift+Escape");
      await clicks({ x, y, count: index + 1 });
      await expect(layerName(page), String(index + 1) + " clicks").toHaveValue(name);
    },
  );

  await page.keyboard.press("Shift+Escape");
  await clicks({ x, y, count: 2, hold: true });
  await expect(layerName(page)).toHaveValue("Level 2");
  await page.mouse.move(x + 40, y + 20, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(async () => (await savedLayers(page)).find((layer) => layer.name === "Level 2"))
    .toMatchObject({ x: 60, y: 40 });
});

test("a second touch that is held does not open the layer below", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1484, height: 1066 },
    hasTouch: true,
  });

  const page = await context.newPage();
  await openLayers(page, nested(3));
  const deepest = await boxOf(page.locator('[data-id="level-3"]'));
  const point = { x: deepest.x + 40, y: deepest.y + 40 };
  const cdp = await context.newCDPSession(page);

  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(layerName(page)).toHaveValue("Level 1");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await page.waitForTimeout(300);
  await expect(layerName(page)).toHaveValue("Level 1");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await context.close();
});

test("closing a path and taking points away keeps its container around it", async ({ page }) => {
  await openLayers(page, [card]);
  await draw(page, [600, 420], [700, 420], [760, 520]);
  await page.keyboard.press("Enter");
  const nodes = page.locator('[data-pen="node"]');
  await expect(nodes).toHaveCount(3);

  // A click on the first point closes the path that ends at the last one.
  await page.keyboard.press("p");
  await page.mouse.click(600, 420);
  await expect(container(page).locator("svg path")).toHaveAttribute("d", /Z$/);
  await expect(container(page).locator('[data-kind="Path"]')).toHaveCount(1);

  await page.keyboard.press("m");
  await page.mouse.click(760, 520);
  await page.keyboard.press("Backspace");
  await expect(nodes).toHaveCount(2);
  await page.keyboard.press("Escape");

  await expect
    .poll(async () => (await savedLayers(page)).find((layer) => layer.name === "SVG"))
    .toMatchObject({ width: 100 });
});

test("agent tools keep the container around its paths and remove an empty one", async ({
  page,
}) => {
  await openLayers(page, [card]);
  await draw(page, [600, 420], [700, 480]);

  const [drawing, path] = await Promise.all(
    [container(page), container(page).locator('[data-kind="Path"]')].map((layer) =>
      layer.getAttribute("data-id"),
    ),
  );

  if (drawing == null || path == null) throw new Error("Missing drawing");
  const before = await boxOf(container(page));
  const { client } = await enable(page, true);

  try {
    await page.keyboard.press("Escape");
    await invoke(client, "update_styles", {
      updates: [{ nodeIds: [path], styles: { width: "250px" } }],
    });
    await expect.poll(async () => (await boxOf(container(page))).width).toBeCloseTo(250, 0);
    expect((await boxOf(container(page))).y).toBeCloseTo(before.y, 0);

    await invoke(client, "delete_nodes", { nodeIds: [path] });
    await expect(container(page)).toHaveCount(0);
    await button(page, "Undo").click();
    await expect(container(page).locator('[data-kind="Path"]')).toHaveCount(1);
  } finally {
    await client.close();
  }
});

test("a held second press of a stylus moves the layer that it opened", async ({ page }) => {
  await openLayers(page, nested(3));
  const deepest = await boxOf(page.locator('[data-id="level-3"]'));
  const x = deepest.x + deepest.width / 2;
  const y = deepest.y + deepest.height / 2;
  const clicks = await timedClicks(page, "pen");
  await clicks({ x, y, count: 2, hold: true });
  await expect(layerName(page)).toHaveValue("Level 2");
  await page.mouse.up();
});
