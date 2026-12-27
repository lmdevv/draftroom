import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  ColorTokenId,
  LayerId,
  newLayer,
  NumberVariableId,
  PageId,
  ThemeTokenId,
  typographyOf,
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

/** Download the board as a component, build it and show it on a page of its own. */
async function mountExport(page: Page, info: TestInfo, design: DesignFile) {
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

  // The component is all that the page shows: the board, and a style element with its fonts.
  const exported = output.locator("body > :not(style)");
  await expect(exported).toBeVisible();

  return exported;
}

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

    const exported = await mountExport(page, info, design);
    const output = exported.page();
    await output.evaluate(() => document.fonts.ready);

    await page.locator(".stage").click({ position: { x: 12, y: 60 } });
    const original = page.locator('[data-id="board"]');
    const bounds = await original.boundingBox();

    if (bounds === null) throw new Error("Missing board");
    await output.evaluate(({ x, y }) => {
      document.body.style.margin = "0";
      document.body.style.padding = String(y) + "px 0 0 " + String(x) + "px";
    }, bounds);

    // The canvas places layers with a transform and the export with left and top. Chrome smooths a
    // few corner pixels of a transformed box differently, so a transform that moves nothing makes
    // both pages paint the same way and the pictures comparable byte for byte.
    const exportedCard = exported.locator(":scope > *");
    await exportedCard.evaluate((element) =>
      element.style.setProperty("transform", "translate(0)"),
    );

    const source = await original.screenshot({ path: info.outputPath("canvas.png") });
    const copy = await exported.screenshot({ path: info.outputPath("component.png") });
    expect(copy.equals(source)).toBe(true);

    // The project's own theme can still replace each token.
    await output.addStyleTag({
      content: ":root { --color-leaf: #112233; --opacity-half: 25%; --container-wide: 330px; }",
    });
    await expect(exportedCard).toHaveCSS("opacity", "0.25");
    await expect(exportedCard).toHaveCSS("min-width", "330px");
    await expect(exported.getByText("Leaf", { exact: true })).toHaveCSS("color", "rgb(17, 34, 51)");
  });

const themeId = (name: string) => ThemeTokenId.make(name);

const numbered = (name: string) => NumberVariableId.make(name);

const stack = { direction: "row", align: "start", justify: "start" } as const;

/** Every property that a token or a variable can drive, spread over a few layers. */
const linked: readonly Layer[] = [
  {
    ...newLayer(LayerId.make("a"), "Frame", { x: 10, y: 10, width: 200, height: 60 }, board.id),
    fill: "#cc3311",
    fillOpacity: 0.5,
    opacity: 0.5,
    radius: 10,
    widthSizing: { mode: "fixed", min: 100, max: 300 },
    layout: { ...stack, gap: 6, padding: 8 },
    tokenBindings: {
      opacity: themeId("half"),
      fillOpacity: themeId("half"),
      radius: themeId("round"),
      width: themeId("wide"),
      minWidth: themeId("least"),
      maxWidth: themeId("most"),
      gap: themeId("near"),
      padding: themeId("far"),
    },
  },
  {
    ...newLayer(LayerId.make("b"), "Frame", { x: 10, y: 80, width: 120, height: 60 }, board.id),
    radius: { topLeft: 10, topRight: 0, bottomRight: 4, bottomLeft: 0 },
    layout: { ...stack, gap: 6, padding: 0, wrap: { enabled: true, gap: 8, align: "start" } },
    tokenBindings: { topLeft: themeId("round"), gap: themeId("near"), lineGap: themeId("far") },
  },
  {
    ...newLayer(LayerId.make("c"), "Frame", { x: 10, y: 150, width: 90, height: 40 }, board.id),
    radius: 5,
    layout: { ...stack, gap: 3, padding: 4 },
    numberBindings: {
      width: numbered("long"),
      height: numbered("tall"),
      radius: numbered("bend"),
      gap: numbered("space"),
      padding: numbered("inset"),
    },
  },
  {
    ...newLayer(LayerId.make("d"), "Text", { x: 10, y: 200, width: 200, height: 40 }, board.id),
    text: "Leaf",
    fill: "#00aa44",
    fillToken: leaf,
    fontSize: 15,
    typography: {
      ...typographyOf({ bold: false }),
      family: "Inter Variable",
      weight: 500,
      lineHeight: "20px",
      letterSpacing: "1px",
    },
    tokenBindings: {
      fontFamily: themeId("brand"),
      fontWeight: themeId("loud"),
      fontSize: themeId("body"),
      lineHeight: themeId("rows"),
      letterSpacing: themeId("airy"),
    },
  },
];

