import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import {
  ColorTokenId,
  LayerId,
  PageId,
  newLayer,
  readDesign,
  type DesignFile,
  type Layer,
} from "@draftroom/core";

const shared = "#6346ed";

const accentId = ColorTokenId.make("accent");

const card: Layer = {
  ...newLayer(LayerId.make("card"), "Frame", { x: 40, y: 50, width: 340, height: 220 }),
  name: "Card",
  fill: "#ffffff",
  border: { width: 2, style: "solid", color: shared },
};

const swatch: Layer = {
  ...newLayer(
    LayerId.make("swatch"),
    "Rectangle",
    { x: 20, y: 20, width: 90, height: 70 },
    card.id,
  ),
  name: "Swatch",
  fill: shared,
  fillToken: accentId,
};

const gradBox: Layer = {
  ...newLayer(LayerId.make("grad"), "Rectangle", { x: 130, y: 20, width: 90, height: 70 }, card.id),
  name: "Grad",
  fill: {
    kind: "linear",
    angle: 90,
    stops: [
      { position: 0, color: shared, opacity: 1 },
      { position: 100, color: "#f59e0b", opacity: 1 },
    ],
  },
  outline: { width: 3, style: "dashed", color: shared, offset: 4, enabled: true },
  shadows: [
    { inset: false, visible: true, x: 0, y: 4, blur: 10, spread: 0, color: shared, opacity: 0.4 },
  ],
};

const headline: Layer = {
  ...newLayer(LayerId.make("headline"), "Text", { x: 20, y: 120, width: 260, height: 40 }, card.id),
  name: "Headline",
  text: "Shared Accent",
  fontSize: 24,
  fill: "#111827",
  runs: [{ start: 7, end: 13, color: shared }],
};

const outsideTokenized: Layer = {
  ...newLayer(LayerId.make("outside"), "Rectangle", { x: 430, y: 60, width: 90, height: 70 }),
  name: "Outside",
  fill: shared,
  fillToken: accentId,
};

const fixture: DesignFile = {
  version: 2,
  name: "Selection Colors Fixture",
  activePageId: PageId.make("page-1"),
  colorTokens: [{ id: accentId, name: "Accent", value: shared }],
  pages: [
    {
      id: PageId.make("page-1"),
      name: "Canvas",
      layers: [card, swatch, gradBox, headline, outsideTokenized],
    },
  ],
};

async function openDesign(page: Page) {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "selection-colors.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await expect(page.getByRole("button", { name: "Card", exact: true })).toBeVisible();
}

async function savedDesign(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  return Effect.runPromise(readDesign(raw));
}

