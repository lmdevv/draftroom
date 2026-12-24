import { useLayoutEffect, useRef, useState } from "react";
import type { Camera } from "@draftroom/core";

/** The grid becomes visible when a document pixel spans six CSS pixels. */
export const pixelGridThreshold = 6;

function gridPath(camera: Camera, width: number, height: number) {
  const segments: string[] = [];

  // Round each projected boundary independently. Rounding the spacing drifts at fractional zoom.
  for (let x = camera.x % camera.zoom; x < width; x += camera.zoom)
    segments.push("M" + String(Math.round(x) + 0.5) + " 0V" + String(height));

  for (let y = camera.y % camera.zoom; y < height; y += camera.zoom)
    segments.push("M0 " + String(Math.round(y) + 0.5) + "H" + String(width));

  return segments.join("");
}

/** Paint each intersection once on the interactive stage, outside the exported layer tree. */
export function PixelGrid({ camera }: { readonly camera: Camera }) {
  const grid = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = grid.current;

    if (element === null) return undefined;

    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });

    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  return (
    <svg ref={grid} aria-hidden="true" className="pixel-grid" width="100%" height="100%">
      <path
        d={gridPath(camera, size.width, size.height)}
        stroke="white"
        strokeWidth="1"
        fill="none"
      />
    </svg>
  );
}
