import { Effect } from "effect";
import { activePage, LayerId, newLayer, readDesign, type Sheet } from "@draftroom/core";
import { expect, test, type Locator } from "@playwright/test";
import { button } from "./mcp-client.ts";
import { zoomBy } from "./zoom.ts";

const card = {
  ...newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 200, height: 120 }),
  name: "Card",
};

const sheet: Sheet = {
  version: 1,
  name: "Cards",
  layers: [
    card,
    {
      ...newLayer(LayerId.make("label"), "Text", { x: 5, y: 5, width: 160, height: 40 }, card.id),
      name: "Caption",
      text: "Shore",
      widthSizing: { mode: "fill", min: null, max: null },
      heightSizing: { mode: "hug", min: null, max: null },
    },
    {
      ...newLayer(LayerId.make("dot"), "Ellipse", { x: 250, y: 0, width: 2, height: 2 }),
      name: "Dot",
    },
  ],
};

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();

  if (!bounds) throw new Error("Expected a visible selection");

  return bounds;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "cards.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(sheet)),
  });
  await button(page, "Card").click();
});

test("selection dimensions follow live resize, rotation and shared bounds", async ({
  page,
}, info) => {
  const label = page.getByTestId("selection-size");
  await expect(label).toHaveText("200 × 120");
  await expect(label).toHaveCSS("pointer-events", "none");
  const rect = await box(page.locator('[data-id="card"]'));
  const initial = await box(label);
  expect(initial.x + initial.width / 2).toBeCloseTo(rect.x + rect.width / 2);
  expect(initial.y - rect.y - rect.height).toBeCloseTo(8);
  const grip = await box(page.locator('[data-handle="se"]'));
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + 20, grip.y + grip.height / 2 + 30);
  await expect(label).toHaveText("220 × 150");
  await page.mouse.up();
  await button(page, "Dot").click({ modifiers: ["ControlOrMeta"] });
  await expect(label).toHaveText("252 × 150");
  await button(page, "Card").click();
  const rotation = page.getByLabel("rotation", { exact: true });
  await rotation.fill("30");
  await rotation.press("Enter");
  await expect(label).toHaveText("220 × 150");
  expect(
    await label.evaluate((node) => new DOMMatrixReadOnly(getComputedStyle(node).transform).b),
  ).toBeCloseTo(0.5);
  const rotated = await box(label);
  expect(rotated.x + rotated.width / 2).toBeCloseTo(rect.x + 110 - 0.5 * (75 + 18), 1);
  await page.screenshot({ path: info.outputPath("rotated.png") });
});

test("the size label stays readable at both zoom limits", async ({ page }, info) => {
  await button(page, "Dot").click();
  const label = page.getByTestId("selection-size");
  await expect(label).toHaveText("2 × 2");
  const initial = await box(label);
  await zoomBy(page, 0.01);
  await expect(button(page, "Actual size")).toHaveText("2%");
  expect((await box(label)).height).toBeCloseTo(20);
  expect((await box(label)).width).toBeCloseTo(initial.width);
  await page.screenshot({ path: info.outputPath("minimum.png") });
  await button(page, "Zoom to selection").click();
  await expect(button(page, "Actual size")).toHaveText("25600%");
  expect((await box(label)).height).toBeCloseTo(20);
  expect((await box(label)).width).toBeCloseTo(initial.width);
  await expect(label).toBeInViewport();
  await page.screenshot({ path: info.outputPath("maximum.png") });
});

test("responsive sizes use measured Fit and Fill dimensions and hide during typing", async ({
  page,
}) => {
  await button(page, "Caption").click();
  const label = page.getByTestId("selection-size");
  const text = await box(page.locator('[data-id="label"]'));
  await expect(label).toHaveText("Fill 200 × Fit " + String(Math.round(text.height)));
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Edit on canvas")).toBeVisible();
  await expect(label).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(label).toBeVisible();
});

test("fit-content width and height display rounded whole pixels while stored dimensions stay exact", async ({
  page,
}, info) => {
  const exactWidth = 143.37;
  const exactHeight = 31.64;

  const fitted: Sheet = {
    version: 1,
    name: "Fitted Copy",
    layers: [
      {
        ...newLayer(LayerId.make("fitted"), "Text", {
          x: 40,
          y: 40,
          width: exactWidth,
          height: exactHeight,
        }),
        name: "Headline",
        text: "Harbor wind",
        fontSize: 23,
        widthSizing: { mode: "hug", min: null, max: null },
        heightSizing: { mode: "hug", min: null, max: null },
      },
    ],
  };

  await page.setViewportSize({ width: 1484, height: 1066 });
  await page.getByLabel("Open file").setInputFiles({
    name: "fitted.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fitted)),
  });
  await button(page, "Headline").click();

  const measured = await box(page.locator('[data-id="fitted"]'));
  const roundedW = Math.round(measured.width);
  const roundedH = Math.round(measured.height);

  await expect(page.getByTestId("selection-size")).toHaveText(
    "Fit " + String(roundedW) + " × Fit " + String(roundedH),
  );
  await expect(page.getByTitle("Rendered size in pixels")).toHaveText(
    String(roundedW) + " × " + String(roundedH),
  );
  await page.screenshot({ path: info.outputPath("fit-content-rounded-1484x1066.png") });

  // Stored document width and height remain exact fractions without being rounded on display.
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved document");

  const saved = activePage(await Effect.runPromise(readDesign(raw))).layers.find(
    (item) => item.id === "fitted",
  );

  expect(saved?.width).toBe(exactWidth);
  expect(saved?.height).toBe(exactHeight);
});
