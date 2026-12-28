import { expect, it } from "vitest";
import {
  blurFilter,
  BreakpointId,
  ColorTokenId,
  defaultShaderFill,
  FontAxisTag,
  FontFeatureTag,
  googleFamilyOf,
  LayerId,
  newLayer,
  relativeSizing,
  ThemeTokenId,
  typographyOf,
  TypographyTokenId,
  type Layer,
} from "@draftroom/core";
import { applyLinkedRunCss } from "./color-token-css.ts";
import { indexScene } from "./geometry.ts";
import { layerCss } from "./layer-css.ts";
import { tailwindClass } from "./tailwind.ts";

const box = { x: -15, y: 18, width: 120, height: 80 };

const frame = newLayer(LayerId.make("card"), "Frame", box);

const label = newLayer(LayerId.make("label"), "Text", box, frame.id);

function css(node: Layer, parent = frame) {
  const layers = node.parent === null ? [node] : [parent, node];

  return layerCss(indexScene({ version: 1, name: "Folio", layers }), node);
}

it.each([
  ["  Hero Card / Primary_02! ", "hero-card-primary-02"],
  ["Cafe\u0301 見出し 42", "café-見出し-42"],
  [
    "card} body { color: red; /*\n<script>alert(1)</script>",
    "card-body-color-red-script-alert-1-script",
  ],
  ["} { ; : --- /// !!!", "frame"],
])("keeps %s inside a single class selector", (name, slug) => {
  const rule = css({ ...frame, name });
  expect(rule.split("\n")[0]).toBe(".layer-" + slug + " {");
  expect(rule.match(/[{}]/g)).toEqual(["{", "}"]);
});

it("retains gradient lettering, stroke and tracking", () => {
  const rule = css({
    ...label,
    fill: {
      kind: "linear",
      angle: 90,
      stops: [
        { position: 0, color: "#112233", opacity: 1 },
        { position: 100, color: "#445566", opacity: 0.5 },
      ],
    },
    textStroke: { width: 2, color: "#ffffff", opacity: 0.8, enabled: true },
    typography: { ...typographyOf(label), letterSpacing: "5%", italic: true },
  });

  expect(rule).toContain("letter-spacing: 0.05em;");
  expect(rule).toContain("font-style: italic;");
  expect(rule).toContain("background-clip: text;");
  expect(rule).toContain("linear-gradient(90deg, #112233 0%, rgba(68, 85, 102, 0.5) 100%)");
  expect(rule).toContain("-webkit-text-stroke-width: 2px;");
  expect(rule).toContain("-webkit-text-stroke-color: rgba(255, 255, 255, 0.8);");
});

it("retains height limits when collapsing the inner text span into the rule", () => {
  const type = typographyOf(label);
  expect(css({ ...label, typography: { ...type, overflow: "clip" } })).not.toContain("max-height:");
  const limited: Layer = { ...label, heightSizing: { mode: "hug", min: 16, max: 96 } };
  const clamp = css({ ...limited, typography: { ...type, overflow: "clamp", lines: 3 } });
  expect(clamp).toContain("height: max-content;");
  expect(clamp).toContain("max-height: 96px;");
  expect(clamp).toContain("-webkit-line-clamp: 3;");
  const ellipsis = css({ ...limited, typography: { ...type, overflow: "ellipsis" } });
  expect(ellipsis).toContain("text-overflow: ellipsis;");
  expect(ellipsis).toContain("white-space: nowrap;");
  expect(ellipsis).toContain("max-height: 96px;");
});

it("resolves the same Fill child in a free, wrapping and pinned layout", () => {
  const item: Layer = { ...label, widthSizing: { mode: "fill", min: 80, max: 320 } };

  const wrap: Layer = {
    ...frame,
    layout: {
      direction: "row",
      gap: 12,
      padding: 16,
      align: "center",
      justify: "space-between",
      wrap: { enabled: true, gap: 8, align: "space-around" },
    },
  };

  expect(css(wrap)).toContain("gap: 8px 12px;");
  expect(css(item)).toContain("width: 100%;");
  expect(css(item, wrap)).toContain("flex: 1 1 0px;");
  expect(css(item, wrap)).toContain("max-width: 320px;");
  expect(css(item, wrap)).not.toContain("left:");
  const pinned = css({ ...item, pins: { horizontal: "end", vertical: "start" } }, wrap);
  expect(pinned).toContain("position: absolute;");
  expect(pinned).toContain("left: -15px;");
  expect(pinned).toContain("z-index: 1;");
});

