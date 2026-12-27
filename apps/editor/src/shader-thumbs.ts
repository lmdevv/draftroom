import type { ShaderKind } from "@draftroom/core";
import colorPanels from "./shader-thumbs/color-panels.webp";
import dithering from "./shader-thumbs/dithering.webp";
import dotGrid from "./shader-thumbs/dot-grid.webp";
import dotOrbit from "./shader-thumbs/dot-orbit.webp";
import flutedGlass from "./shader-thumbs/fluted-glass.webp";
import gemSmoke from "./shader-thumbs/gem-smoke.webp";
import godRays from "./shader-thumbs/god-rays.webp";
import grainGradient from "./shader-thumbs/grain-gradient.webp";
import halftoneCmyk from "./shader-thumbs/halftone-cmyk.webp";
import halftoneDots from "./shader-thumbs/halftone-dots.webp";
import heatmap from "./shader-thumbs/heatmap.webp";
import imageDithering from "./shader-thumbs/image-dithering.webp";
import lensDistortion from "./shader-thumbs/lens-distortion.webp";
import liquidMetal from "./shader-thumbs/liquid-metal.webp";
import meshGradient from "./shader-thumbs/mesh-gradient.webp";
import metaballs from "./shader-thumbs/metaballs.webp";
import neuroNoise from "./shader-thumbs/neuro-noise.webp";
import paperTexture from "./shader-thumbs/paper-texture.webp";
import perlinNoise from "./shader-thumbs/perlin-noise.webp";
import pulsingBorder from "./shader-thumbs/pulsing-border.webp";
import simplexNoise from "./shader-thumbs/simplex-noise.webp";
import smokeRing from "./shader-thumbs/smoke-ring.webp";
import spiral from "./shader-thumbs/spiral.webp";
import staticMeshGradient from "./shader-thumbs/static-mesh-gradient.webp";
import staticRadialGradient from "./shader-thumbs/static-radial-gradient.webp";
import swirl from "./shader-thumbs/swirl.webp";
import voronoi from "./shader-thumbs/voronoi.webp";
import warp from "./shader-thumbs/warp.webp";
import water from "./shader-thumbs/water.webp";
import waves from "./shader-thumbs/waves.webp";

/** Small WebP previews rendered from each shader's Default preset for the Shaders window. */
export const shaderThumbs: Readonly<Record<ShaderKind, string>> = {
  "paper-texture": paperTexture,
  "fluted-glass": flutedGlass,
  water,
  "image-dithering": imageDithering,
  "halftone-dots": halftoneDots,
  "halftone-cmyk": halftoneCmyk,
  "lens-distortion": lensDistortion,
  heatmap,
  "liquid-metal": liquidMetal,
  "gem-smoke": gemSmoke,
  "mesh-gradient": meshGradient,
  "static-mesh-gradient": staticMeshGradient,
  "static-radial-gradient": staticRadialGradient,
  dithering,
  "grain-gradient": grainGradient,
  "dot-orbit": dotOrbit,
  "dot-grid": dotGrid,
  warp,
  spiral,
  swirl,
  waves,
  "neuro-noise": neuroNoise,
  "perlin-noise": perlinNoise,
  "simplex-noise": simplexNoise,
  voronoi,
  "pulsing-border": pulsingBorder,
  metaballs,
  "color-panels": colorPanels,
  "smoke-ring": smokeRing,
  "god-rays": godRays,
};