test("lists distinct colors with layer counts and updates every use in one undo step while keeping unselected tokens intact", async ({
  page,
}, info) => {
  await openDesign(page);

  // Selecting Card (frame with children) shows Selection colors with distinct layer counts.
  await page.getByRole("button", { name: "Card", exact: true }).click();
  const sharedRow = page.locator('[data-selection-color="#6346ed"]');
  await expect(sharedRow).toBeVisible();
  await expect(sharedRow.locator(".selection-color-count")).toHaveText("4");
  await expect(sharedRow.locator(".selection-color-token")).toHaveText("Accent");

  await sharedRow.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("selection-colors-before.png") });

  // Edit the shared color -> updates border, token-bound fill, gradient stop, outline, shadow, and rich text run in ONE undo step.
  const input = page.getByLabel("Selection color #6346ED", { exact: true });
  await input.fill("#059669");
  await input.press("Enter");

  const updatedRow = page.locator('[data-selection-color="#059669"]');
  await expect(updatedRow).toBeVisible();
  await expect(updatedRow.locator(".selection-color-count")).toHaveText("4");

  await expect(page.locator('[data-id="card"]')).toHaveCSS("border-color", "rgb(5, 150, 105)");
  await expect(page.locator('[data-id="swatch"]')).toHaveCSS(
    "background-color",
    "rgb(5, 150, 105)",
  );
  await expect(page.locator('[data-id="grad"]')).toHaveCSS("outline-color", "rgb(5, 150, 105)");
  await expect(page.locator('[data-id="outside"]')).toHaveCSS(
    "background-color",
    "rgb(99, 70, 237)",
  );

  const afterEdit = await savedDesign(page);
  const layers = afterEdit.pages[0].layers;
  expect(layers.find((l) => l.id === swatch.id)?.fillToken).toBeUndefined();
  expect(layers.find((l) => l.id === outsideTokenized.id)?.fillToken).toBe(accentId);
  expect(layers.find((l) => l.id === headline.id)?.runs?.[0]?.color).toBe("#059669");
  expect(layers.find((l) => l.id === gradBox.id)?.shadows?.[0]?.color).toBe("#059669");

  await page.screenshot({ path: info.outputPath("selection-colors-after.png") });

  // One undo step restores all 4 layers AND the Accent token binding.
  await page.keyboard.press("Control+z");
  const afterUndo = await savedDesign(page);
  const restored = afterUndo.pages[0].layers;
  expect(restored.find((l) => l.id === card.id)?.border?.color).toBe(shared);
  expect(restored.find((l) => l.id === swatch.id)?.fill).toBe(shared);
  expect(restored.find((l) => l.id === swatch.id)?.fillToken).toBe(accentId);
  expect(restored.find((l) => l.id === headline.id)?.runs?.[0]?.color).toBe(shared);

  // Multi-selection also displays Selection colors with exact layer count.
  await page.getByRole("button", { name: "Swatch", exact: true }).click();
  await page
    .getByRole("button", { name: "Grad", exact: true })
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(page.locator('[data-selection-color="#6346ed"] .selection-color-count')).toHaveText(
    "2",
  );
});

