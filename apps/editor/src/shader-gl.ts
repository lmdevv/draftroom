import { Effect, Predicate, Schema } from "effect";
import {
  colorPanelsFragmentShader,
  ditheringFragmentShader,
  dotGridFragmentShader,
  dotOrbitFragmentShader,
  flutedGlassFragmentShader,
  gemSmokeFragmentShader,
  getShaderColorFromString,
  getShaderNoiseTexture,
  godRaysFragmentShader,
  grainGradientFragmentShader,
  halftoneCmykFragmentShader,
  halftoneDotsFragmentShader,
  heatmapFragmentShader,
  imageDitheringFragmentShader,
  lensDistortionFragmentShader,
  liquidMetalFragmentShader,
  meshGradientFragmentShader,
  metaballsFragmentShader,
  neuroNoiseFragmentShader,
  paperTextureFragmentShader,
  perlinNoiseFragmentShader,
  pulsingBorderFragmentShader,
  ShaderFitOptions,
  simplexNoiseFragmentShader,
  smokeRingFragmentShader,
  spiralFragmentShader,
  staticMeshGradientFragmentShader,
  staticRadialGradientFragmentShader,
  swirlFragmentShader,
  toProcessedGemSmoke,
  toProcessedHeatmap,
  toProcessedLiquidMetal,
  voronoiFragmentShader,
  warpFragmentShader,
  waterFragmentShader,
  wavesFragmentShader,
} from "@paper-design/shaders";
import {
  canStyleLayer,
  isClearedShaderImage,
  isFillEnabled,
  isShaderFill,
  legacyShaderDefaultFit,
  shaderDefinition,
  shaderImageSrc,
  svgGroupIds,
  type Layer,
  type ShaderFill,
  type ShaderImageProcessor,
  type ShaderKind,
} from "@draftroom/core";

/** Recoverable failure when an export or screenshot cannot load a shader's required image asset. */
class ShaderAssetFailure extends Schema.TaggedError<
  ShaderAssetFailure,
  { readonly brand: unique symbol }
>()("ShaderAssetFailure", {
  reason: Schema.Literals(["ImageLoadFailed", "AssetTimeout"]),
}) {}

/**
 * Fragment shader lookup derived from @paper-design/shaders (Apache-2.0).
 * Copyright 2026 Paper — https://shaders.paper.design
 */
const fragmentShaders: Readonly<Record<ShaderKind, string>> = {
  "paper-texture": paperTextureFragmentShader,
  "fluted-glass": flutedGlassFragmentShader,
  water: waterFragmentShader,
  "image-dithering": imageDitheringFragmentShader,
  "halftone-dots": halftoneDotsFragmentShader,
  "halftone-cmyk": halftoneCmykFragmentShader,
  "lens-distortion": lensDistortionFragmentShader,
  heatmap: heatmapFragmentShader,
  "liquid-metal": liquidMetalFragmentShader,
  "gem-smoke": gemSmokeFragmentShader,
  "mesh-gradient": meshGradientFragmentShader,
  "static-mesh-gradient": staticMeshGradientFragmentShader,
  "static-radial-gradient": staticRadialGradientFragmentShader,
  dithering: ditheringFragmentShader,
  "grain-gradient": grainGradientFragmentShader,
  "dot-orbit": dotOrbitFragmentShader,
  "dot-grid": dotGridFragmentShader,
  warp: warpFragmentShader,
  spiral: spiralFragmentShader,
  swirl: swirlFragmentShader,
  waves: wavesFragmentShader,
  "neuro-noise": neuroNoiseFragmentShader,
  "perlin-noise": perlinNoiseFragmentShader,
  "simplex-noise": simplexNoiseFragmentShader,
  voronoi: voronoiFragmentShader,
  "pulsing-border": pulsingBorderFragmentShader,
  metaballs: metaballsFragmentShader,
  "color-panels": colorPanelsFragmentShader,
  "smoke-ring": smokeRingFragmentShader,
  "god-rays": godRaysFragmentShader,
};

