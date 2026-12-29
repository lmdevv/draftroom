import { activePage, LayerId, newLayer, readDesign, type Layer } from "@draftroom/core";
import { Effect } from "effect";
import { expect, test, type Page } from "@playwright/test";

const id = (name: string) => LayerId.make(name);

const card: Layer = {
  ...newLayer(id("card"), "Frame", { x: 0, y: 0, width: 400, height: 300 }),
  name: "Card",
};

const dot: Layer = {
  ...newLayer(id("dot"), "Rectangle", { x: 30, y: 30, width: 80, height: 60 }, card.id),
  name: "Dot",
  fill: "#d74724",
};

const blank: Layer = {
  ...newLayer(id("blank"), "Frame", { x: 450, y: 0, width: 120, height: 120 }),
  name: "Blank",
};

const line: Layer = {
  ...newLayer(id("line"), "Rectangle", { x: 450, y: 180, width: 80, height: 40 }),
  name: "Line",
  fill: "#339482",
};

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "canvas.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ version: 1, name: "Canvas", layers: [card, dot, blank, line] }),
    ),
  });
  await expect(node(page, "card")).toBeVisible();
});

const node = (page: Page, name: string) => page.locator('[data-id="' + name + '"]');

const chosen = (page: Page) => page.locator('.item[aria-pressed="true"]');

async function saved(page: Page) {
  const source = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (source === null) throw new Error("Missing file");

  return activePage(await Effect.runPromise(readDesign(source))).layers;
}

async function load(page: Page, layers: readonly Layer[]) {
  await page.getByLabel("Open file").setInputFiles({
    name: "layers.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Layers", layers })),
  });
  await expect(node(page, layers.at(-1)?.id ?? "")).toHaveCount(1);
}

/** Drag from a point inside a layer, measured from its top left corner. */
async function drag(page: Page, name: string, at: readonly [number, number], by = 60) {
  const box = await node(page, name).boundingBox();

  if (box === null) throw new Error("Missing " + name);
  await page.mouse.move(box.x + at[0], box.y + at[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + at[0] + by, box.y + at[1] + by, { steps: 4 });
}

test("the empty area of a frame with content selects like the canvas until its title is clicked", async ({
  page,
}, info) => {
  await node(page, "line").click();
  await node(page, "card").click({ position: { x: 300, y: 250 } });
  await expect(page.locator(".bounds")).toHaveCount(0);

  await drag(page, "card", [200, 200]);
  await expect(page.getByTestId("marquee")).toBeVisible();
  await page.screenshot({ path: info.outputPath("marquee.png") });
  await page.mouse.up();
  expect(await saved(page)).toEqual([card, dot, blank, line]);

  await page.getByTestId("canvas").getByText("Card", { exact: true }).click();
  await drag(page, "card", [300, 250]);
  await expect(page.getByTestId("marquee")).toHaveCount(0);
  await page.mouse.up();
  const moved = (await saved(page)).find((layer) => layer.id === card.id);
  expect(moved?.x).not.toBe(0);
  await page.keyboard.press("Control+z");
  expect(await saved(page)).toEqual([card, dot, blank, line]);
});

test("an empty frame moves at once, and Shift adds a marquee inside a frame to the selection", async ({
  page,
}) => {
  await drag(page, "blank", [60, 60], 40);
  await expect(page.getByTestId("marquee")).toHaveCount(0);
  await page.mouse.up();
  expect((await saved(page)).find((layer) => layer.id === blank.id)?.y).toBeGreaterThan(20);
  await page.keyboard.press("Control+z");

  await node(page, "line").click();
  await page.keyboard.down("Shift");
  await drag(page, "card", [20, 20], 100);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect(page.locator(".bounds")).toHaveCount(2);
});

test("a copy lands directly above the layer it came from", async ({ page }, info) => {
  await page.getByTestId("canvas").getByText("Card", { exact: true }).click();
  await page.keyboard.press("Control+d");
  const roots = (await saved(page)).filter((layer) => layer.parent === null);
  expect(roots.map((layer) => layer.name)).toEqual(["Card", "Card", "Blank", "Line"]);
  expect(roots[0]).toEqual(card);
  await expect(chosen(page)).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("copy.png") });
  await page.keyboard.press("Control+z");
  expect(await saved(page)).toEqual([card, dot, blank, line]);
});

