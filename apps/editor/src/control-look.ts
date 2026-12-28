import { round } from "@draftroom/page-snapshot";
import type { WebSnapshotStyle } from "@draftroom/core";

type Side = "Top" | "Right" | "Bottom" | "Left";

const sides = ["Top", "Right", "Bottom", "Left"] as const;

/** The computed styles that decide how a control looks. Elements and saved pages both have them. */
export type ControlCss = Pick<
  WebSnapshotStyle,
  | "backgroundColor"
  | `border${Side}${"Width" | "Style" | "Color"}`
  | `padding${Side}`
  | "borderTopLeftRadius"
>;

type ControlKind = "button" | "field" | "list";

type Rgb = readonly [number, number, number];

const pixelsOf = (value: string) => Number.parseFloat(value) || 0;

const px = (value: number) => String(round(value)) + "px";

/** Change the strongest part of a color by a third and the others with it. */
function relight(color: Rgb, by: number): Rgb {
  const most = Math.max(...color);
  const wanted = Math.min(255, Math.max(0, most + by * 0.33 * 255));
  const part = (value: number) => (most === 0 ? wanted : (value * wanted) / most);

  return [part(color[0]), part(color[1]), part(color[2])];
}

const isNear = (color: Rgb, to: number, reach: number) =>
  color.reduce((sum, part) => sum + (part - to) ** 2, 0) <= 3 * reach ** 2;

/**
 * Color of one side of a pressed or raised line, as Chromium mixes it. A nearly black line has
 * nothing darker, so both of its sides are lighter. Other lines keep their color.
 */
export function shadedLine(color: string, line: string, side: Side): string {
  if ((line !== "inset" && line !== "outset") || !color.startsWith("rgb")) return color;
  const lit = (side === "Top" || side === "Left") === (line === "outset");
  const [red = 0, green = 0, blue = 0, alpha = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
  const base: Rgb = [red, green, blue];
  const black = isNear(base, 0, 32);
  const lighter = black ? relight(base, 1) : base;
  const bright = isNear(lighter, 255, 20) ? lighter : relight(lighter, 1);
  const mixed = lit ? bright : black ? lighter : relight(base, -1);

  return `rgba(${mixed.map(Math.round).join(", ")}, ${String(alpha)})`;
}

/** Layers have no lines that only look pressed or raised, so their color says it. */
export const flatLine = (line: string): string =>
  ["inset", "outset", "groove", "ridge"].includes(line) ? "solid" : line;

type Paint = { readonly fill: string; readonly line: string };

/**
 * Chromium computes one color for a control without styles and paints another one. These are the
 * painted ones for its light and dark look, by the computed background.
 */
const paintedControls: ReadonlyMap<string, Paint> = new Map([
  ["list rgb(239, 239, 239)", { fill: "rgb(255, 255, 255)", line: "rgb(118, 118, 118)" }],
  ["list rgb(107, 107, 107)", { fill: "rgb(59, 59, 59)", line: "rgb(133, 133, 133)" }],
  ["button rgb(239, 239, 239)", { fill: "rgb(239, 239, 239)", line: "rgb(118, 118, 118)" }],
  ["button rgb(107, 107, 107)", { fill: "rgb(107, 107, 107)", line: "rgb(107, 107, 107)" }],
  [
    "button rgba(239, 239, 239, 0.3)",
    { fill: "rgba(216, 216, 216, 0.44)", line: "rgba(153, 153, 153, 0.46)" },
  ],
  ["button rgba(19, 1, 1, 0.3)", { fill: "rgb(54, 54, 54)", line: "rgb(54, 54, 54)" }],
  ["field rgb(255, 255, 255)", { fill: "rgb(255, 255, 255)", line: "rgb(118, 118, 118)" }],
  ["field rgb(59, 59, 59)", { fill: "rgb(59, 59, 59)", line: "rgb(133, 133, 133)" }],
  [
    "field rgba(239, 239, 239, 0.3)",
    { fill: "rgba(245, 245, 245, 0.68)", line: "rgba(128, 128, 128, 0.37)" },
  ],
  ["field rgba(59, 59, 59, 0.3)", { fill: "rgb(59, 59, 59)", line: "rgb(98, 98, 98)" }],
]);

/** Computed lines of controls that no page has styled. */
const usualLines = {
  button: [
    "outset",
    "rgb(0, 0, 0)",
    "rgb(255, 255, 255)",
    "rgba(118, 118, 118, 0.3)",
    "rgba(195, 195, 195, 0.3)",
  ],
  field: ["inset", "rgb(118, 118, 118)", "rgb(133, 133, 133)", "rgba(118, 118, 118, 0.3)"],
  list: ["solid", "rgb(118, 118, 118)", "rgb(133, 133, 133)"],
} as const;

/** Whether the computed styles are the ones that a control has before a page changes them. */
export function looksUntouched(kind: ControlKind, css: ControlCss): boolean {
  const [line, ...colors] = usualLines[kind];

  return (
    paintedControls.has(kind + " " + css.backgroundColor) &&
    pixelsOf(css.borderTopLeftRadius) === 0 &&
    sides.every(
      (side) =>
        [line, "solid"].includes(css[`border${side}Style`]) &&
        colors.some((color) => color === css[`border${side}Color`]) &&
        css[`border${side}Width`] === css.borderTopWidth,
    )
  );
}

type ControlLook = Omit<ControlCss, "borderTopLeftRadius"> & {
  /** Corners that only the browser rounds. */
  readonly radius: string | undefined;
};

/**
 * Styles that draw a control as Chromium paints it. A control without styles gets the thin line
 * that the browser paints instead of the thicker one that it computes.
 *
 * @param native - The page changed neither the background nor the border.
 * @param arrow - The browser draws an arrow, and keeps some room beside the text for it.
 */
export function controlLook(
  kind: ControlKind,
  css: ControlCss,
  { native, arrow }: { readonly native: boolean; readonly arrow: boolean },
): ControlLook {
  const paint = native ? paintedControls.get(kind + " " + css.backgroundColor) : undefined;
  const thick = native ? Math.max(0, pixelsOf(css.borderTopWidth) - 1) : 0;

  const width = (side: Side) => (thick > 0 ? "1px" : css[`border${side}Width`]);
  const line = (side: Side) => flatLine(css[`border${side}Style`]);

  const color = (side: Side) =>
    paint?.line ?? shadedLine(css[`border${side}Color`], css[`border${side}Style`], side);

  const padding = (side: Side) =>
    px(
      pixelsOf(css[`padding${side}`]) +
        thick +
        (arrow && (side === "Left" || side === "Right") ? 4 - thick : 0),
    );

  return {
    backgroundColor: paint?.fill ?? css.backgroundColor,
    borderTopWidth: width("Top"),
    borderRightWidth: width("Right"),
    borderBottomWidth: width("Bottom"),
    borderLeftWidth: width("Left"),
    borderTopStyle: line("Top"),
    borderRightStyle: line("Right"),
    borderBottomStyle: line("Bottom"),
    borderLeftStyle: line("Left"),
    borderTopColor: color("Top"),
    borderRightColor: color("Right"),
    borderBottomColor: color("Bottom"),
    borderLeftColor: color("Left"),
    paddingTop: padding("Top"),
    paddingRight: padding("Right"),
    paddingBottom: padding("Bottom"),
    paddingLeft: padding("Left"),
    radius: thick > 0 ? "2px" : undefined,
  };
}