// Sizing vertex shader implementing the @paper-design/shaders (Apache-2.0) varying contract.
const sizingVertexShader = `#version 300 es
precision mediump float;

layout(location = 0) in vec4 a_position;

uniform vec2 u_resolution;
uniform float u_pixelRatio;
uniform float u_imageAspectRatio;
uniform float u_originX;
uniform float u_originY;
uniform float u_worldWidth;
uniform float u_worldHeight;
uniform float u_fit;
uniform float u_scale;
uniform float u_rotation;
uniform float u_offsetX;
uniform float u_offsetY;

out vec2 v_objectUV;
out vec2 v_objectBoxSize;
out vec2 v_responsiveUV;
out vec2 v_responsiveBoxGivenSize;
out vec2 v_patternUV;
out vec2 v_patternBoxSize;
out vec2 v_imageUV;

vec3 getBoxSize(float boxRatio, vec2 givenBoxSize) {
  vec2 box = vec2(0.);
  box.x = boxRatio * min(givenBoxSize.x / boxRatio, givenBoxSize.y);
  float noFitBoxWidth = box.x;
  if (u_fit == 1.) {
    box.x = boxRatio * min(u_resolution.x / boxRatio, u_resolution.y);
  } else if (u_fit == 2.) {
    box.x = boxRatio * max(u_resolution.x / boxRatio, u_resolution.y);
  }
  box.y = box.x / boxRatio;
  return vec3(box, noFitBoxWidth);
}

void main() {
  gl_Position = a_position;

  vec2 uv = gl_Position.xy * .5;
  vec2 boxOrigin = vec2(.5 - u_originX, u_originY - .5);
  vec2 givenBoxSize = vec2(u_worldWidth, u_worldHeight);
  givenBoxSize = max(givenBoxSize, vec2(1.)) * u_pixelRatio;
  float r = u_rotation * 3.14159265358979323846 / 180.;
  mat2 graphicRotation = mat2(cos(r), sin(r), -sin(r), cos(r));
  vec2 graphicOffset = vec2(-u_offsetX, u_offsetY);

  float fixedRatio = 1.;
  vec2 fixedRatioBoxGivenSize = vec2(
    (u_worldWidth == 0.) ? u_resolution.x : givenBoxSize.x,
    (u_worldHeight == 0.) ? u_resolution.y : givenBoxSize.y
  );

  v_objectBoxSize = getBoxSize(fixedRatio, fixedRatioBoxGivenSize).xy;
  vec2 objectWorldScale = u_resolution.xy / v_objectBoxSize;

  v_objectUV = uv;
  v_objectUV *= objectWorldScale;
  v_objectUV += boxOrigin * (objectWorldScale - 1.);
  v_objectUV += graphicOffset;
  v_objectUV /= u_scale;
  v_objectUV = graphicRotation * v_objectUV;

  v_responsiveBoxGivenSize = vec2(
    (u_worldWidth == 0.) ? u_resolution.x : givenBoxSize.x,
    (u_worldHeight == 0.) ? u_resolution.y : givenBoxSize.y
  );
  float responsiveRatio = v_responsiveBoxGivenSize.x / v_responsiveBoxGivenSize.y;
  vec2 responsiveBoxSize = getBoxSize(responsiveRatio, v_responsiveBoxGivenSize).xy;
  vec2 responsiveBoxScale = u_resolution.xy / responsiveBoxSize;

  v_responsiveUV = uv;
  v_responsiveUV *= responsiveBoxScale;
  v_responsiveUV += boxOrigin * (responsiveBoxScale - 1.);
  v_responsiveUV += graphicOffset;
  v_responsiveUV /= u_scale;
  v_responsiveUV.x *= responsiveRatio;
  v_responsiveUV = graphicRotation * v_responsiveUV;
  v_responsiveUV.x /= responsiveRatio;

  vec2 patternBoxGivenSize = vec2(
    (u_worldWidth == 0.) ? u_resolution.x : givenBoxSize.x,
    (u_worldHeight == 0.) ? u_resolution.y : givenBoxSize.y
  );
  float patternBoxRatio = patternBoxGivenSize.x / patternBoxGivenSize.y;
  vec3 boxSizeData = getBoxSize(patternBoxRatio, patternBoxGivenSize);
  v_patternBoxSize = boxSizeData.xy;
  float patternBoxNoFitBoxWidth = boxSizeData.z;
  vec2 patternBoxScale = u_resolution.xy / v_patternBoxSize;

  v_patternUV = uv;
  v_patternUV += graphicOffset / patternBoxScale;
  v_patternUV += boxOrigin;
  v_patternUV -= boxOrigin / patternBoxScale;
  v_patternUV *= u_resolution.xy;
  v_patternUV /= u_pixelRatio;
  if (u_fit > 0.) {
    v_patternUV *= (patternBoxNoFitBoxWidth / v_patternBoxSize.x);
  }
  v_patternUV /= u_scale;
  v_patternUV = graphicRotation * v_patternUV;
  v_patternUV += boxOrigin / patternBoxScale;
  v_patternUV -= boxOrigin;
  v_patternUV *= .01;

  vec2 imageBoxSize;
  if (u_fit == 1.) {
    imageBoxSize.x = min(u_resolution.x / u_imageAspectRatio, u_resolution.y) * u_imageAspectRatio;
  } else if (u_fit == 2.) {
    imageBoxSize.x = max(u_resolution.x / u_imageAspectRatio, u_resolution.y) * u_imageAspectRatio;
  } else {
    imageBoxSize.x = min(10.0, 10.0 / u_imageAspectRatio * u_imageAspectRatio);
  }
  imageBoxSize.y = imageBoxSize.x / u_imageAspectRatio;
  vec2 imageBoxScale = u_resolution.xy / imageBoxSize;

  v_imageUV = uv;
  v_imageUV *= imageBoxScale;
  v_imageUV += boxOrigin * (imageBoxScale - 1.);
  v_imageUV += graphicOffset;
  v_imageUV /= u_scale;
  v_imageUV.x *= u_imageAspectRatio;
  v_imageUV = graphicRotation * v_imageUV;
  v_imageUV.x /= u_imageAspectRatio;

  v_imageUV += .5;
  v_imageUV.y = 1. - v_imageUV.y;
}`;