test("Shift drags a selected layer along one axis, and a Shift click takes it out", async ({
  page,
}) => {
  await node(page, "line").click();
  await page.keyboard.down("Shift");
  await drag(page, "line", [20, 20], 0);
  await page.mouse.move(700, 700);
  await page.mouse.up();
  await expect(page.locator(".bounds")).toHaveCount(1);
  const moved = (await saved(page)).find((layer) => layer.id === line.id);
  expect(moved?.x === line.x).not.toBe(moved?.y === line.y);
  await node(page, "line").click();
  await page.keyboard.up("Shift");
  await expect(page.locator(".bounds")).toHaveCount(0);
});

test.describe("stacks", () => {
  const strip: Layer = {
    ...newLayer(id("strip"), "Frame", { x: 0, y: 0, width: 270, height: 120 }),
    name: "Strip",
    layout: { direction: "row", gap: 30, padding: 20, align: "start", justify: "start" },
    widthSizing: { mode: "hug", min: null, max: null },
    heightSizing: { mode: "hug", min: null, max: null },
  };

  const tile = (name: string, width: number, height: number, fill: string): Layer => ({
    ...newLayer(id(name), "Rectangle", { x: 0, y: 0, width, height }, strip.id),
    name,
    fill,
  });

  const tiles = [
    tile("tile0", 60, 60, "#d74724"),
    tile("tile1", 50, 80, "#339482"),
    tile("tile2", 60, 60, "#22405e"),
  ];

  test.beforeEach(async ({ page }) => {
    await page.getByLabel("Open file").setInputFiles({
      name: "strip.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ version: 1, name: "Strip", layers: [strip, ...tiles] })),
    });
    await expect(node(page, "strip")).toHaveCSS("width", "270px");
  });

  const order = async (page: Page) =>
    (await saved(page)).filter((layer) => layer.parent === strip.id).map((layer) => layer.id);

  test("a filling child keeps a fitted stack open, and an absolute one paints on top", async ({
    page,
  }, info) => {
    await node(page, "tile0").click();
    await page.keyboard.press("Control+Alt+Shift+f");
    await expect(node(page, "strip")).toHaveCSS("width", "270px");
    await expect(node(page, "tile0")).toHaveCSS("width", "60px");
    await expect(node(page, "tile0")).toHaveCSS("height", "80px");
    await page.screenshot({ path: info.outputPath("filled.png") });
    await page.keyboard.press("Alt+p");
    expect(await order(page)).toEqual(["tile1", "tile2", "tile0"]);
    await expect(node(page, "strip")).toHaveCSS("width", "270px");
    await expect(node(page, "tile0")).toHaveCSS("width", "60px");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    expect(await saved(page)).toEqual([strip, ...tiles]);
  });

  test("a stack left without a flow keeps its size and fits again when children return", async ({
    page,
  }) => {
    await node(page, "tile0").click();
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Alt+p");
    await expect(node(page, "tile2")).toHaveCSS("position", "absolute");
    await expect(node(page, "strip")).toHaveCSS("width", "270px");
    await page.keyboard.press("Alt+p");
    await expect(node(page, "tile2")).toHaveCSS("position", "relative");
    await page.keyboard.press("Backspace");
    await expect(node(page, "strip")).toHaveCSS("width", "270px");
    await expect(node(page, "strip")).toHaveCSS("height", "120px");
    await page.keyboard.press("Control+z");
    expect(await order(page)).toEqual(["tile0", "tile1", "tile2"]);
  });

  test("an absolute child stays in place when the stack around it empties or fills", async ({
    page,
  }) => {
    const badge: Layer = {
      ...newLayer(id("badge"), "Ellipse", { x: 270, y: 5, width: 20, height: 20 }, strip.id),
      name: "Badge",
      pins: { horizontal: "end", vertical: "start" },
    };

    // The saved width is older than the size on screen.
    await load(page, [{ ...strip, width: 100 }, tile("wide", 280, 40, "#339482"), badge]);
    await expect(node(page, "strip")).toHaveCSS("width", "320px");
    const before = await node(page, "badge").boundingBox();
    await node(page, "wide").click();
    await page.keyboard.press("Control+Alt+Shift+f");
    await expect(node(page, "strip")).toHaveCSS("width", "320px");
    expect(await node(page, "badge").boundingBox()).toEqual(before);
    await page.keyboard.press("Control+z");
    await node(page, "wide").click();
    await page.keyboard.press("Delete");
    await expect(node(page, "wide")).toHaveCount(0);
    await expect(node(page, "strip")).toHaveCSS("width", "320px");
    expect(await node(page, "badge").boundingBox()).toEqual(before);
  });

  test("a stack keeps its size when it empties on an artboard that is out of view", async ({
    page,
  }) => {
    const many = Array.from({ length: 85 }, (_, index): Layer => ({
      ...newLayer(id("m" + String(index)), "Rectangle", { x: 0, y: 0, width: 9, height: 9 }),
      parent: card.id,
    }));

    const far = newLayer(id("far"), "Frame", { x: 9000, y: 0, width: 600, height: 300 });
    const held = { ...strip, width: 100, parent: far.id };
    const layers = [card, ...many, far, held, { ...tile("wide", 280, 40, "#339482") }];
    await page.getByLabel("Open file").setInputFiles({
      name: "large.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ version: 1, name: "Large", layers })),
    });
    // Select the near frame, so that Actual size centers it and leaves the other out of view.
    await page.getByRole("button", { name: "Card", exact: true }).first().click();
    await page.keyboard.press("Shift+2");
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-culled]")).toHaveCount(1);
    await expect(node(page, "wide")).toHaveCount(0);
    const row = page.locator(".item", { hasText: "wide" }).locator("..");
    await row.scrollIntoViewIfNeeded();
    await row.hover();
    await row.getByRole("button", { name: "Hide" }).click();
    await expect
      .poll(async () => (await saved(page)).find((layer) => layer.id === strip.id)?.width)
      .toBe(320);
    await expect(page.locator("[data-sheet-measure]")).toHaveCount(0);
  });

  test("arrows reorder a stack along its direction, and Ungroup frees its children in place", async ({
    page,
  }) => {
    await node(page, "tile0").click();
    await page.keyboard.press("ArrowRight");
    expect(await order(page)).toEqual(["tile1", "tile0", "tile2"]);
    await page.keyboard.press("ArrowDown");
    expect(await order(page)).toEqual(["tile1", "tile0", "tile2"]);
    await page.keyboard.press("ArrowLeft");
    expect(await order(page)).toEqual(["tile0", "tile1", "tile2"]);
    const before = await node(page, "tile2").boundingBox();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+Shift+g");
    await expect(node(page, "strip")).toHaveCount(0);
    await expect(page.locator(".bounds")).toHaveCount(3);
    expect(await node(page, "tile2").boundingBox()).toEqual(before);
    await page.keyboard.press("Control+z");
    await expect(node(page, "strip")).toHaveCount(1);
  });
});

