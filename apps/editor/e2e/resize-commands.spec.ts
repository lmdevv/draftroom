import { activePage, readDesign, LayerId, newLayer, type Sheet, type Layer } from "@draftroom/core";
import { Effect } from "effect";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { zoomBy } from "./zoom.ts";

const card = {
  ...newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 420, height: 220 }),
  name: "Ticket",
  fill: "#edf1e7",
  radius: 12,
  border: { color: "#104141", width: 4 },
};

const track = {
  ...card,
  layout: { direction: "row", padding: 16, gap: 12, align: "center", justify: "start" } as const,
};

const label = {
  ...newLayer(LayerId.make("title"), "Text", { x: 48, y: 42, width: 174, height: 92 }, card.id),
  name: "Destination",
  text: "Riga",
  fontSize: 32,
  bold: true,
  fill: "#104141",
};

const mark = {
  ...newLayer(LayerId.make("mark"), "Rectangle", { x: 238, y: 54, width: 82, height: 72 }, card.id),
  name: "Pass",
  fill: "#f98346",
  radius: 10,
};

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const node = (page: Page, id: string) => page.locator('[data-id="' + id + '"]');

const grip = (page: Page, id: string) =>
  page.locator('[data-resize="' + id + '"][data-handle="se"]');

const saved = (page: Page) => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

const fit = "Control+Alt+Shift+r";

const fill = "Control+Alt+Shift+f";

async function open(page: Page, layers: readonly Layer[]) {
  const sheet: Sheet = { name: "Night train", version: 1, layers };
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "train.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(button(page, "Ticket")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function box(item: Locator) {
  const bounds = await item.boundingBox();

  if (bounds === null) throw new Error("Missing layer");

  return bounds;
}

async function layer(page: Page, id: string) {
  const text = await saved(page);

  if (text === null) throw new Error("Missing saved design");

  return activePage(await Effect.runPromise(readDesign(text))).layers.find(
    (item) => item.id === id,
  );
}

async function set(page: Page, name: string, value: string) {
  const field = page.getByLabel(name, { exact: true });
  await field.fill(value);
  await field.press("Enter");
}

test("fit makes a flex ticket hug the row, follows changes and ignores redundant commands", async ({
  page,
}, info) => {
  await open(page, [track, label, mark]);
  const before = await saved(page);
  await button(page, "Ticket").click();
  await page.keyboard.press(fit);
  const frame = node(page, "card");
  expect(await box(frame)).toMatchObject({ width: 308, height: 132 });
  await expect(page.getByLabel("Width sizing")).toHaveValue("hug");
  await expect(page.getByTitle("Rendered size in pixels")).toHaveText("308 × 132");
  await expect(page.getByLabel("Height sizing")).toHaveValue("hug");
  await page.keyboard.press("Meta+Alt+Shift+r");
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
  await button(page, "Redo").click();
  await button(page, "Pass").click();
  await set(page, "width", "110");
  expect(await box(frame)).toMatchObject({ width: 336, height: 132 });
  await page.screenshot({ path: info.outputPath("sz-track.png") });
  await page.reload();
  expect(await box(frame)).toMatchObject({ width: 336, height: 132 });
});

