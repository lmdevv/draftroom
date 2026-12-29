import { activePage, LayerId, newLayer, readDesign, type Sheet } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { menuItem, pick } from "./menu.ts";

const source = {
  ...newLayer(LayerId.make("sand"), "Frame", { x: 0, y: 0, width: 320, height: 260 }),
  name: "Sand",
  fill: "#ffedc9",
};

const card = {
  ...newLayer(LayerId.make("pass"), "Frame", { x: 34, y: 35, width: 252, height: 190 }, source.id),
  name: "Pass",
  fill: "#153c39",
  radius: 18,
  pins: { horizontal: "center", vertical: "end" },
  layout: { direction: "column", align: "start", justify: "start", gap: 10, padding: 20 },
} as const;

const mark = {
  ...newLayer(LayerId.make("melon"), "Ellipse", { x: 5, y: 11, width: 54, height: 54 }, card.id),
  name: "Melon",
  fill: "#ff966a",
  locked: true,
};

const title = {
  ...newLayer(LayerId.make("trip"), "Text", { x: 4, y: 12, width: 208, height: 66 }, card.id),
  name: "Trip",
  text: "BAY TRIP",
  fill: "#ffeac0",
  fontSize: 34,
  bold: true,
  textStroke: { width: 1, color: "#ffedc9" },
};

const stub = { ...mark, id: LayerId.make("stub"), name: "Stub", hidden: true, locked: false };

const target = {
  ...newLayer(LayerId.make("sea"), "Frame", { x: 388, y: 0, width: 330, height: 280 }),
  name: "Sea",
  fill: "#b7ddce",
  border: { width: 6, color: "#80bba4" },
};

const fixture: Sheet = {
  name: "Bay",
  version: 1,
  layers: [source, card, mark, title, stub, target],
};

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const object = (page: Page, name: string) => page.locator('[data-name="' + name + '"]');

const status = (page: Page) => page.locator("output.status");

const outlineOf = (page: Page, id: string | null | undefined) =>
  page.locator('[data-bounds="' + id + '"]');

const read = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

const saved = (page: Page) => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

async function layers(page: Page) {
  const raw = await saved(page);

  if (raw === null) throw new Error("Missing autosaved design");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function open(page: Page, doc: Sheet = fixture) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "bay.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  await expect(button(page, "Sand")).toBeVisible();
}

test("copy snapshots nested artwork, pastes inside a frame and remaps every ID on paste and duplicate", async ({
  page,
}, info) => {
  await open(page);
  const before = await saved(page);
  await button(page, "Pass").click();
  await button(page, "Trip").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("ControlOrMeta+c");
  await expect(status(page)).toHaveText("Copied layers");
  expect(await saved(page)).toBe(before);
  await button(page, "Sea").click();
  await page.keyboard.press("ControlOrMeta+v");
  const clone = object(page, "Sea").locator('[data-name="Pass"]');
  await expect(clone).toBeVisible();
  await expect(clone.locator('[data-name="Trip"]')).toHaveText("BAY TRIP");
  await expect(clone.locator('[data-name="Melon"]')).toHaveCSS("pointer-events", "none");
  await expect(clone.locator('[data-name="Stub"]')).toHaveCount(0);
  await expect(outlineOf(page, await clone.getAttribute("data-id"))).toBeVisible();
  const pasted = await layers(page);
  expect(pasted).toHaveLength(10);
  const [root, circle, text, hidden] = pasted.slice(6);
  expect(root).toMatchObject({
    name: "Pass",
    parent: target.id,
    x: 33,
    y: 39,
    pins: card.pins,
    layout: card.layout,
  });
  expect(circle).toMatchObject({ parent: root?.id, locked: true, name: "Melon" });
  expect(text).toMatchObject({ parent: root?.id, text: title.text, textStroke: title.textStroke });
  expect(hidden).toMatchObject({ parent: root?.id, hidden: true });
  await page.mouse.move(5, 5);
  await page.screenshot({ path: info.outputPath("clip-frame.png") });
  await page.keyboard.press("Control+d");
  await expect(clone).toHaveCount(2);
  const all = await layers(page);
  expect(new Set(all.map((item) => item.id)).size).toBe(14);
  expect(all[10]).toMatchObject({ parent: target.id, x: 33, y: 39, pins: card.pins });
  expect(all.slice(11).every((item) => item.parent === all[10]?.id)).toBe(true);
  await page.keyboard.press("Control+z");
  await expect(clone).toHaveCount(1);
  await page.keyboard.press("Control+z");
  expect(await saved(page)).toBe(before);
  await page.keyboard.press("Control+Shift+z");
  await page.reload();
  await expect(clone).toHaveCount(1);
  expect(await layers(page)).toEqual(pasted);
});

