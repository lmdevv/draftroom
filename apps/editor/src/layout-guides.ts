import type { LayoutGuide } from "@draftroom/core";

export function visibleGuide(guide: LayoutGuide) {
  return guide.visible && guide.opacity > 0;
}

/** Drawing and magnetic edges use the same fractional track bounds. */
export function tracks(guide: Exclude<LayoutGuide, { kind: "grid" }>, span: number) {
  const { count, margin, gap } = guide;
  const size = (span - 2 * margin - (count - 1) * gap) / count;

  if (size <= 0) return [];

  return Array.from({ length: count }, (_, i) => ({ start: margin + i * (size + gap), size }));
}
