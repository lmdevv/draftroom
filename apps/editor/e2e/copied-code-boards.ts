import {
  ColorTokenId,
  LayerId,
  NumberVariableId,
  PageId,
  SafeUrl,
  ThemeTokenId,
  defaultShaderFill,
  newLayer,
  typographyOf,
  type DesignFile,
  type Layer,
  type VectorPath,
} from "@draftroom/core";
import { Schema, Struct } from "effect";

/** A 2x2 image with a red, a green, a blue and a yellow pixel. */
export const samplePngDataUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAGklEQVR4nGP4z8DwH4j/AwEjEwMDwwIGBgYACfECf1Q+84MAAAAASUVORK5CYII=";

type Box = Pick<Layer, "x" | "y" | "width" | "height">;

type Paint = Partial<Omit<Layer, "id" | "kind" | "name" | "parent" | keyof Box>>;

type Panel = (place: Pick<Box, "x" | "y">) => readonly Layer[];

type Row = NonNullable<Layer["layout"]>;

type Outline = VectorPath;

const panelSize = { width: 200, height: 140 };

const gutter = 12;

const at = (x: number, y: number, width = 60, height = 40): Box => ({ x, y, width, height });

const layer = (
  kind: Layer["kind"],
  id: string,
  parent: string,
  box: Partial<Box>,
  paint: Paint,
): Layer => ({
  ...newLayer(LayerId.make(id), kind, { ...at(0, 0), ...box }, LayerId.make(parent)),
  name: id,
  ...paint,
});

const rect = (id: string, parent: string, box: Partial<Box> = {}, paint: Paint = {}) =>
  layer("Rectangle", id, parent, box, { fill: "#3366cc", ...paint });

const green: Paint = { fill: "#228844" };

const frame = (id: string, parent: string, box: Partial<Box> = {}, paint: Paint = {}) =>
  layer("Frame", id, parent, box, { fill: "#ffcc66", ...paint });

const words = (
  id: string,
  parent: string,
  text: string,
  box: Partial<Box> = {},
  paint: Paint = {},
  type: Partial<NonNullable<Layer["typography"]>> = {},
) =>
  layer("Text", id, parent, box, {
    text,
    fill: "#112233",
    fontSize: 14,
    typography: {
      ...typographyOf({ bold: false }),
      family: "Inter Variable",
      weight: 500,
      lineHeight: "auto",
      letterSpacing: "0px",
      ...type,
    },
    ...paint,
  });

const size = (
  mode: "fixed" | "hug" | "fill",
  min: number | null = null,
  max: number | null = null,
) => ({ mode, min, max });

const hug = { widthSizing: size("hug"), heightSizing: size("hug") };

type Spacing = Partial<Pick<Row, "align" | "gap" | "padding" | "wrap">>;

const packing = { align: "start", justify: "start", gap: 0, padding: 0 } as const;

const row = (extra: Spacing = {}): Row => ({ direction: "row", ...packing, ...extra });

const column: Row = { direction: "column", ...packing };

const cells: Row = {
  direction: "grid",
  ...packing,
  gap: 8,
  padding: 8,
  grid: { columns: "repeat(2, 1fr)", rows: "auto", rowGap: 6, autoFlow: "row" },
};

const spread = { x: 0, y: 0, blur: 0, spread: 12, color: "#cc0000", opacity: 1 };

/** A white frame that holds one case. */
const panel =
  (name: string, paint: Paint, children: readonly Layer[]): Panel =>
  (place) => [
    layer("Frame", name, "board", { ...place, ...panelSize }, { fill: "#ffffff", ...paint }),
    ...children,
  ];

const pinned = { pins: { horizontal: "start", vertical: "start" } } as const;

const none = { width: 0, color: "#aa0000" };

const line = { width: 8, color: "#aa0000" };

const thin = { width: 3, color: "#0000aa" };

const shown = { fillEnabled: true, fillOpacity: 1 };

const photo = {
  kind: "image",
  src: samplePngDataUrl,
  width: 2,
  height: 2,
  fit: "fill",
} as const;

const fade: Layer["fill"] = {
  kind: "linear",
  angle: 90,
  stops: [
    { position: 0, color: "#ff0000", opacity: 1 },
    { position: 100, color: "#00ccff", opacity: 1 },
  ],
};

