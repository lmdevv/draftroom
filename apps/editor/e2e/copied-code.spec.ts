import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import {
  ColorTokenId,
  ComponentId,
  ComponentPropId,
  LayerId,
  PageId,
  activeOtherStyles,
  isShaderFill,
  newLayer,
  readDesign,
  textStrokeOrderOf,
  typographyOf,
  visibleDecoration,
  visibleStroke,
  visibleUnderlinePaint,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { Effect, Predicate } from "effect";
import {
  blankFile,
  codeBoardFile,
  samplePngDataUrl,
  type CodeBoard,
} from "./copied-code-boards.ts";
import { copyBoard, expectCanvasParity, expectPixelParity } from "./copied-code-render.ts";
import { inTurn } from "./in-turn.ts";
import { savedText } from "./menu.ts";

const brandToken = ColorTokenId.make("brand-ocean");

const inter17Semi = {
  ...typographyOf({ bold: false }),
  family: "Inter Variable" as const,
  weight: 600,
  lineHeight: "auto",
  letterSpacing: "0px",
};

function makeFixture(): DesignFile {
  // 1. Free frame: rotated layer, borders per side, corner radii, shadows, filters, blend, ellipse, hidden child
  const freeRoot: Layer = {
    ...newLayer(LayerId.make("free-root"), "Frame", { x: 0, y: 0, width: 320, height: 220 }),
    name: "FreeBoard",
    fill: "#ffffff",
    overflow: "hidden",
  };

  const rotated: Layer = {
    ...newLayer(
      LayerId.make("rot-box"),
      "Rectangle",
      { x: 24, y: 24, width: 60, height: 60 },
      freeRoot.id,
    ),
    name: "Rotated",
    fill: "#dddddd",
    radius: 12,
    opacity: 0.5,
    rotation: 15,
    border: {
      width: 1,
      color: "#000000",
      sides: {
        right: { width: 0, color: "#000000" },
        bottom: { width: 0, color: "#000000" },
        left: { width: 0, color: "#000000" },
      },
    },
  };

  const bordered: Layer = {
    ...newLayer(
      LayerId.make("side-border"),
      "Rectangle",
      { x: 110, y: 20, width: 80, height: 64 },
      freeRoot.id,
    ),
    name: "PerSideBorder",
    fill: "#f8fafc",
    radius: { topLeft: 4, topRight: 16, bottomRight: 8, bottomLeft: 20 },
    border: {
      width: 3,
      color: "#1e293b",
      style: "solid",
      sides: {
        right: { width: 2, color: "#dc2626", style: "dashed" },
        bottom: { width: 4, color: "#2563eb", style: "solid" },
        left: { width: 0, color: "#000000" },
      },
    },
    outline: { width: 1, color: "#0f172a", style: "solid", offset: 2, enabled: true },
  };

  const oval: Layer = {
    ...newLayer(
      LayerId.make("oval"),
      "Ellipse",
      { x: 220, y: 22, width: 72, height: 40 },
      freeRoot.id,
    ),
    name: "Oval",
    fill: "#e2e8f0",
    shadows: [
      {
        x: 0,
        y: 2,
        blur: 4,
        spread: 0,
        color: "#000000",
        opacity: 0.25,
        inset: false,
        visible: true,
      },
      {
        x: 0,
        y: 1,
        blur: 2,
        spread: 0,
        color: "#000000",
        opacity: 0.2,
        inset: true,
        visible: true,
      },
    ],
  };

  const backdropBase: Layer = {
    ...newLayer(
      LayerId.make("blend-base"),
      "Rectangle",
      { x: 24, y: 116, width: 120, height: 72 },
      freeRoot.id,
    ),
    name: "BlendBase",
    fill: "#f59e0b",
  };

  const filteredBlend: Layer = {
    ...newLayer(
      LayerId.make("blend-top"),
      "Rectangle",
      { x: 64, y: 128, width: 120, height: 64 },
      freeRoot.id,
    ),
    name: "FilteredBlend",
    fill: "#3b82f6",
    blendMode: "multiply",
    filters: [
      { kind: "blur", target: "layer", visible: true, value: 1, unit: "px" },
      { kind: "contrast", target: "layer", visible: true, value: 115, unit: "%" },
      { kind: "blur", target: "backdrop", visible: true, value: 4, unit: "px" },
    ],
  };

  const dropShadowBox: Layer = {
    ...newLayer(
      LayerId.make("drop-shadow"),
      "Rectangle",
      { x: 212, y: 120, width: 76, height: 60 },
      freeRoot.id,
    ),
    name: "DropShadow",
    fill: "#10b981",
    radius: 8,
    shadowType: "drop",
    shadows: [
      {
        x: 2,
        y: 4,
        blur: 6,
        spread: 0,
        color: "#000000",
        opacity: 0.35,
        inset: false,
        visible: true,
      },
    ],
  };

  const hiddenChild: Layer = {
    ...newLayer(
      LayerId.make("hidden-child"),
      "Rectangle",
      { x: 0, y: 0, width: 320, height: 220 },
      freeRoot.id,
    ),
    name: "HiddenBox",
    fill: "#ff0000",
    hidden: true,
  };

  // 2. Stack with fill/fit/fixed + Grid
  const layoutRoot: Layer = {
    ...newLayer(LayerId.make("layout-root"), "Frame", { x: 360, y: 0, width: 360, height: 220 }),
    name: "LayoutBoard",
    fill: "#f1f5f9",
    overflow: "hidden",
    layout: {
      direction: "column",
      align: "start",
      justify: "start",
      gap: 16,
      padding: 16,
    },
  };

  const rowStack: Layer = {
    ...newLayer(
      LayerId.make("row-stack"),
      "Frame",
      { x: 0, y: 0, width: 328, height: 56 },
      layoutRoot.id,
    ),
    name: "RowStack",
    fill: "#ffffff",
    radius: 8,
    widthSizing: { mode: "fill", min: null, max: null },
    heightSizing: { mode: "hug", min: null, max: null },
    layout: {
      direction: "row",
      align: "center",
      justify: "start",
      gap: 12,
      padding: 0,
      paddingSides: { right: 16, bottom: 0, left: 16 },
    },
  };

  const fillChild: Layer = {
    ...newLayer(
      LayerId.make("fill-child"),
      "Rectangle",
      { x: 0, y: 0, width: 80, height: 32 },
      rowStack.id,
    ),
    name: "FillChild",
    fill: "#6366f1",
    widthSizing: { mode: "fill", min: null, max: null },
    heightSizing: { mode: "fill", min: null, max: null },
  };

  const fitChild: Layer = {
    ...newLayer(
      LayerId.make("fit-child"),
      "Text",
      { x: 0, y: 0, width: 60, height: 22 },
      rowStack.id,
    ),
    name: "FitChild",
    fill: "#0f172a",
    fontSize: 17,
    typography: inter17Semi,
    widthSizing: { mode: "hug", min: null, max: null },
    heightSizing: { mode: "hug", min: null, max: null },
    text: "Fit label",
  };

  const fixedChild: Layer = {
    ...newLayer(
      LayerId.make("fixed-child"),
      "Rectangle",
      { x: 0, y: 0, width: 48, height: 48 },
      rowStack.id,
    ),
    name: "FixedChild",
    fill: "#ec4899",
    radius: 6,
  };

  const gridFrame: Layer = {
    ...newLayer(
      LayerId.make("grid-frame"),
      "Frame",
      { x: 0, y: 0, width: 328, height: 112 },
      layoutRoot.id,
    ),
    name: "GridFrame",
    fill: "#e2e8f0",
    radius: 8,
    widthSizing: { mode: "fill", min: null, max: null },
    heightSizing: { mode: "fill", min: null, max: null },
    layout: {
      direction: "grid",
      align: "center",
      justify: "start",
      gap: 10,
      padding: 10,
      grid: {
        columns: "repeat(3, minmax(0, 1fr))",
        rows: "1fr 1fr",
        rowGap: 8,
        autoFlow: "row",
        autoColumns: "auto",
        autoRows: "auto",
      },
    },
  };

  const gridCellA: Layer = {
    ...newLayer(
      LayerId.make("grid-a"),
      "Rectangle",
      { x: 0, y: 0, width: 80, height: 40 },
      gridFrame.id,
    ),
    name: "GridA",
    fill: "#0ea5e9",
    widthSizing: { mode: "fill", min: null, max: null },
    heightSizing: { mode: "fill", min: null, max: null },
    gridCell: { column: "1 / 3", row: "1" },
  };

  const gridCellB: Layer = {
    ...newLayer(
      LayerId.make("grid-b"),
      "Rectangle",
      { x: 0, y: 0, width: 60, height: 32 },
      gridFrame.id,
    ),
    name: "GridB",
    fill: "#14b8a6",
    widthSizing: { mode: "fixed", min: null, max: null },
    heightSizing: { mode: "fixed", min: null, max: null },
  };

  const gridCellC: Layer = {
    ...newLayer(
      LayerId.make("grid-c"),
      "Rectangle",
      { x: 0, y: 0, width: 80, height: 40 },
      gridFrame.id,
    ),
    name: "GridC",
    fill: "#f97316",
    widthSizing: { mode: "fill", min: null, max: null },
    heightSizing: { mode: "fill", min: null, max: null },
    gridCell: { column: "1 / 4", row: "2" },
  };

  // 3. Paints: linear, radial, conic gradients, image fill, stacked fills, color token
  const paintRoot: Layer = {
    ...newLayer(LayerId.make("paint-root"), "Frame", { x: 0, y: 260, width: 360, height: 200 }),
    name: "PaintBoard",
    fill: "#ffffff",
    overflow: "hidden",
  };

  const linearBox: Layer = {
    ...newLayer(
      LayerId.make("grad-linear"),
      "Rectangle",
      { x: 16, y: 16, width: 100, height: 76 },
      paintRoot.id,
    ),
    name: "LinearGrad",
    fill: {
      kind: "linear",
      angle: 135,
      mix: "oklab",
      stops: [
        { position: 0, color: "#1d4ed8", opacity: 1 },
        { position: 100, color: "#fbbf24", opacity: 0.8 },
      ],
    },
  };

  const radialBox: Layer = {
    ...newLayer(
      LayerId.make("grad-radial"),
      "Rectangle",
      { x: 130, y: 16, width: 100, height: 76 },
      paintRoot.id,
    ),
    name: "RadialGrad",
    fill: {
      kind: "radial",
      radius: { x: 75, y: 50 },
      x: 50,
      y: 50,
      mix: "oklab",
      stops: [
        { position: 0, color: "#a4a4a4", opacity: 1 },
        { position: 74.8, color: "#dddddd", opacity: 1 },
      ],
    },
  };

  const conicBox: Layer = {
    ...newLayer(
      LayerId.make("grad-conic"),
      "Rectangle",
      { x: 244, y: 16, width: 100, height: 76 },
      paintRoot.id,
    ),
    name: "ConicGrad",
    fill: {
      kind: "conic",
      angle: 45,
      x: 50,
      y: 50,
      mix: "oklch",
      stops: [
        { position: 0, color: "#ec4899", opacity: 1 },
        { position: 50, color: "#8b5cf6", opacity: 1 },
        { position: 100, color: "#ec4899", opacity: 1 },
      ],
    },
  };

  const imageBox: Layer = {
    ...newLayer(
      LayerId.make("img-fill"),
      "Rectangle",
      { x: 16, y: 108, width: 100, height: 76 },
      paintRoot.id,
    ),
    name: "ImageBox",
    fill: {
      kind: "image",
      src: samplePngDataUrl,
      width: 2,
      height: 2,
      fit: "cover",
    },
  };

  const stackedBox: Layer = {
    ...newLayer(
      LayerId.make("stacked-fill"),
      "Rectangle",
      { x: 130, y: 108, width: 100, height: 76 },
      paintRoot.id,
    ),
    name: "StackedBox",
    fill: "#0f766e",
    fillStack: {
      above: [
        {
          fill: {
            kind: "linear",
            angle: 180,
            stops: [
              { position: 0, color: "#ffffff", opacity: 0.6 },
              { position: 100, color: "#000000", opacity: 0.4 },
            ],
          },
          fillEnabled: true,
          fillOpacity: 1,
        },
      ],
      below: [
        {
          fill: { kind: "image", src: samplePngDataUrl, width: 2, height: 2, fit: "fill" },
          fillEnabled: true,
          fillOpacity: 1,
        },
      ],
    },
  };

  const tokenBox: Layer = {
    ...newLayer(
      LayerId.make("token-box"),
      "Rectangle",
      { x: 244, y: 108, width: 100, height: 76 },
      paintRoot.id,
    ),
    name: "TokenBox",
    fill: "#0369a1",
    fillToken: brandToken,
    fillOpacity: 0.75,
  };

  // 4. Text (all formatting options + entities/spaces/trailing blank line) & Path
  const typePathRoot: Layer = {
    ...newLayer(LayerId.make("type-root"), "Frame", { x: 400, y: 260, width: 420, height: 280 }),
    name: "TypePathBoard",
    fill: "#ffffff",
    overflow: "hidden",
  };

  const formattedText: Layer = {
    ...newLayer(
      LayerId.make("text-fmt"),
      "Text",
      { x: 16, y: 16, width: 190, height: 60 },
      typePathRoot.id,
    ),
    name: "FormattedText",
    fill: "#111827",
    fontSize: 16,
    typography: {
      family: "Inter Variable",
      weight: 635,
      italic: true,
      lineHeight: "130%",
      letterSpacing: "1%",
      align: "center",
      transform: "uppercase",
      decoration: "underline",
      underline: { color: "#dc2626", thickness: 2, offset: 3, style: "wavy" },
      overflow: "visible",
      lines: 2,
    },
    text: "Styled Copy",
  };

  const spacesText: Layer = {
    ...newLayer(
      LayerId.make("text-spaces"),
      "Text",
      { x: 16, y: 76, width: 210, height: 96 },
      typePathRoot.id,
    ),
    name: "SpacesText",
    fill: "#000000",
    fontSize: 15,
    typography: {
      ...inter17Semi,
      weight: 500,
    },
    widthSizing: { mode: "hug", min: null, max: null },
    heightSizing: { mode: "hug", min: null, max: null },
    text: "  {A} & <b>   end  \nLine 2\n",
  };

  const clampedText: Layer = {
    ...newLayer(
      LayerId.make("text-clamp"),
      "Text",
      { x: 16, y: 186, width: 180, height: 72 },
      typePathRoot.id,
    ),
    name: "ClampedText",
    fill: "#1e293b",
    fontSize: 14,
    verticalAlign: "middle",
    textWrap: "balance",
    keepWords: true,
    textStroke: { width: 0.5, color: "#0ea5e9" },
    typography: {
      ...inter17Semi,
      weight: 700,
      decoration: "line-through",
      overflow: "clamp",
      lines: 2,
    },
    text: "One two three four five six seven eight nine ten",
  };

  const vectorPath: Layer = {
    ...newLayer(
      LayerId.make("vec-path"),
      "Path",
      { x: 240, y: 24, width: 150, height: 150 },
      typePathRoot.id,
    ),
    name: "StarPath",
    fill: "#facc15",
    border: { width: 3, color: "#0f172a" },
    path: {
      width: 150,
      height: 150,
      closed: true,
      fillRule: "evenodd",
      lineCap: "round",
      lineJoin: "round",
      nodes: [
        { x: 75, y: 15 },
        { x: 130, y: 130 },
        { x: 20, y: 55 },
        { x: 130, y: 55 },
        { x: 20, y: 130 },
      ],
    },
  };

  // 5. Component instance inside a board
  const pillCompId = ComponentId.make("comp-pill");
  const pillLabelProp = ComponentPropId.make("prop-pill-label");

  const pillMain: Layer = {
    ...newLayer(LayerId.make("pill-main"), "Frame", { x: 860, y: 0, width: 120, height: 36 }),
    name: "Pill",
    componentId: pillCompId,
    componentProps: [
      { id: pillLabelProp, kind: "text", name: "Label", slot: LayerId.make("pill-text") },
    ],
    fill: "#1e293b",
    radius: 18,
    layout: { direction: "row", align: "center", justify: "center", gap: 0, padding: 8 },
  };

  const pillMainText: Layer = {
    ...newLayer(
      LayerId.make("pill-text"),
      "Text",
      { x: 0, y: 0, width: 80, height: 20 },
      pillMain.id,
    ),
    name: "PillText",
    fill: "#ffffff",
    fontSize: 14,
    typography: inter17Semi,
    widthSizing: { mode: "hug", min: null, max: null },
    heightSizing: { mode: "hug", min: null, max: null },
    text: "Default",
  };

  const instanceBoard: Layer = {
    ...newLayer(LayerId.make("inst-board"), "Frame", { x: 860, y: 80, width: 200, height: 90 }),
    name: "InstanceBoard",
    fill: "#f8fafc",
    layout: { direction: "row", align: "center", justify: "center", gap: 0, padding: 16 },
  };

  const pillInst: Layer = {
    ...newLayer(
      LayerId.make("pill-inst"),
      "Frame",
      { x: 0, y: 0, width: 120, height: 36 },
      instanceBoard.id,
    ),
    name: "Pill instance",
    instanceOf: pillCompId,
    fill: "#1e293b",
    radius: 18,
    layout: { direction: "row", align: "center", justify: "center", gap: 0, padding: 8 },
  };

  const pillInstText: Layer = {
    ...newLayer(
      LayerId.make("pill-inst-text"),
      "Text",
      { x: 0, y: 0, width: 80, height: 20 },
      pillInst.id,
    ),
    name: "PillText",
    sourceNodeId: pillMainText.id,
    fill: "#ffffff",
    fontSize: 14,
    typography: inter17Semi,
    widthSizing: { mode: "hug", min: null, max: null },
    heightSizing: { mode: "hug", min: null, max: null },
    text: "Active",
  };

  return {
    version: 2,
    name: "CopiedCodeParity",
    activePageId: PageId.make("page-1"),
    colorTokens: [{ id: brandToken, name: "Ocean", value: "#0369a1" }],
    pages: [
      {
        id: PageId.make("page-1"),
        name: "Page 1",
        layers: [
          freeRoot,
          rotated,
          bordered,
          oval,
          backdropBase,
          filteredBlend,
          dropShadowBox,
          hiddenChild,
          layoutRoot,
          rowStack,
          fillChild,
          fitChild,
          fixedChild,
          gridFrame,
          gridCellA,
          gridCellB,
          gridCellC,
          paintRoot,
          linearBox,
          radialBox,
          conicBox,
          imageBox,
          stackedBox,
          tokenBox,
          typePathRoot,
          formattedText,
          spacesText,
          clampedText,
          vectorPath,
          pillMain,
          pillMainText,
          instanceBoard,
          pillInst,
          pillInstText,
        ],
      },
    ],
  };
}

const parityBoards = [
  { id: "free-root", name: "FreeBoard" },
  { id: "layout-root", name: "LayoutBoard" },
  { id: "paint-root", name: "PaintBoard" },
  { id: "type-root", name: "TypePathBoard" },
  { id: "inst-board", name: "InstanceBoard" },
] as const;

async function savedLayers(page: Page): Promise<readonly Layer[]> {
  const raw = await savedText(page);

  if (raw === null) return [];
  const design = await Effect.runPromise(readDesign(raw));

  return design.pages[0].layers;
}

async function openDesign(page: Page, file: DesignFile) {
  await page.getByLabel("Open file").setInputFiles({
    name: "boards.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect.poll(async () => (await savedLayers(page)).length).toBe(file.pages[0].layers.length);
  await page.evaluate(() => document.fonts.ready);
}

async function pasteText(page: Page, text: string) {
  await page.evaluate((source) => navigator.clipboard.writeText(source), text);
  await page.keyboard.press("ControlOrMeta+v");
}

for (const board of parityBoards) {
  test(
    board.name + " copied React CSS and Tailwind 4 render pixel-equal to the canvas",
    async ({ page, context, browser }, info) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.goto("/");
      await openDesign(page, makeFixture());
      const copied = await copyBoard(page, board.name);

      for (const code of [copied.react, copied.tailwind]) {
        expect(code).toContain("from Draftroom");
        expect(code).toMatch(/on [A-Z][a-z]{2} \d{1,2}, \d{4}/);
        expect(code).toContain("export default function () {");
        expect(code).not.toContain("min-w-[1px]");
        expect(code).not.toContain("opacity-[1]");
        expect(code).not.toContain("rounded-[0px]");
        expect(code).not.toContain("HiddenBox");
        expect(code).not.toContain("#FF0000");
      }

      expect(copied.tailwind).not.toContain("box-border");

      if (board.id === "paint-root") {
        expect(copied.react).toContain("var(--color-brand-ocean, #0369A1)");
        expect(copied.tailwind).toContain("var(--color-brand-ocean,#0369A1)");
      }

      await expectCanvasParity({ page, browser, info }, board, copied);
    },
  );
}

const boardNames: readonly CodeBoard[] = [
  "FlowPanels",
  "BorderPanels",
  "WordPanels",
  "DetailPanels",
  "LinkPanels",
  "PartPanels",
  "GradientPanels",
  "OverlapPanels",
];

for (const name of boardNames) {
  test(
    "every case in " + name + " looks the same in copied code",
    async ({ page, context, browser }, info) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.goto("/");
      await openDesign(page, codeBoardFile(name));
      const copied = await copyBoard(page, name);
      await expectCanvasParity({ page, browser, info }, { id: "board", name }, copied);
    },
  );
}

const round = (value: number) => Math.round(value * 100) / 100;

const limitsOf = (sizing: Layer["widthSizing"]) => [
  sizing?.mode ?? "fixed",
  sizing?.min ?? null,
  sizing?.max ?? null,
];

const paintOf = (fill: Layer["fill"]) => {
  if (Predicate.isString(fill)) return fill.toLowerCase();

  return isShaderFill(fill) ? fill : [fill.kind];
};

/** The four sides of a border. A side without a line has no color to show. */
const sidesOf = (border: NonNullable<Layer["border"]>) => {
  const { right, bottom, left } = border.sides ?? { right: border, bottom: border, left: border };

  return [border, right, bottom, left].map((edge) =>
    edge.width === 0 || edge.visible === false
      ? 0
      : [edge.width, edge.color.toLowerCase(), round(edge.opacity ?? 1), edge.style ?? "solid"],
  );
};

/** CSS has no opacity for a whole gradient, so copied code writes it into the colors. */
function strengthOf({ fill, fillOpacity = 1 }: Pick<Layer, "fill" | "fillOpacity">) {
  if (Predicate.isString(fill) || !("stops" in fill)) return { opacity: round(fillOpacity) };

  return {
    stops: fill.stops.map((stop) => [
      stop.position,
      stop.color.toLowerCase(),
      round(stop.opacity * fillOpacity),
    ]),
  };
}

/** The fills that show, front to back. Any of them may be the main one, so only their order counts. */
function fillsOf(layer: Layer) {
  const { fillStack } = layer;

  if (fillStack === undefined && layer.fillEnabled === false) return "off";
  const rows = [...(fillStack?.above ?? []), layer, ...(fillStack?.below ?? [])];

  // Copied code has no place for a fill that is off below or above others.
  return rows.flatMap((paint) =>
    paint.fillEnabled === false
      ? []
      : [
          {
            fill: paintOf(paint.fill),
            ...strengthOf(paint),
            blend: paint.fillBlendMode ?? "normal",
          },
        ],
  );
}

/** What a person would miss when a pasted layer lost it. Names, IDs and defaults may differ. */
function describeLayer(layer: Layer, parent: Layer | undefined) {
  const { layout, border, path } = layer;
  const type = typographyOf(layer);
  const stroke = visibleStroke(layer.textStroke);
  const line = type.underline?.enabled === false ? undefined : type.underline;
  const underline = visibleUnderlinePaint(line);
  const flows = parent?.layout !== undefined && parent.layout.direction !== "free";
  const placed = parent !== undefined && (!flows || layer.pins !== undefined);

  return {
    kind: layer.kind,
    place: placed ? [round(layer.x), round(layer.y)] : null,
    pinned: flows && layer.pins !== undefined,
    width: [
      ...limitsOf(layer.widthSizing),
      (layer.widthSizing?.mode ?? "fixed") === "fixed" ? round(layer.width) : null,
    ],
    height: [
      ...limitsOf(layer.heightSizing),
      (layer.heightSizing?.mode ?? "fixed") === "fixed" ? round(layer.height) : null,
    ],
    percents: [layer.widthSizing, layer.heightSizing].map((sizing) =>
      sizing?.mode === "relative" ? sizing.percent : null,
    ),
    shares: layer.pins?.shares ?? null,
    // Any fill in a stack may be the main one, so only their order counts.
    fills: fillsOf(layer),
    border: border === undefined ? null : [border.placement ?? "inside", ...sidesOf(border)],
    links: [layer.fillToken ?? null, layer.tokenBindings ?? null, layer.numberBindings ?? null],
    turn: [round(layer.rotation), layer.flipX === true, layer.flipY === true],
    look: [round(layer.opacity), layer.radius, layer.shadows?.length ?? 0],
    outline: layer.outline === undefined ? null : [layer.outline.width, layer.outline.offset ?? 0],
    layout:
      layout === undefined || layout.direction === "free"
        ? null
        : [
            layout.direction,
            layout.align,
            layout.justify,
            layout.gap,
            layout.padding,
            layout.paddingSides ?? null,
            layout.wrap?.enabled === true ? layout.wrap : null,
            layout.grid?.columns ?? null,
          ],
    cell: layer.gridCell ?? null,
    styles: activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled) ?? null,
    path:
      path === undefined ? null : [path.closed, path.nodes.map(({ x, y }) => [round(x), round(y)])],
    text:
      layer.kind === "Text"
        ? [
            layer.text,
            layer.fontSize,
            type.weight,
            type.align,
            type.transform,
            type.overflow,
            layer.textWrap ?? "normal",
            layer.keepWords === true,
            layer.verticalAlign ?? "top",
            stroke === undefined
              ? null
              : [
                  stroke.width,
                  stroke.color.toLowerCase(),
                  round(stroke.opacity ?? 1),
                  textStrokeOrderOf(stroke),
                ],
            visibleDecoration(type),
            [
              line?.thickness ?? null,
              line?.offset ?? null,
              line?.style ?? null,
              underline?.color.toLowerCase() ?? null,
              round(underline?.opacity ?? 1),
            ],
            (layer.runs ?? []).map((run) => [
              run.start,
              run.end,
              run.href ?? null,
              run.color?.toLowerCase() ?? null,
              round(run.colorOpacity ?? 1),
              run.italic ?? null,
              run.decoration ?? null,
            ]),
          ]
        : null,
  };
}

