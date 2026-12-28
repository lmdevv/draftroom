import { expect, test, type Page } from "@playwright/test";
import { activePage, LayerId, newLayer, readDesign, type Layer, type Sheet } from "@draftroom/core";
import { Effect, Schema } from "effect";
import { mirrorE2eShot, readE2eText } from "./collab-fixture.ts";
import { canvasLayer, selectLayer } from "./color-picker-page.ts";
import { savedText } from "./menu.ts";

test.use({ viewport: { width: 1484, height: 1066 } });

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const status = (page: Page) => page.locator("output.status");

const heading = (page: Page, name: string) =>
  page.locator("aside.right").getByRole("heading", { name, exact: true });

const iconId = LayerId.make("Icon");

const icon: Layer = {
  ...newLayer(iconId, "Frame", { x: -200, y: -160, width: 240, height: 180 }),
  name: "Icon",
  group: true,
  overflow: "hidden",
  fillEnabled: true,
  fill: "#ffeecc",
  radius: 16,
  border: { width: 6, color: "#cc3300", placement: "inside", enabled: true },
  outline: { width: 2, color: "#0000ff", offset: 3, enabled: true },
  shadows: [
    {
      x: 0,
      y: 8,
      blur: 12,
      spread: 0,
      color: "#111111",
      opacity: 0.4,
      inset: false,
      visible: true,
    },
  ],
};

function path(name: string, parent: LayerId | null, x: number, y: number): Layer {
  return {
    ...newLayer(LayerId.make(name), "Path", { x, y, width: 60, height: 50 }, parent),
    name,
    fill: "#0f766e",
    fillEnabled: true,
    path: {
      width: 60,
      height: 50,
      closed: true,
      nodes: [
        { x: 30, y: 0 },
        { x: 60, y: 50 },
        { x: 0, y: 50 },
      ],
    },
  };
}

async function openText(page: Page, text: string) {
  await page.goto("/");
  await field(page, "Open file").setInputFiles({
    name: "Icons.json",
    mimeType: "application/json",
    buffer: Buffer.from(text),
  });
  await expect(page.locator(".camera > [data-id]").first()).toBeVisible();
}

const openLayers = (page: Page, layers: readonly Layer[]) =>
  openText(page, JSON.stringify({ version: 1, name: "Icons", layers } satisfies Sheet));

async function savedLayers(page: Page) {
  const raw = await savedText(page);

  if (raw === null) throw new Error("Missing saved document");

  return activePage(await Effect.runPromise(readDesign(raw))).layers;
}

const named = async (page: Page, name: string) =>
  (await savedLayers(page)).find((layer) => layer.name === name);

async function expectStyles(page: Page, shown: boolean) {
  const layer = canvasLayer(page, "Icon");

  await expect(layer).toHaveCSS(
    "background-color",
    shown ? "rgb(255, 238, 204)" : "rgba(0, 0, 0, 0)",
  );
  await expect(layer).toHaveCSS("outline-style", shown ? "solid" : "none");
  await expect(layer).toHaveCSS("border-top-left-radius", shown ? "16px" : "0px");

  if (shown) await expect(layer).not.toHaveCSS("box-shadow", "none");
  else await expect(layer).toHaveCSS("box-shadow", "none");
}

test("a frame inside a styled SVG hides its styles, and they come back with it", async ({
  page,
}, info) => {
  await openLayers(page, [icon, path("Left", iconId, 20, 20), path("Right", iconId, 130, 90)]);
  await expectStyles(page, true);
  const at = await canvasLayer(page, "Left").boundingBox();
  await selectLayer(page, "Left");
  await page.keyboard.press("Shift+a");
  await expect(status(page)).toHaveText(
    "“Icon” shows its own styles again once it holds only paths",
  );
  await expectStyles(page, false);
  // The room that the border takes stays, so nothing in the group moves.
  expect(await canvasLayer(page, "Left").boundingBox()).toEqual(at);
  await selectLayer(page, "Icon");
  await expect(heading(page, "Selection colors")).toBeVisible();
  await expect(heading(page, "Fill")).toHaveCount(0);
  await expect(heading(page, "Border")).toHaveCount(0);
  await expect(page.locator("aside.right")).not.toContainText("FFEECC");
  const shot = info.outputPath("hidden-styles.png");
  await page.screenshot({ path: shot });
  await mirrorE2eShot(shot, "hidden-styles.png");

  const hidden = await named(page, "Icon");
  expect(hidden).toMatchObject({ fill: "#ffeecc", fillEnabled: true, radius: 16 });
  expect(hidden?.border).toEqual(icon.border);
  expect(hidden?.shadows).toEqual(icon.shadows);

  // The message comes once, for the edit that hid the styles.
  await selectLayer(page, "Right");
  await page.keyboard.press("ArrowRight");
  await expect(status(page)).toHaveText("Saved locally");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expectStyles(page, true);
  await page.keyboard.press("Control+Shift+z");
  await expectStyles(page, false);

  await page.reload();
  await expectStyles(page, false);
  await selectLayer(page, "Left");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.press("Delete");
  await expectStyles(page, true);
  await selectLayer(page, "Icon");
  await expect(heading(page, "Fill")).toBeVisible();
});