it("exports paint, borders and compositing independently of layer opacity", () => {
  const rule = css({
    ...frame,
    opacity: 0.85,
    fill: "#1e293b",
    fillOpacity: 0.6,
    radius: { topLeft: 4, topRight: 8, bottomRight: 12, bottomLeft: 16 },
    filters: [blurFilter(2, "layer"), blurFilter(12, "backdrop")],
    blendMode: "multiply",
    border: { width: 1.5, color: "#94a3b8", opacity: 0.5, enabled: true },
  });

  expect(rule).toContain("opacity: 0.85;");
  expect(rule).toContain("background-color: rgba(30, 41, 59, 0.6);");
  expect(rule).toContain("border-radius: 4px 8px 12px 16px;");
  expect(rule).toContain("filter: blur(2px);");
  expect(rule).toContain("backdrop-filter: blur(12px);");
  expect(rule).toContain("-webkit-backdrop-filter: blur(12px);");
  expect(rule).toContain("mix-blend-mode: multiply;");
  expect(rule).toContain("border: 1.5px solid rgba(148, 163, 184, 0.5);");
});

it("emits descending @media breakpoint rules and pinned child overrides for breakpoint artboards", () => {
  const artboard: Layer = {
    ...newLayer(LayerId.make("landing"), "Frame", { x: 0, y: 0, width: 1280, height: 600 }),
    name: "Landing",
    breakpoints: [
      { id: BreakpointId.make("mobile"), label: "Mobile", width: 375 },
      { id: BreakpointId.make("desktop"), label: "Desktop", width: 1280 },
      { id: BreakpointId.make("tablet"), label: "Tablet */ evil", width: 768 },
    ],
    activeBreakpoint: BreakpointId.make("desktop"),
  };

  const banner: Layer = {
    ...newLayer(
      LayerId.make("banner"),
      "Rectangle",
      { x: 20, y: 20, width: 1240, height: 80 },
      artboard.id,
    ),
    name: "Banner",
    pins: { horizontal: "stretch", vertical: "start" },
  };

  const badge: Layer = {
    ...newLayer(
      LayerId.make("badge"),
      "Ellipse",
      { x: 1200, y: 24, width: 40, height: 40 },
      artboard.id,
    ),
    name: "Badge",
    pins: { horizontal: "end", vertical: "start" },
  };

  const scene = indexScene({ version: 1, name: "Site", layers: [artboard, banner, badge] });
  const rule = layerCss(scene, artboard);

  expect(rule).toContain("max-width: 100%;");
  const desktopAt = rule.indexOf("@media (max-width: 1280px)");
  const tabletAt = rule.indexOf("@media (max-width: 768px)");
  const mobileAt = rule.indexOf("@media (max-width: 375px)");
  expect(desktopAt).toBeGreaterThan(-1);
  expect(tabletAt).toBeGreaterThan(desktopAt);
  expect(mobileAt).toBeGreaterThan(tabletAt);
  // Comment escapes */ so custom labels cannot inject CSS
  expect(rule).toContain("/* Breakpoint: Tablet * / evil (768px) */");
  expect(rule).not.toContain("Tablet */ evil");
  // Pinned children get responsive left/width overrides inside narrower media queries
  expect(rule).toContain(".layer-landing .layer-banner");
  expect(rule).toContain("width: 728px;");
  expect(rule).toContain("width: 335px;");
  expect(rule).toContain(".layer-landing .layer-badge");
  expect(rule).toContain("left: 688px;");
  expect(rule).toContain("left: 295px;");
});

it("keeps the percentage of a Relative layer at every breakpoint", () => {
  const artboard: Layer = {
    ...newLayer(LayerId.make("landing"), "Frame", { x: 0, y: 0, width: 1280, height: 600 }),
    name: "Landing",
    breakpoints: [{ id: BreakpointId.make("mobile"), label: "Mobile", width: 400 }],
  };

  const half: Layer = {
    ...newLayer(LayerId.make("half"), "Rectangle", { ...box, x: 640, width: 640 }, artboard.id),
    name: "Half",
    widthSizing: relativeSizing(50),
    pins: { horizontal: "end", vertical: "start" },
  };

  const rule = layerCss(
    indexScene({ version: 1, name: "Site", layers: [artboard, half] }),
    artboard,
  );

  expect(rule).toContain("left: 200px;");
  expect(rule).not.toContain("width: 200px;");
});