const flow: readonly Panel[] = [
  panel(
    "uneven",
    {
      layout: {
        ...row({ gap: 6, padding: 4 }),
        paddingSides: { right: 12, bottom: 20, left: 28 },
      },
    },
    [
      rect("uneven-a", "uneven", { width: 40 }, { heightSizing: size("fill") }),
      rect("uneven-b", "uneven", {}, { widthSizing: size("fill"), ...green }),
    ],
  ),
  panel("shrink", { layout: row() }, [
    rect("shrink-a", "shrink", { width: 120 }),
    frame("shrink-b", "shrink", {}, { widthSizing: size("fill"), layout: row({ padding: 8 }) }),
    rect("shrink-c", "shrink-b", { width: 130 }, green),
    rect("shrink-d", "shrink", { width: 30 }),
  ]),
  panel("tall", { layout: column }, [
    rect("tall-a", "tall", { height: 80 }),
    frame("tall-b", "tall", { width: 100 }, { heightSizing: size("fill"), layout: column }),
    rect("tall-c", "tall-b", { height: 110 }, green),
    rect("tall-d", "tall", { height: 20 }),
  ]),
  panel("above", { layout: row({ padding: 24 }) }, [
    rect(
      "above-a",
      "above",
      { width: 70, height: 70 },
      { opacity: 0.9, shadows: [{ ...spread, inset: false, visible: true }] },
    ),
    rect("above-b", "above", { width: 70, height: 70 }, green),
  ]),
  panel("turned", { layout: row({ padding: 32 }) }, [
    rect("turned-a", "turned", { width: 70 }, { rotation: 45 }),
    rect("turned-b", "turned", { width: 60, height: 70 }, green),
  ]),
  panel("cells", { layout: cells }, [
    frame("cells-a", "cells", {}, { ...hug, layout: row({ padding: 6 }) }),
    words("cells-b", "cells-a", "Tag", {}, hug),
    rect("cells-c", "cells", {}, green),
    rect(
      "cells-d",
      "cells",
      { height: 30 },
      { gridCell: { column: "span 2", row: "auto" }, widthSizing: size("fill") },
    ),
  ]),
  panel(
    "wrapped",
    { layout: row({ gap: 6, padding: 8, wrap: { enabled: true, gap: 14, align: "start" } }) },
    [70, 80, 50, 60].map((width, index) =>
      rect("wrapped-" + String(index), "wrapped", { width, height: 30 }, index % 2 ? green : {}),
    ),
  ),
  panel("pinned", { layout: row({ gap: 8, padding: 8 }) }, [
    rect("pinned-a", "pinned", { x: 20, y: 20, width: 100 }, { ...pinned, fill: "#aa2288" }),
    rect("pinned-b", "pinned", { height: 80 }),
    rect("pinned-c", "pinned", { height: 80 }, green),
  ]),
  panel("limits", { layout: row({ gap: 8, padding: 8 }) }, [
    rect("limits-a", "limits", {}, { widthSizing: size("fill", null, 30) }),
    rect("limits-b", "limits", {}, { ...green, widthSizing: size("fill", 90) }),
    frame(
      "limits-c",
      "limits",
      {},
      { widthSizing: size("hug", 40), heightSizing: size("hug", 70), layout: row() },
    ),
    rect("limits-d", "limits-c", { width: 10, height: 10 }),
  ]),
  panel("letters", { layout: row({ align: "baseline", gap: 8, padding: 10 }) }, [
    words("letters-a", "letters", "Big", {}, { ...hug, fontSize: 36 }),
    frame("letters-b", "letters", {}, { ...hug, layout: row({ padding: 8 }) }),
    words("letters-c", "letters-b", "small", {}, hug),
    words("letters-d", "letters", "two\nlines", {}, hug),
  ]),
];

const star = (nodes: Outline["nodes"], extra: Partial<Outline> = {}): Outline => ({
  width: 80,
  height: 60,
  closed: true,
  nodes,
  ...extra,
});