test("Alt with an arrow nudges by one, Tab starts at the first layer, and Shift+2 without a selection fits everything", async ({
  page,
}) => {
  await page.keyboard.press("Tab");
  await expect(chosen(page)).toHaveText(["Card"]);
  await node(page, "line").click();
  await page.keyboard.press("Alt+ArrowRight");
  expect((await saved(page)).find((layer) => layer.id === line.id)?.x).toBe(line.x + 1);
  await page.keyboard.press("Shift+Escape");
  await page.keyboard.press("Control+0");
  await page.keyboard.press("Shift+2");
  await expect(page.getByRole("button", { name: "Actual size", exact: true })).not.toHaveText(
    "100%",
  );
});

test("each double-click opens one level, and only a selected text is edited", async ({ page }) => {
  const inner: Layer = {
    ...newLayer(id("inner"), "Frame", { x: 20, y: 120, width: 340, height: 160 }, card.id),
    name: "Inner",
  };

  const box: Layer = {
    ...newLayer(id("box"), "Frame", { x: 20, y: 20, width: 300, height: 120 }, inner.id),
    name: "Box",
  };

  const words: Layer = {
    ...newLayer(id("words"), "Text", { x: 20, y: 20, width: 200, height: 40 }, box.id),
    name: "Words",
    text: "North pier",
  };

  await page.getByLabel("Open file").setInputFiles({
    name: "levels.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ version: 1, name: "Levels", layers: [card, dot, inner, box, words] }),
    ),
  });
  await node(page, "words").dblclick();
  await expect(chosen(page)).toHaveText(["Box"]);
  await node(page, "words").dblclick();
  await expect(chosen(page)).toHaveText(["Words"]);
  await expect(page.getByLabel("Edit on canvas")).toHaveCount(0);
  await node(page, "words").dblclick();
  await expect(page.getByLabel("Edit on canvas")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+Escape");
  await node(page, "card").dblclick({ position: { x: 380, y: 290 } });
  await expect(chosen(page)).toHaveCount(0);
});