it("emits deterministic shader data URI fallback and configuration comment", () => {
  const shader = defaultShaderFill("mesh-gradient");

  const rule = css({
    ...frame,
    fill: shader,
    fillOpacity: 0.75,
    radius: 24,
  });

  expect(rule).toContain("/* draftroom-shader: ");
  expect(rule).toContain('"kind":"mesh-gradient"');
  expect(rule).toContain('"opacity":0.75');
  expect(rule).toContain('background-image: url("data:image/png;base64,iVBORw0KGgo');
  expect(rule).toContain("border-radius: 24px;");
});

it("keeps a no-wrap layer on one line under every theme mode", () => {
  const styled = css({
    ...label,
    typographyToken: TypographyTokenId.make("heading"),
    textWrap: "none",
  });

  expect(styled).toContain("  white-space: pre;");
  expect(styled).not.toContain("--type-heading-white-space");
});

it("emits Google family stacks, variable axes, OpenType features and underline declarations", () => {
  const family = googleFamilyOf("Roboto Flex");

  if (family === undefined) throw new Error("Expected GoogleFamily");

  const styled = css({
    ...label,
    typographyToken: TypographyTokenId.make("heading"),
    typography: {
      ...typographyOf(label),
      family,
      opticalSizing: "none",
      axes: { [FontAxisTag.make("opsz")]: 32, [FontAxisTag.make("wdth")]: 110 },
      features: { [FontFeatureTag.make("smcp")]: 1, [FontFeatureTag.make("tnum")]: 1 },
      decoration: "underline",
      underline: {
        color: "#e11d48",
        thickness: 2,
        offset: 4,
        style: "wavy",
      },
    },
  });

  expect(styled).toContain("font-optical-sizing: var(--type-heading-font-optical-sizing, none);");
  expect(styled).toContain(
    'font-variation-settings: var(--type-heading-font-variation-settings, "opsz" 32, "wdth" 110);',
  );
  expect(styled).toContain(
    'font-feature-settings: var(--type-heading-font-feature-settings, "smcp" 1, "tnum" 1);',
  );
  expect(styled).toContain(
    "text-decoration-color: var(--type-heading-text-decoration-color, #e11d48);",
  );
  expect(styled).toContain(
    "text-decoration-thickness: var(--type-heading-text-decoration-thickness, 2px);",
  );
  expect(styled).toContain(
    "text-underline-offset: var(--type-heading-text-underline-offset, 4px);",
  );
  expect(styled).toContain(
    "text-decoration-style: var(--type-heading-text-decoration-style, wavy);",
  );
});

it("preserves ordered layer and backdrop filter chains in CSS and Tailwind output", () => {
  const rule = css({
    ...frame,
    filters: [
      { kind: "invert", target: "layer", visible: true, value: 100, unit: "%" },
      { kind: "blur", target: "layer", visible: false, value: 9, unit: "px" },
      { kind: "brightness", target: "layer", visible: true, value: 50, unit: "%" },
      { kind: "blur", target: "backdrop", visible: true, value: 10, unit: "px" },
      { kind: "saturate", target: "backdrop", visible: true, value: 180, unit: "%" },
    ],
  });

  expect(rule).toContain("filter: invert(100%) brightness(50%);");
  expect(rule).toContain("backdrop-filter: blur(10px) saturate(180%);");
  expect(rule).toContain("-webkit-backdrop-filter: blur(10px) saturate(180%);");
  expect(rule).not.toContain("blur(9px)");

  expect(tailwindClass("filter", "invert(100%) brightness(50%)")).toBe(
    "[filter:invert(100%)_brightness(50%)]",
  );
  expect(tailwindClass("backdrop-filter", "blur(10px) saturate(180%)")).toBe(
    "[backdrop-filter:blur(10px)_saturate(180%)]",
  );
  expect(tailwindClass("-webkit-backdrop-filter", "blur(10px) saturate(180%)")).toBe(
    "[-webkit-backdrop-filter:blur(10px)_saturate(180%)]",
  );
});