const borders: readonly Panel[] = [
  panel("tip", {}, [
    layer("Path", "tip-a", "tip", at(60, 60, 80, 60), {
      fill: "#facc15",
      border: { width: 8, color: "#0f172a", placement: "center" },
      path: star(
        [
          { x: 40, y: 11 },
          { x: 50, y: 49 },
          { x: 30, y: 49 },
        ],
        { lineJoin: "miter" },
      ),
    }),
  ]),
  panel("inside", { layout: row({ padding: 8, gap: 6 }), border: { width: 6, color: "#aa0000" } }, [
    rect("inside-a", "inside", { width: 40 }),
    frame(
      "inside-b",
      "inside",
      { width: 80, height: 80 },
      { border: { width: 5, color: "#0000aa" }, radius: 14 },
    ),
    rect("inside-c", "inside-b", { x: 4, y: 4, width: 90 }, green),
  ]),
  panel("corners", {}, [
    // The corners do not fit the box, and only one side has a border.
    frame("corners-a", "corners", at(10, 10, 80, 60), {
      border: { width: 12, color: "#aa0000", sides: { right: none, bottom: none, left: none } },
      radius: 999,
    }),
    rect("corners-b", "corners-a", { width: 80, height: 60 }, green),
    // One corner takes most of a side, so the browser shrinks all four.
    frame("corners-c", "corners", at(104, 10, 80, 60), {
      border: { width: 8, color: "#0000aa" },
      radius: { topLeft: 80, topRight: 10, bottomRight: 10, bottomLeft: 10 },
    }),
    rect("corners-d", "corners-c", { width: 80, height: 60 }, green),
    frame("corners-e", "corners", at(16, 86, 70, 40), {
      border: { width: 10, color: "#aa0000", placement: "center" },
      radius: 16,
    }),
    rect("corners-f", "corners-e", { width: 70, height: 40 }, green),
  ]),
  panel("sides", {}, [
    frame("sides-a", "sides", at(10, 10, 80, 50), {
      border: { ...line, visible: false, sides: { right: line, bottom: thin, left: line } },
      radius: 12,
    }),
    rect("sides-b", "sides-a", { width: 80, height: 50 }, green),
    rect("sides-c", "sides", at(110, 16, 70, 44), {
      border: {
        ...line,
        placement: "outside",
        sides: { right: { ...line, visible: false }, bottom: line, left: line },
      },
    }),
    rect("sides-d", "sides", at(16, 80, 70, 44), {
      border: {
        ...line,
        placement: "center",
        sides: { right: line, bottom: { ...line, visible: false }, left: thin },
      },
    }),
    rect("sides-e", "sides", at(110, 80, 70, 44), {
      border: {
        ...line,
        sides: { right: line, bottom: line, left: { ...line, visible: false } },
      },
    }),
  ]),
  panel("blended", {}, [
    rect("blended-a", "blended", at(10, 10, 80, 50), {
      fill: "#ff8800",
      fillOpacity: 0.7,
      fillBlendMode: "multiply",
      fillStack: { above: [], below: [{ ...shown, fill: fade }] },
    }),
    rect("blended-b", "blended", at(104, 10, 80, 50), {
      fill: "#2266cc",
      fillStack: {
        above: [
          { ...shown, fill: fade, fillOpacity: 0.5, fillBlendMode: "screen" },
          { ...shown, fill: "#00aa66", fillEnabled: false, fillBlendMode: "darken" },
          { ...shown, fill: photo, fillBlendMode: "difference" },
        ],
        below: [],
      },
      border: { width: 6, color: "#000000", opacity: 0.4 },
      radius: 10,
    }),
    words("blended-c", "blended", "Blended", at(10, 76, 174, 50), {
      fontSize: 36,
      fill: "#ff8800",
      fillBlendMode: "color-burn",
      fillStack: { above: [], below: [{ ...shown, fill: fade }] },
    }),
  ]),
  panel("photo", {}, [
    rect("photo-a", "photo", at(10, 10, 80, 60), {
      border: { width: 8, color: "#000000", opacity: 0.4 },
      fill: { kind: "image", src: samplePngDataUrl, width: 2, height: 2, fit: "contain" },
    }),
    rect("photo-b", "photo", at(104, 10, 80, 60), {
      border: { width: 6, color: "#00aa00", placement: "center" },
      fill: {
        kind: "image",
        src: samplePngDataUrl,
        width: 2,
        height: 2,
        fit: "cover",
        crop: { x: -0.2, y: 0, width: 1.5, height: 1.2 },
      },
      fillOpacity: 0.6,
      radius: 14,
    }),
    rect("photo-c", "photo", at(10, 80, 174, 40), {
      border: { width: 8, color: "#000000", opacity: 0.4 },
      fill: {
        kind: "linear",
        angle: 90,
        stops: [
          { position: 0, color: "#ff0000", opacity: 1, hint: 20 },
          { position: 100, color: "#0000ff", opacity: 1 },
        ],
      },
    }),
  ]),
  panel("outside", { layout: row({ padding: 20, gap: 10 }) }, [
    frame(
      "outside-a",
      "outside",
      {},
      {
        widthSizing: size("fill"),
        heightSizing: size("hug"),
        border: { width: 6, color: "#0000aa", placement: "outside" },
        layout: row({ padding: 5 }),
        radius: 12,
      },
    ),
    rect("outside-b", "outside-a"),
    rect("outside-c", "outside-a", { x: 40, y: 10 }, { ...green, ...pinned }),
  ]),
  panel("flipped", {}, [
    layer("Path", "flipped-a", "flipped", at(20, 40, 80, 60), {
      ...green,
      flipX: true,
      rotation: 20,
      path: star([
        { x: 0, y: 0 },
        { x: 80, y: 20 },
        { x: 10, y: 60 },
      ]),
    }),
    rect("flipped-b", "flipped", at(120, 30, 50, 70), {
      flipY: true,
      fill: {
        kind: "linear",
        angle: 0,
        stops: [
          { position: 0, color: "#ff0000", opacity: 1 },
          { position: 100, color: "#ffff00", opacity: 1 },
        ],
      },
    }),
  ]),
  panel("spill", { overflow: "visible" }, [
    // Its nodes lie outside its own box, where an SVG would cut them off.
    layer("Path", "spill-a", "spill", at(60, 40, 80, 60), {
      fill: "#aa2288",
      path: star([
        { x: -20, y: -16 },
        { x: 96, y: 10 },
        { x: 30, y: 76 },
      ]),
    }),
  ]),
  panel("hollow", {}, [
    rect("hollow-a", "hollow", at(16, 16, 80, 60), {
      fillEnabled: false,
      border: { width: 2, color: "#0000ff", style: "dashed" },
    }),
    rect("hollow-b", "hollow", at(110, 16, 70, 60), { fillEnabled: false }),
    rect("hollow-c", "hollow", at(110, 90, 60, 30), {
      outline: { width: 3, color: "#000000", style: "solid", offset: -6, enabled: true },
    }),
  ]),
  panel("layers", {}, [
    rect("layers-a", "layers", at(16, 16, 80, 60), {
      fill: "#ffcc66",
      fillStack: {
        above: [{ fill: "#ff0000", fillEnabled: true, fillOpacity: 0.3 }],
        below: [],
      },
    }),
    layer("Ellipse", "layers-b", "layers", at(110, 16, 70, 60), {
      ...green,
      border: { width: 4, color: "#112233", placement: "outside" },
    }),
  ]),
  panel("texture", {}, [
    rect("texture-a", "texture", at(20, 20, 100, 80), {
      border: { width: 6, color: "#000000" },
      fill: { ...defaultShaderFill("paper-texture"), speed: 0 },
    }),
    rect("texture-b", "texture", at(136, 30, 50, 60), {
      border: { width: 10, color: "#0000aa", placement: "center" },
      fill: { ...defaultShaderFill("paper-texture"), speed: 0 },
      radius: 12,
    }),
  ]),
];