test("cut and paste work after deleting the source and opening a blank document", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Pass").click();
  await page.keyboard.press("ControlOrMeta+x");
  await expect(button(page, "Pass")).toHaveCount(0);
  expect((await layers(page)).map((item) => item.id)).toEqual([source.id, target.id]);
  await button(page, "Undo").click();
  await expect(button(page, "Trip")).toBeVisible();
  await button(page, "Redo").click();
  await button(page, "New document").click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(object(page, "Pass")).toBeVisible();
  const [root, ...kids] = await layers(page);
  expect(root).toMatchObject({ parent: null, name: "Pass" });
  expect(root?.pins ?? null).toBeNull();
  expect(root?.id).not.toBe(card.id);
  expect(kids.map((item) => item.name)).toEqual(["Melon", "Trip", "Stub"]);
  expect(kids.every((item) => item.parent === root?.id)).toBe(true);
  await page.screenshot({ path: info.outputPath("clip-cut.png") });
  await page.keyboard.press("Control+z");
  await expect(page.locator("[data-id]")).toHaveCount(0);
});

test("a browser-denied cut cannot remove artwork or consume undo", async ({ page }) => {
  await page.route("/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "permissions-policy": "clipboard-write=()" },
    });
  });
  await open(page);
  const before = await saved(page);
  await button(page, "Pass").click();
  await page.keyboard.press("Meta+x");
  await expect(status(page)).toContainText("Clipboard unavailable");
  await expect(button(page, "Pass")).toHaveAttribute("aria-pressed", "true");
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("context menu copy and cut create independent, editable snapshots and preserve typed text", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Trip").click();
  await object(page, "Trip").click({ button: "right" });
  await expect(menuItem(page, "Cut")).toBeVisible();
  await page.screenshot({ path: info.outputPath("clip-menu.png") });
  await pick(page, "Copy");
  await expect(status(page)).toHaveText("Copied layers");
  await object(page, "Trip").dblclick();
  const editing = page.getByLabel("Edit on canvas");
  await editing.fill("ISLAND");
  await editing.press("Escape");
  await button(page, "Sea").click();
  await page.keyboard.press("ControlOrMeta+v");
  const text = object(page, "Sea").locator('[data-name="Trip"]');
  await expect(text).toHaveText("BAY TRIP");
  await expect(object(page, "Pass").locator('[data-name="Trip"]')).toHaveText("ISLAND");
  await text.click({ button: "right" });
  await pick(page, "Cut");
  await expect(text).toHaveCount(0);
  await button(page, "Trip").click();
  const name = page.getByLabel("Layer name", { exact: true });
  await name.selectText();
  await name.press("ControlOrMeta+c");
  await expect.poll(() => read(page)).toBe("Trip");
  await name.press("ControlOrMeta+x");
  await expect(name).toHaveValue("");
  await name.press("ControlOrMeta+v");
  await expect(name).toHaveValue("Trip");
  await name.press("Escape");
  await object(page, "Trip").dblclick();
  await editing.press("ControlOrMeta+a");
  await editing.press("ControlOrMeta+x");
  await expect.poll(() => read(page)).toBe("ISLAND");
  await editing.press("ControlOrMeta+v");
  await editing.press("Escape");
  await expect(object(page, "Trip")).toHaveText("ISLAND");
});

