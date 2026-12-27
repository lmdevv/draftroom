import { Predicate } from "effect";
import type { ShaderKind, ShaderParamValue } from "@draftroom/core";

/** Collapsible shader sub-section opened with `+` and zeroed/closed with `−`. */
export type ShaderCollapsibleSection = {
  readonly id: string;
  readonly title: string;
  readonly params: readonly string[];
  readonly openValues: Readonly<Record<string, number>>;
  readonly closeValues: Readonly<Record<string, number>>;
  readonly isOpen: (params: Readonly<Record<string, ShaderParamValue>>) => boolean;
  /** When true, clicking `+` keeps the section open locally even if openValues are all 0. */
  readonly zeroOnOpen?: boolean;
};

/** Color section rendered in the shader inspector. */
export type ShaderColorSection =
  | {
      readonly kind: "list";
      readonly title: string;
    }
  | {
      readonly kind: "group";
      readonly title: string;
      readonly keys: readonly string[];
    }
  | {
      readonly kind: "single";
      readonly title: string;
      readonly key: string;
      readonly optional?: boolean;
      /** Another color at the end of the section. It stays when the first one is removed. */
      readonly last?: string;
    };

/** Transform field rendered in the Transform section. */
export type ShaderTransformField = "rotation" | "offsetX" | "offsetY";

/** Ordered inspector block rendered after Presets, Image/Shape, and Parameters. */
type ShaderPanelBlock =
  | { readonly type: "collapsible"; readonly section: ShaderCollapsibleSection }
  | {
      readonly type: "group";
      readonly id: string;
      readonly title: string;
      readonly params: readonly string[];
    }
  | { readonly type: "transform"; readonly fields: readonly ShaderTransformField[] }
  | { readonly type: "colors"; readonly section: ShaderColorSection };

/** Declarative inspector layout for one shader matching Paper's panel order and labels. */
export type ShaderPanelSpec = {
  readonly media?: {
    readonly kind: "image" | "shape";
    readonly hasFit?: boolean;
    readonly maskParam?: string;
    readonly params?: readonly string[];
  };
  readonly showScaleInParameters: boolean;
  readonly parameterOrder: readonly string[];
  readonly segmentedParams?: readonly string[];
  readonly blocks: readonly ShaderPanelBlock[];
};

function positive(params: Readonly<Record<string, ShaderParamValue>>, ...keys: readonly string[]) {
  return keys.some((key) => {
    const value = params[key];

    return Predicate.isNumber(value) && value > 0;
  });
}

const grainTwoParam: ShaderCollapsibleSection = {
  id: "grain",
  title: "Grain",
  params: ["grainMixer", "grainOverlay"],
  openValues: { grainMixer: 0.1, grainOverlay: 0.1 },
  closeValues: { grainMixer: 0, grainOverlay: 0 },
  isOpen: (params) => positive(params, "grainMixer", "grainOverlay"),
};

const grainThreeParam = (
  openMixer: number,
  openOverlay: number,
  openSize: number,
): ShaderCollapsibleSection => ({
  id: "grain",
  title: "Grain",
  params: ["grainMixer", "grainOverlay", "grainSize"],
  openValues: { grainMixer: openMixer, grainOverlay: openOverlay, grainSize: openSize },
  closeValues: { grainMixer: 0, grainOverlay: 0 },
  isOpen: (params) => positive(params, "grainMixer", "grainOverlay"),
});

const marginsSection = (openValue: number, zeroOnOpen = false): ShaderCollapsibleSection => ({
  id: "margins",
  title: "Margins",
  params: ["marginLeft", "marginRight", "marginTop", "marginBottom"],
  openValues: {
    marginLeft: openValue,
    marginRight: openValue,
    marginTop: openValue,
    marginBottom: openValue,
  },
  closeValues: { marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0 },
  isOpen: (params) => positive(params, "marginLeft", "marginRight", "marginTop", "marginBottom"),
  ...(zeroOnOpen && { zeroOnOpen: true }),
});