it("emits first and last baseline alignment in CSS and Tailwind 4 utilities", () => {
  const firstRule = css({
    ...frame,
    layout: { direction: "row", gap: 12, padding: 8, align: "baseline", justify: "start" },
  });

  const lastRule = css({
    ...frame,
    layout: { direction: "row", gap: 12, padding: 8, align: "last baseline", justify: "start" },
  });

  const freeRule = css({
    ...frame,
    layout: {
      direction: "free",
      gap: 12,
      padding: 8,
      align: "start",
      baseline: "last baseline",
      justify: "start",
    },
  });

  expect(firstRule).toContain("align-items: baseline;");
  expect(lastRule).toContain("align-items: last baseline;");
  // A free frame keeps its saved alignment, but its baseline belongs to rows only.
  expect(freeRule).toContain("align-items: start;");
  expect(tailwindClass("align-items", "baseline")).toBe("items-baseline");
  expect(tailwindClass("align-items", "first baseline")).toBe("items-baseline");
  expect(tailwindClass("align-items", "last baseline")).toBe("items-baseline-last");
});

it("emits clean percentage CSS and exact/arbitrary Tailwind utilities for relative sizing", () => {
  const relChild: Layer = {
    ...newLayer(LayerId.make("rel"), "Rectangle", box, frame.id),
    widthSizing: { mode: "relative", percent: 50, min: null, max: null },
    heightSizing: { mode: "relative", percent: 33.5, min: 40, max: 200 },
  };

  const rule = css(relChild);
  expect(rule).toContain("width: 50%;");
  expect(rule).toContain("height: 33.5%;");
  expect(rule).toContain("min-height: 40px;");
  expect(rule).toContain("max-height: 200px;");
  expect(rule).not.toContain("round(");

  expect(tailwindClass("width", "50%")).toBe("w-1/2");
  expect(tailwindClass("width", "25%")).toBe("w-1/4");
  expect(tailwindClass("width", "75%")).toBe("w-3/4");
  expect(tailwindClass("width", "40%")).toBe("w-2/5");
  expect(tailwindClass("width", "100%")).toBe("w-full");
  expect(tailwindClass("width", "33.5%")).toBe("w-[33.5%]");
  expect(tailwindClass("width", "150%")).toBe("w-[150%]");
  expect(tailwindClass("height", "50%")).toBe("h-1/2");
  expect(tailwindClass("height", "33.5%")).toBe("h-[33.5%]");
});

it("emits percentage left/right/top/bottom CSS and Tailwind utilities for scale pins", () => {
  const parentBoard: Layer = {
    ...newLayer(LayerId.make("pboard"), "Frame", { x: 0, y: 0, width: 200, height: 160 }),
    name: "Board",
  };

  const scaled: Layer = {
    ...newLayer(
      LayerId.make("scaled"),
      "Rectangle",
      { x: 20, y: 32, width: 60, height: 48 },
      parentBoard.id,
    ),
    name: "Scaled",
    pins: { horizontal: "scale", vertical: "scale" },
  };

  const sheet = { version: 1 as const, name: "ScaleCss", layers: [parentBoard, scaled] };
  const rule = layerCss(indexScene(sheet), scaled);

  expect(rule).toContain("left: 10%;");
  expect(rule).toContain("right: 60%;");
  expect(rule).toContain("top: 20%;");
  expect(rule).toContain("bottom: 50%;");
  expect(rule).not.toContain("width: 60px;");
  expect(rule).not.toContain("height: 48px;");
  expect(rule).not.toContain("round(");

  expect(tailwindClass("left", "10%")).toBe("left-[10%]");
  expect(tailwindClass("right", "60%")).toBe("right-[60%]");
  expect(tailwindClass("top", "20%")).toBe("top-[20%]");
  expect(tailwindClass("bottom", "50%")).toBe("bottom-[50%]");
});

