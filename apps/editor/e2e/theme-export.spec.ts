import { expect, test } from "@playwright/test";
import {
  ColorTokenId,
  LayerId,
  newLayer,
  PageId,
  ThemeTokenId,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { build } from "vite";

const canvas = PageId.make("canvas");

const board = newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 400, height: 300 });

const leaf = ColorTokenId.make("leaf");

const half = ThemeTokenId.make("half");

const wide = ThemeTokenId.make("wide");

function card(placement: "outside" | "center"): Layer {
  return {
    ...newLayer(LayerId.make("card"), "Frame", { x: 30, y: 30, width: 240, height: 200 }, board.id),
    name: "Card",
    fill: "#cc3311",
    fillOpacity: 0.5,
    opacity: 0.5,
    radius: 10,
    border: { width: 6, color: "#0000ff", placement },
    widthSizing: { mode: "fixed", min: 300, max: null },
    tokenBindings: { opacity: half, fillOpacity: half, minWidth: wide },
  };
}

const node = (x: number, y: number) => ({ x, y });

const triangle: Layer = {
  ...newLayer(
    LayerId.make("triangle"),
    "Path",
    { x: 20, y: 20, width: 80, height: 80 },
    LayerId.make("card"),
  ),
  name: "Triangle",
  fill: "#00aa44",
  fillToken: leaf,
  fillEnabled: true,
  path: { width: 80, height: 80, closed: true, nodes: [node(0, 0), node(80, 0), node(0, 80)] },
};

const label: Layer = {
  ...newLayer(
    LayerId.make("label"),
    "Text",
    { x: 120, y: 20, width: 120, height: 40 },
    LayerId.make("card"),
  ),
  name: "Label",
  text: "Leaf",
  fill: "#00aa44",
  fillToken: leaf,
};

for (const placement of ["outside", "center"] as const)
  test(`a component with tokens and a border (${placement}) looks like the canvas`, async ({
    page,
  }, info) => {
    const design: DesignFile = {
      version: 2,
      name: "Leaf",
      activePageId: canvas,
      colorTokens: [{ id: leaf, name: "Leaf", value: "#00aa44" }],
      themeTokens: [
        { id: half, kind: "opacity", name: "half", value: 50 },
        { id: wide, kind: "container", name: "wide", value: 300 },
      ],
      pages: [
        {
          id: canvas,
          name: "Canvas",
          layers: [{ ...board, name: "Board", fill: "#ffffff" }, card(placement), triangle, label],
        },
      ],
    };

    await page.goto("/");
    await page.getByLabel("Open file").setInputFiles({
      name: "leaf.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(design)),
    });
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await page.getByLabel("Export format").selectOption("tsx");
    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download TSX", exact: true }).click();
    const file = info.outputPath("Board.tsx");
    await (await pending).saveAs(file);
    const entry = info.outputPath("mount.ts");

    const built = await build({
      configFile: false,
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      logLevel: "error",
      plugins: [
        {
          name: "mount-component",
          resolveId: (id) => (id === entry ? entry : null),
          load: (id) =>
            id === entry
              ? [
                  'import { createRoot } from "react-dom/client";',
                  'import { createElement } from "react";',
                  "import Component from " + JSON.stringify(file) + ";",
                  "createRoot(document.body).render(createElement(Component));",
                ].join("\n")
              : null,
        },
      ],
      build: { write: false, lib: { entry, name: "Leaf", formats: ["iife"] } },
    });

    const result = Array.isArray(built) ? built[0] : built;

    if (result === undefined || !("output" in result)) throw new Error("Missing React build");
    const output = await page.context().newPage();
    await output.addScriptTag({ content: result.output[0].code });
    const exported = output.locator('[layer-name="Board"]');
    await expect(exported).toBeVisible();
    await output.evaluate(() => document.fonts.ready);

    await page.locator(".stage").click({ position: { x: 12, y: 60 } });
    const original = page.locator('[data-id="board"]');
    const bounds = await original.boundingBox();

    if (bounds === null) throw new Error("Missing board");
    await output.evaluate(({ x, y }) => {
      document.body.style.margin = "0";
      document.body.style.padding = String(y) + "px 0 0 " + String(x) + "px";
    }, bounds);

    const source = await original.screenshot({ path: info.outputPath("canvas.png") });
    const copy = await exported.screenshot({ path: info.outputPath("component.png") });
    expect(copy.equals(source)).toBe(true);

    // The project's own theme can still replace each token.
    await output.addStyleTag({
      content: ":root { --color-leaf: #112233; --opacity-half: 25%; --container-wide: 330px; }",
    });
    const themed = exported.locator('[layer-name="Card"]');
    await expect(themed).toHaveCSS("opacity", "0.25");
    await expect(themed).toHaveCSS("min-width", "330px");
    await expect(exported.locator('[layer-name="Label"]')).toHaveCSS("color", "rgb(17, 34, 51)");
  });