/** The visible layers below a root in reading order. */
function describeTree(
  layers: readonly Layer[],
  root: Layer,
  parent?: Layer,
): readonly ReturnType<typeof describeLayer>[] {
  return [
    describeLayer(root, parent),
    ...layers
      .filter((layer) => layer.parent === root.id && !layer.hidden)
      .flatMap((layer) => describeTree(layers, layer, root)),
  ];
}

for (const name of boardNames) {
  test("copied " + name + " paste back as the same layers", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    const file = codeBoardFile(name);
    const { layers } = file.pages[0];
    const [root] = layers;

    if (root === undefined) throw new Error("Missing board");
    await openDesign(page, {
      ...file,
      pages: [{ id: file.pages[0].id, name: file.pages[0].name, layers }],
    });
    const { react, tailwind } = await copyBoard(page, name);

    const { colorTokens = [], numberVariables = [], themeTokens = [] } = file;

    const pasteBack = async (code: string) => {
      await openDesign(page, { ...blankFile, colorTokens, numberVariables, themeTokens });
      await pasteText(page, code);
      await expect(page.locator('[data-kind="Frame"]').first()).toBeVisible();
      await expect(page.locator("output.status")).not.toContainText("omitted");
      await expect.poll(async () => (await savedLayers(page)).length).toBeGreaterThan(1);
      const pasted = await savedLayers(page);
      const [first] = pasted;

      if (first === undefined) throw new Error("Nothing was pasted");

      return describeTree(pasted, first);
    };

    expect(await pasteBack(react)).toEqual(describeTree(layers, root));
    expect(await pasteBack(tailwind)).toEqual(describeTree(layers, root));
  });
}