type CompiledProgram = {
  readonly program: WebGLProgram;
  readonly uniforms: ReadonlyMap<string, WebGLUniformLocation>;
};

type UploadedTexture = {
  readonly texture: WebGLTexture;
  readonly aspectRatio: number;
  readonly mipmapped: boolean;
};

type CachedImageSource = {
  readonly source: TexImageSource;
  readonly width: number;
  readonly height: number;
};

type SharedGlState = {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
  readonly programs: Map<ShaderKind, CompiledProgram | null>;
  readonly textures: Map<string, UploadedTexture>;
  noiseTexture: WebGLTexture | null;
  noiseReady: boolean;
  lost: boolean;
};

let sharedGl: SharedGlState | null = null;

let glDisabled = false;

const maxTextureCache = 48;

const assetListeners = new Set<() => void>();

const imageSourceCache = new Map<string, CachedImageSource>();

const imagePending = new Map<string, Promise<CachedImageSource>>();

const imageErrorCache = new Map<string, string>();

let noiseImage: HTMLImageElement | null = null;

let noiseReadyPromise: Promise<void> | null = null;

let fallbackFilterCanvas: HTMLCanvasElement | null = null;

let fallbackHeatmapCanvas: HTMLCanvasElement | null = null;

let emptyTransparentCanvas: HTMLCanvasElement | null = null;

/** Subscribe to asynchronous shader asset completions (noise texture, images, context restore). */
export function onShaderAssetReady(listener: () => void): () => void {
  assetListeners.add(listener);

  return () => {
    assetListeners.delete(listener);
  };
}

function notifyAssetReady() {
  for (const listener of assetListeners) listener();
}

function compileStage(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);

  if (shader === null) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
    gl.deleteShader(shader);

    return null;
  }

  return shader;
}

const standardUniformNames = [
  "u_time",
  "u_resolution",
  "u_pixelRatio",
  "u_originX",
  "u_originY",
  "u_worldWidth",
  "u_worldHeight",
  "u_fit",
  "u_scale",
  "u_rotation",
  "u_offsetX",
  "u_offsetY",
  "u_colors",
  "u_colorsCount",
  "u_noiseTexture",
  "u_image",
  "u_imageAspectRatio",
  "u_isImage",
] as const;

