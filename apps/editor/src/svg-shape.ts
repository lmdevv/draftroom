import type { Layer } from "@draftroom/core";
import { expandedCorners } from "./corners.ts";

type CornerRadii = ReturnType<typeof expandedCorners>;

function isValidRadius(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function pairScale(first: number, second: number, side: number): number {
  const sum = first + second;

  if (Number.isFinite(sum)) return sum > side ? side / sum : 1;

  return side / 2 / (first / 2 + second / 2);
}

function normalizeCorners(corners: CornerRadii, width: number, height: number): CornerRadii {
  const scale = Math.min(
    1,
    pairScale(corners.topLeft, corners.topRight, width),
    pairScale(corners.topRight, corners.bottomRight, height),
    pairScale(corners.bottomRight, corners.bottomLeft, width),
    pairScale(corners.bottomLeft, corners.topLeft, height),
  );

  if (scale === 1) return corners;

  return {
    topLeft: Math.min(corners.topLeft * scale, width, height),
    topRight: Math.min(corners.topRight * scale, width, height),
    bottomRight: Math.min(corners.bottomRight * scale, width, height),
    bottomLeft: Math.min(corners.bottomLeft * scale, width, height),
  };
}

function adjustCorner(radius: number, inset: number): number {
  return radius > 0 ? Math.max(0, radius - inset) : 0;
}

/** Inset is measured from the original edge to the stroke centerline. */
export function svgOutline(layer: Layer, inset: number): string | undefined {
  if (layer.kind === "Text" || layer.kind === "Path") return undefined;

  const left = inset,
    top = inset,
    right = layer.width - inset,
    bottom = layer.height - inset;

  const width = right - left,
    height = bottom - top;

  if (
    ![width, height, layer.width, layer.height].every(
      (length) => Number.isFinite(length) && length > 0,
    )
  )
    return undefined;

  if (layer.kind === "Ellipse") {
    const rx = width / 2,
      ry = height / 2,
      cx = layer.width / 2;

    if (rx === 0 || ry === 0) return undefined;

    return [
      "M",
      cx,
      top,
      "A",
      rx,
      ry,
      0,
      1,
      1,
      cx,
      bottom,
      "A",
      rx,
      ry,
      0,
      1,
      1,
      cx,
      top,
      "Z",
    ].join(" ");
  }

  const raw = expandedCorners(layer.radius);

  if (
    !isValidRadius(raw.topLeft) ||
    !isValidRadius(raw.topRight) ||
    !isValidRadius(raw.bottomRight) ||
    !isValidRadius(raw.bottomLeft)
  ) {
    return undefined;
  }

  const base = normalizeCorners(raw, layer.width, layer.height);

  const adjusted: CornerRadii = {
    topLeft: adjustCorner(base.topLeft, inset),
    topRight: adjustCorner(base.topRight, inset),
    bottomRight: adjustCorner(base.bottomRight, inset),
    bottomLeft: adjustCorner(base.bottomLeft, inset),
  };

  const corners = normalizeCorners(adjusted, width, height);
  const { topLeft: tl, topRight: tr, bottomRight: br, bottomLeft: bl } = corners;

  const commands: (number | string)[] = ["M", left + tl, top];

  if (right - tr > left + tl) commands.push("L", right - tr, top);

  if (tr > 0) commands.push("A", tr, tr, 0, 0, 1, right, top + tr);

  if (bottom - br > top + tr) commands.push("L", right, bottom - br);

  if (br > 0) commands.push("A", br, br, 0, 0, 1, right - br, bottom);

  if (left + bl < right - br) commands.push("L", left + bl, bottom);

  if (bl > 0) commands.push("A", bl, bl, 0, 0, 1, left, bottom - bl);

  if (tl > 0) {
    if (top + tl < bottom - bl) commands.push("L", left, top + tl);
    commands.push("A", tl, tl, 0, 0, 1, left + tl, top);
  }

  commands.push("Z");

  return commands.join(" ");
}
