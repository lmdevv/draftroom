import type { Box } from "@draftroom/core";

/**
 * Measure what the layers in `origin` cover, including turned layers, borders outside a layer and
 * children that stick out of frames without clipping.
 *
 * @param origin - An unturned box around the drawn layers.
 * @param width - Width of `origin` in layer units.
 * @returns Bounds relative to `origin` in layer units, or undefined while nothing is drawn.
 */
export function drawnBounds(origin: HTMLElement, width: number): Box | undefined {
  const base = origin.getBoundingClientRect();

  if (base.width === 0 || origin.children.length === 0) return undefined;
  const scale = base.width / width;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  function add(element: Element) {
    const box = element.getBoundingClientRect();
    left = Math.min(left, box.left);
    top = Math.min(top, box.top);
    right = Math.max(right, box.right);
    bottom = Math.max(bottom, box.bottom);
  }

  function visit(layer: Element) {
    add(layer);

    for (const part of layer.children) {
      if (part.matches("[data-border]")) add(part);
      else if (part.matches('.contents[data-overflow="visible"]'))
        for (const child of part.children) visit(child);
    }
  }

  for (const layer of origin.children) visit(layer);

  return {
    x: (left - base.left) / scale,
    y: (top - base.top) / scale,
    width: Math.max(1, (right - left) / scale),
    height: Math.max(1, (bottom - top) / scale),
  };
}