const docs = Schema.decodeSync(SafeUrl)("https://example.com/?a&amp;b=1&copy=2");

const writing: readonly Panel[] = [
  panel("long", {}, [
    words("long-a", "long", "Internationalization of words", at(10, 10, 80, 50), {
      keepWords: true,
    }),
    words("long-b", "long", "Never wrapped long label", at(10, 80, 80, 30), { textWrap: "none" }),
  ]),
  panel("cut", {}, [
    words(
      "cut-a",
      "cut",
      "first line\nsecond line that is long",
      at(10, 10, 140, 24),
      {},
      {
        overflow: "ellipsis",
      },
    ),
    words(
      "cut-b",
      "cut",
      "clipped words here and more of them",
      at(20, 60, 110, 36),
      { border: { width: 6, color: "#aa0000", placement: "outside" } },
      { overflow: "clip" },
    ),
  ]),
  panel("clamped", {}, [
    words(
      "clamped-a",
      "clamped",
      "One two three four five six seven eight nine ten eleven",
      at(10, 10, 80, 100),
      {},
      { overflow: "clamp", lines: 2 },
    ),
    words(
      "clamped-b",
      "clamped",
      "One two three four five six seven eight nine",
      at(108, 20, 80, 40),
      { heightSizing: size("hug"), border: { width: 6, color: "#aa0000", placement: "outside" } },
      { overflow: "clamp", lines: 2 },
    ),
    words(
      "clamped-c",
      "clamped",
      "Short",
      at(10, 112, 80, 24),
      {},
      { overflow: "clamp", lines: 1 },
    ),
    words(
      "clamped-d",
      "clamped",
      "Middle",
      at(108, 84, 80, 44),
      { verticalAlign: "middle" },
      { overflow: "clamp", lines: 1 },
    ),
  ]),
  panel("boxed", {}, [
    words(
      "boxed-a",
      "boxed",
      "Boxed words",
      at(10, 10, 140, 44),
      { border: { width: 5, color: "#aa0000" }, verticalAlign: "middle" },
      { align: "center" },
    ),
    words(
      "boxed-b",
      "boxed",
      "Text in a border that is long",
      at(10, 70, 140, 44),
      { border: { width: 5, color: "#aa0000" } },
      { overflow: "ellipsis" },
    ),
  ]),
  panel("parts", {}, [
    words("parts-a", "parts", "Hello big world and a link end", at(10, 10, 150, 90), {
      runs: [
        { start: 0, end: 5, weight: 800, color: "#cc0000" },
        { start: 6, end: 9, italic: true, decoration: "underline" },
        { start: 22, end: 26, href: docs, decoration: "underline" },
      ],
    }),
  ]),
  panel("spaces", {}, [
    words("spaces-a", "spaces", "a b\tc  d", at(10, 10, 160, 24)),
    words("spaces-b", "spaces", "ends with space ", at(10, 40, 80, 40), {}, { align: "right" }),
    words("spaces-c", "spaces", "C:\\new {x} &nbsp; \u00a0y", at(10, 90, 180, 24)),
  ]),
  panel("tabs", {}, [
    // Tabs of the width that Tailwind sets would end at another place.
    words("tabs-a", "tabs", "ab\tcd", at(10, 10, 160, 24)),
    words("tabs-b", "tabs", "one\ttwo\nthree\tfour", at(10, 50, 160, 44)),
  ]),
  panel("styled", { otherStyles: { "word-spacing": "9px" } }, [
    words("styled-a", "styled", "inherits css", at(10, 10, 160, 24)),
    words("styled-b", "styled", "columns of text in two", at(10, 40, 170, 60), {
      otherStyles: { "column-count": "2" },
    }),
  ]),
  panel("capitals", {}, [
    words("capitals-a", "capitals", "early", at(10, 10, 60, 24), {}, { transform: "capitalize" }),
    words("capitals-b", "capitals", "late", at(80, 10, 60, 24), {}, { transform: "capitalize" }),
    words("capitals-c", "capitals", "Stacked", at(10, 50, 140, 40), {
      fontSize: 24,
      fill: "#0000ff",
      fillStack: {
        above: [{ fill: "#00aa00", fillEnabled: true, fillOpacity: 0.5 }],
        below: [],
      },
    }),
  ]),
  panel("filled", { layout: row({ align: "center", gap: 10, padding: 10 }) }, [
    rect("filled-a", "filled", { width: 30, height: 30 }),
    words(
      "filled-b",
      "filled",
      "Fills the row and wraps",
      {},
      {
        widthSizing: size("fill"),
        heightSizing: size("hug"),
      },
    ),
  ]),
];