test("orders contents before frame, hides for single leaf, selects layers on count click, and edits opacity in one undo", async ({
  page,
}, info) => {
  const frame: Layer = {
    ...newLayer(LayerId.make("outer"), "Frame", { x: 40, y: 40, width: 320, height: 220 }),
    name: "Outer",
    fill: "#eeeeee",
  };

  const redA: Layer = {
    ...newLayer(
      LayerId.make("red-a"),
      "Rectangle",
      { x: 16, y: 16, width: 80, height: 60 },
      frame.id,
    ),
    name: "Red A",
    fill: "#ff0000",
    border: { width: 2, color: "#0000ff" },
  };

  const redB: Layer = {
    ...newLayer(
      LayerId.make("red-b"),
      "Rectangle",
      { x: 112, y: 16, width: 80, height: 60 },
      frame.id,
    ),
    name: "Red B",
    fill: "#ff0000",
  };

  const greenLabel: Layer = {
    ...newLayer(
      LayerId.make("green-t"),
      "Text",
      { x: 16, y: 100, width: 160, height: 32 },
      frame.id,
    ),
    name: "Green Text",
    text: "Meadow",
    fill: "#008800",
  };

  const measuredFixture: DesignFile = {
    version: 2,
    name: "Measured Selection Colors",
    activePageId: PageId.make("page-1"),
    pages: [{ id: PageId.make("page-1"), name: "Canvas", layers: [frame, redA, redB, greenLabel] }],
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "measured.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(measuredFixture)),
  });

  // Single leaf layer with two colors does NOT show Selection colors.
  await page.getByRole("button", { name: "Red A", exact: true }).click();
  await expect(page.locator(".selection-colors")).toHaveCount(0);

  // Frame with children shows exact measured order: FF0000 2, 0000FF 1, 008800 1, EEEEEE 1.
  await page.getByRole("button", { name: "Outer", exact: true }).click();
  const rows = page.locator(".selection-color-row");
  await expect(rows).toHaveCount(4);
  expect(
    await rows.evaluateAll((els) =>
      els.map((el) => [
        el.getAttribute("data-selection-color"),
        el.querySelector(".selection-color-count")?.textContent.trim(),
      ]),
    ),
  ).toEqual([
    ["#ff0000", "2"],
    ["#0000ff", "1"],
    ["#008800", "1"],
    ["#eeeeee", "1"],
  ]);

  await page.locator(".selection-colors").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("selection-colors-measured.png") });

  // Edit opacity on #FF0000 -> updates both red children in one undo step.
  const opacityInput = page.getByLabel("Selection color opacity #FF0000", { exact: true });
  await expect(opacityInput).toHaveValue("100");
  await opacityInput.fill("50");
  await opacityInput.press("Enter");
  await expect(page.locator('[data-id="red-a"]')).toHaveCSS(
    "background-color",
    "rgba(255, 0, 0, 0.5)",
  );
  await expect(page.locator('[data-id="red-b"]')).toHaveCSS(
    "background-color",
    "rgba(255, 0, 0, 0.5)",
  );

  await page.keyboard.press("Control+z");
  await expect(page.locator('[data-id="red-a"]')).toHaveCSS("background-color", "rgb(255, 0, 0)");
  await expect(page.locator('[data-id="red-b"]')).toHaveCSS("background-color", "rgb(255, 0, 0)");

  // Clicking the count button on #FF0000 selects the two red layers.
  await page.getByRole("button", { name: "Select 2 layers using #FF0000", exact: true }).click();
  await expect(page.getByRole("button", { name: "Red A", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("button", { name: "Red B", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("button", { name: "Outer", exact: true })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("selection color opacity fades a colored word with the text around it, in one undo step", async ({
  page,
}, info) => {
  const red = "#ff0000";
  const words = { x: 40, y: 40, width: 300, height: 40 };

  const same: Layer = {
    ...newLayer(LayerId.make("same"), "Text", words),
    name: "Same",
    text: "Red word",
    fontSize: 24,
    fill: red,
    runs: [{ start: 4, end: 8, color: red, italic: true }],
  };

  const mixed: Layer = {
    ...newLayer(LayerId.make("mixed"), "Text", { ...words, y: 120 }),
    name: "Mixed",
    text: "Dark word",
    fontSize: 24,
    fill: "#111827",
    runs: [{ start: 5, end: 9, color: red }],
  };

  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "words.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Words", layers: [same, mixed] })),
  });
  await page.getByRole("button", { name: "Same", exact: true }).click();
  await page
    .getByRole("button", { name: "Mixed", exact: true })
    .click({ modifiers: ["ControlOrMeta"] });

  const opacity = page.getByLabel("Selection color opacity #FF0000", { exact: true });

  const word = (id: string, text: string) =>
    page.locator('[data-id="' + id + '"] .copy span', { hasText: new RegExp("^" + text + "$") });

  await expect(opacity).toHaveValue("100");
  await opacity.fill("40");
  await opacity.press("Enter");

  await expect(opacity).toHaveValue("40");
  await expect(word("same", "word")).toHaveCSS("color", "rgba(255, 0, 0, 0.4)");
  await expect(word("mixed", "word")).toHaveCSS("color", "rgba(255, 0, 0, 0.4)");
  await expect(word("mixed", "Dark ")).toHaveCSS("color", "rgb(17, 24, 39)");
  await page.screenshot({ path: info.outputPath("faded-words.png") });

  const faded = (await savedDesign(page)).pages[0].layers;
  expect(faded.find((layer) => layer.id === same.id)?.fillOpacity).toBe(0.4);

  // Exported HTML brings the faded word back.
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Mixed", exact: true }).click();
  await page.getByRole("button", { name: "Export HTML", exact: true }).click();
  const html = info.outputPath("mixed.html");
  await (await pending).saveAs(html);

  await page.keyboard.press("Control+z");
  await expect(word("same", "word")).toHaveCSS("color", "rgb(255, 0, 0)");
  await expect(word("mixed", "word")).toHaveCSS("color", "rgb(255, 0, 0)");
  expect((await savedDesign(page)).pages[0].layers).toEqual([same, mixed]);

  await page.getByRole("button", { name: "New document", exact: true }).click();
  await page.getByLabel("Open file").setInputFiles(html);
  await expect(page.locator('[data-name="Mixed"] .copy span').last()).toHaveCSS(
    "color",
    "rgba(255, 0, 0, 0.4)",
  );
});