test("an SVG that loses its last path keeps its styles for the next one", async ({ page }) => {
  await openLayers(page, [icon, path("Left", iconId, 20, 20)]);
  await selectLayer(page, "Left");
  await page.keyboard.press("Delete");
  await expectStyles(page, false);
  expect(await named(page, "Icon")).toMatchObject({ fill: "#ffeecc", radius: 16 });
  await page.keyboard.press("Control+z");
  await expectStyles(page, true);
});

test("a group from an older version shows no styles when its last other layer goes", async ({
  page,
}) => {
  // Both files were saved by version eb63f17. Its groups all carry the white fill of a new layer.
  const files = Schema.decodeSync(
    Schema.fromJsonString(Schema.Struct({ clip: Schema.Json, penGrouped: Schema.Json })),
  )(await readE2eText(new URL("fixtures/svg-groups-eb63f17.json", import.meta.url).pathname));

  await openText(page, JSON.stringify(files.penGrouped));

  const look = () =>
    canvasLayer(page, "Group").evaluate((node) => {
      const { backgroundColor, borderWidth, outlineStyle, boxShadow, borderRadius } =
        getComputedStyle(node);

      return { backgroundColor, borderWidth, outlineStyle, boxShadow, borderRadius };
    });

  const before = await look();
  expect(before.backgroundColor).toBe("rgba(0, 0, 0, 0)");
  const stored = await named(page, "Group");
  await selectLayer(page, "Rectangle");
  await page.keyboard.press("Delete");
  await expect(canvasLayer(page, "Rectangle")).toHaveCount(0);
  expect(await look()).toEqual(before);
  expect(await named(page, "Group")).toEqual(stored);

  // A rounded clip path from a pasted SVG is part of the picture and keeps its corners.
  await openText(page, JSON.stringify(files.clip));
  await expect(canvasLayer(page, "Group")).toHaveCSS("border-top-left-radius", "24px");
  await selectLayer(page, "Group");
  await page.keyboard.press("Shift+Enter");
  await expect(canvasLayer(page, "Group")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});

test("a pen drawing inside a group fits its path and goes away with it", async ({ page }) => {
  // Drawn with the pen and grouped with a rectangle in version 8865261b.
  await openText(
    page,
    await readE2eText(new URL("fixtures/pen-in-group-8865261b.json", import.meta.url).pathname),
  );
  const before = await named(page, "SVG");
  expect(before).toMatchObject({ x: 0, y: 0, width: 100, height: 120 });
  await selectLayer(page, "Path");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  const step = (await named(page, "SVG"))?.x ?? 0;
  expect(step).toBeGreaterThan(0);
  expect(await named(page, "SVG")).toMatchObject({ x: step, y: step, width: 100, height: 120 });
  expect(await named(page, "Path")).toMatchObject({ x: 0, y: 0 });
  await selectLayer(page, "Path");
  await page.keyboard.press("Delete");
  await expect(canvasLayer(page, "SVG")).toHaveCount(0);
  await expect(canvasLayer(page, "Rectangle")).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await expect(canvasLayer(page, "SVG")).toHaveCount(1);
});

test("paths grouped with Ctrl+G stay a group when the group gets a fill", async ({ page }) => {
  await openLayers(page, [path("Left", null, -200, -100), path("Right", null, 0, 0)]);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+g");
  await selectLayer(page, "Group");
  await button(page, "Show fill").click();
  await expect(canvasLayer(page, "Group")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  const group = await named(page, "Group");
  expect(group).toMatchObject({ width: 260, height: 150, fillEnabled: true });
  await selectLayer(page, "Right");
  await page.keyboard.press("Shift+ArrowRight");
  expect(await named(page, "Group")).toEqual(group);

  // A group without a fill is the plain group that Ctrl+G made.
  await selectLayer(page, "Group");
  await button(page, "Show fill").click();
  expect((await named(page, "Group"))?.fillEnabled).toBeUndefined();
});

test("pasting styles over a group of other layers says that nothing happened", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const groupId = LayerId.make("Pair");

  const group: Layer = {
    ...newLayer(groupId, "Frame", { x: 100, y: -160, width: 100, height: 100 }),
    name: "Pair",
    group: true,
    overflow: "visible",
  };

  const card: Layer = {
    ...newLayer(LayerId.make("Card"), "Frame", { x: 100, y: 0, width: 100, height: 60 }),
    name: "Card",
  };

  const tile = {
    ...newLayer(LayerId.make("Tile"), "Rectangle", { x: 0, y: 0, width: 50, height: 50 }, groupId),
    name: "Tile",
  };

  await openLayers(page, [icon, path("Left", iconId, 20, 20), group, tile, card]);
  await selectLayer(page, "Icon");
  await page.keyboard.press("Alt+Shift+KeyC");
  await selectLayer(page, "Card");
  await page.keyboard.press("Alt+Shift+KeyV");
  await expect(status(page)).toHaveText("Pasted styles");
  await page.keyboard.press("Alt+Shift+KeyV");
  await expect(status(page)).toHaveText("Styles already match");
  const before = await savedLayers(page);
  await selectLayer(page, "Pair");
  await page.keyboard.press("Alt+Shift+KeyV");
  await expect(status(page)).toHaveText("A group of other layers has no styles to paste over");
  expect(await savedLayers(page)).toEqual(before);
});
