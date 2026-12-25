import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Camera } from "@draftroom/core";

/** The grid becomes visible when a document pixel spans six CSS pixels. */
export const pixelGridThreshold = 6;

function deviceRatio() {
  return Math.max(1, Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1);
}

function gridPath(camera: Camera, width: number, height: number, ratio: number) {
  const segments: string[] = [];

  // Snap each projected boundary to the center of one physical device pixel for crisp hairlines.
  for (let x = camera.x % camera.zoom; x < width; x += camera.zoom) {
    const aligned = (Math.round(x * ratio) + 0.5) / ratio;
    segments.push("M" + String(aligned) + " 0V" + String(height));
  }

  for (let y = camera.y % camera.zoom; y < height; y += camera.zoom) {
    const aligned = (Math.round(y * ratio) + 0.5) / ratio;
    segments.push("M0 " + String(aligned) + "H" + String(width));
  }

  return segments.join("");
}

/** Paint each intersection once on the interactive stage, outside the exported layer tree. */
export function PixelGrid({ camera }: { readonly camera: Camera }) {
  const grid = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [ratio, setRatio] = useState(deviceRatio);

  useEffect(() => {
    const query = window.matchMedia("(resolution: " + String(ratio) + "dppx)");
    const sync = () => setRatio(deviceRatio());
    query.addEventListener("change", sync);

    return () => query.removeEventListener("change", sync);
  }, [ratio]);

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
        d={gridPath(camera, size.width, size.height, ratio)}
        stroke="white"
        strokeWidth={1 / ratio}
        fill="none"
      />
    </svg>
  );
}