const bands = {
  right: "linear-gradient(to right, black 50%, transparent 50%)",
  up: "linear-gradient(to top, black 50%, transparent 50%)",
};

const details: readonly Panel[] = [
  panel("masks", {}, [
    rect("masks-a", "masks", at(10, 10, 80, 50), {
      otherStyles: {
        "mask-image": bands.right + ", " + bands.up,
        "mask-composite": "intersect",
      },
    }),
    rect("masks-b", "masks", at(100, 10, 80, 50), {
      ...green,
      otherStyles: {
        "mask-image": 'url("' + samplePngDataUrl + '")',
        "mask-mode": "luminance",
        "mask-position": "10px 5px",
        "mask-repeat": "no-repeat",
        "mask-size": "40px 30px",
      },
    }),
    rect("masks-c", "masks", at(10, 70, 80, 50), {
      otherStyles: { "clip-path": 'path("M 0 0 L 80 10 L 40 50 Z")' },
    }),
    rect("masks-d", "masks", at(100, 70, 80, 50), {
      otherStyles: { "clip-path": "polygon(50% 0%, 100% 100%, 0% 100%)" },
    }),
  ]),
  panel("switches", {}, [
    rect("switches-a", "switches", at(10, 10, 80, 50), {
      otherStyles: { "clip-path": "circle(20px)", "mask-image": bands.right },
      otherStylesDisabled: ["mask-image"],
    }),
    rect("switches-b", "switches", at(100, 10, 80, 50), {
      otherStyles: { "clip-path": "circle(20px)" },
      otherStylesDisabled: ["clip-path"],
    }),
  ]),
  panel("strokes", {}, [
    words("strokes-a", "strokes", "Above", at(10, 10, 160, 50), {
      fontSize: 36,
      fill: "#ffcc00",
      textStroke: { width: 4, color: "#aa0000", opacity: 0.6, order: "above" },
    }),
    words("strokes-b", "strokes", "Below", at(10, 70, 160, 50), {
      fontSize: 36,
      fill: "#ffcc00",
      textStroke: { width: 4, color: "#aa0000" },
    }),
  ]),
  panel("lines", {}, [
    words(
      "lines-a",
      "lines",
      "Faded line",
      at(10, 10, 160, 30),
      { fontSize: 20 },
      {
        decoration: "underline",
        underline: { color: "#cc0000", opacity: 0.4, thickness: 3, offset: 4, style: "dashed" },
      },
    ),
    words(
      "lines-b",
      "lines",
      "Color off",
      at(10, 45, 160, 30),
      { fontSize: 20 },
      { decoration: "underline", underline: { color: "#cc0000", colorEnabled: false } },
    ),
    words(
      "lines-c",
      "lines",
      "Line off",
      at(10, 75, 160, 30),
      { fontSize: 20 },
      { decoration: "underline", underline: { color: "#cc0000", enabled: false } },
    ),
    words(
      "lines-d",
      "lines",
      "Only one word",
      at(10, 105, 160, 30),
      {
        fontSize: 20,
        runs: [{ start: 0, end: 4, decoration: "underline", color: "#cc0000", colorOpacity: 0.5 }],
      },
      { underline: { color: "#0000cc", opacity: 0.4, thickness: 3 } },
    ),
  ]),
];