function linkProgram(
  gl: WebGL2RenderingContext,
  kind: ShaderKind,
  vertexSource: string,
  fragmentSource: string,
): CompiledProgram | null {
  const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.MEDIUM_FLOAT)?.precision;

  const promotedVertex =
    precision !== undefined && precision < 23
      ? vertexSource.replace(/precision\s+(?:lowp|mediump)\s+float;/g, "precision highp float;")
      : vertexSource;

  const promotedFragment =
    precision !== undefined && precision < 23
      ? fragmentSource
          .replace(/precision\s+(?:lowp|mediump)\s+float;/g, "precision highp float;")
          .replace(/\b(uniform|varying|attribute)\s+(?:lowp|mediump)\s+(\w+)/g, "$1 highp $2")
      : fragmentSource;

  const vertex = compileStage(gl, gl.VERTEX_SHADER, promotedVertex);
  const fragment = compileStage(gl, gl.FRAGMENT_SHADER, promotedFragment);

  if (vertex === null || fragment === null) {
    if (vertex !== null) gl.deleteShader(vertex);

    if (fragment !== null) gl.deleteShader(fragment);

    return null;
  }

  const program = gl.createProgram();

  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.detachShader(program, vertex);
  gl.detachShader(program, fragment);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);

  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
    gl.deleteProgram(program);

    return null;
  }

  const uniforms = new Map<string, WebGLUniformLocation>();
  const def = shaderDefinition(kind);

  const names = [
    ...standardUniformNames,
    ...def.params.map((param) => param.uniform ?? "u_" + param.key),
  ];

  for (const name of names) {
    const location = gl.getUniformLocation(program, name);

    if (location !== null) uniforms.set(name, location);
  }

  return { program, uniforms };
}

function setupQuadBuffer(gl: WebGL2RenderingContext) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
}

function createSyntheticNoiseCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");

  if (ctx === null) return canvas;
  const imageData = ctx.createImageData(128, 128);
  const data = imageData.data;
  let state = 0x12345678;

  for (let i = 0; i < data.length; i += 4) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const r = (state >>> 24) & 0xff;
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const g = (state >>> 24) & 0xff;
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const b = (state >>> 24) & 0xff;
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }

  ctx.putImageData(imageData, 0, 0);

  return canvas;
}

function defaultFilterPreviewCanvas(): HTMLCanvasElement {
  if (fallbackFilterCanvas !== null) return fallbackFilterCanvas;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");

  if (ctx !== null) {
    const bg = ctx.createLinearGradient(0, 0, 256, 256);
    bg.addColorStop(0, "#1d2b64");
    bg.addColorStop(0.5, "#f857a6");
    bg.addColorStop(1, "#ffbe0b");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 256, 256);

    const orb = ctx.createRadialGradient(104, 96, 12, 104, 96, 98);
    orb.addColorStop(0, "#ffffff");
    orb.addColorStop(0.45, "#38bdf8");
    orb.addColorStop(1, "rgba(15, 23, 42, 0)");
    ctx.fillStyle = orb;
    ctx.beginPath();
    ctx.arc(104, 96, 98, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.moveTo(0, 256);
    ctx.lineTo(84, 146);
    ctx.lineTo(156, 206);
    ctx.lineTo(208, 134);
    ctx.lineTo(256, 212);
    ctx.lineTo(256, 256);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.8)";
    ctx.lineWidth = 6;
    ctx.strokeRect(34, 34, 188, 188);
  }

  fallbackFilterCanvas = canvas;

  return canvas;
}

function defaultHeatmapMaskCanvas(): HTMLCanvasElement {
  if (fallbackHeatmapCanvas !== null) return fallbackHeatmapCanvas;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  if (ctx !== null) {
    const imageData = ctx.createImageData(size, size);
    const data = imageData.data;

    for (let y = 0; y < size; y += 1) {
      const ny = (y / (size - 1)) * 2 - 1;

      for (let x = 0; x < size; x += 1) {
        const nx = (x / (size - 1)) * 2 - 1;
        const diamond = Math.abs(nx) + Math.abs(ny);
        const circle = Math.hypot(nx, ny);
        const sdf = Math.min(diamond - 0.62, circle - 0.45);
        const contour = Math.exp(-Math.pow(sdf * 10, 2));
        const outer = sdf > 0 ? Math.exp(-sdf * 4.5) : 1;
        const inner = sdf < 0 ? Math.min(1, -sdf * 2.4) : 0;
        const idx = (y * size + x) * 4;
        data[idx] = Math.round(contour * 255);
        data[idx + 1] = Math.round(outer * 255);
        data[idx + 2] = Math.round(inner * 255);
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(imageData, 0, 0);
  }

  fallbackHeatmapCanvas = canvas;

  return canvas;
}

function emptyImageCanvas(): HTMLCanvasElement {
  if (emptyTransparentCanvas !== null) return emptyTransparentCanvas;
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  emptyTransparentCanvas = canvas;

  return canvas;
}

function acquireSharedGl(): SharedGlState | null {
  if (glDisabled || !("document" in globalThis)) return null;

  if (sharedGl !== null) return sharedGl.lost ? null : sharedGl;

  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;

  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
    antialias: false,
    depth: false,
    stencil: false,
  });

  if (gl === null) {
    glDisabled = true;

    return null;
  }

  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  setupQuadBuffer(gl);

  const state: SharedGlState = {
    canvas,
    gl,
    programs: new Map(),
    textures: new Map(),
    noiseTexture: null,
    noiseReady: false,
    lost: false,
  };

  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    state.lost = true;
    state.programs.clear();
    state.textures.clear();
    state.noiseTexture = null;
    state.noiseReady = false;
  });

  canvas.addEventListener("webglcontextrestored", () => {
    state.lost = false;
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    setupQuadBuffer(gl);
    notifyAssetReady();
  });

  sharedGl = state;

  return state;
}