it("emits Tailwind v4 CSS variable prefixes for all bindable typed tokens", () => {
  const card = css({
    ...frame,
    fill: "#1f7a5a",
    fillToken: ColorTokenId.make("accent"),
    fillOpacity: 0.8,
    opacity: 0.5,
    radius: 12,
    width: 448,
    widthSizing: { mode: "fixed", min: 320, max: 640 },
    layout: { direction: "row", gap: 16, padding: 24, align: "start", justify: "start" },
    tokenBindings: {
      opacity: ThemeTokenId.make("half"),
      fillOpacity: ThemeTokenId.make("strong"),
      radius: ThemeTokenId.make("lg"),
      padding: ThemeTokenId.make("lg-pad"),
      gap: ThemeTokenId.make("md-gap"),
      width: ThemeTokenId.make("md-ctr"),
      minWidth: ThemeTokenId.make("sm-ctr"),
      maxWidth: ThemeTokenId.make("xl-ctr"),
    },
  });

  expect(card).toContain(
    "background-color: color-mix(in srgb, var(--color-accent, #1f7a5a) var(--opacity-strong, 80%), transparent);",
  );
  expect(card).toContain("opacity: var(--opacity-half, 50%);");
  expect(card).toContain("border-radius: var(--radius-lg, 12px);");
  expect(card).toContain("padding: var(--spacing-lg-pad, 24px);");
  expect(card).toContain("gap: var(--spacing-md-gap, 16px);");
  expect(card).toContain("width: var(--container-md-ctr, 448px);");
  expect(card).toContain("min-width: var(--container-sm-ctr, 320px);");
  expect(card).toContain("max-width: var(--container-xl-ctr, 640px);");

  const styledLabel = css({
    ...label,
    text: "Hello",
    fontSize: 20,
    bold: true,
    typography: {
      family: "Inter Variable",
      weight: 700,
      lineHeight: "1.5",
      letterSpacing: "-2%",
      align: "left",
      transform: "none",
      decoration: "none",
      overflow: "visible",
      lines: 2,
    },
    tokenBindings: {
      fontFamily: ThemeTokenId.make("sans"),
      fontWeight: ThemeTokenId.make("bold"),
      fontSize: ThemeTokenId.make("xl"),
      lineHeight: ThemeTokenId.make("normal"),
      letterSpacing: ThemeTokenId.make("tight"),
    },
  });

  expect(styledLabel).toContain("font-family: var(--font-sans, Inter Variable);");
  expect(styledLabel).toContain("font-weight: var(--font-weight-bold, 700);");
  expect(styledLabel).toContain("font-size: var(--text-xl, 20px);");
  expect(styledLabel).toContain("line-height: var(--leading-normal, 1.5);");
  expect(styledLabel).toContain("letter-spacing: var(--tracking-tight, -0.02em);");

  expect(tailwindClass("font-family", "var(--font-sans, Inter Variable)")).toBe(
    "font-[family-name:var(--font-sans,_Inter_Variable)]",
  );
  expect(tailwindClass("font-weight", "var(--font-weight-bold, 700)")).toBe(
    "font-[number:var(--font-weight-bold,_700)]",
  );
  expect(tailwindClass("font-size", "var(--text-xl, 20px)")).toBe(
    "text-[length:var(--text-xl,_20px)]",
  );
  expect(tailwindClass("opacity", "var(--opacity-half, 50%)")).toBe(
    "opacity-[var(--opacity-half,_50%)]",
  );
});

it("emits background-blend-mode for stacked fills and omits hidden border sides in CSS and Tailwind", () => {
  const rule = css({
    ...frame,
    fill: "#ff8080",
    fillBlendMode: "multiply",
    fillStack: {
      above: [],
      below: [{ fill: "#80c0ff", fillEnabled: true, fillOpacity: 1 }],
    },
    border: {
      width: 6,
      color: "#112233",
      style: "solid",
      visible: false,
      sides: {
        right: { width: 0, color: "#000000" },
        bottom: { width: 4, color: "#445566", style: "dashed" },
        left: { width: 2, color: "#778899", style: "dotted" },
      },
    },
  });

  expect(rule).toContain("background-blend-mode: multiply, normal;");
  expect(rule).not.toContain("border-top:");
  expect(rule).not.toContain("border-right:");
  expect(rule).toContain("border-bottom: 4px dashed #445566;");
  expect(rule).toContain("border-left: 2px dotted #778899;");
  expect(tailwindClass("background-blend-mode", "multiply, normal")).toBe(
    "[background-blend-mode:multiply,_normal]",
  );
});

