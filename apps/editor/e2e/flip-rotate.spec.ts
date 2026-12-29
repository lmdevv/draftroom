import { text } from "node:stream/consumers";
import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { LayerId, newLayer, readDesign, type Layer, type Sheet } from "@draftroom/core";

const redPixelPng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP4z8DwHwgZGBgY/gMAD4ID/aY6xQkAAAAASUVORK5CYII=";

const card: Layer = {
  ...newLayer(LayerId.make("card"), "Frame", { x: 60, y: 60, width: 220, height: 150 }),
  name: "Card",
  fill: "#ffffff",
};

const dot: Layer = {
  ...newLayer(LayerId.make("dot"), "Ellipse", { x: 16, y: 16, width: 36, height: 36 }, card.id),
  name: "Dot",
  fill: "#ef4444",
};

const title: Layer = {
  ...newLayer(LayerId.make("title"), "Text", { x: 64, y: 20, width: 130, height: 36 }, card.id),
  name: "Title",
  text: "Draft",
  fontSize: 24,
};

const photo: Layer = {
  ...newLayer(LayerId.make("photo"), "Rectangle", { x: 16, y: 68, width: 80, height: 60 }, card.id),
  name: "Photo",
  fill: { kind: "image", src: redPixelPng, width: 2, height: 2, fit: "cover" },
};

const arrow: Layer = {
  ...newLayer(LayerId.make("arrow"), "Path", { x: 116, y: 68, width: 70, height: 60 }, card.id),
  name: "Arrow",
  path: {
    width: 70,
    height: 60,
    closed: false,
    nodes: [
      { x: 0, y: 30 },
      { x: 60, y: 30 },
      { x: 40, y: 10 },
    ],
  },
};

const leftBox: Layer = {
  ...newLayer(LayerId.make("left-box"), "Rectangle", { x: 340, y: 70, width: 70, height: 50 }),
  name: "Left Box",
  fill: "#6346ed",
};

const rightBox: Layer = {
  ...newLayer(LayerId.make("right-box"), "Rectangle", { x: 470, y: 150, width: 70, height: 50 }),
  name: "Right Box",
  fill: "#10b981",
};

const fixture: Sheet = {
  version: 1,
  name: "Flip Rotate Fixture",
  layers: [card, dot, title, photo, arrow, leftBox, rightBox],
};

async function openSheet(page: Page, sheet: Sheet = fixture) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "flip-rotate.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await expect(page.getByRole("button", { name: "Card", exact: true })).toBeVisible();
}

async function savedLayers(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return (await Effect.runPromise(readDesign(raw))).pages[0].layers;
}