for (const [title, name] of [
  ["linked gradients", "GradientPanels"],
  ["stacks with a gap below zero", "OverlapPanels"],
] as const)
  test(
    title + " look the same in a downloaded HTML file and in copied CSS",
    async ({ page, context, browser }, info) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.goto("/");
      const file = codeBoardFile(name);
      await openDesign(page, file);
      await page.getByRole("button", { name, exact: true }).click();
      await page.getByLabel("Export format").selectOption("html");
      const pending = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download HTML", exact: true }).click();
      const path = info.outputPath("board.html");
      await (await pending).saveAs(path);

      await page.getByRole("button", { name: "Inspect CSS", exact: true }).click();
      const rules: string[] = [];

      await inTurn(file.pages[0].layers, async ({ name: layer }) => {
        await page.getByRole("button", { name: layer, exact: true }).click();
        const rule = page.getByLabel("Layer CSS", { exact: true });
        await expect(rule).toHaveValue(new RegExp("^\\.layer-" + layer.toLowerCase() + " "));
        rules.push(await rule.inputValue());
      });

      await page.keyboard.press("Shift+Escape");
      await page.getByRole("button", { name, exact: true }).click();
      await page.keyboard.press("Shift+Digit2");
      await page.keyboard.press("Shift+Digit0");
      await page.keyboard.press("Escape");
      const board = page.locator('[data-id="board"]');
      const canvas = await board.screenshot({ path: info.outputPath("canvas.png") });
      const { layers } = file.pages[0];

      const markup = (parent: LayerId | null): string =>
        layers
          .filter((layer) => layer.parent === parent)
          .map(
            ({ id, name: part }) =>
              '<div class="layer-' + part.toLowerCase() + '">' + markup(id) + "</div>",
          )
          .join("");

      const rendered = async (kind: string, load: (offline: Page) => Promise<void>) => {
        const offline = await browser.newPage({
          offline: true,
          viewport: { width: 1440, height: 900 },
        });

        try {
          await load(offline);
          await offline.addStyleTag({ content: "body { margin: 0; background: #ffffff; }" });

          return await offline
            .locator("body > *")
            .first()
            .screenshot({ path: info.outputPath(kind + ".png") });
        } finally {
          await offline.close();
        }
      };

      const fromHtml = await rendered("html", async (offline) => {
        await offline.goto(pathToFileURL(path).href);
      });

      const fromCss = await rendered("css", async (offline) => {
        await offline.setContent(markup(null));
        await offline.addStyleTag({ content: rules.join("\n") });
      });

      expectPixelParity(fromHtml, canvas, "HTML");
      expectPixelParity(fromCss, canvas, "copied CSS");
    },
  );