it("emits masks, clip-path, text stroke order, underline opacity, and omits disabled other styles", () => {
  const masked = css({
    ...frame,
    otherStyles: {
      "mask-image": "linear-gradient(black, transparent)",
      "mask-size": "cover",
      "clip-path": "polygon(50% 0%, 100% 100%, 0% 100%)",
    },
    otherStylesDisabled: ["mask-size"],
  });

  expect(masked).toContain("mask-image: linear-gradient(black, transparent);");
  expect(masked).toContain("clip-path: polygon(50% 0%, 100% 100%, 0% 100%);");
  expect(masked).not.toContain("mask-size:");

  const aboveStroke = css({
    ...label,
    textStroke: { width: 2, color: "#000000", order: "above" },
  });

  expect(aboveStroke).toContain("-webkit-text-stroke-width: 2px;");
  expect(aboveStroke).not.toContain("paint-order:");

  const belowStroke = css({
    ...label,
    textStroke: { width: 2, color: "#000000" },
  });

  expect(belowStroke).toContain("paint-order: stroke;");

  const translucentUnderline = css({
    ...label,
    typography: {
      ...typographyOf(label),
      decoration: "underline",
      underline: { color: "#e11d48", opacity: 0.5 },
    },
  });

  expect(translucentUnderline).toContain("text-decoration-color: rgba(225, 29, 72, 0.5);");

  const hiddenColorUnderline = css({
    ...label,
    typography: {
      ...typographyOf(label),
      decoration: "underline",
      underline: { color: "#e11d48", opacity: 0.5, colorEnabled: false },
    },
  });

  expect(hiddenColorUnderline).toContain("text-decoration: underline;");
  expect(hiddenColorUnderline).not.toContain("text-decoration-color:");

  const hiddenUnderline = css({
    ...label,
    typography: {
      ...typographyOf(label),
      decoration: "underline",
      underline: { color: "#e11d48", enabled: false },
    },
  });

  expect(hiddenUnderline).toContain("text-decoration: none;");
  expect(hiddenUnderline).not.toContain("text-decoration-color:");

  expect(tailwindClass("clip-path", 'path("M 0 0 L 10 10 Z")')).toBe(
    "[clip-path:path('M_0_0_L_10_10_Z')]",
  );
});

it("emits color token CSS variables in copied CSS and standalone HTML for every color link", async () => {
  const ink = ColorTokenId.make("ink");
  const accent = ColorTokenId.make("accent");

  const card: Layer = {
    ...frame,
    fill: "#112233",
    fillToken: ink,
    fillStack: {
      above: [
        { fill: "#cc4422", fillToken: accent, fillEnabled: true, fillOpacity: 0.5 },
        {
          fill: {
            kind: "linear",
            angle: 90,
            stops: [
              { color: "#112233", colorToken: ink, opacity: 1, position: 0 },
              { color: "#cc4422", colorToken: accent, opacity: 1, position: 100 },
            ],
          },
          fillEnabled: true,
          fillOpacity: 1,
        },
      ],
      below: [],
    },
    border: { width: 2, color: "#cc4422", colorToken: accent, placement: "outside" },
    outline: { width: 2, color: "#112233", colorToken: ink, offset: 3 },
    shadows: [
      {
        x: 0,
        y: 4,
        blur: 6,
        spread: 0,
        inset: false,
        visible: true,
        color: "#112233",
        colorToken: ink,
        opacity: 0.5,
      },
    ],
  };

  const title: Layer = {
    ...label,
    parent: card.id,
    text: "Hello world",
    fill: "#112233",
    fillToken: ink,
    textStroke: { width: 1, color: "#cc4422", colorToken: accent, enabled: true },
    typography: {
      ...typographyOf(label),
      decoration: "underline",
      underline: { color: "#cc4422", colorToken: accent, opacity: 0.5 },
    },
    runs: [{ start: 0, end: 5, color: "#cc4422", colorToken: accent }],
  };

  const cardRule = css(card);
  expect(cardRule).toContain("var(--color-ink, #112233)");
  expect(cardRule).toContain("color-mix(in srgb, var(--color-accent, #cc4422) 50%, transparent)");
  expect(cardRule).toContain("outline: 2px solid var(--color-ink, #112233);");
  expect(cardRule).toContain(
    "box-shadow: 0px 4px 6px 0px color-mix(in srgb, var(--color-ink, #112233) 50%, transparent);",
  );
  expect(cardRule).toContain("border: 2px solid var(--color-accent, #cc4422);");

  const titleRule = css(title);
  expect(titleRule).toContain("-webkit-text-stroke-color: var(--color-accent, #cc4422);");
  expect(titleRule).toContain(
    "text-decoration-color: color-mix(in srgb, var(--color-accent, #cc4422) 50%, transparent);",
  );

  const firstRun = title.runs?.[0];

  if (firstRun !== undefined) {
    const linkedRun = applyLinkedRunCss(firstRun, typographyOf(title), {
      color: "#cc4422",
      textDecorationColor: "rgba(204, 68, 34, 0.5)",
    });

    expect(linkedRun.color).toBe("var(--color-accent, #cc4422)");
    expect(linkedRun.textDecorationColor).toBe(
      "color-mix(in srgb, var(--color-accent, #cc4422) 50%, transparent)",
    );
  }
});