function getCompiledProgram(state: SharedGlState, kind: ShaderKind): CompiledProgram | null {
  const existing = state.programs.get(kind);

  if (existing !== undefined) return existing;

  const linked = linkProgram(state.gl, kind, sizingVertexShader, fragmentShaders[kind]);
  state.programs.set(kind, linked);

  return linked;
}

function uploadTexture(
  gl: WebGL2RenderingContext,
  existing: WebGLTexture | null,
  source: TexImageSource,
  mipmap: boolean,
  unit: number,
): WebGLTexture {
  gl.activeTexture(gl.TEXTURE0 + unit);
  const texture = existing ?? gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

  if (mipmap) {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }

  return texture;
}

function ensureNoiseImageReady(): Promise<void> {
  if (noiseReadyPromise !== null) return noiseReadyPromise;

  if (noiseImage === null) {
    const img = getShaderNoiseTexture();

    if (img !== undefined) noiseImage = img;
  }

  const img = noiseImage;

  if (img === null || (img.complete && img.naturalWidth > 0)) {
    noiseReadyPromise = Promise.resolve();

    return noiseReadyPromise;
  }

  noiseReadyPromise = new Promise<void>((resolve) => {
    img.addEventListener(
      "load",
      () => {
        if (sharedGl !== null && !sharedGl.lost) {
          sharedGl.noiseReady = false;
          notifyAssetReady();
        }

        resolve();
      },
      { once: true },
    );
    img.addEventListener("error", () => resolve(), { once: true });
  });

  return noiseReadyPromise;
}

function ensureNoiseTexture(state: SharedGlState): WebGLTexture | null {
  void ensureNoiseImageReady();

  if (state.noiseTexture !== null && state.noiseReady) {
    state.gl.activeTexture(state.gl.TEXTURE0);
    state.gl.bindTexture(state.gl.TEXTURE_2D, state.noiseTexture);

    return state.noiseTexture;
  }

  const readyImage =
    noiseImage !== null && noiseImage.complete && noiseImage.naturalWidth > 0 ? noiseImage : null;

  const source: TexImageSource = readyImage ?? createSyntheticNoiseCanvas();

  state.noiseTexture = uploadTexture(state.gl, state.noiseTexture, source, false, 0);
  state.noiseReady = readyImage !== null;

  return state.noiseTexture;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.addEventListener("load", () => resolve(image), { once: true });
    image.addEventListener("error", () => reject(new Error("Image load failed")), { once: true });
    image.src = src;
  });
}

function imageAssetKey(src: string, processor: ShaderImageProcessor | undefined): string {
  return (processor ?? "raw") + ":" + src;
}