test("a late clipboard acknowledgement cannot cut a stale selection", async ({ page }) => {
  await open(page);
  const before = await saved(page);
  await button(page, "Pass").click();
  await page.evaluate(() => {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (text: string) => {
        await write(text);
        await new Promise<void>((resolve) =>
          window.addEventListener("release-write", () => resolve(), { once: true }),
        );
      },
    });
  });
  await page.keyboard.press("ControlOrMeta+x");
  await expect.poll(() => read(page)).toContain("BAY TRIP");
  await button(page, "Sea").click();
  await page.evaluate(() => window.dispatchEvent(new Event("release-write")));
  await expect(status(page)).toHaveText("Copied layers");
  await expect(button(page, "Sea")).toHaveAttribute("aria-pressed", "true");
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("a malformed native branch fails atomically and protected targets refuse paste", async ({
  page,
}) => {
  await open(page, {
    ...fixture,
    layers: [
      ...fixture.layers,
      { ...target, id: LayerId.make("protected"), x: 780, locked: true, name: "Pier" },
    ],
  });
  const before = await saved(page);
  await button(page, "Pass").click();
  await page.keyboard.press("Meta+c");
  await expect(status(page)).toHaveText("Copied layers");
  const text = await read(page);
  await button(page, "Pier").click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(button(page, "Pier")).toHaveAttribute("aria-pressed", "true");
  expect(await saved(page)).toBe(before);
  await button(page, "Sea").click();

  async function rejectPaste(invalid: string) {
    await page.evaluate((value) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", value);
      clipboardData.setData("text/html", "<p>Ignore this fallback</p>");
      window.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true }));
    }, invalid);
    await expect(status(page)).toContainText("Invalid Draftroom layers");
    await expect(button(page, "Sea")).toHaveAttribute("aria-pressed", "true");
    expect(await saved(page)).toBe(before);
  }

  await rejectPaste(text.slice(0, -1));
  await rejectPaste(text.replace("layers v1", "layers v2"));
  await page.keyboard.press("ControlOrMeta+v");
  await expect(object(page, "Pass")).toHaveCount(2);
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("pasting mixed siblings into a flex frame preserves stacking order, relative spacing and selection", async ({
  page,
}, info) => {
  const tile = {
    ...mark,
    parent: source.id,
    id: LayerId.make("sun"),
    name: "Sun",
    x: 24,
    y: 32,
    locked: false,
  };

  const other = { ...tile, id: LayerId.make("moon"), name: "Moon", x: 140, fill: "#235d53" };
  const strip = { ...target, layout: { ...card.layout, direction: "row", gap: 16 } } as const;

  const first = {
    ...tile,
    parent: strip.id,
    id: LayerId.make("star"),
    name: "Star",
    fill: "#efdd77",
  };

  await open(page, {
    ...fixture,
    layers: [source, tile, other, { ...mark, parent: source.id, y: 128 }, strip, first],
  });
  await button(page, "Moon").click();
  await button(page, "Melon").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Sun").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("ControlOrMeta+c");
  await expect(status(page)).toHaveText("Copied layers");
  await button(page, "Sea").click();
  await page.keyboard.press("ControlOrMeta+v");
  const row = object(page, "Sea");
  const [sun, moon] = (await layers(page)).slice(6);
  await expect(page.locator(".bounds")).toHaveCount(2);
  await expect(row.locator('[data-id="' + sun?.id + '"]')).toHaveCount(1);
  await expect(outlineOf(page, sun?.id)).toBeVisible();
  await expect(outlineOf(page, moon?.id)).toBeVisible();
  expect(sun).toMatchObject({ parent: target.id, name: "Sun" });
  expect(moon).toMatchObject({ parent: target.id, name: "Moon" });

  if (!sun || !moon) throw new Error("Missing pasted siblings");
  expect(moon.x - sun.x).toBe(other.x - tile.x);

  const boxes = await row
    .locator("[data-id]")
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().left));

  expect(boxes).toHaveLength(3);
  const origin = boxes[0];

  if (origin === undefined) throw new Error("Missing row origin");
  const step = tile.width + strip.layout.gap;
  expect(boxes).toEqual([origin, origin + step, origin + step * 2]);
  await page.screenshot({ path: info.outputPath("clip-row.png") });
  await page.keyboard.press("Control+z");
  await expect(row.locator("[data-id]")).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator("[data-id]")).toHaveCount(8);
});