test("a layer or a copy dragged out of a frame lands directly above that frame", async ({
  page,
}) => {
  const names = async () =>
    (await saved(page)).filter((layer) => layer.parent === null).map((layer) => layer.name);

  await page.keyboard.down("Alt");
  await drag(page, "dot", [40, 30], 0);
  await page.mouse.move(700, 850, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  expect(await names()).toEqual(["Card", "Dot", "Blank", "Line"]);
  expect((await saved(page)).find((layer) => layer.id === dot.id)).toEqual(dot);
  await page.keyboard.press("Control+z");

  await drag(page, "dot", [40, 30], 0);
  await page.mouse.move(700, 850, { steps: 4 });
  await page.mouse.up();
  expect(await names()).toEqual(["Card", "Dot", "Blank", "Line"]);
  expect((await saved(page)).filter((layer) => layer.name === "Dot")).toHaveLength(1);
});

const field = (page: Page, name: string) => page.getByRole("spinbutton", { name, exact: true });

async function draw(page: Page, key: string, from: [number, number], to: [number, number]) {
  await page.keyboard.press(key);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
}

async function type(page: Page, words: string, x: number, y: number) {
  await page.keyboard.press("Escape");
  await page.keyboard.press("t");
  await page.mouse.click(x, y);
  await expect(page.getByLabel("Edit on canvas")).toBeFocused();
  await page.keyboard.type(words);
  await page.keyboard.press("Escape");
  await expect(page.locator(".camera").getByText(words)).toBeVisible();
}

test.describe("drawing", () => {
  test.beforeEach(async ({ page }) => {
    await page.getByRole("button", { name: "New document" }).click();
    await expect(page.locator(".camera [data-id]")).toHaveCount(0);
    await page.keyboard.press("Control+0");
  });

  test("Alt draws from the center, and a new frame takes in the layers it surrounds", async ({
    page,
  }, info) => {
    await page.keyboard.press("r");
    await page.keyboard.down("Alt");
    await page.mouse.move(600, 400);
    await page.mouse.down();
    await page.mouse.move(640, 430, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up("Alt");
    await expect(field(page, "width")).toHaveValue("80");
    await expect(field(page, "height")).toHaveValue("60");
    await draw(page, "r", [700, 370], [760, 430]);
    const [first, second] = await saved(page);

    // The frame surrounds the first layer and only part of the second.
    await draw(page, "f", [540, 350], [730, 450]);
    const after = await saved(page);
    expect(after.map((layer) => layer.kind)).toEqual(["Rectangle", "Frame", "Rectangle"]);
    expect(after[0]).toEqual(second);
    expect(after[2]).toMatchObject({ id: first?.id, parent: after[1]?.id, x: 20, y: 20 });
    await expect(chosen(page)).toHaveText(["Frame"]);
    await page.screenshot({ path: info.outputPath("surrounded.png") });
    await page.keyboard.press("Control+z");
    expect(await saved(page)).toEqual([first, second]);
  });

  test("a layer drawn in a stack takes the slot where the drag started", async ({ page }) => {
    await draw(page, "f", [500, 300], [900, 420]);
    await draw(page, "r", [520, 320], [580, 400]);
    await draw(page, "r", [620, 320], [680, 400]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+a");
    const [strip, a, b] = await saved(page);
    await draw(page, "r", [600, 330], [640, 360]);
    const [, first, second, third] = await saved(page);
    expect([first?.id, third?.id]).toEqual([a?.id, b?.id]);
    expect(second).toMatchObject({ parent: strip?.id, width: 40, height: 30 });
  });

  test("new text copies the style of the last selected text", async ({ page }) => {
    await type(page, "First", 600, 300);
    await page.keyboard.press("Control+b");
    await page.keyboard.press("Control+i");
    await page.keyboard.press("Control+u");
    await page.keyboard.press("Control+Shift+Period");
    await type(page, "Second", 600, 400);
    const second = page.locator(".camera").getByText("Second");
    await expect(second).toHaveCSS("font-size", "17px");
    await expect(second).toHaveCSS("line-height", "22px");
    await expect(second).toHaveCSS("font-weight", "400");
    await expect(second).toHaveCSS("font-style", "italic");
    await expect(second).toHaveCSS("text-decoration-line", "none");

    // Black text would vanish on a black frame.
    await draw(page, "f", [600, 500], [800, 600]);
    await page.getByLabel("Fill hex").fill("#000000");
    await page.getByLabel("Fill hex").press("Enter");
    await type(page, "Third", 640, 540);
    const third = page.locator(".camera").getByText("Third");
    await expect(third).toHaveCSS("color", "rgb(255, 255, 255)");
    await expect(third).toHaveCSS("font-size", "17px");
  });

  test("Command-drag selects layers through frames and never moves them", async ({ page }) => {
    await draw(page, "r", [560, 360], [620, 420]);
    await draw(page, "r", [660, 360], [720, 420]);
    const before = await saved(page);
    await page.keyboard.down("Control");
    await page.mouse.move(590, 390);
    await page.mouse.down();
    await page.mouse.move(690, 395, { steps: 4 });
    // The layer list follows the drag before it ends.
    await expect(chosen(page)).toHaveCount(2);
    await page.mouse.up();
    await page.keyboard.up("Control");
    await expect(chosen(page)).toHaveCount(2);
    expect(await saved(page)).toEqual(before);
  });
});

test.describe("handles", () => {
  test("edges resize along their whole length and the ring around a corner rotates", async ({
    page,
  }, info) => {
    await node(page, "dot").click();
    const box = await node(page, "dot").boundingBox();

    if (box === null) throw new Error("Missing dot");
    const right = box.x + box.width;
    const bottom = box.y + box.height;

    const at = (x: number, y: number) =>
      page.evaluate(
        ([left, top]) => {
          const target = document.elementFromPoint(left, top);

          return target instanceof HTMLElement ? (target.dataset.handle ?? null) : null;
        },
        [x, y] as const,
      );

    // The bands reach 9 px out and up to 9 px in. The ring covers the next 6 px at the corners.
    const row = box.y + 20;
    expect([await at(right + 8, row), await at(right + 11, row)]).toEqual(["e", null]);
    expect([await at(right - 6, row), await at(right - 11, row)]).toEqual(["e", null]);
    expect([await at(right + 5, bottom + 5), await at(right + 12, bottom + 12)]).toEqual([
      "se",
      "rotate",
    ]);
    expect(await at(right + 17, bottom + 17)).toBeNull();
    await page.screenshot({ path: info.outputPath("handles.png") });

    await page.mouse.move(right + 6, row);
    await page.mouse.down();
    await page.mouse.move(right + 46, row + 30, { steps: 4 });
    await page.mouse.up();
    expect((await saved(page))[1]).toEqual({ ...dot, width: 120 });
    await page.keyboard.press("Control+z");

    await page.keyboard.down("Shift");
    await page.mouse.move(right + 12, bottom + 12);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, bottom + 60, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    expect((await saved(page))[1]?.rotation).toBeGreaterThan(0);
    await page.keyboard.press("Control+z");
    expect(await saved(page)).toEqual([card, dot, blank, line]);
  });

  test("a click on an edge keeps the selection, and one on the ring selects what is under it", async ({
    page,
  }) => {
    await node(page, "line").click();
    const box = await node(page, "line").boundingBox();

    if (box === null) throw new Error("Missing line");
    await page.mouse.click(box.x - 5, box.y + 20);
    await expect(chosen(page)).toHaveText(["Line"]);
    await page.waitForTimeout(500);
    await page.mouse.click(box.x - 12, box.y - 12);
    await expect(chosen(page)).toHaveCount(0);
  });

  test("a click on the ring selects a sibling in the frame that is already open", async ({
    page,
  }) => {
    const inner: Layer = {
      ...newLayer(id("inner"), "Frame", { x: 20, y: 20, width: 300, height: 250 }, card.id),
      name: "Inner",
    };

    const child = (name: string, x: number, y: number): Layer => ({
      ...newLayer(id(name), "Rectangle", { x, y, width: 60, height: 60 }, inner.id),
      name,
    });

    await load(page, [card, inner, child("one", 60, 80), child("two", 130, 60)]);
    await node(page, "one").dblclick();
    await expect(chosen(page)).toHaveText(["one"]);
    await page.waitForTimeout(500);
    const box = await node(page, "one").boundingBox();

    if (box === null) throw new Error("Missing one");
    await page.mouse.click(box.x + box.width + 12, box.y - 12);
    await expect(chosen(page)).toHaveText(["two"]);
  });

  test("a double-click on an edge fits that side, and with Alt fills it", async ({ page }) => {
    await page.getByRole("button", { name: "Card", exact: true }).click();
    const box = await node(page, "card").boundingBox();

    if (box === null) throw new Error("Missing card");
    await page.mouse.dblclick(box.x + box.width + 4, box.y + 120);
    expect((await saved(page))[0]).toMatchObject({ x: 30, y: 0, width: 80, height: 300 });
    await page.keyboard.press("Control+z");
    await node(page, "dot").click();
    const inside = await node(page, "dot").boundingBox();

    if (inside === null) throw new Error("Missing dot");
    await page.keyboard.down("Alt");
    await page.mouse.dblclick(inside.x + 40, inside.y + inside.height + 4);
    await page.keyboard.up("Alt");
    const [, filled] = await saved(page);
    expect(filled).toMatchObject({ x: 30, y: 0, width: 80, heightSizing: { mode: "fill" } });
    expect(filled?.widthSizing).toBeUndefined();
  });

  test("a frame does not clip the handles of a layer that hangs out of it", async ({
    page,
  }, info) => {
    await node(page, "dot").click();
    await page.getByLabel("x", { exact: true }).fill("-34");
    await page.getByLabel("x", { exact: true }).press("Enter");
    const box = await page.locator('[data-bounds="dot"]').boundingBox();

    if (box === null) throw new Error("Missing outline");
    await page.screenshot({ path: info.outputPath("overhang.png") });
    await page.mouse.move(box.x, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x - 20, box.y + 20, { steps: 4 });
    await page.mouse.up();
    expect((await saved(page))[1]).toMatchObject({ x: -54, width: 100 });
  });

  test("a tool draws inside a selected frame right next to its edge", async ({ page }) => {
    await page.getByRole("button", { name: "Card", exact: true }).click();
    const box = await node(page, "card").boundingBox();

    if (box === null) throw new Error("Missing card");
    await page.keyboard.press("r");
    await expect(page.locator("[data-handle]")).toHaveCount(0);
    await page.mouse.move(box.x + 3, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + 43, box.y + 230, { steps: 4 });
    await page.mouse.up();
    expect((await saved(page)).find((layer) => layer.width === 40)).toMatchObject({
      parent: card.id,
      x: 3,
      y: 200,
    });
  });
});
