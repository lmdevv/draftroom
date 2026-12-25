import { useLayoutEffect, useRef } from "react";
import type { ShaderFill } from "@draftroom/core";
import { renderShaderCanvas } from "./shader-render.ts";

/**
 * Live procedural shader canvas mounted inside a layer's clipped bounds.
 * Renders deterministically at t = 0 when paused or speed is 0, and animates smoothly otherwise.
 */
export function ShaderFillCanvas({
  fill,
  width,
  height,
  opacity = 1,
}: {
  fill: ShaderFill;
  width: number;
  height: number;
  opacity?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;

    if (canvas === null) return undefined;

    renderShaderCanvas(canvas, fill, { width, height, time: 0, opacity });

    if (fill.paused || fill.speed === 0) return undefined;

    let frameId = 0;
    let start: number | undefined;

    const tick = (now: number) => {
      start ??= now;
      const elapsedSeconds = ((now - start) / 1000) * fill.speed;
      renderShaderCanvas(canvas, fill, { width, height, time: elapsedSeconds, opacity });
      frameId = window.requestAnimationFrame(tick);
    };

    frameId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [fill, width, height, opacity]);

  return (
    <canvas
      ref={canvasRef}
      className="shader-fill"
      data-shader-kind={fill.kind}
      data-shader-paused={fill.paused ? "true" : "false"}
      aria-hidden="true"
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        borderRadius: "inherit",
        pointerEvents: "none",
        display: "block",
      }}
    />
  );
}