const token = (id: string) => ThemeTokenId.make(id);

const sea = ColorTokenId.make("sea");

const reef = ColorTokenId.make("reef");

const tall = NumberVariableId.make("tall");

const lap = NumberVariableId.make("lap");

// Tailwind has sizes such as "md" of its own, which win on a page without the theme of the file.
const tokens = {
  colorTokens: [
    { id: sea, name: "Sea", value: "#22646f" },
    { id: reef, name: "Reef", value: "color(display-p3 0.95 0.3 0.15)" },
  ],
  numberVariables: [
    { id: tall, name: "Tall", value: 70 },
    { id: lap, name: "Lap", value: -14 },
  ],
  themeTokens: [
    { id: token("half"), name: "Half", kind: "opacity", value: 50 },
    { id: token("dim"), name: "Dim", kind: "opacity", value: 35 },
    { id: token("soft"), name: "Medium", kind: "radius", value: 8 },
    { id: token("round"), name: "Large", kind: "radius", value: 20 },
    { id: token("near"), name: "Near", kind: "spacing", value: 6 },
    { id: token("far"), name: "Far", kind: "spacing", value: 14 },
    { id: token("card"), name: "Card", kind: "container", value: 150 },
    { id: token("slim"), name: "Slim", kind: "container", value: 90 },
    { id: token("brand"), name: "Brand", kind: "fontFamily", value: "Inter Variable" },
    { id: token("loud"), name: "Loud", kind: "fontWeight", value: 640 },
    { id: token("body"), name: "Body", kind: "fontSize", value: 15 },
    { id: token("auto"), name: "Automatic", kind: "lineHeight", value: "auto" },
    { id: token("airy"), name: "Wide", kind: "letterSpacing", value: "2%" },
  ],
} satisfies Partial<DesignFile>;

const linked: readonly Panel[] = [
  panel("card", { layout: row({ gap: 14, padding: 14 }) }, [
    frame(
      "card-a",
      "card",
      { width: 150, height: 70 },
      {
        fill: "#22646f",
        fillToken: sea,
        fillOpacity: 0.35,
        opacity: 0.5,
        radius: 8,
        border: { width: 4, color: "#aa0000", placement: "center" },
        widthSizing: size("fixed", 90, 150),
        layout: row({ gap: 6, padding: 14, wrap: { enabled: true, gap: 14, align: "start" } }),
        numberBindings: { height: tall },
        tokenBindings: {
          opacity: token("half"),
          fillOpacity: token("dim"),
          radius: token("soft"),
          padding: token("far"),
          gap: token("near"),
          lineGap: token("far"),
          width: token("card"),
          minWidth: token("slim"),
          maxWidth: token("card"),
        },
      },
    ),
    rect("card-b", "card-a", { width: 40, height: 16 }),
    rect("card-c", "card-a", { width: 50, height: 16 }, green),
  ]),
  panel("edges", { layout: { ...cells, gap: 14, padding: 0 } }, [
    rect("edges-a", "edges", at(0, 0, 80, 50), {
      radius: { topLeft: 8, topRight: 20, bottomRight: 0, bottomLeft: 3 },
      tokenBindings: { topLeft: token("soft"), topRight: token("round") },
    }),
    rect("edges-b", "edges", at(0, 0, 80, 50), {
      fillOpacity: 0.5,
      fillBlendMode: "multiply",
      fillStack: { above: [], below: [{ ...shown, fill: fade }] },
      tokenBindings: { fillOpacity: token("half") },
    }),
  ]),
  panel("type", {}, [
    words(
      "type-a",
      "type",
      "Linked type in two lines of words",
      at(10, 10, 170, 60),
      {
        fontSize: 15,
        fill: "#22646f",
        fillToken: sea,
        fillOpacity: 0.5,
        tokenBindings: {
          fillOpacity: token("half"),
          fontFamily: token("brand"),
          fontWeight: token("loud"),
          fontSize: token("body"),
          lineHeight: token("auto"),
          letterSpacing: token("airy"),
        },
      },
      { weight: 640, letterSpacing: "2%" },
    ),
  ]),
];

/** Linked colors that show what is behind them, in each of the spaces a gradient can mix in. */
const linkedStops = {
  srgb: [
    { color: "#22646f", colorToken: sea, opacity: 0.4 },
    { color: "#ffcc00", opacity: 1 },
  ],
  p3: [
    { color: "color(display-p3 0.95 0.3 0.15)", colorToken: reef, opacity: 0.4 },
    { color: "#22646f", colorToken: sea, opacity: 0.9 },
  ],
  oklab: [
    { color: "#22646f", colorToken: sea, opacity: 0.4 },
    { color: "#ffcc00", opacity: 1 },
  ],
} as const;

const gradientKinds = {
  linear: { kind: "linear", angle: 90 },
  radial: { kind: "radial", x: 40, y: 50, contour: "ellipse" },
  conic: { kind: "conic", x: 50, y: 50, angle: 30 },
} as const;

