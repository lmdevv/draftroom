import { buffer } from "node:stream/consumers";
import { LayerId, newLayer, readDesign, type Layer } from "@draftroom/core";
import { expect, test, type Page } from "@playwright/test";
import { Effect } from "effect";
import { button } from "./mcp-client.ts";

const card: Layer = {
  ...newLayer(LayerId.make("shore"), "Rectangle", { x: 24, y: 16, width: 200, height: 120 }),
  name: "Shore",
  fill: "#dd8822",
  opacity: 0.8,
  rotation: 30,
  radius: 18,
  border: { color: "#0044cc", style: "dashed", width: 4 },
  shadows: [
    {
      x: 0,
      y: 8,
      blur: 20,
      spread: 0,
      visible: true,
      inset: false,
      color: "#000000",
      opacity: 0.4,
    },
  ],
  filters: [{ kind: "blur", unit: "px", value: 1, target: "layer", visible: true }],
};

const tile: Layer = {
  ...card,
  id: LayerId.make("tile"),
  name: "Tile",
  x: 300,
  radius: { topLeft: 4, topRight: 8, bottomRight: 12, bottomLeft: 16 },
};

async function saved(page: Page) {
  const raw = await page.evaluate(() => localStorage.getItem("draftroom.document.v1"));

  if (raw === null) throw new Error("Missing saved design");

  return (await Effect.runPromise(readDesign(raw))).pages[0].layers;
}

test("Radius changes just the shape, including in HTML, and undoes once", async ({
  page,
}, info) => {
  await page.goto("/");
  await page.getByLabel("Open file").setInputFiles({
    name: "shore.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, name: "Coast", layers: [card, tile] })),
  });
  await button(page, "Shore").click();
  const menu = page.getByLabel("Shape", { exact: true });
  await expect(menu).toHaveValue("Rectangle");
  await menu.selectOption("Ellipse");
  await expect(page.locator('[data-id="shore"]')).toHaveCSS("border-radius", "50%");
  await expect(page.getByLabel("radius", { exact: true })).toHaveCount(0);
  expect(await saved(page)).toEqual([{ ...card, kind: "Ellipse" }, tile]);
  await page.screenshot({ path: info.outputPath("ellipse.png") });
  const pending = page.waitForEvent("download");
  await button(page, "Export HTML").click();
  const html = await buffer(await (await pending).createReadStream());
  expect(html.toString()).toMatch(/border-radius:\s*50%/);
  await button(page, "Undo").click();
  expect(await saved(page)).toEqual([card, tile]);
  await button(page, "Redo").click();
  await button(page, "Shore").click();
  await button(page, "Tile").click({ modifiers: ["ControlOrMeta"] });
  await expect(menu).toHaveAccessibleDescription("Mixed");
  await menu.selectOption("Ellipse");
  await expect(page.locator('[data-id="tile"]')).toHaveCSS("border-radius", "50%");
  await page.reload();
  await button(page, "Shore").click();
  await button(page, "Tile").click({ modifiers: ["ControlOrMeta"] });
  await expect(menu).toHaveValue("Ellipse");
  await menu.selectOption("Rectangle");
  expect(await saved(page)).toEqual([card, tile]);
  await button(page, "Undo").click();
  expect((await saved(page)).map((item) => item.kind)).toEqual(["Ellipse", "Ellipse"]);
});
