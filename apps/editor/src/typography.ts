import {
  typographyOf,
  type Layer,
  type Typography,
  type TextRun,
  type Patch,
  type LayerId,
} from "@draftroom/core";
import { editedWeight, webFontFor, webFonts } from "./web-fonts.ts";
import type { CSSProperties } from "react";

/** The editor, measurement span and displayed label use identical font metrics. */
export function typeStyle(style: Typography, runs?: Layer["runs"]): CSSProperties {
  const face = webFontFor(style.family);
  const tracking = Number.parseFloat(style.letterSpacing);

  return {
    fontFamily: style.family.startsWith("local:")
      ? '"' + style.family + '", sans-serif'
      : face === undefined
        ? style.family
        : webFonts[face].stack,
    fontWeight: style.weight,
    fontStyle: style.italic === true ? "italic" : "normal",
    letterSpacing: style.letterSpacing.endsWith("%") ? String(tracking / 100) + "em" : tracking,
    lineHeight: style.lineHeight,
    textAlign: style.align,
    textTransform: style.transform,
    textDecoration: (runs?.length ?? 0) > 0 ? "none" : style.decoration,
  };
}

/** Clip the visible copy while retaining the full source for editing. */
export function textBox(style: Typography): CSSProperties {
  const clip = { overflow: "hidden", maxHeight: "100%" };

  switch (style.overflow) {
    case "visible":
      return {};
    case "clip":
      return clip;
    case "ellipsis":
      return { ...clip, whiteSpace: "nowrap", textOverflow: "ellipsis" };
    case "clamp":
      return {
        ...clip,
        display: "-webkit-box",
        WebkitBoxOrient: "vertical",
        WebkitLineClamp: style.lines,
      };
  }

  return style.overflow satisfies never;
}

function adjustMetric(value: string, step: number, leading: boolean) {
  const percent = value.endsWith("%");
  const pixels = value.endsWith("px");
  const unit = percent ? "%" : pixels ? "px" : "";
  const increment = leading && unit === "" ? 0.1 : 1;
  const amount = Number.parseFloat(value) + step * increment;

  if (leading && amount <= 0) return value;

  return String(Number(amount.toFixed(6))) + unit;
}

const alignments = new Map<string, Typography["align"]>([
  ["KeyL", "left"],
  ["KeyT", "center"],
  ["KeyR", "right"],
]);

function formatKey(event: KeyboardEvent, layer: Layer): Patch | undefined {
  const command = event.ctrlKey || event.metaKey;
  const style = typographyOf(layer);
  const { code, altKey, shiftKey } = event;

  if (command && !shiftKey) {
    if (!altKey && code === "KeyB") {
      const bold = style.weight < 700;

      return { bold, typography: { ...style, weight: bold ? 800 : 400 } };
    }

    if (!altKey && code === "KeyI")
      return { typography: { ...style, italic: style.italic !== true } };

    if (!altKey && code === "KeyU")
      return {
        typography: {
          ...style,
          decoration: style.decoration === "underline" ? "none" : "underline",
        },
      };

    if (altKey) {
      const align = alignments.get(code);

      if (align !== undefined) return { typography: { ...style, align } };
    }
  }

  if (code !== "Comma" && code !== "Period") return undefined;
  const step = code === "Period" ? 1 : -1;

  if (command && !altKey && shiftKey) return { fontSize: Math.max(1, layer.fontSize + step) };

  if (command && altKey && !shiftKey) {
    const weight = editedWeight(style.family, style.weight + step * 100);

    return weight === style.weight
      ? undefined
      : { bold: weight >= 700, typography: { ...style, weight } };
  }

  if (!command && altKey) {
    const field = shiftKey ? "lineHeight" : "letterSpacing";

    return { typography: { ...style, [field]: adjustMetric(style[field], step, shiftKey) } };
  }

  return undefined;
}

/** One keypress over a mixed selection produces one history entry for its text layers. */
export function textShortcuts(event: KeyboardEvent, layers: readonly Layer[]) {
  const edits = new Map<LayerId, Patch>();

  for (const layer of layers) {
    if (layer.kind !== "Text" || layer.hidden) continue;
    const patch = formatKey(event, layer);

    if (patch !== undefined) edits.set(layer.id, patch);
  }

  return edits;
}

/** Scope decorations to each segment because CSS paints ancestor decorations across all inline descendants. */
export function runStyle(run: TextRun, type: Typography): CSSProperties {
  return {
    fontWeight: run.weight ?? (run.bold === undefined ? undefined : run.bold ? 800 : 400),
    fontStyle: run.italic === undefined ? undefined : run.italic ? "italic" : "normal",
    color: run.color ?? (run.href === undefined ? undefined : "inherit"),
    textDecoration:
      run.decoration ??
      (run.href !== undefined && type.decoration === "none" ? "underline" : type.decoration),
  };
}