test("roots from different rotated parents keep their rendered spacing and orientation", async ({
  page,
}) => {
  const left = {
    ...mark,
    id: LayerId.make("left"),
    name: "Left",
    parent: source.id,
    x: 35,
    y: 45,
    locked: false,
  };

  const right = {
    ...left,
    id: LayerId.make("right"),
    name: "Right",
    parent: target.id,
    x: 50,
    y: 64,
  };

  await open(page, {
    ...fixture,
    layers: [{ ...source, rotation: 30 }, left, { ...target, rotation: -15 }, right],
  });
  await button(page, "Left").click();
  await button(page, "Right").click({ modifiers: ["ControlOrMeta"] });
  const a = await object(page, "Left").boundingBox();
  const b = await object(page, "Right").boundingBox();

  if (a === null || b === null) throw new Error("Missing source bounds");
  await page.keyboard.press("ControlOrMeta+c");
  await expect(status(page)).toHaveText("Copied layers");
  await button(page, "New document").click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".bounds")).toHaveCount(2);
  const [one, two] = await layers(page);
  expect(one).toMatchObject({ name: "Left", rotation: 30, parent: null });
  expect(two).toMatchObject({ name: "Right", rotation: -15, parent: null });
  const c = await object(page, "Left").boundingBox();
  const d = await object(page, "Right").boundingBox();

  if (c === null || d === null) throw new Error("Missing pasted bounds");
  expect(d.x - c.x).toBeCloseTo(b.x - a.x, 1);
  expect(d.y - c.y).toBeCloseTo(b.y - a.y, 1);
});

test("a copy covers its original, and a copied artboard goes to the next free place on the right", async ({
  page,
}, info) => {
  await open(page);
  await button(page, "Pass").click();
  await page.keyboard.press("ControlOrMeta+c");
  await expect(status(page)).toHaveText("Copied layers");
  await page.keyboard.press("ControlOrMeta+v");
  const passes = object(page, "Pass");
  await expect(passes).toHaveCount(2);
  expect(await passes.last().boundingBox()).toEqual(await passes.first().boundingBox());
  await button(page, "Undo").click();

  // Nothing is selected, and the original is inside a frame, so the copy goes to the page.
  await button(page, "Pass").click({ modifiers: ["ControlOrMeta"] });
  await expect(page.locator(".bounds")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(passes).toHaveCount(2);
  const loose = (await layers(page)).filter((item) => item.name === "Pass");
  expect(loose.map((item) => item.parent)).toEqual([source.id, null]);
  await button(page, "Undo").click();

  await button(page, "Sand").click();
  await page.keyboard.press("ControlOrMeta+c");
  await expect(status(page)).toHaveText("Copied layers");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(object(page, "Sand")).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(object(page, "Sand")).toHaveCount(3);
  const boards = (await layers(page)).filter((item) => item.parent === null);
  // Sea covers the place beside Sand, so both copies pass it.
  expect(boards.map(({ name, x, y }) => ({ name, x, y }))).toEqual([
    { name: "Sand", x: 0, y: 0 },
    { name: "Sand", x: 738, y: 0 },
    { name: "Sand", x: 1078, y: 0 },
    { name: "Sea", x: 388, y: 0 },
  ]);
  await page.screenshot({ path: info.outputPath("clip-artboards.png") });
});