/** Exact Paper panel specification for every shader kind. */
export const shaderPanelSpecs: Readonly<Record<ShaderKind, ShaderPanelSpec>> = {
  "paper-texture": {
    media: { kind: "image", hasFit: true, params: ["clip", "distortion", "blending"] },
    showScaleInParameters: true,
    parameterOrder: [
      "seed",
      "angle",
      "roughness",
      "roughnessSize",
      "roughnessRows",
      "fiber",
      "fiberSize",
      "drops",
    ],
    blocks: [
      {
        type: "collapsible",
        section: {
          id: "folds",
          title: "Folds",
          params: ["folds", "foldSizeX", "foldSizeY", "foldOffsetX", "foldOffsetY"],
          openValues: { folds: 0.5, foldSizeX: 1, foldSizeY: 1, foldOffsetX: 0, foldOffsetY: 0 },
          closeValues: { folds: 0 },
          isOpen: (params) => positive(params, "folds"),
        },
      },
      {
        type: "collapsible",
        section: {
          id: "wrinkles",
          title: "Wrinkles",
          params: ["wrinkles", "wrinkleSize"],
          openValues: { wrinkles: 1, wrinkleSize: 0.65 },
          closeValues: { wrinkles: 0 },
          isOpen: (params) => positive(params, "wrinkles"),
        },
      },
      {
        type: "collapsible",
        section: {
          id: "crumples",
          title: "Crumples",
          params: ["crumples", "crumpleCount"],
          openValues: { crumples: 0.4, crumpleCount: 6 },
          closeValues: { crumples: 0 },
          isOpen: (params) => positive(params, "crumples"),
        },
      },
      {
        type: "colors",
        section: {
          kind: "single",
          title: "Paper",
          key: "colorPaper",
          optional: true,
          last: "colorShadow",
        },
      },
    ],
  },

  "fluted-glass": {
    media: { kind: "image", hasFit: true },
    showScaleInParameters: true,
    parameterOrder: [
      "shape",
      "distortionShape",
      "size",
      "highlights",
      "shadows",
      "angle",
      "distortion",
      "shift",
      "stretch",
      "blur",
      "edges",
    ],
    blocks: [
      { type: "collapsible", section: grainTwoParam },
      { type: "collapsible", section: marginsSection(0.1) },
      {
        type: "colors",
        section: {
          kind: "single",
          title: "Highlight",
          key: "colorHighlight",
          optional: true,
          last: "colorShadow",
        },
      },
    ],
  },

  water: {
    media: { kind: "image", hasFit: true, params: ["caustic", "edges"] },
    showScaleInParameters: true,
    parameterOrder: ["size", "highlights", "layering", "waves"],
    blocks: [
      {
        type: "colors",
        section: { kind: "single", title: "Highlight", key: "colorHighlight", optional: true },
      },
    ],
  },

  "image-dithering": {
    media: { kind: "image", hasFit: true },
    showScaleInParameters: true,
    parameterOrder: ["type", "originalColors", "inverted", "size", "colorSteps"],
    segmentedParams: ["type"],
    blocks: [
      {
        type: "colors",
        section: { kind: "group", title: "Foreground", keys: ["colorFront", "colorHighlight"] },
      },
    ],
  },

  "halftone-dots": {
    media: { kind: "image", hasFit: true },
    showScaleInParameters: true,
    parameterOrder: ["type", "originalColors", "inverted", "grid", "size", "radius", "contrast"],
    segmentedParams: ["type", "grid"],
    blocks: [
      { type: "collapsible", section: grainThreeParam(0.2, 0.2, 0.5) },
      { type: "colors", section: { kind: "single", title: "Foreground", key: "colorFront" } },
    ],
  },

  "halftone-cmyk": {
    media: { kind: "image", hasFit: true },
    showScaleInParameters: true,
    parameterOrder: ["type", "size", "gridNoise", "softness", "contrast"],
    segmentedParams: ["type"],
    blocks: [
      {
        type: "colors",
        section: {
          kind: "group",
          title: "Colors",
          keys: ["colorC", "colorM", "colorY", "colorK"],
        },
      },
      {
        type: "group",
        id: "gain",
        title: "Gain",
        params: ["gainC", "gainM", "gainY", "gainK"],
      },
      {
        type: "group",
        id: "flood",
        title: "Flood",
        params: ["floodC", "floodM", "floodY", "floodK"],
      },
      { type: "collapsible", section: grainThreeParam(0.1, 0.1, 0.1) },
    ],
  },

  "lens-distortion": {
    media: { kind: "image", hasFit: true, params: ["imageX", "imageY"] },
    showScaleInParameters: true,
    parameterOrder: [
      "spread",
      "bias",
      "angle",
      "perspective",
      "count",
      "dispersion",
      "dispersionShift",
      "dispersionColor",
      "focusCenter",
      "focusEdges",
      "swirl",
      "noise",
      "noiseFrequency",
      "noiseOffset",
      "lensBulge",
      "lensCircle",
    ],
    blocks: [{ type: "collapsible", section: grainTwoParam }],
  },

  heatmap: {
    media: { kind: "shape" },
    showScaleInParameters: true,
    parameterOrder: ["angle", "noise", "innerGlow", "outerGlow", "contour"],
    blocks: [{ type: "colors", section: { kind: "list", title: "Foreground" } }],
  },

  "liquid-metal": {
    media: { kind: "shape", maskParam: "shape" },
    showScaleInParameters: true,
    parameterOrder: [
      "repetition",
      "contour",
      "distortion",
      "softness",
      "angle",
      "shiftRed",
      "shiftBlue",
    ],
    blocks: [
      { type: "transform", fields: ["rotation"] },
      {
        type: "colors",
        section: { kind: "single", title: "Tint", key: "colorTint", optional: true },
      },
    ],
  },

  "gem-smoke": {
    media: { kind: "shape", maskParam: "shape" },
    showScaleInParameters: true,
    parameterOrder: [
      "size",
      "outerDistortion",
      "innerDistortion",
      "outerGlow",
      "innerGlow",
      "offset",
      "angle",
    ],
    blocks: [
      { type: "colors", section: { kind: "list", title: "Colors" } },
      {
        type: "colors",
        section: { kind: "single", title: "Inner", key: "colorInner", optional: true },
      },
    ],
  },

  "mesh-gradient": {
    showScaleInParameters: true,
    parameterOrder: ["distortion", "swirl"],
    blocks: [
      { type: "collapsible", section: grainTwoParam },
      { type: "transform", fields: ["rotation", "offsetX", "offsetY"] },
      { type: "colors", section: { kind: "list", title: "Foreground" } },
    ],
  },

  "static-mesh-gradient": {
    showScaleInParameters: true,
    parameterOrder: ["positions", "waveX", "waveXShift", "waveY", "waveYShift", "mixing"],
    blocks: [
      { type: "collapsible", section: grainTwoParam },
      { type: "transform", fields: ["rotation", "offsetX", "offsetY"] },
      { type: "colors", section: { kind: "list", title: "Foreground" } },
    ],
  },

  "static-radial-gradient": {
    showScaleInParameters: true,
    parameterOrder: ["radius", "focalDistance", "focalAngle", "falloff", "mixing"],
    blocks: [
      {
        type: "collapsible",
        section: {
          id: "distortion",
          title: "Distortion",
          params: ["distortion", "distortionShift", "distortionFreq"],
          openValues: { distortion: 0.5, distortionShift: 0, distortionFreq: 12 },
          closeValues: { distortion: 0 },
          isOpen: (params) => positive(params, "distortion"),
        },
      },
      { type: "collapsible", section: grainTwoParam },
      { type: "transform", fields: ["offsetX", "offsetY"] },
      { type: "colors", section: { kind: "list", title: "Foreground" } },
    ],
  },

  dithering: {
    showScaleInParameters: true,
    parameterOrder: ["type", "shape", "size"],
    segmentedParams: ["type"],
    blocks: [
      { type: "transform", fields: ["rotation", "offsetX", "offsetY"] },
      { type: "colors", section: { kind: "single", title: "Foreground", key: "colorFront" } },
    ],
  },

  "grain-gradient": {
    showScaleInParameters: true,
    parameterOrder: ["shape", "softness", "intensity", "noise"],
    blocks: [
      { type: "transform", fields: ["rotation", "offsetX", "offsetY"] },
      { type: "colors", section: { kind: "list", title: "Foreground" } },
    ],
  },

  "dot-orbit": {
    showScaleInParameters: true,
    parameterOrder: ["size", "sizeRange", "spreading", "stepsPerColor"],
    blocks: [{ type: "colors", section: { kind: "list", title: "Foreground" } }],
  },

  "dot-grid": {
    showScaleInParameters: false,
    parameterOrder: ["shape", "size", "gapX", "gapY", "strokeWidth", "sizeRange", "opacityRange"],
    segmentedParams: ["shape"],
    blocks: [
      { type: "transform", fields: ["rotation"] },
      { type: "colors", section: { kind: "single", title: "Foreground", key: "colorFill" } },
      {
        type: "colors",
        section: { kind: "single", title: "Stroke", key: "colorStroke", optional: true },
      },
    ],
  },

  warp: {
    showScaleInParameters: true,
    parameterOrder: [
      "shape",
      "softness",
      "proportion",
      "swirl",
      "swirlIterations",
      "distortion",
      "shapeScale",
    ],
    segmentedParams: ["shape"],
    blocks: [{ type: "colors", section: { kind: "list", title: "Foreground" } }],
  },

  spiral: {
    showScaleInParameters: true,
    parameterOrder: [
      "softness",
      "density",
      "distortion",
      "strokeWidth",
      "strokeTaper",
      "strokeCap",
      "noise",
      "noiseFrequency",
    ],
    blocks: [
      { type: "transform", fields: ["rotation", "offsetX", "offsetY"] },
      { type: "colors", section: { kind: "single", title: "Foreground", key: "colorFront" } },
    ],
  },

  swirl: {
    showScaleInParameters: true,
    parameterOrder: [
      "softness",
      "bandCount",
      "twist",
      "proportion",
      "center",
      "noise",
      "noiseFrequency",
    ],
    blocks: [
      { type: "transform", fields: ["offsetX", "offsetY"] },
      { type: "colors", section: { kind: "list", title: "Foreground" } },
    ],
  },

  waves: {
    showScaleInParameters: true,
    parameterOrder: ["frequency", "amplitude", "spacing", "proportion", "softness", "shape"],
    blocks: [
      { type: "transform", fields: ["rotation"] },
      { type: "colors", section: { kind: "single", title: "Foreground", key: "colorFront" } },
    ],
  },

  "neuro-noise": {
    showScaleInParameters: true,
    parameterOrder: ["brightness", "contrast"],
    blocks: [
      { type: "colors", section: { kind: "single", title: "Foreground", key: "colorFront" } },
      {
        type: "colors",
        section: { kind: "single", title: "Tint", key: "colorMid", optional: true },
      },
    ],
  },

  "perlin-noise": {
    showScaleInParameters: true,
    parameterOrder: ["proportion", "softness", "octaveCount", "lacunarity", "persistence"],
    blocks: [
      { type: "colors", section: { kind: "single", title: "Foreground", key: "colorFront" } },
    ],
  },

  "simplex-noise": {
    showScaleInParameters: true,
    parameterOrder: ["stepsPerColor", "softness"],
    blocks: [{ type: "colors", section: { kind: "list", title: "Foreground" } }],
  },

  voronoi: {
    showScaleInParameters: true,
    parameterOrder: ["stepsPerColor", "glow", "gap", "distortion"],
    blocks: [
      { type: "colors", section: { kind: "list", title: "Foreground" } },
      {
        type: "colors",
        section: { kind: "single", title: "Glow", key: "colorGlow", optional: true },
      },
      {
        type: "colors",
        section: { kind: "single", title: "Gap", key: "colorGap", optional: true },
      },
    ],
  },

  "pulsing-border": {
    showScaleInParameters: true,
    parameterOrder: [
      "aspectRatio",
      "roundness",
      "softness",
      "thickness",
      "intensity",
      "bloom",
      "spots",
      "spotSize",
      "pulse",
      "smoke",
      "smokeSize",
    ],
    segmentedParams: ["aspectRatio"],
    blocks: [
      { type: "collapsible", section: marginsSection(0, true) },
      { type: "transform", fields: ["rotation"] },
      { type: "colors", section: { kind: "list", title: "Foreground" } },
    ],
  },

  metaballs: {
    showScaleInParameters: true,
    parameterOrder: ["size", "count"],
    blocks: [
      { type: "transform", fields: ["offsetX", "offsetY"] },
      { type: "colors", section: { kind: "list", title: "Foreground" } },
    ],
  },

  "color-panels": {
    showScaleInParameters: true,
    parameterOrder: [
      "density",
      "angle1",
      "angle2",
      "length",
      "edges",
      "blur",
      "fadeIn",
      "fadeOut",
      "gradient",
    ],
    blocks: [
      { type: "transform", fields: ["rotation", "offsetX", "offsetY"] },
      { type: "colors", section: { kind: "list", title: "Foreground" } },
    ],
  },

  "smoke-ring": {
    showScaleInParameters: true,
    parameterOrder: ["thickness", "radius", "innerShape", "noiseScale", "noiseIterations"],
    blocks: [
      { type: "transform", fields: ["offsetX", "offsetY"] },
      { type: "colors", section: { kind: "list", title: "Foreground" } },
    ],
  },

  "god-rays": {
    showScaleInParameters: true,
    parameterOrder: ["intensity", "density", "spotty", "midSize", "midIntensity", "bloom"],
    blocks: [
      { type: "transform", fields: ["offsetX", "offsetY"] },
      { type: "colors", section: { kind: "list", title: "Foreground" } },
      {
        type: "colors",
        section: { kind: "single", title: "Bloom", key: "colorBloom", optional: true },
      },
    ],
  },
};