test("a downloaded HTML file opens with the same shaders under their borders", async ({
  page,
}, info) => {
  await page.goto("/");
  await openDesign(page, codeBoardFile("BorderPanels"));

  const shaders = async () =>
    (await savedLayers(page))
      .filter(({ fill }) => isShaderFill(fill))
      .map((layer) => describeLayer(layer, layer))
      .map(({ fills, border, look, styles }) => ({ fills, border, look, styles }));

  const original = await shaders();
  expect(original).toHaveLength(2);
  await page.getByRole("button", { name: "BorderPanels", exact: true }).click();
  await page.getByLabel("Export format").selectOption("html");
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download HTML", exact: true }).click();
  const path = info.outputPath("borders.html");
  await (await pending).saveAs(path);

  await openDesign(page, blankFile);
  await page.getByLabel("Open file").setInputFiles(path);
  await expect.poll(shaders).toEqual(original);
});

test("pasting Draftroom copied React CSS and Tailwind code back onto the canvas preserves layers", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  const fixture = makeFixture();
  await page.getByLabel("Open file").setInputFiles({
    name: "roundtrip.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await page.evaluate(() => document.fonts.ready);

  // Copy LayoutBoard as React CSS, paste into a fresh document (wait: same document keeps tokens!)
  await page.getByRole("button", { name: "PaintBoard", exact: true }).click();
  await page.keyboard.press("Alt+r");
  await expect(page.locator("output.status")).toHaveText("Copied React");

  // Paste React CSS copy onto canvas
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator("output.status")).not.toContainText("Nothing");
  await expect(page.locator("output.status")).not.toContainText("Invalid");
  await expect
    .poll(async () => (await savedLayers(page)).length)
    .toBeGreaterThan(fixture.pages[0].layers.length);

  // Copy TypePathBoard as Tailwind, paste onto canvas
  await page.getByRole("button", { name: "TypePathBoard", exact: true }).click();
  await page.keyboard.press("Alt+t");
  await expect(page.locator("output.status")).toHaveText("Copied Tailwind");

  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator("output.status")).not.toContainText("Nothing");
  await expect(page.locator("output.status")).not.toContainText("Invalid");

  const raw = await savedText(page);

  if (raw === null) throw new Error("Missing saved document");
  const design = await Effect.runPromise(readDesign(raw));
  const layers = design.pages[0].layers;

  // Verify the pasted PaintBoard retained the color token binding and gradients
  const tokenBound = layers.filter((layer) => layer.fillToken === brandToken);
  expect(tokenBound.length).toBeGreaterThanOrEqual(2);

  // Verify the pasted TypePathBoard preserved escaped text, spaces, and trailing blank line
  const pastedSpaces = layers.filter((layer) => layer.text === "  {A} & <b>   end  \nLine 2\n");
  expect(pastedSpaces.length).toBeGreaterThanOrEqual(2);
  expect(layers.filter((layer) => layer.path !== undefined)).toHaveLength(2);
});