test("a changed theme changes every linked value of an exported component", async ({
  page,
}, info) => {
  const exported = await mountExport(page, info, {
    version: 2,
    name: "Linked",
    activePageId: canvas,
    colorTokens: [{ id: leaf, name: "Leaf", value: "#00aa44" }],
    themeTokens: [
      { id: themeId("half"), kind: "opacity", name: "half", value: 50 },
      { id: themeId("round"), kind: "radius", name: "round", value: 10 },
      { id: themeId("near"), kind: "spacing", name: "near", value: 6 },
      { id: themeId("far"), kind: "spacing", name: "far", value: 8 },
      { id: themeId("wide"), kind: "container", name: "wide", value: 200 },
      { id: themeId("least"), kind: "container", name: "least", value: 100 },
      { id: themeId("most"), kind: "container", name: "most", value: 300 },
      { id: themeId("brand"), kind: "fontFamily", name: "brand", value: "Inter Variable" },
      { id: themeId("loud"), kind: "fontWeight", name: "loud", value: 500 },
      { id: themeId("body"), kind: "fontSize", name: "body", value: 15 },
      { id: themeId("rows"), kind: "lineHeight", name: "rows", value: "20px" },
      { id: themeId("airy"), kind: "letterSpacing", name: "airy", value: "1px" },
    ],
    numberVariables: [
      { id: numbered("long"), name: "long", value: 90 },
      { id: numbered("tall"), name: "tall", value: 40 },
      { id: numbered("bend"), name: "bend", value: 5 },
      { id: numbered("space"), name: "space", value: 3 },
      { id: numbered("inset"), name: "inset", value: 4 },
    ],
    pages: [{ id: canvas, name: "Canvas", layers: [{ ...board, name: "Board" }, ...linked] }],
  });

  // Layer, property, exported value, variable, new value, and what the browser makes of it.
  const cases = [
    [0, "opacity", "0.5", "--opacity-half", "25%", "0.25"],
    [0, "background-color", / \/ 0\.5\)$/, "--opacity-half", "25%", / \/ 0\.25\)$/],
    [0, "border-top-left-radius", "10px", "--radius-round", "12px", "12px"],
    [0, "width", "200px", "--container-wide", "210px", "210px"],
    [0, "min-width", "100px", "--container-least", "110px", "110px"],
    [0, "max-width", "300px", "--container-most", "310px", "310px"],
    [0, "column-gap", "6px", "--spacing-near", "7px", "7px"],
    [0, "padding-left", "8px", "--spacing-far", "9px", "9px"],
    [1, "border-top-left-radius", "10px", "--radius-round", "12px", "12px"],
    [1, "border-bottom-right-radius", "4px", "--radius-round", "12px", "4px"],
    [1, "column-gap", "6px", "--spacing-near", "7px", "7px"],
    [1, "row-gap", "8px", "--spacing-far", "9px", "9px"],
    [2, "width", "90px", "--number-long", "95px", "95px"],
    [2, "height", "40px", "--number-tall", "45px", "45px"],
    [2, "border-top-left-radius", "5px", "--number-bend", "6px", "6px"],
    [2, "column-gap", "3px", "--number-space", "2px", "2px"],
    [2, "padding-top", "4px", "--number-inset", "1px", "1px"],
    [3, "color", "rgb(0, 170, 68)", "--color-leaf", "#112233", "rgb(17, 34, 51)"],
    [3, "font-family", /^"Inter Variable"/, "--font-brand", "monospace", "monospace"],
    [3, "font-weight", "500", "--font-weight-loud", "700", "700"],
    [3, "font-size", "15px", "--text-body", "18px", "18px"],
    [3, "line-height", "20px", "--leading-rows", "24px", "24px"],
    [3, "letter-spacing", "1px", "--tracking-airy", "3px", "3px"],
  ] as const;

  const layers = exported.locator(":scope > *");
  await expect(layers).toHaveCount(4);

  await Promise.all(
    cases.map(([index, property, value]) => expect(layers.nth(index)).toHaveCSS(property, value)),
  );

  const theme = cases.map(([, , , variable, value]) => variable + ": " + value).join("; ");
  await exported.page().addStyleTag({ content: ":root { " + theme + " }" });

  await Promise.all(
    cases.map(([index, property, , , , value]) =>
      expect(layers.nth(index)).toHaveCSS(property, value),
    ),
  );
});
