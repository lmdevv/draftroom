import { expect, test, type Page } from "@playwright/test";
import {
  activePage,
  LayerId,
  newLayer,
  readDesign,
  typographyOf,
  type Layer,
  type Sheet,
} from "@draftroom/core";
import { Effect } from "effect";
import { picker, valueField } from "./color-picker-page.ts";
import { inTurn } from "./in-turn.ts";
import { openFiles, pick, savedText } from "./menu.ts";

test.use({ viewport: { width: 1484, height: 1066 } });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const editor = (page: Page) => page.getByLabel("Edit on canvas");

const card: Layer = {
  ...newLayer(LayerId.make("card"), "Rectangle", { x: 80, y: 300, width: 160, height: 120 }),
  name: "Card",
  fill: "#2563eb",
};

const note: Layer = {
  ...newLayer(LayerId.make("note"), "Text", { x: 80, y: 80, width: 380, height: 64 }),
  name: "Note",
  text: "Harbor light",
  fontSize: 32,
};

async function openLayers(page: Page, layers: readonly Layer[]) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "text.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Text", layers } satisfies Sheet)),
  });
  await expect(page.locator(".camera > [data-id]").first()).toBeVisible();
}

async function savedLayers(page: Page) {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Missing saved document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

async function textOf(page: Page, id: string) {
  return (await savedLayers(page)).find((layer) => layer.id === id)?.text;
}

async function openNote(page: Page) {
  await button(page, "Note").click();
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("End");
}

test("typing saves after a pause, and in any case every ten seconds", async ({ page }) => {
  await openLayers(page, [card, note]);
  await openNote(page);
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);

  await page.keyboard.type("!");
  await page.clock.runFor(1500);
  await page.keyboard.type("!");
  await page.clock.runFor(1500);
  expect(await textOf(page, "note")).toBe("Harbor light");
  await page.clock.runFor(600);
  expect(await textOf(page, "note")).toBe("Harbor light!!");

  await inTurn(Array.from("aaaaaaaaa"), async (key) => {
    await page.keyboard.type(key);
    await page.clock.runFor(1000);
  });
  expect(await textOf(page, "note")).toBe("Harbor light!!");
  await page.keyboard.type("b");
  await page.clock.runFor(1100);
  expect(await textOf(page, "note")).toBe("Harbor light!!" + "a".repeat(9) + "b");
  await expect(editor(page)).toBeFocused();
});

test("leaving the page saves at once", async ({ page }) => {
  await openLayers(page, [card, note]);
  await openNote(page);
  await page.keyboard.type("house");
  await page.reload();
  await expect(page.locator('[data-id="note"] .copy')).toHaveText("Harbor lighthouse");
});

test("an emptied text is never saved as an invisible layer", async ({ page }) => {
  await openLayers(page, [card, note]);

  await page.keyboard.press("t");
  await page.mouse.click(900, 300);
  await page.keyboard.type("ab");
  await expect.poll(async () => (await savedLayers(page)).length).toBe(3);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(2300);
  expect((await savedLayers(page)).map(({ text }) => text)).not.toContain("");
  await page.reload();
  await expect(page.locator('.camera [data-kind="Text"]')).toHaveCount(1);

  await openNote(page);
  await editor(page).fill("");
  await page.waitForTimeout(2300);
  expect(await textOf(page, "note")).toBe("Harbor light");
  await page.reload();
  await expect(page.locator('[data-id="card"]')).toBeVisible();
  await expect(page.locator('.camera [data-kind="Text"]')).toHaveCount(0);
});

test("typing that is taken back leaves undo and redo as they were", async ({ page }) => {
  await openLayers(page, [card, { ...note, name: "Text" }]);
  const moved = async () => (await savedLayers(page)).find((layer) => layer.id === "card")?.x;

  await button(page, "Card").click();
  await page.keyboard.press("ArrowRight");
  await expect.poll(moved).toBe(81);
  await page.keyboard.press("Control+z");
  await expect.poll(moved).toBe(80);

  await page.locator('[data-id="note"]').click();
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type("x");
  await expect.poll(async () => await textOf(page, "note")).toBe("Harbor lightx");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveCount(0);
  expect((await savedLayers(page)).find((layer) => layer.id === "note")).toMatchObject({
    name: "Text",
    text: "Harbor light",
  });

  await page.keyboard.press("Control+Shift+z");
  await expect.poll(moved).toBe(81);
  await page.keyboard.press("Control+z");
  await expect.poll(moved).toBe(80);
});