function loadImageAsset(
  src: string,
  processor: ShaderImageProcessor | undefined,
): Promise<CachedImageSource> {
  const key = imageAssetKey(src, processor);
  const cached = imageSourceCache.get(key);

  if (cached !== undefined) return Promise.resolve(cached);

  const failed = imageErrorCache.get(key);

  if (failed !== undefined) return Promise.reject(new Error(failed));

  const existing = imagePending.get(key);

  if (existing !== undefined) return existing;

  const load = async (): Promise<CachedImageSource> => {
    if (processor === "heatmap") {
      const processed = await toProcessedHeatmap(src);
      const url = URL.createObjectURL(processed.blob);

      try {
        const img = await loadImageElement(url);

        return { source: img, width: img.naturalWidth, height: img.naturalHeight };
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    if (processor === "liquid-metal") {
      const processed = await toProcessedLiquidMetal(src);

      return {
        source: processed.imageData,
        width: processed.imageData.width,
        height: processed.imageData.height,
      };
    }

    if (processor === "gem-smoke") {
      const processed = await toProcessedGemSmoke(src);

      return {
        source: processed.imageData,
        width: processed.imageData.width,
        height: processed.imageData.height,
      };
    }

    const img = await loadImageElement(src);

    return { source: img, width: img.naturalWidth, height: img.naturalHeight };
  };

  const pending = load()
    .then((entry) => {
      if (imageSourceCache.size >= maxTextureCache) {
        const oldest = imageSourceCache.keys().next().value;

        if (oldest !== undefined) imageSourceCache.delete(oldest);
      }

      imageErrorCache.delete(key);
      imageSourceCache.set(key, entry);
      notifyAssetReady();

      return entry;
    })
    .catch(() => {
      const message = "Could not decode shader image. Choose another image.";

      if (imageErrorCache.size >= maxTextureCache) {
        const oldest = imageErrorCache.keys().next().value;

        if (oldest !== undefined) imageErrorCache.delete(oldest);
      }

      imageErrorCache.set(key, message);
      notifyAssetReady();

      throw new Error(message);
    })
    .finally(() => {
      imagePending.delete(key);
    });

  imagePending.set(key, pending);

  return pending;
}

function requestImageAsset(src: string, processor: ShaderImageProcessor | undefined) {
  const key = imageAssetKey(src, processor);

  if (imageSourceCache.has(key) || imageErrorCache.has(key) || imagePending.has(key)) return;
  void loadImageAsset(src, processor).catch(() => undefined);
}

/** Return the cached decode error message for a shader fill's custom image, if loading failed. */
export function shaderImageError(fill: ShaderFill): string | undefined {
  const def = shaderDefinition(fill.kind);
  const src = shaderImageSrc(fill.image);

  if (def.image === "none" || src === undefined) return undefined;

  return imageErrorCache.get(imageAssetKey(src, def.imageProcessor));
}

function collectLayerShaders(layers: readonly Layer[]): readonly ShaderFill[] {
  const result: ShaderFill[] = [];
  const svgGroups = svgGroupIds(layers);

  for (const layer of layers) {
    if (layer.hidden || !canStyleLayer(layer, svgGroups)) continue;

    if (isFillEnabled(layer) && isShaderFill(layer.fill)) result.push(layer.fill);

    if (layer.fillStack !== undefined) {
      for (const row of [...layer.fillStack.above, ...layer.fillStack.below]) {
        if (row.fillEnabled && isShaderFill(row.fill)) result.push(row.fill);
      }
    }
  }

  return result;
}

/**
 * Wait for all noise and custom image assets required by visible shader fills in `layers`
 * before deterministic export or screenshot capture, failing with a typed `ShaderAssetFailure`
 * if an image cannot be decoded or loading exceeds `timeoutMs`.
 */
export const prepareShaderAssets = Effect.fn("shader.prepareAssets")(function* (
  layers: readonly Layer[],
  timeoutMs: number = 10_000,
) {
  if (!("document" in globalThis)) return;

  const fills = collectLayerShaders(layers);

  if (fills.length === 0) return;

  const tasks: Promise<unknown>[] = [];
  let needsNoise = false;

  for (const fill of fills) {
    const def = shaderDefinition(fill.kind);

    if (def.usesNoiseTexture === true) needsNoise = true;

    const src = shaderImageSrc(fill.image);

    if (def.image !== "none" && src !== undefined) {
      tasks.push(loadImageAsset(src, def.imageProcessor));
    }
  }

  if (needsNoise) tasks.push(ensureNoiseImageReady());

  if (tasks.length === 0) return;

  yield* Effect.tryPromise({
    try: () =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new ShaderAssetFailure({ reason: "AssetTimeout" }));
        }, timeoutMs);

        void Promise.all(tasks)
          .then(() => {
            clearTimeout(timer);
            resolve();

            return undefined;
          })
          .catch(() => {
            clearTimeout(timer);
            reject(new ShaderAssetFailure({ reason: "ImageLoadFailed" }));
          });
      }),
    catch: (error) =>
      error instanceof ShaderAssetFailure
        ? error
        : new ShaderAssetFailure({ reason: "ImageLoadFailed" }),
  });
});