test("flips and rotates single and multiple selections with intact handles, resizing, export, paste, and reload", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openSheet(page);

  // Select Card frame (contains child ellipse, text, image, and vector path).
  await page.getByRole("button", { name: "Card", exact: true }).click();
  const flipH = page.getByRole("button", { name: "Flip horizontal", exact: true });
  const flipV = page.getByRole("button", { name: "Flip vertical", exact: true });
  const rotate90 = page.getByRole("button", { name: "Rotate 90°", exact: true });

  await expect(flipH).toBeVisible();
  await expect(flipV).toBeVisible();
  await expect(rotate90).toBeVisible();

  const cardEl = page.locator('[data-id="card"]');
  const dotEl = page.locator('[data-id="dot"]');
  const beforeCardBox = await cardEl.boundingBox();
  const beforeDotBox = await dotEl.boundingBox();

  if (!beforeCardBox || !beforeDotBox) throw new Error("Missing boxes");

  await page.screenshot({ path: info.outputPath("flip-before.png") });

  // Flip horizontal mirrors content (dot moves from left side of card to right side).
  await flipH.click();
  await expect(flipH).toHaveAttribute("aria-pressed", "true");
  const afterDotBox = await dotEl.boundingBox();

  if (!afterDotBox) throw new Error("Missing dot box");
  expect(afterDotBox.x).toBeGreaterThan(beforeCardBox.x + beforeCardBox.width / 2);

  // Selection handles remain un-mirrored: the northeast ring stays above the card, and the east edge on its visual right.
  const rotateGrip = page.locator('[data-corner="ne"]');
  const eastGrip = page.locator('[data-handle="e"]');
  const rotateBox = await rotateGrip.boundingBox();
  const eastBox = await eastGrip.boundingBox();

  if (!rotateBox || !eastBox) throw new Error("Missing handles");
  expect(rotateBox.y).toBeLessThan(beforeCardBox.y);
  expect(eastBox.x + eastBox.width / 2).toBeCloseTo(beforeCardBox.x + beforeCardBox.width, 0);

  await page.screenshot({ path: info.outputPath("flip-horizontal.png") });

  // Drag east handle rightward by 40px: width grows by 40px while visual left edge stays anchored.
  await page.mouse.move(eastBox.x + eastBox.width / 2, eastBox.y + eastBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(eastBox.x + eastBox.width / 2 + 40, eastBox.y + eastBox.height / 2, {
    steps: 4,
  });
  await page.mouse.up();
  const resizedBox = await cardEl.boundingBox();

  if (!resizedBox) throw new Error("Missing resized box");
  expect(resizedBox.x).toBeCloseTo(beforeCardBox.x, 0);
  expect(resizedBox.width).toBeCloseTo(beforeCardBox.width + 40, 0);

  // Undo resize, then reselect Card and verify flip survives copy/paste and reload.
  await page.keyboard.press("Control+z");
  await page.getByRole("button", { name: "Card", exact: true }).click();
  await expect(flipH).toHaveAttribute("aria-pressed", "true");

  // Copy & paste the flipped card -> pasted clone preserves flipX.
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  const afterPaste = await savedLayers(page);
  const flippedCards = afterPaste.filter((item) => item.name === "Card" && item.flipX === true);
  expect(flippedCards.length).toBe(2);

  // Undo paste so we stay clean for HTML export & multi-select tests.
  await page.keyboard.press("Control+z");

  // Copy as React CSS preserves scale(-1, 1) transform.
  await page.getByRole("button", { name: "Card", exact: true }).click();
  await page.keyboard.press("Alt+r");
  const reactCode = await page.evaluate(() => navigator.clipboard.readText());
  expect(reactCode).toContain("scale(-1, 1)");

  // Export HTML download preserves scale(-1, 1) and round-trips through HTML paste!
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export HTML", exact: true }).click(),
  ]);

  const html = await text(await download.createReadStream());
  expect(html).toContain("scale(-1, 1)");

  // Paste HTML containing scaleX(-1) & scaleY(-1) -> imports with flipX / flipY.
  await page.keyboard.press("Escape");
  await page.evaluate(() =>
    navigator.clipboard.writeText(
      `<div layer-name="Mirrored Box" style="width:80px;height:40px;background:#3b82f6;transform:rotate(0deg) scale(-1, -1)"></div>`,
    ),
  );
  await page.keyboard.press("Control+v");
  await expect(page.getByRole("button", { name: "Mirrored Box", exact: true })).toBeVisible();
  const afterHtmlPaste = await savedLayers(page);
  const imported = afterHtmlPaste.find((item) => item.name === "Mirrored Box");
  expect(imported?.flipX).toBe(true);
  expect(imported?.flipY).toBe(true);
  await page.keyboard.press("Control+z");

  // Reload preserves flipX on Card.
  await page.reload();
  await page.getByRole("button", { name: "Card", exact: true }).click();
  await expect(page.getByRole("button", { name: "Flip horizontal", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Multi-selection: select Left Box and Right Box, rotate 90° and flip horizontally in one undo step each.
  await page.getByRole("button", { name: "Left Box", exact: true }).click();
  await page
    .getByRole("button", { name: "Right Box", exact: true })
    .click({ modifiers: ["ControlOrMeta"] });

  await expect(rotate90).toBeVisible();
  await expect(flipH).toBeVisible();
  await expect(flipV).toBeVisible();

  await rotate90.click();
  const afterMultiRotate = await savedLayers(page);
  const lTurned = afterMultiRotate.find((item) => item.id === leftBox.id);
  const rTurned = afterMultiRotate.find((item) => item.id === rightBox.id);
  // Each box turns counterclockwise around its own center, so neither moves.
  expect(lTurned).toMatchObject({ x: 340, rotation: 270 });
  expect(rTurned).toMatchObject({ x: 470, rotation: 270 });
  await page.screenshot({ path: info.outputPath("multi-rotate-90.png") });

  // One undo step restores both boxes completely.
  await page.keyboard.press("Control+z");
  const afterUndoRotate = await savedLayers(page);
  expect(afterUndoRotate.find((item) => item.id === leftBox.id)?.x).toBe(340);
  expect(afterUndoRotate.find((item) => item.id === rightBox.id)?.x).toBe(470);
  expect(afterUndoRotate.find((item) => item.id === leftBox.id)?.rotation).toBe(0);

  // Flip multi-selection horizontally about shared center in one undo step.
  await page.getByRole("button", { name: "Left Box", exact: true }).click();
  await page
    .getByRole("button", { name: "Right Box", exact: true })
    .click({ modifiers: ["ControlOrMeta"] });
  await flipH.click();
  const afterMultiFlip = await savedLayers(page);
  expect(afterMultiFlip.find((item) => item.id === leftBox.id)?.x).toBe(470);
  expect(afterMultiFlip.find((item) => item.id === rightBox.id)?.x).toBe(340);
  expect(afterMultiFlip.find((item) => item.id === leftBox.id)?.flipX).toBe(true);
  expect(afterMultiFlip.find((item) => item.id === rightBox.id)?.flipX).toBe(true);

  await page.keyboard.press("Control+z");
  const afterUndoFlip = await savedLayers(page);
  expect(afterUndoFlip.find((item) => item.id === leftBox.id)?.x).toBe(340);
  expect(afterUndoFlip.find((item) => item.id === leftBox.id)?.flipX).toBeUndefined();
});

test("imports a layer turned about its corner where the source page shows it", async ({ page }) => {
  const html =
    '<section layer-name="Card" style="position:relative;width:400px;height:300px;background:#e2e8f0">' +
    '<div layer-name="Ribbon" style="position:absolute;left:220px;top:40px;width:120px;height:30px;background:#dc2626;transform:rotate(90deg);transform-origin:left top"></div></section>';

  // Measure the source as a browser draws it.
  await page.setContent(html);

  const source = await page.evaluate(() => {
    const frame = document.querySelector("section")?.getBoundingClientRect();
    const ribbon = document.querySelector("section > div")?.getBoundingClientRect();

    if (frame === undefined || ribbon === undefined) throw new Error("Missing source boxes");

    return { x: ribbon.x - frame.x, y: ribbon.y - frame.y };
  });

  await page.goto("/");
  await page.getByRole("button", { name: "New document", exact: true }).click();
  await page.getByLabel("Open file", { exact: true }).setInputFiles({
    name: "ribbon.html",
    mimeType: "text/html",
    buffer: Buffer.from(html),
  });

  const ribbon = page.locator('[data-name="Ribbon"]');
  await expect(ribbon).toBeVisible();

  // The canvas may be zoomed, so compare in the card's own units.
  const imported = await ribbon.evaluate((node) => {
    const frame = document.querySelector('[data-name="Card"]')?.getBoundingClientRect();
    const box = node.getBoundingClientRect();

    if (frame === undefined) throw new Error("Missing imported card");
    const scale = frame.width / 400;

    return { x: (box.x - frame.x) / scale, y: (box.y - frame.y) / scale };
  });

  expect(imported.x).toBeCloseTo(source.x, 0);
  expect(imported.y).toBeCloseTo(source.y, 0);
});