test("a rename in another tab stays when typing is taken back and a step is redone", async ({
  page,
}) => {
  await openLayers(page, [card, note]);
  const name = page.getByLabel("Document name");
  const first = await name.inputValue();

  await button(page, "Card").click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+z");
  await openNote(page);
  await page.keyboard.type("x");
  await expect.poll(async () => await textOf(page, "note")).toBe("Harbor lightx");

  const other = await page.context().newPage();
  await other.goto("/");
  await openFiles(other);
  await other
    .getByRole("button", { name: "Open " + first, exact: true })
    .click({ button: "right" });
  await pick(other, "Rename");
  await other.getByLabel("File name", { exact: true }).fill("Renamed elsewhere");
  await other.getByLabel("File name", { exact: true }).press("Enter");
  await expect(name).toHaveValue("Renamed elsewhere");

  await page.bringToFront();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Shift+z");
  await expect
    .poll(async () => (await savedLayers(page)).find((layer) => layer.id === "card")?.x)
    .toBe(81);
  await expect(name).toHaveValue("Renamed elsewhere");
});

test("closing a text right after typing past the edge leaves the canvas in place", async ({
  page,
}) => {
  await openLayers(page, [
    card,
    {
      ...note,
      widthSizing: { mode: "hug", min: null, max: null },
      heightSizing: { mode: "hug", min: null, max: null },
      typography: { ...typographyOf(note), align: "left" },
    },
  ]);
  const place = async () => (await page.locator('[data-id="card"]').boundingBox())?.x;
  const before = await place();
  await openNote(page);

  // The browser reveals the caret at once, and tells the page later. Here the editor closes first.
  await page.evaluate(() => {
    window.addEventListener("scroll", (event) => event.stopImmediatePropagation(), true);
  });
  await page.keyboard.type(" over the quiet water and far beyond the edge of the canvas");
  await expect.poll(place).not.toBe(before);
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveCount(0);
  expect(await place()).toBe(before);
});

test("the text of a centered layer grows around its middle over several saves", async ({
  page,
}) => {
  await openLayers(page, [
    {
      ...note,
      typography: { ...typographyOf(note), align: "center" },
      widthSizing: { mode: "hug", min: null, max: null },
    },
  ]);
  const layer = page.locator('[data-id="note"]');

  const middle = async () => {
    const box = await layer.boundingBox();

    if (box === null) throw new Error("Missing text");

    return box.x + box.width / 2;
  };

  const before = await middle();
  await openNote(page);

  await inTurn([" one", " two"], async (part) => {
    await page.keyboard.type(part);
    expect(await middle()).toBeCloseTo(before, 0);
    await expect.poll(async () => await textOf(page, "note")).toContain(part);
    expect(await middle()).toBeCloseTo(before, 0);
  });

  await page.keyboard.press("Escape");
  expect(await middle()).toBeCloseTo(before, 0);
  await page.keyboard.press("Control+z");
  await expect(layer.locator(".copy")).toHaveText("Harbor light");
  expect(await middle()).toBeCloseTo(before, 0);
});

test("outlines come back while the Selection colors picker stays open", async ({ page }, info) => {
  const frame = LayerId.make("frame");
  await openLayers(page, [
    { ...newLayer(frame, "Frame", { x: 80, y: 80, width: 300, height: 200 }), name: "Frame A" },
    {
      ...newLayer(
        LayerId.make("chip"),
        "Rectangle",
        { x: 20, y: 20, width: 90, height: 60 },
        frame,
      ),
      name: "Chip",
      fill: "#3b82f6",
    },
  ]);
  const outlines = page.locator(".selection-overlay .bounds");
  await button(page, "Frame A").click();
  await expect(outlines).not.toHaveCount(0);
  await button(page, "Selection color swatch #3B82F6").click();
  const hex = valueField(page);
  await expect(hex).toBeVisible();
  await expect(outlines).not.toHaveCount(0);
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);

  await inTurn(["#ef4444", "#22c55e"], async (color) => {
    await hex.fill(color);
    await hex.press("Enter");
    await expect(outlines).toHaveCount(0);
    await expect(picker(page)).toBeVisible();
    await page.clock.runFor(700);
    await expect(outlines).not.toHaveCount(0);
  });
  await page.screenshot({ path: info.outputPath("outlines-with-open-picker.png") });
});
