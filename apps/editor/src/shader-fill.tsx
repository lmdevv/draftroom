import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { shaderDefinition, type ShaderFill } from "@draftroom/core";
import { onShaderAssetReady, registerShaderAnimation } from "./shader-gl.ts";
import { renderShaderCanvas, shaderMinLivePixelRatio } from "./shader-render.ts";
import { StillPixelRatio } from "./still-pictures.ts";

function prefersReducedMotion(): boolean {
  if (!("matchMedia" in window)) return false;

  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Live WebGL2 shader canvas mounted inside a layer's clipped bounds.
 * Shares a single WebGL2 context, pauses offscreen/hidden/reduced-motion layers,
 * respects DPR/corner-radius/clipping/opacity/blend-mode, and falls back to 2D if WebGL2 is absent.
 */
export function ShaderFillCanvas({
  fill,
  width,
  height,
  opacity = 1,
  radius = "inherit",
}: {
  fill: ShaderFill;
  width: number;
  height: number;
  opacity?: number;
  /** Corners of the area inside a border. */
  radius?: string;
}) {
  const still = useContext(StillPixelRatio);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const elapsedSecondsRef = useRef(0);
  const prevKindRef = useRef(fill.kind);
  const prevFrameRef = useRef(fill.frame);
  const [inViewport, setInViewport] = useState(true);
  const [documentHidden, setDocumentHidden] = useState(() => document.hidden);
  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);
  const [assetVersion, setAssetVersion] = useState(0);

  useEffect(() => {
    const stopAssets = onShaderAssetReady(() => setAssetVersion((count) => count + 1));

    const handleVisibility = () => setDocumentHidden(document.hidden);
    document.addEventListener("visibilitychange", handleVisibility);

    const media =
      "matchMedia" in window ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

    const handleMotion = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    media?.addEventListener("change", handleMotion);

    return () => {
      stopAssets();
      document.removeEventListener("visibilitychange", handleVisibility);
      media?.removeEventListener("change", handleMotion);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;

    if (canvas === null || !("IntersectionObserver" in window)) return undefined;

    const observer = new IntersectionObserver(([entry]) => {
      setInViewport(entry?.isIntersecting ?? true);
    });

    observer.observe(canvas);

    return () => {
      observer.disconnect();
    };
  }, []);

  const def = shaderDefinition(fill.kind);

  const playing =
    still === undefined &&
    def.animated &&
    !fill.paused &&
    fill.speed !== 0 &&
    inViewport &&
    !documentHidden &&
    !reducedMotion;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;

    if (canvas === null) return undefined;

    // Reset accumulated playback only when switching shader kind or explicitly changing Frame ms.
    if (prevKindRef.current !== fill.kind || prevFrameRef.current !== fill.frame) {
      elapsedSecondsRef.current = 0;
      prevKindRef.current = fill.kind;
      prevFrameRef.current = fill.frame;
    }

    const rawRatio = window.devicePixelRatio;
    const dpr = Number.isFinite(rawRatio) && rawRatio > 0 ? rawRatio : 1;
    const pixelRatio = still ?? Math.max(dpr, shaderMinLivePixelRatio);

    canvas.dataset.shaderElapsedMs = String(Math.round(elapsedSecondsRef.current * 1000));
    renderShaderCanvas(canvas, fill, {
      width,
      height,
      time: elapsedSecondsRef.current,
      opacity,
      pixelRatio,
    });

    if (!playing) return undefined;

    let lastNow: number | undefined;

    return registerShaderAnimation((now) => {
      if (lastNow !== undefined) {
        const dtSeconds = Math.max(0, Math.min(0.25, (now - lastNow) / 1000));
        elapsedSecondsRef.current += dtSeconds * fill.speed;
      }

      lastNow = now;
      canvas.dataset.shaderElapsedMs = String(Math.round(elapsedSecondsRef.current * 1000));
      renderShaderCanvas(canvas, fill, {
        width,
        height,
        time: elapsedSecondsRef.current,
        opacity,
        pixelRatio,
      });
    });
  }, [fill, width, height, opacity, playing, assetVersion, still]);

  return (
    <canvas
      ref={canvasRef}
      className="shader-fill"
      data-shader-kind={fill.kind}
      data-shader-paused={fill.paused ? "true" : "false"}
      data-shader-playing={playing ? "true" : "false"}
      aria-hidden="true"
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        borderRadius: radius,
        pointerEvents: "none",
        display: "block",
      }}
    />
  );
}
