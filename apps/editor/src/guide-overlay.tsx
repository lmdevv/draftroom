import { useId } from "react";
import type { Layer } from "@draftroom/core";
import { radiusStyle } from "./corners.ts";
import { paddingBox } from "./geometry.ts";
import { tracks, visibleGuide } from "./layout-guides.ts";

function Grid({ size, zoom }: { size: number; zoom: number }) {
  const id = useId();
  const line = Math.min(size / 4, 1 / zoom);

  return (
    <>
      <defs>
        <pattern id={id} width={size} height={size} patternUnits="userSpaceOnUse">
          <rect width={line} height={size} />
          <rect width={size} height={line} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={"url(#" + id + ")"} />
    </>
  );
}

/** Paint only in the editor's projection, outside the layer's opacity and output tree. */
export function LayoutGuides({ frame, zoom }: { frame: Layer; zoom: number }) {
  const { width, height } = paddingBox(frame);

  return (
    <svg
      role="img"
      aria-label={"Layout guides for " + frame.name}
      width={width}
      height={height}
      style={{ position: "absolute", inset: 0, borderRadius: radiusStyle(frame.radius) }}
    >
      {frame.layoutGuides?.map((guide, index) => {
        if (!visibleGuide(guide)) return null;
        const columns = guide.kind === "columns";

        return (
          <g key={index} opacity={guide.opacity} fill={guide.color}>
            {guide.kind === "grid" ? (
              <Grid size={guide.size} zoom={zoom} />
            ) : (
              tracks(guide, columns ? width : height).map(({ start, size }) =>
                columns ? (
                  <rect key={start} x={start} width={size} height={height} />
                ) : (
                  <rect key={start} y={start} height={size} width={width} />
                ),
              )
            )}
          </g>
        );
      })}
    </svg>
  );
}
