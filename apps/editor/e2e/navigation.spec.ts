import { LayerId, newLayer, type Layer } from "@draftroom/core";
import { expect, test, type Locator, type Page } from "@playwright/test";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();

  if (rect === null) throw new Error("Missing canvas bounds");

  return rect;
}

test("temporary zoom anchors the pointer, preserves selection and returns to drawing", async ({
  page,
}) => {
  await page.goto("/");
  const stage = page.getByTestId("canvas");
  const frame = page.locator('[data-id="poster"]');
  const before = await box(frame);
  const x = before.x + 100;
  const y = before.y + 132;
  const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const original = await saved();
  await button(page, "FORMA").click();
  await button(page, "Rectangle").click();
  await page.mouse.move(x, y);
  await page.keyboard.down("z");
  await expect(stage).toHaveCSS("cursor", "zoom-in");
  await page.mouse.click(x, y);
  await expect(button(page, "Actual size")).toHaveText("200%");
  const after = await box(frame);
  expect((x - after.x) / 2).toBeCloseTo(100, 1);
  expect((y - after.y) / 2).toBeCloseTo(132, 1);
  await page.keyboard.down("Alt");
  await expect(stage).toHaveCSS("cursor", "zoom-out");
  await page.mouse.click(x, y);
  await expect(button(page, "Actual size")).toHaveText("100%");
  expect(await box(frame)).toEqual(before);
  await page.keyboard.up("Alt");
  await expect(stage).toHaveCSS("cursor", "zoom-in");
  await page.keyboard.up("z");
  await expect(stage).toHaveCSS("cursor", "crosshair");
  await expect(button(page, "Rectangle")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "FORMA")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Undo")).toBeDisabled();
  expect(await saved()).toBe(original);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 52, y + 35);
  await page.mouse.up();
  await expect(page.locator('[data-kind="Rectangle"]')).toHaveCSS("width", "52px");
  await page.keyboard.press("Control+z");
  await expect(page.locator('[data-kind="Rectangle"]')).toHaveCount(0);
  await expect(stage).toHaveCSS("cursor", "default");
  await expect(button(page, "Undo")).toBeDisabled();
});

test("temporary zoom handles layout-specific keys, Ctrl+Space, blur and text editing", async ({
  page,
}) => {
  await page.goto("/");
  const stage = page.getByTestId("canvas");
  const title = page.locator('[data-id="FORMA"]');
  const bounds = await box(title);
  const x = bounds.x + 70;
  const y = bounds.y + 44;
  await page.mouse.move(x, y);
  await page.keyboard.down("Control");
  await page.keyboard.down("Space");

  if (process.platform === "darwin") {
    // Ctrl+Space is reserved for macOS Input Source switching, so Draftroom leaves it uncaptured.
    await expect(stage).toHaveCSS("cursor", "default");
    await page.keyboard.up("Space");
    await page.keyboard.up("Control");
  } else {
    await expect(stage).toHaveCSS("cursor", "zoom-in");
    await page.mouse.dblclick(x, y);
    await expect(button(page, "Actual size")).toHaveText("400%");
    await expect(page.locator(".camera textarea")).toHaveCount(0);
    await expect(page.locator(".bounds")).toHaveCount(0);
    await page.keyboard.up("Control");
    await expect(stage).toHaveCSS("cursor", "grab");
    await page.keyboard.up("Space");
    await expect(stage).toHaveCSS("cursor", "default");
  }

  const key = (type: string, value: string, code: string, altKey = false) =>
    page.evaluate(
      (event) => {
        window.dispatchEvent(
          new KeyboardEvent(event.type, {
            key: event.value,
            code: event.code,
            altKey: event.altKey,
            cancelable: true,
          }),
        );
      },
      { type, value, code, altKey },
    );

  await key("keydown", "z", "KeyY");
  await expect(stage).toHaveCSS("cursor", "zoom-in");
  await key("keyup", "z", "KeyY");
  await expect(stage).toHaveCSS("cursor", "default");
  await key("keydown", "Ω", "KeyZ", true);
  await expect(stage).toHaveCSS("cursor", "zoom-out");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(stage).toHaveCSS("cursor", "default");
  await key("keyup", "z", "KeyZ");
  await button(page, "FORMA").click();
  const editor = page.getByLabel("Text content");
  await editor.focus();
  await editor.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
  await editor.press("z");
  await expect(editor).toHaveValue("FORMAz");
  await expect(stage).toHaveCSS("cursor", "default");
  await editor.blur();
  await page.keyboard.down("z");
  await expect(stage).toHaveCSS("cursor", "zoom-in");
  await editor.focus();
  await expect(stage).toHaveCSS("cursor", "default");
  await page.keyboard.up("z");
});