test("double-click fits text instead of editing and Option-double-click fills the parent", async ({
  page,
}, info) => {
  await open(page, [card, label, mark]);
  const before = await saved(page);
  await button(page, "Destination").click();
  await grip(page, "title").dblclick();
  const title = node(page, "title");
  await expect(page.getByLabel("Edit on canvas")).toHaveCount(0);
  const snug = await box(title);
  expect(snug.width).toBeLessThan(120);
  expect(snug.height).toBeLessThan(60);
  await title.dblclick();
  const input = page.getByLabel("Edit on canvas");
  await input.fill("Riga\nCentral");
  await input.press("Escape");
  expect((await box(title)).height).toBeGreaterThan(snug.height);
  await page.screenshot({ path: info.outputPath("sz-text.png") });
  await grip(page, "title").dblclick({ modifiers: ["Alt"] });
  const outer = await box(node(page, "card"));
  expect(await box(title)).toEqual({ x: outer.x + 4, y: outer.y + 4, width: 412, height: 212 });
  await button(page, "Undo").click();
  expect((await box(title)).height).toBeGreaterThan(snug.height);
  await button(page, "Undo").click();
  expect(await box(title)).toEqual(snug);
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("fill moves an absolute child to the content origin and stays there after parent resizing", async ({
  page,
}, info) => {
  const pins = { horizontal: "end", vertical: "stretch" } as const;
  await open(page, [card, { ...mark, pins }]);
  const before = await saved(page);
  await button(page, "Pass").click();
  await page.keyboard.press(fill);
  expect(await layer(page, "mark")).toMatchObject({
    x: 0,
    y: 0,
    pins,
    width: 82,
    height: 72,
    widthSizing: { mode: "fill" },
    heightSizing: { mode: "fill" },
  });
  await button(page, "Ticket").click();
  await set(page, "width", "500");
  await set(page, "height", "270");
  const outer = await box(node(page, "card"));
  expect(await box(node(page, "mark"))).toEqual({
    x: outer.x + 4,
    y: outer.y + 4,
    width: 492,
    height: 262,
  });
  await page.screenshot({ path: info.outputPath("sz-absolute.png") });
  await button(page, "Pass").click();
  await page.getByLabel("Width sizing").selectOption("fixed");
  await page.getByLabel("Height sizing").selectOption("fixed");
  expect(await box(node(page, "mark"))).toMatchObject({ width: 82, height: 72 });
  await button(page, "Ticket").click();
  await set(page, "width", "520");
  await set(page, "height", "290");
  expect(await layer(page, "mark")).toMatchObject({ x: 20, y: 0, width: 82, height: 92, pins });
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("multiple flow items share fill space, keep limits and leave a root and a locked item alone", async ({
  page,
}, info) => {
  const root = { ...mark, id: LayerId.make("root"), name: "Punch", parent: null, x: 470 };
  const locked = { ...mark, id: LayerId.make("locked"), name: "Stub", width: 32, locked: true };
  await open(page, [
    track,
    { ...label, widthSizing: { mode: "fixed", min: 45, max: 120 } },
    mark,
    locked,
    root,
  ]);
  const before = await saved(page);
  await button(page, "Destination").click();
  await button(page, "Pass").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Punch").click({ modifiers: ["ControlOrMeta"] });
  await button(page, "Stub").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Meta+Alt+Shift+f");
  expect(await box(node(page, "title"))).toMatchObject({ width: 120, height: 180 });
  expect(await box(node(page, "mark"))).toMatchObject({ width: 204, height: 180 });
  expect(await layer(page, "title")).toMatchObject({
    widthSizing: { mode: "fill", min: 45, max: 120 },
    x: 48,
    y: 42,
  });
  expect(await layer(page, "root")).toEqual(root);
  expect(await layer(page, "locked")).toEqual(locked);
  await page.screenshot({ path: info.outputPath("sz-mixed.png") });
  await page.keyboard.press(fill);
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
  await button(page, "Redo").click();
  await page.reload();
  expect(await box(node(page, "mark"))).toMatchObject({ width: 204, height: 180 });
});

test("fit wraps a rotated freeform frame around its children without displacing end and stretch pins", async ({
  page,
}, info) => {
  const pins = { horizontal: "end", vertical: "stretch" } as const;
  const frame = { ...card, rotation: 16 };
  const pass = { ...mark, rotation: 90, pins };
  const hidden = { ...mark, id: LayerId.make("away"), name: "Hidden", x: 650, hidden: true };
  await open(page, [frame, label, pass, hidden]);
  await button(page, "Ticket").click();
  const before = await saved(page);
  const a = await box(node(page, "title"));
  const b = await box(node(page, "mark"));
  await page.keyboard.press("Meta+Alt+Shift+r");
  expect(await layer(page, "card")).toMatchObject({ width: 275, height: 100, rotation: 16 });
  expect(await layer(page, "mark")).toMatchObject({
    x: 190,
    y: 12,
    pins,
    width: 82,
    height: 72,
    rotation: 90,
  });
  expect(await layer(page, "title")).toMatchObject({ x: 0, y: 0 });
  expect(await layer(page, "away")).toMatchObject({ x: 602, y: 12, hidden: true });
  const labelNow = await box(node(page, "title"));
  const passNow = await box(node(page, "mark"));
  expect(labelNow.x).toBeCloseTo(a.x, 1);
  expect(labelNow.y).toBeCloseTo(a.y, 1);
  expect(passNow.x).toBeCloseTo(b.x, 1);
  expect(passNow.y).toBeCloseTo(b.y, 1);
  await page.screenshot({ path: info.outputPath("sz-rotated.png") });
  await page.keyboard.press(fit);
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
  await button(page, "Redo").click();
  await page.reload();
  expect(await layer(page, "card")).toMatchObject({ width: 275, height: 100 });
});

test("keyboard commands leave text fields, a live drag and an ineligible selection alone", async ({
  page,
}) => {
  await open(page, [card, label, mark]);
  const before = await saved(page);
  await button(page, "Ticket").click();
  await page.keyboard.press(fill);
  await button(page, "Pass").click();
  await page.keyboard.press(fit);
  await button(page, "Destination").click();
  const name = page.getByLabel("Layer name", { exact: true });
  await name.focus();
  await name.press(fill);
  await name.press("Escape");
  await node(page, "title").dblclick();
  const input = page.getByLabel("Edit on canvas");
  await input.press(fit);
  await expect(input).toBeFocused();
  await input.press("Escape");
  await grip(page, "title").hover();
  await page.mouse.down();
  await page.keyboard.press(fit);
  await page.keyboard.press(fill);
  await page.mouse.up();
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("inspector actions fit scrolled content and expose only applicable operations", async ({
  page,
}, info) => {
  await open(page, [
    { ...card, overflow: "scroll" },
    { ...mark, y: 320 },
  ]);
  const before = await saved(page);
  await button(page, "Ticket").click();
  await expect(button(page, "Fill container")).toBeDisabled();
  await node(page, "card")
    .locator(":scope > .contents")
    .evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
  const at = await box(node(page, "mark"));
  await button(page, "Fit content").click();
  expect(await layer(page, "card")).toMatchObject({ width: 90, height: 80 });
  expect(await box(node(page, "mark"))).toEqual(at);
  await page.screenshot({ path: info.outputPath("sz-scroll.png") });
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
  await button(page, "Pass").click();
  await expect(button(page, "Fit content")).toBeDisabled();
  await button(page, "Fill container").click();
  expect(await box(node(page, "mark"))).toMatchObject({ width: 412, height: 212 });
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("projected grips work through complete transparency at fractional zoom", async ({ page }) => {
  await open(page, [card, { ...label, opacity: 0 }]);
  await zoomBy(page, 1.25);
  await button(page, "Destination").click();
  const before = await saved(page);
  await grip(page, "title").dblclick();
  await expect(page.getByLabel("Width sizing")).toHaveValue("hug");
  await expect(page.getByLabel("Edit on canvas")).toHaveCount(0);
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("fitting a freeform frame uses the measured size of live text and skips its selected descendants", async ({
  page,
}) => {
  const hug = { mode: "hug", min: null, max: null } as const;
  const subject = { ...label, widthSizing: hug, heightSizing: hug };
  await open(page, [card, subject]);
  const before = await saved(page);
  const title = node(page, "title");
  const a = await box(title);
  await button(page, "Ticket").click();
  await button(page, "Destination").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press(fit);
  const frame = await box(node(page, "card"));
  expect(frame.width).toBeCloseTo(a.width + 8, 1);
  expect(frame.height).toBeCloseTo(a.height + 8, 1);
  expect((await box(title)).x).toBeCloseTo(a.x, 1);
  expect((await box(title)).y).toBeCloseTo(a.y, 1);
  expect(await layer(page, "title")).toMatchObject({
    x: 0,
    y: 0,
    width: label.width,
    height: label.height,
    widthSizing: hug,
    heightSizing: hug,
  });
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("repeated key events, empty frames and hidden-only branches create no resize history", async ({
  page,
}) => {
  await open(page, [
    card,
    { ...mark, hidden: true },
    { ...card, x: 470, id: LayerId.make("empty"), name: "Empty", width: 80 },
  ]);
  const before = await saved(page);
  await button(page, "Ticket").click();
  await expect(button(page, "Fit content")).toBeDisabled();
  await page.keyboard.press(fit);
  await button(page, "Empty").click();
  await expect(button(page, "Fit content")).toBeDisabled();
  await page.keyboard.press(fit);
  expect(await saved(page)).toBe(before);
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
  await page.reload();
  await button(page, "FORMA").click();
  const poster = await saved(page);
  await page.evaluate(() =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        code: "KeyR",
        key: "R",
        ctrlKey: true,
        shiftKey: true,
        altKey: true,
        repeat: true,
        cancelable: true,
      }),
    ),
  );
  expect(await saved(page)).toBe(poster);
});

test("automatic layout reports rounded border-box dimensions independent of zoom and rotation", async ({
  page,
}, info) => {
  const title: Layer = {
    ...label,
    rotation: 24,
    widthSizing: { mode: "fixed", min: null, max: 167.6 },
    heightSizing: { mode: "fixed", min: null, max: 82.25 },
  };

  await open(page, [card, title]);
  await button(page, "Destination").click();
  const readout = page.getByTitle("Rendered size in pixels");
  await expect(readout).toHaveCount(0);
  await zoomBy(page, 1.25);
  await button(page, "Fill container").click();
  await expect(readout).toHaveText("168 × 82");
  await page.screenshot({ path: info.outputPath("sz-size.png") });
  await button(page, "Fit content").click();

  const measured = await node(page, "title").evaluate((el) => {
    const style = getComputedStyle(el);

    return [style.width, style.height]
      .map((value) => Math.round(Number.parseFloat(value)))
      .join(" × ");
  });

  await expect(readout).toHaveText(measured);
  await button(page, "Undo").click();
  await button(page, "Destination").click();
  await expect(readout).toHaveText("168 × 82");
  await button(page, "Undo").click();
  await button(page, "Destination").click();
  await expect(readout).toHaveCount(0);
});

test("a maximum height that still requires scrolling does not shift the frame on every fit", async ({
  page,
}) => {
  const limited: Layer = {
    ...card,
    overflow: "scroll",
    heightSizing: { mode: "fixed", min: null, max: 220 },
  };

  await open(page, [limited, { ...mark, y: 40, height: 360 }]);
  const before = await saved(page);
  await button(page, "Ticket").click();
  const container = node(page, "card").locator(":scope > .contents");
  await container.evaluate((el) => {
    el.scrollTop = 72;
  });
  const at = await box(node(page, "mark"));
  await page.keyboard.press(fit);
  expect(await box(node(page, "mark"))).toEqual(at);
  const once = await saved(page);
  await page.keyboard.press(fit);
  expect(await saved(page)).toBe(once);
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});

test("fitting a second time ignores browser rounding of rotated content", async ({ page }) => {
  const fixed = { mode: "fixed", min: null, max: null } as const;
  await open(page, [
    { ...card, rotation: 21, widthSizing: fixed, heightSizing: fixed },
    { ...mark, rotation: 27 },
  ]);
  const before = await saved(page);
  await button(page, "Ticket").click();
  await page.keyboard.press(fit);
  const once = await saved(page);
  expect(once).not.toBe(before);
  await page.keyboard.press(fit);
  expect(await saved(page)).toBe(once);
  await button(page, "Undo").click();
  expect(await saved(page)).toBe(before);
});