function ensureImageTexture(
  state: SharedGlState,
  fill: ShaderFill,
  mipmap: boolean,
): UploadedTexture | null {
  const def = shaderDefinition(fill.kind);
  let key: string;
  let source: TexImageSource;
  let width: number;
  let height: number;

  if (isClearedShaderImage(fill.image)) {
    const empty = emptyImageCanvas();
    key = "__empty_image";
    source = empty;
    width = empty.width;
    height = empty.height;
  } else if (fill.image !== undefined) {
    const cacheKey = (def.imageProcessor ?? "raw") + ":" + fill.image;
    const ready = imageSourceCache.get(cacheKey);

    if (ready !== undefined) {
      key = cacheKey;
      source = ready.source;
      width = ready.width;
      height = ready.height;
    } else {
      requestImageAsset(fill.image, def.imageProcessor);

      const fallback =
        def.imageProcessor === "heatmap"
          ? defaultHeatmapMaskCanvas()
          : defaultFilterPreviewCanvas();

      key = def.imageProcessor === "heatmap" ? "__default_heatmap" : "__default_filter";
      source = fallback;
      width = fallback.width;
      height = fallback.height;
    }
  } else if (def.imageProcessor === "heatmap") {
    const fallback = defaultHeatmapMaskCanvas();
    key = "__default_heatmap";
    source = fallback;
    width = fallback.width;
    height = fallback.height;
  } else {
    const fallback = defaultFilterPreviewCanvas();
    key = "__default_filter";
    source = fallback;
    width = fallback.width;
    height = fallback.height;
  }

  const textureKey = key + (mipmap ? ":mip" : ":lin");
  const existing = state.textures.get(textureKey);

  if (existing !== undefined) {
    state.gl.activeTexture(state.gl.TEXTURE1);
    state.gl.bindTexture(state.gl.TEXTURE_2D, existing.texture);

    return existing;
  }

  if (state.textures.size >= maxTextureCache) {
    const oldest = state.textures.entries().next().value;

    if (oldest !== undefined) {
      state.gl.deleteTexture(oldest[1].texture);
      state.textures.delete(oldest[0]);
    }
  }

  const uploaded = uploadTexture(state.gl, null, source, mipmap, 1);

  const record: UploadedTexture = {
    texture: uploaded,
    aspectRatio: Math.max(1, width) / Math.max(1, height),
    mipmapped: mipmap,
  };

  state.textures.set(textureKey, record);

  return record;
}

function defaultFitFor(kind: ShaderKind): number {
  return ShaderFitOptions[legacyShaderDefaultFit(kind)];
}

function setFloat(
  gl: WebGL2RenderingContext,
  uniforms: ReadonlyMap<string, WebGLUniformLocation>,
  name: string,
  value: number,
) {
  const location = uniforms.get(name);

  if (location !== undefined) gl.uniform1f(location, value);
}

function setInt(
  gl: WebGL2RenderingContext,
  uniforms: ReadonlyMap<string, WebGLUniformLocation>,
  name: string,
  value: number,
) {
  const location = uniforms.get(name);

  if (location !== undefined) gl.uniform1i(location, value);
}

/**
 * Render one shader frame via the shared WebGL2 context and blit into the target 2D canvas.
 * Returns false if WebGL2 is unavailable or compilation fails so callers can draw a static fallback.
 */