async function openSwatch(page: Page, width: number) {
  const swatch = {
    ...newLayer(LayerId.make("sample"), "Frame", { x: 0, y: 0, width, height: 100 }),
    name: "Apricot",
    fill: "#ffdfaf",
  };

  await page.getByLabel("Open file").setInputFiles({
    name: "swatch.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Palette", layers: [swatch] })),
  });
  // The last swatch has the same name, so wait for the new one.
  await expect(page.locator('[data-id="sample"]')).toHaveCSS("width", String(width) + "px");
  await button(page, "Apricot").click();
  await page.keyboard.press("Shift+2");
  await page.mouse.move(8, 8);
}

async function gridPixels(page: Page, scale: number) {
  const stage = page.getByTestId("canvas");
  const viewport = await box(stage);
  const swatch = await box(page.locator('[data-id="sample"]'));
  const image = await stage.screenshot();

  return page.evaluate(
    async ({ encoded, spacing, left, top }) => {
      const img = new Image();
      img.src = "data:image/png;base64," + encoded;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");

      if (ctx === null) throw new Error("Missing pixel buffer");
      ctx.drawImage(img, 0, 0);
      const pixel = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
      const x = Math.round(left + spacing * 10);
      const y = Math.round(top + spacing * 10);
      const row = ctx.getImageData(0, y + 2, img.width, 1).data;
      const outline = ctx.getImageData(Math.round(left) - 12, y + 2, 12, 1).data;
      const accent = [];

      for (let offset = 0; offset < outline.length; offset += 4) {
        const red = outline[offset] ?? 0;
        const blue = outline[offset + 2] ?? 0;

        if (blue - red > 50) accent.push(offset);
      }

      const lines = [];

      for (let column = x; column < Math.round(left + spacing * 120); column += 1)
        if (row[column * 4] !== 255) lines.push(column);

      return {
        lines,
        outlineWidth: accent.length,
        expected: Array.from({ length: 110 }, (_, i) => Math.round(left + spacing * (10 + i))),
        intersection: pixel(x, y),
        vertical: pixel(x, y + 2),
        horizontal: pixel(x + 2, y),
        fill: pixel(x + 2, y + 2),
      };
    },
    {
      encoded: image.toString("base64"),
      spacing: scale,
      left: swatch.x - viewport.x,
      top: swatch.y - viewport.y,
    },
  );
}

test("pixel grid starts at 600%, has single intersections and tracks fractional zoom and pan", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1426, height: 900 });
  await page.goto("/");
  const toggle = button(page, "Pixel grid");
  await openSwatch(page, 144);
  await expect(button(page, "Actual size")).toHaveText("596%");
  await expect(toggle).toHaveCount(0);
  expect((await gridPixels(page, 858 / 144)).lines).toHaveLength(0);
  await openSwatch(page, 143);
  await expect(button(page, "Actual size")).toHaveText("600%");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const exact = await gridPixels(page, 6);
  expect(exact.outlineWidth).toBeGreaterThan(0);
  expect(exact.outlineWidth).toBeLessThanOrEqual(2);
  expect(exact.fill).toEqual([255, 223, 175, 255]);
  expect(exact.vertical).not.toEqual(exact.fill);
  expect(exact.horizontal).toEqual(exact.vertical);
  expect(exact.intersection).toEqual(exact.vertical);
  expect(exact.lines).toEqual(exact.expected);
  await page.keyboard.press("Control+'");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect((await gridPixels(page, 6)).lines).toHaveLength(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");

  await page.setViewportSize({ width: 1418, height: 900 });
  await openSwatch(page, 136);
  await expect(button(page, "Actual size")).toHaveText("625%");
  await page.mouse.move(710, 436);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(683, 449);
  await page.mouse.up({ button: "middle" });
  const moved = await gridPixels(page, 6.25);
  expect(moved.lines).toEqual(moved.expected);
  await page.screenshot({ path: info.outputPath("grid-pan.png") });
  await page.mouse.click(674, 432);
  await expect(button(page, "Apricot")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Meta+'");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await button(page, "Undo").click();
  await expect(page.locator('[data-id="sample"]')).toHaveCSS("width", "143px");
});