function linkedGradient(
  kind: keyof typeof gradientKinds,
  space: keyof typeof linkedStops,
): Layer["fill"] {
  const [from, to] = linkedStops[space];

  return {
    ...gradientKinds[kind],
    ...(space === "oklab" && { mix: space }),
    // It ends where it starts. Rounding decides on which side of the hard edge of a cone a pixel is.
    stops: [
      { ...from, position: 0 },
      { ...to, position: 50 },
      { ...from, position: 100 },
    ],
  };
}

/** A linked gradient as the only fill, at half strength, and above another fill. */
const gradients: readonly Panel[] = Struct.keys(gradientKinds).flatMap((kind) =>
  Struct.keys(linkedStops).map((space) => {
    const name = kind + "-" + space;
    const fill = linkedGradient(kind, space);

    return panel(name, {}, [
      rect(name + "-own", name, at(10, 10, 84, 54), { fill }),
      rect(name + "-half", name, at(106, 10, 84, 54), { fill, fillOpacity: 0.5 }),
      rect(name + "-stack", name, at(10, 76, 180, 54), {
        fill: "#8899cc",
        fillStack: { above: [{ fill, fillEnabled: true, fillOpacity: 0.7 }], below: [] },
      }),
    ]);
  }),
);

const share = (percent: number, min: number | null = null, max: number | null = null) => ({
  mode: "relative" as const,
  percent,
  min,
  max,
});

const between = (start: number, end: number) => ({ start, end });

const spanX = {
  pins: { horizontal: "scale", vertical: "start", shares: { horizontal: between(10, 30) } },
} as const;

const spanBoth = {
  pins: {
    horizontal: "scale",
    vertical: "scale",
    shares: { horizontal: between(10, 30), vertical: between(10, 20) },
  },
} as const;

const wedge = (width: number, height: number): Paint => ({
  fill: "#aa2288",
  path: {
    closed: true,
    width,
    height,
    nodes: [
      { x: 0, y: height },
      { x: width / 2, y: 0 },
      { x: width, y: height },
    ],
  },
});

const parts: readonly Panel[] = [
  panel("halves", { layout: row({ gap: 8, padding: 20 }) }, [
    rect("halves-a", "halves", { width: 80 }, { widthSizing: share(50) }),
    rect(
      "halves-b",
      "halves",
      { width: 40, height: 100 },
      { ...green, widthSizing: share(25), heightSizing: share(100) },
    ),
  ]),
  // CSS would shrink these two to fit. The canvas lets them overflow.
  panel("over", { layout: row(), overflow: "hidden" }, [
    rect("over-a", "over", { width: 120 }, { widthSizing: share(60) }),
    rect("over-b", "over", { width: 120 }, { ...green, widthSizing: share(60) }),
  ]),
  panel("limited", { layout: column }, [
    rect("limited-a", "limited", { width: 60 }, { widthSizing: share(80, null, 60) }),
    rect("limited-b", "limited", { width: 90 }, { ...green, widthSizing: share(10, 90) }),
  ]),
  panel("loose", { border: { width: 10, color: "#aa0000" } }, [
    rect("loose-a", "loose", at(10, 10, 45, 60), {
      widthSizing: share(25),
      heightSizing: share(50),
    }),
    words("loose-b", "loose", "Three words here", at(70, 10, 90, 60), { widthSizing: share(50) }),
  ]),
  panel("spans", {}, [
    rect("spans-a", "spans", at(20, 14, 120, 98), spanBoth),
    frame("spans-b", "spans", at(20, 20, 120, 40), spanX),
    rect("spans-c", "spans-b", at(0, 5, 72, 20), {
      ...green,
      pins: { horizontal: "scale", vertical: "start", shares: { horizontal: between(0, 40) } },
    }),
    rect("spans-d", "spans", at(20, 80, 50, 20), {
      ...green,
      ...spanX,
      widthSizing: size("fixed", null, 50),
    }),
  ]),
  panel("drawn", {}, [
    layer("Path", "drawn-a", "drawn", at(20, 14, 120, 98), { ...wedge(120, 98), ...spanBoth }),
    layer("Path", "drawn-b", "drawn", at(130, 10, 50, 40), {
      ...wedge(50, 40),
      widthSizing: share(25),
    }),
  ]),
  panel("beside", { layout: row({ padding: 10 }) }, [
    rect("beside-a", "beside", {}, green),
    rect("beside-b", "beside", at(20, 30, 120, 40), spanX),
  ]),
];

const ring = { border: { width: 3, color: "#ffffff" } } as const;

const colors = ["#3366cc", "#228844", "#cc5533", "#8844aa", "#22646f"] as const;