export function renderShaderGl(
  target: HTMLCanvasElement,
  fill: ShaderFill,
  width: number,
  height: number,
  timeSeconds: number,
  opacity: number,
  pixelRatio: number,
): boolean {
  const state = acquireSharedGl();

  if (state === null) return false;
  const compiled = getCompiledProgram(state, fill.kind);

  if (compiled === null) return false;

  const { gl, canvas } = state;

  if (canvas.width !== width) canvas.width = width;

  if (canvas.height !== height) canvas.height = height;

  gl.useProgram(compiled.program);
  gl.viewport(0, 0, width, height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);

  const { uniforms } = compiled;
  const def = shaderDefinition(fill.kind);
  const baseFrameSeconds = (fill.frame ?? 0) / 1000;
  const effectiveTime = def.animated ? baseFrameSeconds + timeSeconds : baseFrameSeconds;

  setFloat(gl, uniforms, "u_time", effectiveTime);
  const resLoc = uniforms.get("u_resolution");

  if (resLoc !== undefined) gl.uniform2f(resLoc, width, height);
  setFloat(gl, uniforms, "u_pixelRatio", pixelRatio);
  setFloat(gl, uniforms, "u_originX", 0.5);
  setFloat(gl, uniforms, "u_originY", 0.5);
  setFloat(gl, uniforms, "u_worldWidth", 0);
  setFloat(gl, uniforms, "u_worldHeight", 0);
  setFloat(
    gl,
    uniforms,
    "u_fit",
    fill.fit !== undefined ? ShaderFitOptions[fill.fit] : defaultFitFor(fill.kind),
  );
  setFloat(gl, uniforms, "u_scale", fill.scale ?? 1);
  setFloat(gl, uniforms, "u_rotation", fill.rotation ?? 0);
  setFloat(gl, uniforms, "u_offsetX", fill.offsetX ?? 0);
  setFloat(gl, uniforms, "u_offsetY", fill.offsetY ?? 0);

  if (def.colors !== undefined && fill.colors !== undefined) {
    const colorsLoc = uniforms.get("u_colors");

    if (colorsLoc !== undefined) {
      const packed = new Float32Array(def.colors.max * 4);

      for (let i = 0; i < fill.colors.length && i < def.colors.max; i += 1) {
        const rgba = getShaderColorFromString(fill.colors[i] ?? "#000000");
        packed[i * 4] = rgba[0];
        packed[i * 4 + 1] = rgba[1];
        packed[i * 4 + 2] = rgba[2];
        packed[i * 4 + 3] = rgba[3];
      }

      gl.uniform4fv(colorsLoc, packed);
    }

    setFloat(gl, uniforms, "u_colorsCount", fill.colors.length);
  }

  for (const param of def.params) {
    const uniformName = param.uniform ?? "u_" + param.key;
    const location = uniforms.get(uniformName);

    if (location === undefined) continue;
    const raw = fill.params[param.key];

    if (raw === undefined) continue;

    switch (param.type) {
      case "number":
      case "integer":
        if (Predicate.isNumber(raw)) gl.uniform1f(location, raw);
        break;
      case "boolean":
        if (Predicate.isBoolean(raw)) gl.uniform1i(location, raw ? 1 : 0);
        break;
      case "color":
        if (Predicate.isString(raw)) gl.uniform4fv(location, getShaderColorFromString(raw));
        break;
      case "enum":
        if (Predicate.isString(raw)) {
          const option = param.options.find((entry) => entry.value === raw);

          if (option !== undefined) gl.uniform1f(location, option.uniformValue);
        }

        break;
    }
  }

  if (def.usesNoiseTexture === true && uniforms.has("u_noiseTexture")) {
    ensureNoiseTexture(state);
    setInt(gl, uniforms, "u_noiseTexture", 0);
  }

  if (def.image !== "none") {
    const hasCustomImage = shaderImageSrc(fill.image) !== undefined;
    const clearedImage = isClearedShaderImage(fill.image);

    if (def.hasIsImageUniform === true) {
      setInt(
        gl,
        uniforms,
        "u_isImage",
        hasCustomImage || (!clearedImage && def.image === "required") ? 1 : 0,
      );
    }

    if (uniforms.has("u_image")) {
      const uploaded = ensureImageTexture(state, fill, def.mipmapImage === true);

      if (uploaded !== null) {
        setInt(gl, uniforms, "u_image", 1);
        setFloat(gl, uniforms, "u_imageAspectRatio", uploaded.aspectRatio);
      }
    }
  }

  gl.drawArrays(gl.TRIANGLES, 0, 6);

  const ctx = target.getContext("2d");

  if (ctx === null) return false;
  ctx.clearRect(0, 0, width, height);
  ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
  ctx.drawImage(canvas, 0, 0, width, height, 0, 0, width, height);
  ctx.globalAlpha = 1;

  return true;
}

type AnimationTask = {
  readonly tick: (now: number) => void;
};

const activeAnimations = new Set<AnimationTask>();

let sharedRafId = 0;

function runAnimationFrame(now: number) {
  sharedRafId = 0;

  if (activeAnimations.size === 0) return;

  for (const task of activeAnimations) task.tick(now);

  if (activeAnimations.size > 0) sharedRafId = window.requestAnimationFrame(runAnimationFrame);
}

/** Register an animated shader canvas with the single shared rAF scheduler. */
export function registerShaderAnimation(tick: (now: number) => void): () => void {
  const task: AnimationTask = { tick };
  activeAnimations.add(task);

  if (sharedRafId === 0) sharedRafId = window.requestAnimationFrame(runAnimationFrame);

  return () => {
    activeAnimations.delete(task);

    if (activeAnimations.size === 0 && sharedRafId !== 0) {
      window.cancelAnimationFrame(sharedRafId);
      sharedRafId = 0;
    }
  };
}
