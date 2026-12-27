import {
  automaticLineHeight,
  formatCssColor,
  fontStack,
  googleFamilyName,
  isGoogleFamily,
  isUnderlineVisible,
  textWrapCss,
  typeCss,
  typographyOf,
  visibleDecoration,
  underlineCss,
  type Layer,
  type Typography,
  type TextRun,
  type Patch,
  type LayerId,
} from "@draftroom/core";
import { Struct } from "effect";
import { googleFallbackFor, localOverrideFor } from "./google-fonts-loader.ts";
import { editedWeight } from "./web-fonts.ts";
import type { CSSProperties } from "react";

/** Resolve the CSS font-family stack for any bundled, local, Google or generic family. */
export function cssFontFamily(family: Typography["family"]): string {
  if (isGoogleFamily(family)) {
    const bare = googleFamilyName(family);
    const local = localOverrideFor(bare);
    const fallback = googleFallbackFor(bare);

    return local !== undefined
      ? '"' + local + '", "' + bare + '", ' + fallback
      : '"' + bare + '", ' + fallback;
  }

  return fontStack(family);
}

/** The editor, measurement span and displayed label use identical font metrics. */
export function typeStyle(style: Typography, runs?: Layer["runs"]): CSSProperties {
  return typeCss(style, cssFontFamily, runs);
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

/** Expand `textDecoration` into `textDecorationLine` for React live styles to avoid shorthand conflicts. */
function reactDecorationStyle(style: CSSProperties): CSSProperties {
  if (style.textDecoration === undefined) return style;
  const { textDecoration, ...rest } = style;

  return { ...rest, textDecorationLine: String(textDecoration) };
}

/** Every style of the element that holds a layer's text on the canvas. */
export function copyStyle(layer: Layer): CSSProperties {
  const type = typographyOf(layer);

  return reactDecorationStyle({
    ...typeStyle(type, layer.runs),
    ...textWrapCss(layer, type),
    ...textBox(type),
  });
}

/** Bold sets 700. Semibold text already counts as bold, so the same key makes it regular. */
export const boldWeight = 700;

export function isBold(weight: number) {
  return weight >= 600;
}

function adjustMetric(saved: string, step: number, leading: boolean, fontSize: number) {
  const value = saved === "auto" ? String(automaticLineHeight(fontSize)) + "px" : saved;
  const percent = value.endsWith("%");
  const pixels = value.endsWith("px");
  const unit = percent ? "%" : pixels ? "px" : "";
  const increment = leading && unit === "" ? 0.1 : 1;
  const amount = Number.parseFloat(value) + step * increment;

  if (leading && amount <= 0) return saved;

  return String(Number(amount.toFixed(6))) + unit;
}

const alignments = new Map<string, Typography["align"]>([
  ["KeyL", "left"],
  ["KeyT", "center"],
  ["KeyR", "right"],
  ["KeyJ", "justify"],
]);

function formatKey(event: KeyboardEvent, layer: Layer): Patch | undefined {
  const command = event.ctrlKey || event.metaKey;
  const style = typographyOf(layer);
  const { code, altKey, shiftKey } = event;

  if (command && !shiftKey) {
    if (!altKey && code === "KeyB") {
      const bold = !isBold(style.weight);

      return { bold, typography: { ...style, weight: bold ? boldWeight : 400 } };
    }

    if (!altKey && code === "KeyI")
      return { typography: { ...style, italic: style.italic !== true } };

    if (!altKey && code === "KeyU") {
      if (isUnderlineVisible(style)) {
        return { typography: { ...style, decoration: "none" } };
      }

      if (style.decoration === "underline" && style.underline?.enabled === false) {
        const nextUnderline = Struct.omit(style.underline, ["enabled"]);
        const base = Struct.omit(style, ["underline"]);

        return {
          typography:
            Object.keys(nextUnderline).length > 0 ? { ...base, underline: nextUnderline } : base,
        };
      }

      return { typography: { ...style, decoration: "underline" } };
    }

    if (altKey) {
      const align = alignments.get(code);

      if (align !== undefined) return { typography: { ...style, align } };
    }
  }

  if (command && shiftKey && !altKey && (code === "KeyS" || code === "KeyX"))
    return {
      typography: {
        ...style,
        decoration: style.decoration === "line-through" ? "none" : "line-through",
      },
    };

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

    return {
      typography: { ...style, [field]: adjustMetric(style[field], step, shiftKey, layer.fontSize) },
    };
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
  const inheritedDecoration = visibleDecoration(type);

  const decoration =
    run.decoration ??
    (run.href !== undefined && inheritedDecoration === "none" ? "underline" : inheritedDecoration);

  return {
    fontWeight: run.weight ?? (run.bold === undefined ? undefined : run.bold ? 800 : 400),
    fontStyle: run.italic === undefined ? undefined : run.italic ? "italic" : "normal",
    color:
      run.color === undefined
        ? run.href === undefined
          ? undefined
          : "inherit"
        : formatCssColor(run.color, run.colorOpacity ?? 1),
    textDecoration: decoration,
    ...underlineCss(type, decoration === "underline"),
  };
}