test("pasted code brings its remote images, and names what it leaves out", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route("https://example.test/**", (route) =>
    route.fulfill({
      contentType: "image/png",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: Buffer.from(samplePngDataUrl.slice(samplePngDataUrl.indexOf(",") + 1), "base64"),
    }),
  );
  await page.goto("/");
  await openDesign(page, blankFile);

  const source = `export default function () {
  return (
    <div className="flex w-80 h-40 gap-3 bg-white prose">
      <div className="size-20 bg-[url(https://example.test/cover.png)] bg-cover" />
      <img src="https://example.test/hero.png" style={{ width: 60, height: 40, objectFit: 'cover' }} />
    </div>
  );
}
`;

  await pasteText(page, source);
  await expect.poll(async () => (await savedLayers(page)).length).toBe(3);
  const [, cover, hero] = await savedLayers(page);

  for (const layer of [cover, hero])
    expect(layer?.fill).toMatchObject({ kind: "image", src: samplePngDataUrl, width: 2 });
  await expect(page.locator("output.status")).toContainText("Some HTML omitted");
});

test("a pasted drawing cannot run scripts or load pictures by itself", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const direct: string[] = [];
  // The importer fetches a picture as data. Anything else was started by the pasted element.
  await context.route("https://example.test/**", (route) => {
    if (route.request().resourceType() !== "fetch") direct.push(route.request().url());

    return route.abort();
  });
  await page.goto("/");

  const media =
    '<img src="https://example.test/a.png" srcset="https://example.test/b.png 2x" onerror="document.title=1">' +
    '<video src="https://example.test/c.mp4" onerror="document.title=1"></video>';

  const drawing = (style: string) =>
    `<svg style="${style}" width="10" height="10"><foreignObject>${media}</foreignObject><path d="M0 0L5 5"/></svg>`;

  const title = await page.title();

  await openDesign(page, blankFile);
  await pasteText(page, "<div>" + drawing("") + "</div>");
  await expect.poll(async () => (await savedLayers(page)).length).toBeGreaterThan(0);
  const before = (await savedLayers(page)).length;
  await pasteText(page, drawing("left: 1px"));
  await expect.poll(async () => (await savedLayers(page)).length).toBeGreaterThan(before);
  // A picture that fails reports it in a later task.
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const image = new Image();
        image.addEventListener("error", resolve);
        image.src = "data:image/png,";
      }),
  );

  expect(direct).toEqual([]);
  expect(await page.title()).toBe(title);
});

test("prose and ordinary source files paste as words, not as markup", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await openDesign(page, blankFile);

  const prose = "If a < b and c > d, use <b>bold</b> text.";
  const python = "def render(a, b):\n    return a < b\n\nprint('<div>hi</div>')";

  const component =
    "import { useState } from 'react';\nexport function Counter() {\n  const [n, set] = useState(0);\n  return <button onClick={() => set(n + 1)}>{n}</button>;\n}";

  const words = page.locator('[data-kind="Text"]');

  await pasteText(page, prose);
  await expect(words).toHaveCount(1);
  await pasteText(page, python);
  await expect(words).toHaveCount(2);
  await pasteText(page, component);
  await expect(words).toHaveCount(3);
  await pasteText(page, "<p>Markup</p>");
  await expect(words).toHaveCount(4);

  await expect
    .poll(async () => (await savedLayers(page)).map((layer) => layer.text))
    .toEqual([prose, python, component, "Markup"]);
});