test("an active drag finishes at its original scale and zoom works over resize handles", async ({
  page,
}) => {
  await page.goto("/");
  await button(page, "Rectangle").click();
  await page.mouse.move(360, 320);
  await page.mouse.down();
  await page.mouse.move(396, 368);
  await page.keyboard.down("z");
  await page.mouse.move(444, 412);
  await page.mouse.up();
  await page.keyboard.up("z");
  const rectangle = page.locator('[data-kind="Rectangle"]');
  await expect(rectangle).toHaveCSS("width", "84px");
  await expect(rectangle).toHaveCSS("height", "92px");
  await expect(button(page, "Actual size")).toHaveText("100%");
  const grip = page.locator('[data-resize][data-handle="se"]');
  const handle = await box(grip);
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.keyboard.down("Alt");
  await page.keyboard.down("z");
  await expect(grip).toHaveCSS("cursor", "zoom-out");
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.up("z");
  await page.keyboard.up("Alt");
  await expect(button(page, "Actual size")).toHaveText("50%");
  await expect(grip).toHaveCSS("cursor", "nwse-resize");
  await expect(rectangle).toHaveCSS("width", "84px");
  await expect(rectangle).toHaveCSS("height", "92px");
  await button(page, "Undo").click();
  await expect(rectangle).toHaveCount(0);
  await expect(button(page, "Undo")).toBeDisabled();
});

test.describe("high density canvas", () => {
  test.use({ deviceScaleFactor: 2 });

  test("the grid follows a resized stage and passes pointer edits through", async ({ page }) => {
    await page.goto("/");
    await openSwatch(page, 143);
    await page.setViewportSize({ width: 1164, height: 790 });
    const toggle = button(page, "Pixel grid");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    const stage = page.getByTestId("canvas");
    const viewport = await box(stage);
    const swatch = page.locator('[data-id="sample"]');
    const target = await box(swatch);
    const x = target.x + 120;
    const y = target.y + 180;
    expect(x).toBeLessThan(viewport.x + viewport.width);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y + 30, { steps: 5 });
    await page.mouse.up();
    await expect(swatch).toHaveCSS("left", "10px");
    await expect(swatch).toHaveCSS("top", "5px");
    await button(page, "Undo").click();
    await expect(swatch).toHaveCSS("left", "0px");
    await expect(swatch).toHaveCSS("top", "0px");
  });
});

const scrollZoom = (page: Page) => page.getByRole("checkbox", { name: "Scroll to zoom" });

const invertZoom = (page: Page) => page.getByRole("checkbox", { name: "Invert wheel zoom" });

test("wheel bursts apply every pan and pinch delta in order before repaint", async ({ page }) => {
  await page.goto("/");
  const stage = page.getByTestId("canvas");
  const poster = page.locator('[data-id="poster"]');
  const before = await box(poster);

  const accepted = await stage.evaluate((el) =>
    [10, 20, 30].map((deltaY) =>
      el.dispatchEvent(
        new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY, deltaX: 1.5 }),
      ),
    ),
  );

  expect(accepted).toEqual([false, false, false]);
  await expect.poll(async () => (await box(poster)).y - before.y).toBe(-90);
  const panned = await box(poster);
  expect(panned.x - before.x).toBeCloseTo(-6.75);
  const at = { clientX: Math.round(panned.x + 112), clientY: Math.round(panned.y + 220) };

  const pinches = await stage.evaluate(
    (el, point) =>
      [-50, -40, -10].map((deltaY) =>
        el.dispatchEvent(
          new WheelEvent("wheel", {
            ...point,
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            deltaY,
          }),
        ),
      ),
    at,
  );

  expect(pinches).toEqual([false, false, false]);
  await expect(button(page, "Actual size")).toHaveText("154%");
  const after = await box(poster);
  const zoom = after.width / before.width;
  expect((at.clientX - after.x) / zoom).toBeCloseTo(at.clientX - panned.x, 1);
  expect((at.clientY - after.y) / zoom).toBeCloseTo(at.clientY - panned.y, 1);
  await expect(button(page, "Undo")).toBeDisabled();
});