/** Some boxes that lie over each other wherever the gap is below zero. */
const several = (count: number, parent: string, box: Partial<Box>, paint: Paint = ring) =>
  colors
    .slice(0, count)
    .map((fill, index) => rect(`${parent}-${String(index)}`, parent, box, { fill, ...paint }));

const styled = (layers: readonly Layer[], index: number, styles: Paint): readonly Layer[] =>
  layers.map((item, place) => (place === index ? { ...item, ...styles } : item));

/** Stacks with a gap below zero, which CSS draws with margins. */
const overlapping: readonly Panel[] = [
  panel(
    "faces",
    { layout: row({ gap: -12, padding: 10, align: "center" }) },
    several(5, "faces", { width: 44, height: 44 }),
  ),
  panel(
    "ownmargins",
    { layout: { ...column, gap: -10, padding: 8 } },
    styled(several(4, "ownmargins", { width: 90, height: 34 }), 2, {
      otherStyles: { "margin-top": "6px", "margin-left": "20px" },
    }),
  ),
  panel(
    "lines",
    {
      layout: row({
        gap: -8,
        padding: 12,
        wrap: { enabled: true, gap: -6, align: "start" },
      }),
    },
    styled(several(5, "lines", { width: 62, height: 40 }), 3, {
      widthSizing: { mode: "relative", percent: 50, min: null, max: null },
    }),
  ),
  panel(
    "linkedgap",
    { layout: row({ gap: -14, padding: 14 }), numberBindings: { gap: lap } },
    several(4, "linkedgap", { width: 50, height: 60 }),
  ),
  panel("apart", { layout: { ...row({ gap: -20, padding: 6 }), justify: "space-between" } }, [
    ...several(2, "apart", { width: 60, height: 50 }),
    rect("apart-c", "apart", { height: 70 }, { ...ring, widthSizing: size("fill") }),
  ]),
  panel("alone", { layout: row({ gap: -14, padding: 14 }) }, [
    rect("alone-a", "alone", { width: 70, height: 50 }, green),
  ]),
  panel(
    "reordered",
    { layout: row({ gap: -16, padding: 10 }) },
    styled(several(3, "reordered", { width: 60, height: 60 }), 0, { otherStyles: { order: "2" } }),
  ),
  panel("nested", { layout: { ...column, gap: -18, padding: 8 } }, [
    frame("nested-a", "nested", {}, { ...hug, layout: row({ gap: -9, padding: 5 }) }),
    ...several(3, "nested-a", { width: 36, height: 36 }),
    frame("nested-b", "nested", {}, { ...hug, ...green, layout: row({ gap: -9, padding: 5 }) }),
    ...several(4, "nested-b", { width: 30, height: 30 }),
  ]),
  panel("outlined", { layout: row({ gap: -10, padding: 16 }) }, [
    rect("outlined-a", "outlined", { width: 60, height: 60 }, { border: line }),
    rect("outlined-b", "outlined", at(120, 80, 40, 30), { ...green, ...pinned }),
    rect(
      "outlined-c",
      "outlined",
      { width: 60, height: 60 },
      { ...green, border: { ...line, placement: "outside" } },
    ),
  ]),
];

const codeBoards = {
  FlowPanels: flow,
  BorderPanels: borders,
  WordPanels: writing,
  DetailPanels: details,
  LinkPanels: linked,
  PartPanels: parts,
  GradientPanels: gradients,
  OverlapPanels: overlapping,
} as const;

const linkedBoards: ReadonlySet<string> = new Set([
  "LinkPanels",
  "GradientPanels",
  "OverlapPanels",
]);

/** The name of a board. */
export type CodeBoard = keyof typeof codeBoards;

/** A document with one board of small panels, three in a row. */
export function codeBoardFile(name: CodeBoard): DesignFile {
  const panels: readonly Panel[] = codeBoards[name];
  const span = panelSize.width + gutter;
  const rise = panelSize.height + gutter;

  const root: Layer = {
    ...newLayer(LayerId.make("board"), "Frame", {
      x: 0,
      y: 0,
      width: gutter + span * 3,
      height: gutter + rise * Math.ceil(panels.length / 3),
    }),
    name,
    fill: "#e5e7eb",
  };

  return {
    ...(linkedBoards.has(name) && tokens),
    version: 2,
    name,
    activePageId: PageId.make("page-1"),
    pages: [
      {
        id: PageId.make("page-1"),
        name: "Page 1",
        layers: [
          root,
          ...panels.flatMap((place, index) =>
            place({
              x: gutter + span * (index % 3),
              y: gutter + rise * Math.floor(index / 3),
            }),
          ),
        ],
      },
    ],
  };
}

/** A document with nothing in it. */
export const blankFile: DesignFile = {
  version: 2,
  name: "Blank",
  activePageId: PageId.make("page-1"),
  pages: [{ id: PageId.make("page-1"), name: "Page 1", layers: [] }],
};
