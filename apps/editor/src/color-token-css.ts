import { Predicate } from "effect";
import type { CSSProperties } from "react";
import {
  colorSpaceOf,
  dropShadows,
  edgeVisible,
  fillBlendCss,
  formatCssColor,
  formatFilterCss,
  hasStack,
  imageStyle,
  isGradient,
  isShaderFill,
  isSizedRadial,
  orderedFills,
  primaryIndex,
  visibleOutline,
  visibleStroke,
  visibleUnderlinePaint,
  type Border,
  type BorderEdge,
  type Color,
  type ColorTokenId,
  type FillPaint,
  type Gradient,
  type Layer,
  type ShaderSurface,
  type TextRun,
  type Typography,
} from "@draftroom/core";

const EPSILON = 1e-6;

function cleanPercent(value: number): string {
  const rounded = Number(value.toFixed(4));

  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/** Format a CSS color with its color-token variable and optional opacity variable or alpha. */
export function cssLinkedColor(
  color: Color,
  token: ColorTokenId | undefined,
  opacity = 1,
  alphaVar?: string,
): string {
  if (token === undefined && alphaVar === undefined) return formatCssColor(color, opacity);
  const paint = token === undefined ? color : "var(--color-" + token + ", " + color + ")";
  const clamped = Math.max(0, Math.min(1, opacity));

  if (alphaVar === undefined && Math.abs(clamped - 1) < EPSILON) return paint;

  return (
    "color-mix(in " +
    colorSpaceOf(color) +
    ", " +
    paint +
    " " +
    (alphaVar ?? cleanPercent(clamped * 100) + "%") +
    ", transparent)"
  );
}

function gradientGeometry(gradient: Gradient): string {
  const mix = gradient.mix === undefined ? "" : " in " + gradient.mix;

  if (gradient.kind === "linear") return String(gradient.angle) + "deg" + mix;
  const center = " at " + String(gradient.x) + "% " + String(gradient.y) + "%";

  if (gradient.kind === "conic") return "from " + String(gradient.angle) + "deg" + center + mix;

  const size = isSizedRadial(gradient)
    ? "ellipse " + String(gradient.radius.x) + "% " + String(gradient.radius.y) + "%"
    : gradient.contour;

  return size + center + mix;
}

function linkedGradientCss(gradient: Gradient, opacity = 1): string {
  const items: string[] = [gradientGeometry(gradient)];

  for (let index = 0; index < gradient.stops.length; index++) {
    const stop = gradient.stops[index];

    if (stop === undefined) continue;
    items.push(
      cssLinkedColor(stop.color, stop.colorToken, stop.opacity * opacity) +
        " " +
        String(stop.position) +
        "%",
    );
    const next = gradient.stops[index + 1];

    if (stop.hint !== undefined && next !== undefined) {
      const middle = (stop.position + next.position) / 2;

      if (Math.abs(stop.hint - middle) > EPSILON) items.push(String(stop.hint) + "%");
    }
  }

  return gradient.kind + "-gradient(" + items.join(", ") + ")";
}

function hasGradientStopToken(gradient: Gradient): boolean {
  return gradient.stops.some((stop) => stop.colorToken !== undefined);
}

function hasPaintColorVar(row: FillPaint, isPrimary: boolean, layer: Layer): boolean {
  if (!row.fillEnabled) return false;

  if (Predicate.isString(row.fill))
    return (
      row.fillToken !== undefined ||
      (isPrimary &&
        (layer.fillToken !== undefined || layer.tokenBindings?.fillOpacity !== undefined))
    );

  return isGradient(row.fill) && hasGradientStopToken(row.fill);
}

function linkedStackStyle(layer: Layer, shader: ShaderSurface): CSSProperties | undefined {
  const rows = orderedFills(layer);
  const primary = primaryIndex(layer);

  if (!rows.some((row, index) => hasPaintColorVar(row, index === primary, layer))) return undefined;

  const primaryAlpha =
    layer.tokenBindings?.fillOpacity === undefined
      ? undefined
      : "var(--opacity-" +
        layer.tokenBindings.fillOpacity +
        ", " +
        cleanPercent((layer.fillOpacity ?? 1) * 100) +
        "%)";

  type LayerSurface = {
    readonly backgroundImage: string;
    readonly backgroundSize: string;
    readonly backgroundOrigin: string;
  };

  const surfaces: LayerSurface[] = rows.flatMap((row, index): readonly LayerSurface[] => {
    if (!row.fillEnabled) return [];

    if (Predicate.isString(row.fill)) {
      const ink = cssLinkedColor(
        row.fill,
        index === primary ? layer.fillToken : row.fillToken,
        row.fillOpacity,
        index === primary ? primaryAlpha : undefined,
      );

      return [
        {
          backgroundImage: "linear-gradient(" + ink + ", " + ink + ")",
          backgroundSize: "auto",
          backgroundOrigin: "border-box",
        },
      ];
    }

    if (isGradient(row.fill)) {
      return [
        {
          backgroundImage: linkedGradientCss(row.fill, row.fillOpacity),
          backgroundSize: "auto",
          backgroundOrigin: "padding-box",
        },
      ];
    }

    if (isShaderFill(row.fill))
      return [shader(row.fill, { width: layer.width, height: layer.height }, row.fillOpacity)];

    return [imageStyle(row.fill, row.fillOpacity)];
  });

  if (surfaces.length === 0) return undefined;

  return {
    backgroundImage: surfaces.map((item) => item.backgroundImage).join(", "),
    backgroundSize: surfaces.map((item) => item.backgroundSize).join(", "),
    backgroundOrigin: surfaces.map((item) => item.backgroundOrigin).join(", "),
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
    backgroundBlendMode: fillBlendCss(rows),
  };
}

function linkedEdgeCss(edge: BorderEdge): string {
  return (
    String(edge.width) +
    "px " +
    (edge.style ?? "solid") +
    " " +
    cssLinkedColor(edge.color, edge.colorToken, edge.opacity ?? 1)
  );
}

function borderHasColorToken(border: Border | undefined): boolean {
  if (border === undefined) return false;

  return (
    border.colorToken !== undefined ||
    border.sides?.right.colorToken !== undefined ||
    border.sides?.bottom.colorToken !== undefined ||
    border.sides?.left.colorToken !== undefined
  );
}

function linkedPaintedBorder(border: Border): CSSProperties {
  if (!border.sides) return edgeVisible(border) ? { border: linkedEdgeCss(border) } : {};

  return {
    ...(edgeVisible(border) && { borderTop: linkedEdgeCss(border) }),
    ...(edgeVisible(border.sides.right) && { borderRight: linkedEdgeCss(border.sides.right) }),
    ...(edgeVisible(border.sides.bottom) && { borderBottom: linkedEdgeCss(border.sides.bottom) }),
    ...(edgeVisible(border.sides.left) && { borderLeft: linkedEdgeCss(border.sides.left) }),
  };
}

/** Rewrite border declarations on a centered/outside border overlay when any side follows a color token. */
export function applyLinkedBorderOverlayCss(
  layer: Layer,
  overlay: CSSProperties | undefined,
): CSSProperties | undefined {
  if (overlay === undefined || !borderHasColorToken(layer.border)) return overlay;
  const line = visibleStroke(layer.border);

  if (line === undefined) return overlay;

  return { ...overlay, ...linkedPaintedBorder(line) };
}

/** Rewrite every linked color declaration present in `styles` with CSS `var(--color-*, fallback)` values. */
export function applyLinkedColorCss(
  layer: Layer,
  styles: CSSProperties,
  shader: ShaderSurface,
): CSSProperties {
  const next: CSSProperties = { ...styles };

  if (layer.fillEnabled !== false && layer.group !== true) {
    if (hasStack(layer)) {
      if (styles.backgroundImage !== undefined) {
        const stacked = linkedStackStyle(layer, shader);

        if (stacked !== undefined) Object.assign(next, stacked);
      }
    } else if (
      Predicate.isString(layer.fill) &&
      (layer.fillToken !== undefined || layer.tokenBindings?.fillOpacity !== undefined)
    ) {
      const painted = layer.kind === "Text" ? styles.color : styles.backgroundColor;

      if (painted !== undefined) {
        const alphaVar =
          layer.tokenBindings?.fillOpacity === undefined
            ? undefined
            : "var(--opacity-" +
              layer.tokenBindings.fillOpacity +
              ", " +
              cleanPercent((layer.fillOpacity ?? 1) * 100) +
              "%)";

        const paint = cssLinkedColor(layer.fill, layer.fillToken, layer.fillOpacity ?? 1, alphaVar);

        if (layer.kind === "Text") next.color = paint;
        else next.backgroundColor = paint;
      }
    } else if (
      isGradient(layer.fill) &&
      hasGradientStopToken(layer.fill) &&
      styles.backgroundImage !== undefined
    ) {
      next.backgroundImage = linkedGradientCss(layer.fill, layer.fillOpacity ?? 1);
    }
  }

  const line = visibleStroke(layer.border);

  if (
    line !== undefined &&
    borderHasColorToken(line) &&
    (line.placement ?? "inside") === "inside" &&
    (styles.border !== undefined ||
      styles.borderTop !== undefined ||
      styles.borderRight !== undefined ||
      styles.borderBottom !== undefined ||
      styles.borderLeft !== undefined)
  ) {
    Object.assign(next, linkedPaintedBorder(line));
  }

  const outline = visibleOutline(layer.outline);

  if (outline?.colorToken !== undefined && styles.outline !== undefined) {
    next.outline =
      String(outline.width) +
      "px " +
      (outline.style ?? "solid") +
      " " +
      cssLinkedColor(outline.color, outline.colorToken, outline.opacity ?? 1);
  }

  if (styles.boxShadow !== undefined && layer.shadows !== undefined) {
    const list = (
      layer.shadowType === "drop" ? layer.shadows.filter((s) => s.inset) : layer.shadows
    ).filter((s) => s.visible);

    if (list.some((s) => s.colorToken !== undefined)) {
      next.boxShadow = list
        .map((shadow) => {
          const lengths = [shadow.x, shadow.y, shadow.blur, shadow.spread]
            .map((v) => String(v) + "px")
            .join(" ");

          return (
            (shadow.inset ? "inset " : "") +
            lengths +
            " " +
            cssLinkedColor(shadow.color, shadow.colorToken, shadow.opacity)
          );
        })
        .join(", ");
    }
  }

  if (styles.filter !== undefined) {
    const drops = dropShadows(layer);

    if (drops.some((s) => s.colorToken !== undefined)) {
      const dropCss = drops
        .map(
          (shadow) =>
            "drop-shadow(" +
            [
              cssLinkedColor(shadow.color, shadow.colorToken, shadow.opacity),
              ...[shadow.x, shadow.y, shadow.blur].map((v) => String(v) + "px"),
            ].join(" ") +
            ")",
        )
        .join(" ");

      const rest = formatFilterCss(layer.filters, "layer");
      next.filter = rest === undefined ? dropCss : dropCss + " " + rest;
    }
  }

  const textStroke = visibleStroke(layer.textStroke);

  if (textStroke?.colorToken !== undefined && styles.WebkitTextStrokeColor !== undefined) {
    next.WebkitTextStrokeColor = cssLinkedColor(
      textStroke.color,
      textStroke.colorToken,
      textStroke.opacity ?? 1,
    );
  }

  if (
    layer.typographyToken === undefined &&
    layer.typography?.underline?.colorToken !== undefined &&
    styles.textDecorationColor !== undefined
  ) {
    const paint = visibleUnderlinePaint(layer.typography.underline);

    if (paint !== undefined) {
      next.textDecorationColor = cssLinkedColor(
        paint.color,
        layer.typography.underline.colorToken,
        paint.opacity,
      );
    }
  }

  return next;
}

/** Rewrite linked color declarations on an exported text run span/anchor. */
export function applyLinkedRunCss(
  run: TextRun,
  type: Typography,
  styles: CSSProperties,
): CSSProperties {
  let next = styles;

  if (run.color !== undefined && run.colorToken !== undefined && styles.color !== undefined) {
    next = {
      ...next,
      color: cssLinkedColor(run.color, run.colorToken, run.colorOpacity ?? 1),
    };
  }

  if (type.underline?.colorToken !== undefined && styles.textDecorationColor !== undefined) {
    const paint = visibleUnderlinePaint(type.underline);

    if (paint !== undefined) {
      next = {
        ...next,
        textDecorationColor: cssLinkedColor(paint.color, type.underline.colorToken, paint.opacity),
      };
    }
  }

  return next;
}