test("Shift-wheel pans horizontally without double converting a native horizontal event", async ({
  page,
}) => {
  await page.goto("/");
  const poster = page.locator('[data-id="poster"]');
  const before = await box(poster);
  await poster.hover();
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 63);
  await expect.poll(async () => (await box(poster)).x - before.x).toBe(-94.5);
  await page.mouse.wheel(-20, 0);
  await expect.poll(async () => (await box(poster)).x - before.x).toBe(-64.5);
  await page.keyboard.up("Shift");
  expect((await box(poster)).y).toBe(before.y);
  await expect(page.getByTestId("canvas")).toHaveCSS("overscroll-behavior", "contain");
  await expect(button(page, "Undo")).toBeDisabled();
});

test("scroll to zoom anchors at the pointer and inversion leaves pinch and Shift alone", async ({
  page,
}, info) => {
  await page.goto("/");
  const poster = page.locator('[data-id="poster"]');
  const before = await box(poster);
  const saved = () => page.evaluate(() => localStorage.getItem("draftroom.document.v1"));
  const original = await saved();
  await expect(scrollZoom(page)).not.toBeChecked();
  await expect(invertZoom(page)).toBeDisabled();
  await scrollZoom(page).check();
  const x = Math.round(before.x + 96);
  const y = Math.round(before.y + 196);
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -100);
  await expect(button(page, "Actual size")).toHaveText("154%");
  const after = await box(poster);
  const zoom = after.width / before.width;
  expect((x - after.x) / zoom).toBeCloseTo(x - before.x, 1);
  expect((y - after.y) / zoom).toBeCloseTo(y - before.y, 1);
  await invertZoom(page).check();
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -100);
  await expect(button(page, "Actual size")).toHaveText("100%");
  await page.reload();
  await expect(scrollZoom(page)).toBeChecked();
  await expect(invertZoom(page)).toBeChecked();
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -100);
  await expect(button(page, "Actual size")).toHaveText("65%");
  await page.screenshot({ path: info.outputPath("wheel-inverted.png") });
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect(button(page, "Actual size")).toHaveText("100%");
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 42);
  await page.keyboard.up("Shift");
  await expect.poll(async () => (await box(poster)).x - before.x).toBeCloseTo(-63, 1);
  await page.mouse.wheel(12, 25);
  await expect.poll(async () => (await box(poster)).y - before.y).toBeCloseTo(-37.5, 1);
  await expect(button(page, "Actual size")).toHaveText("100%");
  expect(await saved()).toBe(original);
  await expect(button(page, "Undo")).toBeDisabled();
});

test("wheel line and page units use canvas dimensions in CSS pixels", async ({ page }) => {
  await page.goto("/");
  const stage = page.getByTestId("canvas");
  const poster = page.locator('[data-id="poster"]');
  const before = await box(poster);
  const viewport = await box(stage);
  await stage.evaluate((el) => {
    el.style.lineHeight = "19px";
    el.dispatchEvent(
      new WheelEvent("wheel", {
        deltaX: 1,
        deltaY: -2,
        deltaMode: WheelEvent.DOM_DELTA_LINE,
        cancelable: true,
      }),
    );
  });
  await expect.poll(() => box(poster)).toMatchObject({ x: before.x - 28.5, y: before.y + 57 });
  await stage.evaluate((el) => {
    el.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: 1,
        deltaMode: WheelEvent.DOM_DELTA_PAGE,
        cancelable: true,
        shiftKey: true,
      }),
    );
    el.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: 1,
        deltaMode: WheelEvent.DOM_DELTA_PAGE,
        cancelable: true,
      }),
    );
  });
  await expect
    .poll(() => box(poster))
    .toMatchObject({ x: before.x - 28.5 - viewport.width, y: before.y + 57 - viewport.height });
});

test("a scrolling frame consumes ordinary wheel input while a pinch zooms the canvas", async ({
  page,
}, info) => {
  const card: Layer = {
    ...newLayer(LayerId.make("window"), "Frame", { x: 0, y: 0, width: 320, height: 206 }),
    radius: 20,
    fill: "#ece7fb",
    overflow: "scroll",
    name: "Window",
  };

  const title = {
    ...newLayer(LayerId.make("heading"), "Text", { x: 26, y: 16, width: 270, height: 48 }, card.id),
    text: "Weekly picks",
    fontSize: 30,
    fill: "#302b53",
    bold: true,
  };

  const tile = (fill: string, index: number): Layer => ({
    ...newLayer(
      LayerId.make("tile" + String(index)),
      "Rectangle",
      { x: 26, y: 68 + index * 76, width: 254, height: 64 },
      card.id,
    ),
    radius: 14,
    fill,
  });

  const entries = ["#24463f", "#fc9664", "#95cac2", "#ea5d57"].map(tile);

  await page.goto("/");
  await scrollZoom(page).check();
  await page.getByLabel("Open file").setInputFiles({
    name: "weekly.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ version: 1, name: "Weekly", layers: [card, title, ...entries] }),
    ),
  });
  const windowLayer = page.locator('[data-id="window"]');
  const content = windowLayer.locator(":scope > .contents");
  const before = await box(windowLayer);
  await page.mouse.move(before.x + 144, before.y + 92);
  await page.mouse.wheel(0, 78);
  await expect.poll(async () => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await box(windowLayer)).toEqual(before);
  await expect(button(page, "Actual size")).toHaveText("100%");
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect(button(page, "Actual size")).toHaveText("154%");
  await page.screenshot({ path: info.outputPath("wheel-nested.png") });
  await button(page, "Undo").click();
  await expect(button(page, "FORMA")).toBeVisible();
});

test("an active canvas drag ignores wheel zoom and pan without losing its undo boundary", async ({
  page,
}) => {
  await page.goto("/");
  const poster = page.locator('[data-id="poster"]');
  const title = page.locator('[data-id="FORMA"]');
  const before = await box(poster);
  const at = await box(title);
  await page.mouse.move(at.x + 20, at.y + 30);
  await page.mouse.down();
  await page.mouse.move(at.x + 35, at.y + 50);
  // The title now snaps to the bottom of the subtitle three pixels below the pointer.
  const subtitle = await box(page.locator('[data-id="DESIGN & SOUND"]'));
  const snapped = await box(title);
  expect(snapped).toMatchObject({ x: at.x + 15, y: subtitle.y + subtitle.height - at.height });
  await page.mouse.wheel(0, 100);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await page.mouse.up();
  await expect(button(page, "Actual size")).toHaveText("100%");
  expect(await box(poster)).toEqual(before);
  expect(await box(title)).toEqual(snapped);
  await button(page, "Undo").click();
  expect(await box(title)).toEqual(at);
  await expect(button(page, "Undo")).toBeDisabled();
});

test("invalid wheel preferences stay intact until edited and a failed save applies only in the tab", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("draftroom.wheel.v1", '{"zoom":true}'));
  await page.reload();
  await expect(scrollZoom(page)).not.toBeChecked();
  await expect(page.getByRole("alert")).toContainText("Could not read wheel settings");
  const stored = () => page.evaluate(() => localStorage.getItem("draftroom.wheel.v1"));
  expect(await stored()).toBe('{"zoom":true}');
  await scrollZoom(page).check();
  await expect(page.getByRole("alert")).toHaveCount(0);
  const valid = await stored();
  await page.evaluate(() => {
    const save = localStorage.setItem.bind(localStorage);
    Storage.prototype.setItem = function (key, value) {
      if (key === "draftroom.wheel.v1") throw new DOMException("Full", "QuotaExceededError");
      save(key, value);
    };
  });
  await invertZoom(page).check();
  await expect(page.getByRole("alert")).toContainText("this tab only");
  await page.locator('[data-id="poster"]').hover();
  await page.mouse.wheel(0, -100);
  await expect(button(page, "Actual size")).toHaveText("65%");
  expect(await stored()).toBe(valid);
  await page.reload();
  await expect(scrollZoom(page)).toBeChecked();
  await expect(invertZoom(page)).not.toBeChecked();
});
