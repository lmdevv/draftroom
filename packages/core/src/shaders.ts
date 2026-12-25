import { Predicate, Schema, SchemaTransformation } from "effect";

/** Menu sections grouping the shader library in reference order. */
export const shaderGroups = ["image-filters", "logo-animations", "effects"] as const;

/** Schema for shader menu sections. */
export const ShaderGroup = Schema.Literals(shaderGroups);

/** Shader library menu section identifier. */
export type ShaderGroup = typeof ShaderGroup.Type;

/** Display labels for shader library menu sections. */
export const shaderGroupLabels: Readonly<Record<ShaderGroup, string>> = {
  "image-filters": "Image filters",
  "logo-animations": "Logo animations",
  effects: "Effects",
};

/** Supported shader kinds in exact menu order. */
export const shaderKinds = [
  "paper-texture",
  "fluted-glass",
  "water",
  "image-dithering",
  "halftone-dots",
  "halftone-cmyk",
  "lens-distortion",
  "heatmap",
  "liquid-metal",
  "gem-smoke",
  "mesh-gradient",
  "static-mesh-gradient",
  "static-radial-gradient",
  "dithering",
  "grain-gradient",
  "dot-orbit",
  "dot-grid",
  "warp",
  "spiral",
  "swirl",
  "waves",
  "neuro-noise",
  "perlin-noise",
  "simplex-noise",
  "voronoi",
  "pulsing-border",
  "metaballs",
  "color-panels",
  "smoke-ring",
  "god-rays",
] as const;

/** Schema for supported shader kinds. */
export const ShaderKind = Schema.Literals(shaderKinds);

/** Shader kind identifier. */
export type ShaderKind = typeof ShaderKind.Type;

/** Legacy procedural shader kinds accepted on load and migrated to modern equivalents. */
export const legacyShaderKinds = ["mesh", "grain", "halftone"] as const;

/** Legacy procedural shader kind identifier. */
export type LegacyShaderKind = (typeof legacyShaderKinds)[number];

/** Shader sizing fit modes supported by the vertex shader. */
export const shaderFitModes = ["none", "contain", "cover"] as const;

/** Schema for shader sizing fit modes. */
export const ShaderFit = Schema.Literals(shaderFitModes);

/** Shader sizing fit mode. */
export type ShaderFit = typeof ShaderFit.Type;

/** Validated bounds for shader animation speed. */
export const shaderSpeedBounds = { minimum: 0, maximum: 4 } as const;

/** Validated bounds for global shader scale. */
export const shaderScaleBounds = { minimum: 0.01, maximum: 10 } as const;

/** Validated bounds for global shader rotation in degrees. */
export const shaderRotationBounds = { minimum: -360, maximum: 360 } as const;

/** Validated bounds for global shader horizontal and vertical offsets. */
export const shaderOffsetBounds = { minimum: -2, maximum: 2 } as const;

/** Validated bounds for deterministic starting frame in milliseconds. */
export const shaderFrameBounds = { minimum: 0, maximum: 10_000_000 } as const;

/** Validated bounds for legacy procedural shader intensity. */
export const shaderIntensityBounds = { minimum: 0, maximum: 1 } as const;

/** Validated bounds for legacy procedural shader seeds. */
export const shaderSeedBounds = { minimum: 0, maximum: 999_999 } as const;

/** Serializable shader parameter primitive value. */
export type ShaderParamValue = number | boolean | string;

/** Numeric or integer shader parameter descriptor. */
export type ShaderNumberParam = {
  readonly key: string;
  readonly uniform?: string;
  readonly label: string;
  readonly type: "number" | "integer";
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly default: number;
};

/** Boolean toggle shader parameter descriptor. */
export type ShaderBooleanParam = {
  readonly key: string;
  readonly uniform?: string;
  readonly label: string;
  readonly type: "boolean";
  readonly default: boolean;
};

/** Single color shader parameter descriptor. */
export type ShaderColorParam = {
  readonly key: string;
  readonly uniform?: string;
  readonly label: string;
  readonly type: "color";
  readonly default: string;
};

/** Named option for an enum shader parameter. */
export type ShaderEnumOption = {
  readonly value: string;
  readonly label: string;
  readonly uniformValue: number;
};

/** Enumerated choice shader parameter descriptor. */
export type ShaderEnumParam = {
  readonly key: string;
  readonly uniform?: string;
  readonly label: string;
  readonly type: "enum";
  readonly options: readonly ShaderEnumOption[];
  readonly default: string;
};

/** Registry descriptor for a single shader parameter. */
export type ShaderParamDef =
  | ShaderNumberParam
  | ShaderBooleanParam
  | ShaderColorParam
  | ShaderEnumParam;

/** Color list constraints and default palette for multi-color shaders. */
export type ShaderColorLimits = {
  readonly min: number;
  readonly max: number;
  readonly default: readonly string[];
};

/** Named preset overriding a shader's parameters, colors, motion, or sizing. */
export type ShaderPresetDef = {
  readonly name: string;
  readonly colors?: readonly string[];
  readonly params?: Readonly<Record<string, ShaderParamValue>>;
  readonly speed?: number;
  readonly scale?: number;
  readonly rotation?: number;
};

/** Image preprocessing pipeline required by logo animation shaders. */
export type ShaderImageProcessor = "heatmap" | "liquid-metal" | "gem-smoke";

/** Single source of truth describing one shader for schema, inspector, renderer, export, and MCP. */
export type ShaderDefinition = {
  readonly kind: ShaderKind;
  readonly group: ShaderGroup;
  readonly label: string;
  readonly componentName: string;
  readonly animated: boolean;
  readonly defaultSpeed: number;
  readonly image: "none" | "optional" | "required";
  readonly imageProcessor?: ShaderImageProcessor;
  readonly hasIsImageUniform?: boolean;
  readonly mipmapImage?: boolean;
  readonly usesNoiseTexture?: boolean;
  readonly sizingMode: "object" | "pattern";
  readonly colors?: ShaderColorLimits;
  readonly params: readonly ShaderParamDef[];
  readonly presets: readonly ShaderPresetDef[];
};

function num(
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  fallback: number,
  uniform?: string,
): ShaderNumberParam {
  return uniform === undefined
    ? { key, label, type: "number", min, max, step, default: fallback }
    : { key, uniform, label, type: "number", min, max, step, default: fallback };
}

function int(
  key: string,
  label: string,
  min: number,
  max: number,
  fallback: number,
  uniform?: string,
): ShaderNumberParam {
  return uniform === undefined
    ? { key, label, type: "integer", min, max, step: 1, default: fallback }
    : { key, uniform, label, type: "integer", min, max, step: 1, default: fallback };
}

function bool(key: string, label: string, fallback: boolean, uniform?: string): ShaderBooleanParam {
  return uniform === undefined
    ? { key, label, type: "boolean", default: fallback }
    : { key, uniform, label, type: "boolean", default: fallback };
}

function color(key: string, label: string, fallback: string, uniform?: string): ShaderColorParam {
  return uniform === undefined
    ? { key, label, type: "color", default: fallback }
    : { key, uniform, label, type: "color", default: fallback };
}

function choice(
  key: string,
  label: string,
  options: readonly ShaderEnumOption[],
  fallback: string,
  uniform?: string,
): ShaderEnumParam {
  return uniform === undefined
    ? { key, label, type: "enum", options, default: fallback }
    : { key, uniform, label, type: "enum", options, default: fallback };
}

const ditheringTypeOptions: readonly ShaderEnumOption[] = [
  { value: "random", label: "Random", uniformValue: 1 },
  { value: "2x2", label: "2×2 Bayer", uniformValue: 2 },
  { value: "4x4", label: "4×4 Bayer", uniformValue: 3 },
  { value: "8x8", label: "8×8 Bayer", uniformValue: 4 },
];

const logoMaskOptions: readonly ShaderEnumOption[] = [
  { value: "none", label: "None", uniformValue: 0 },
  { value: "circle", label: "Circle", uniformValue: 1 },
  { value: "daisy", label: "Daisy", uniformValue: 2 },
  { value: "diamond", label: "Diamond", uniformValue: 3 },
  { value: "metaballs", label: "Metaballs", uniformValue: 4 },
];

/** Complete typed shader library registry in menu order. */
export const shaderRegistry: readonly ShaderDefinition[] = [
  // Image filters
  {
    kind: "paper-texture",
    group: "image-filters",
    label: "Paper Texture",
    componentName: "PaperTexture",
    animated: false,
    defaultSpeed: 0,
    image: "optional",
    hasIsImageUniform: true,
    mipmapImage: true,
    usesNoiseTexture: true,
    sizingMode: "object",
    params: [
      color("colorBack", "Backdrop", "#00000000"),
      color("colorPaper", "Paper", "#f5efe6"),
      color("colorShadow", "Shadow", "#2b241d"),
      num("blending", "Blending", 0, 1, 0.01, 0.4),
      num("distortion", "Distortion", -1, 1, 0.01, 0.12),
      bool("clip", "Clip to image", false),
      num("angle", "Light angle", 0, 360, 1, 45),
      num("seed", "Seed", 0, 1000, 1, 12),
      num("roughness", "Roughness", 0, 1, 0.01, 0.45),
      num("roughnessSize", "Roughness size", 0, 1, 0.01, 0.4),
      num("roughnessRows", "Laid rows", 0, 1, 0.01, 0.1),
      num("fiber", "Fiber", 0, 1, 0.01, 0.35),
      num("fiberSize", "Fiber size", 0, 1, 0.01, 0.3),
      num("folds", "Folds", 0, 1, 0.01, 0.25),
      num("foldSizeX", "Fold width", 0, 1, 0.01, 0.5),
      num("foldSizeY", "Fold height", 0, 1, 0.01, 0.5),
      num("foldOffsetX", "Fold offset X", 0, 1, 0.01, 0.2),
      num("foldOffsetY", "Fold offset Y", 0, 1, 0.01, 0.2),
      num("wrinkles", "Wrinkles", 0, 1, 0.01, 0.35),
      num("wrinkleSize", "Wrinkle size", 0, 1, 0.01, 0.45),
      num("crumples", "Crumples", 0, 1, 0.01, 0.4),
      int("crumpleCount", "Crumple count", 2, 15, 8),
      num("drops", "Speckles", 0, 1, 0.01, 0.15),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Archival Kraft",
        params: {
          colorPaper: "#dcc7a1",
          colorShadow: "#4a3723",
          roughness: 0.72,
          fiber: 0.65,
          crumples: 0.55,
          drops: 0.3,
        },
      },
      {
        name: "Crisp Folded",
        params: {
          colorPaper: "#faf8f4",
          colorShadow: "#334155",
          folds: 0.75,
          crumples: 0.2,
          roughness: 0.25,
          wrinkles: 0.15,
        },
      },
    ],
  },
  {
    kind: "fluted-glass",
    group: "image-filters",
    label: "Fluted Glass",
    componentName: "FlutedGlass",
    animated: false,
    defaultSpeed: 0,
    image: "required",
    sizingMode: "object",
    params: [
      color("colorBack", "Backdrop", "#0f172a"),
      color("colorShadow", "Shadow", "#000000"),
      color("colorHighlight", "Highlight", "#ffffff"),
      choice(
        "shape",
        "Grid",
        [
          { value: "lines", label: "Lines", uniformValue: 1 },
          { value: "linesIrregular", label: "Irregular lines", uniformValue: 2 },
          { value: "wave", label: "Wave", uniformValue: 3 },
          { value: "zigzag", label: "Zigzag", uniformValue: 4 },
          { value: "pattern", label: "Pattern", uniformValue: 5 },
        ],
        "lines",
      ),
      choice(
        "distortionShape",
        "Profile",
        [
          { value: "prism", label: "Prism", uniformValue: 1 },
          { value: "lens", label: "Lens", uniformValue: 2 },
          { value: "contour", label: "Contour", uniformValue: 3 },
          { value: "cascade", label: "Cascade", uniformValue: 4 },
          { value: "flat", label: "Flat", uniformValue: 5 },
        ],
        "prism",
      ),
      num("size", "Rib size", 0.01, 1, 0.01, 0.45),
      num("angle", "Angle", -180, 180, 1, 0),
      num("distortion", "Distortion", 0, 1, 0.01, 0.55),
      num("shift", "Shift", -1, 1, 0.01, 0),
      num("stretch", "Stretch", 0, 1, 0.01, 0),
      num("shadows", "Shadows", 0, 1, 0.01, 0.25),
      num("highlights", "Highlights", 0, 1, 0.01, 0.2),
      num("blur", "Blur", 0, 1, 0.01, 0.05),
      num("edges", "Edges", 0, 1, 0.01, 0.25),
      num("marginLeft", "Margin left", 0, 1, 0.01, 0),
      num("marginRight", "Margin right", 0, 1, 0.01, 0),
      num("marginTop", "Margin top", 0, 1, 0.01, 0),
      num("marginBottom", "Margin bottom", 0, 1, 0.01, 0),
      num("grainMixer", "Grain mix", 0, 1, 0.01, 0),
      num("grainOverlay", "Grain overlay", 0, 1, 0.01, 0),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Frosted Reeds",
        params: {
          ["shape"]: "linesIrregular",
          ["distortionShape"]: "lens",
          size: 0.28,
          distortion: 0.72,
          blur: 0.35,
          highlights: 0.35,
        },
      },
      {
        name: "Diagonal Wave",
        params: {
          ["shape"]: "wave",
          ["distortionShape"]: "contour",
          angle: 35,
          size: 0.55,
          distortion: 0.65,
          shadows: 0.4,
        },
      },
    ],
  },
  {
    kind: "water",
    group: "image-filters",
    label: "Water",
    componentName: "Water",
    animated: true,
    defaultSpeed: 0.4,
    image: "optional",
    sizingMode: "object",
    params: [
      color("colorBack", "Backdrop", "#0e4d64"),
      color("colorHighlight", "Highlight", "#e0f7ff"),
      num("highlights", "Highlights", 0, 1, 0.01, 0.35),
      num("layering", "Layering", 0, 1, 0.01, 0.5),
      num("edges", "Edges", 0, 1, 0.01, 0.6),
      num("caustic", "Caustic", 0, 1, 0.01, 0.45),
      num("waves", "Waves", 0, 1, 0.01, 0.3),
      num("size", "Ripple size", 0.01, 7, 0.05, 1.4),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Sunlit Pool",
        params: {
          colorBack: "#0ea5e9",
          colorHighlight: "#ffffff",
          highlights: 0.6,
          caustic: 0.7,
          waves: 0.45,
          size: 2.1,
        },
      },
      {
        name: "Deep Tide",
        params: {
          colorBack: "#062336",
          colorHighlight: "#67e8f9",
          highlights: 0.25,
          layering: 0.8,
          waves: 0.6,
          size: 0.95,
        },
      },
    ],
  },
  {
    kind: "image-dithering",
    group: "image-filters",
    label: "Image Dithering",
    componentName: "ImageDithering",
    animated: false,
    defaultSpeed: 0,
    image: "required",
    sizingMode: "object",
    params: [
      color("colorBack", "Background", "#111827"),
      color("colorFront", "Foreground", "#f8fafc"),
      color("colorHighlight", "Highlight", "#38bdf8"),
      choice("type", "Matrix", ditheringTypeOptions, "8x8"),
      num("size", "Pixel size", 0.5, 40, 0.5, 3, "u_pxSize"),
      int("colorSteps", "Color steps", 1, 7, 3),
      bool("originalColors", "Original colors", false),
      bool("inverted", "Invert", false),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Retro Terminal",
        params: {
          colorBack: "#051a0f",
          colorFront: "#22c55e",
          colorHighlight: "#86efac",
          type: "4x4",
          size: 4,
          colorSteps: 2,
          originalColors: false,
        },
      },
      {
        name: "Original Poster",
        params: {
          type: "8x8",
          size: 2.5,
          colorSteps: 5,
          originalColors: true,
        },
      },
    ],
  },
  {
    kind: "halftone-dots",
    group: "image-filters",
    label: "Halftone Dots",
    componentName: "HalftoneDots",
    animated: false,
    defaultSpeed: 0,
    image: "required",
    sizingMode: "object",
    params: [
      color("colorFront", "Ink", "#2b2d42"),
      color("colorBack", "Paper", "#f7f3e8"),
      choice(
        "type",
        "Style",
        [
          { value: "classic", label: "Classic", uniformValue: 0 },
          { value: "gooey", label: "Gooey", uniformValue: 1 },
          { value: "holes", label: "Holes", uniformValue: 2 },
          { value: "soft", label: "Soft", uniformValue: 3 },
        ],
        "classic",
      ),
      choice(
        "grid",
        "Grid",
        [
          { value: "square", label: "Square", uniformValue: 0 },
          { value: "hex", label: "Hex", uniformValue: 1 },
        ],
        "hex",
      ),
      num("size", "Grid size", 0.01, 1, 0.01, 0.5),
      num("radius", "Dot radius", 0, 2, 0.01, 1.15),
      num("contrast", "Contrast", 0, 1, 0.01, 0.55),
      bool("originalColors", "Original colors", false),
      bool("inverted", "Invert", false),
      num("grainMixer", "Grain mix", 0, 1, 0.01, 0.15),
      num("grainOverlay", "Grain overlay", 0, 1, 0.01, 0.1),
      num("grainSize", "Grain size", 0, 1, 0.01, 0.5),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Riso Vermilion",
        params: {
          colorFront: "#e63946",
          colorBack: "#fcf6e8",
          type: "gooey",
          grid: "hex",
          size: 0.35,
          radius: 1.35,
          contrast: 0.7,
        },
      },
      {
        name: "Inverted Screen",
        params: {
          colorFront: "#f8fafc",
          colorBack: "#0f172a",
          type: "holes",
          grid: "square",
          inverted: true,
          size: 0.42,
        },
      },
    ],
  },
  {
    kind: "halftone-cmyk",
    group: "image-filters",
    label: "Halftone CMYK",
    componentName: "HalftoneCmyk",
    animated: false,
    defaultSpeed: 0,
    image: "required",
    usesNoiseTexture: true,
    sizingMode: "object",
    params: [
      color("colorBack", "Paper", "#faf6ed"),
      color("colorC", "Cyan", "#00b4d8"),
      color("colorM", "Magenta", "#e63982"),
      color("colorY", "Yellow", "#ffd166"),
      color("colorK", "Key (black)", "#1a1a24"),
      choice(
        "type",
        "Style",
        [
          { value: "dots", label: "Dots", uniformValue: 0 },
          { value: "ink", label: "Ink", uniformValue: 1 },
          { value: "sharp", label: "Sharp", uniformValue: 2 },
        ],
        "ink",
      ),
      num("size", "Grid size", 0.01, 1, 0.01, 0.28),
      num("contrast", "Contrast", 0, 2, 0.01, 1.1),
      num("softness", "Softness", 0, 1, 0.01, 0.45),
      num("gridNoise", "Grid noise", 0, 1, 0.01, 0.2),
      num("grainMixer", "Grain mix", 0, 1, 0.01, 0.1),
      num("grainOverlay", "Grain overlay", 0, 1, 0.01, 0.1),
      num("grainSize", "Grain size", 0, 1, 0.01, 0.5),
      num("floodC", "Flood C", 0, 1, 0.01, 0.1),
      num("floodM", "Flood M", 0, 1, 0.01, 0),
      num("floodY", "Flood Y", 0, 1, 0.01, 0),
      num("floodK", "Flood K", 0, 1, 0.01, 0),
      num("gainC", "Gain C", -1, 1, 0.01, 0.2),
      num("gainM", "Gain M", -1, 1, 0.01, 0.1),
      num("gainY", "Gain Y", -1, 1, 0.01, 0.1),
      num("gainK", "Gain K", -1, 1, 0.01, 0),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Newsprint",
        params: {
          colorBack: "#ece4d3",
          type: "dots",
          size: 0.2,
          contrast: 1.3,
          gridNoise: 0.35,
          grainOverlay: 0.25,
        },
      },
      {
        name: "Sharp Zine",
        params: {
          colorBack: "#ffffff",
          type: "sharp",
          size: 0.4,
          softness: 0.1,
          contrast: 1.4,
        },
      },
    ],
  },
  {
    kind: "lens-distortion",
    group: "image-filters",
    label: "Lens Distortion",
    componentName: "LensDistortion",
    animated: false,
    defaultSpeed: 0,
    image: "required",
    sizingMode: "object",
    params: [
      num("spread", "Spread", 0, 1, 0.01, 0.35),
      num("bias", "Bias", -1, 1, 0.01, 0),
      num("angle", "Angle", -180, 180, 1, 30),
      num("perspective", "Perspective", 0, 1, 0.01, 0.5),
      int("count", "Samples", 2, 50, 12),
      num("dispersion", "Dispersion", 0, 1, 0.01, 0.85),
      num("dispersionShift", "Dispersion shift", -1, 1, 0.01, 0),
      num("dispersionColor", "Hue rotation", 0, 1, 0.01, 0),
      num("focusCenter", "Focus center", 0, 1, 0.01, 0.2),
      num("focusEdges", "Focus edges", 0, 1, 0.01, 0),
      num("swirl", "Swirl", -1, 1, 0.01, 0.2),
      num("noise", "Noise", 0, 1, 0.01, 0.1),
      num("noiseFrequency", "Noise freq", 0, 1, 0.01, 0.5),
      num("noiseOffset", "Noise offset", 0, 1, 0.01, 0),
      num("lensBulge", "Lens bulge", -1, 1, 0.01, 0.25),
      num("lensCircle", "Circular squeeze", 0, 1, 0.01, 0),
      num("grainMixer", "Grain mix", 0, 1, 0.01, 0),
      num("grainOverlay", "Grain overlay", 0, 1, 0.01, 0),
      num("imageX", "Image X", -1, 1, 0.01, 0),
      num("imageY", "Image Y", -1, 1, 0.01, 0),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Prism Burst",
        params: {
          spread: 0.65,
          perspective: 0.9,
          count: 18,
          dispersion: 1,
          lensBulge: 0.45,
          swirl: 0.35,
        },
      },
      {
        name: "Fisheye Orb",
        params: {
          spread: 0.25,
          lensBulge: 0.8,
          lensCircle: 0.85,
          dispersion: 0.6,
          focusCenter: 0.5,
        },
      },
    ],
  },

  // Logo animations
  {
    kind: "heatmap",
    group: "logo-animations",
    label: "Heatmap",
    componentName: "Heatmap",
    animated: true,
    defaultSpeed: 1,
    image: "required",
    imageProcessor: "heatmap",
    sizingMode: "object",
    colors: {
      min: 1,
      max: 10,
      default: ["#11206a", "#1f3ba2", "#2f63e7", "#6bd7ff", "#ffe679", "#ff991e", "#ff4c00"],
    },
    params: [
      color("colorBack", "Background", "#000000"),
      num("contour", "Contour", 0, 1, 0.01, 0.5),
      num("angle", "Angle", 0, 360, 1, 0),
      num("noise", "Noise", 0, 1, 0.01, 0.08),
      num("innerGlow", "Inner glow", 0, 1, 0.01, 0.5),
      num("outerGlow", "Outer glow", 0, 1, 0.01, 0.5),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Infrared",
        colors: ["#090524", "#5b1086", "#d91656", "#ff6600", "#ffee58"],
        params: { colorBack: "#05020f", contour: 0.65, innerGlow: 0.65, outerGlow: 0.7 },
      },
      {
        name: "Arctic Glow",
        colors: ["#041c32", "#04293a", "#064663", "#38bdf8", "#e0f2fe"],
        params: { colorBack: "#020b14", contour: 0.4, angle: 90, noise: 0.14 },
      },
    ],
  },
  {
    kind: "liquid-metal",
    group: "logo-animations",
    label: "Liquid Metal",
    componentName: "LiquidMetal",
    animated: true,
    defaultSpeed: 1,
    image: "optional",
    imageProcessor: "liquid-metal",
    hasIsImageUniform: true,
    sizingMode: "object",
    params: [
      color("colorBack", "Background", "#111116"),
      color("colorTint", "Tint", "#ffffff"),
      choice("shape", "Mask shape", logoMaskOptions, "diamond"),
      num("repetition", "Repetition", 1, 10, 0.1, 2.5),
      num("softness", "Softness", 0, 1, 0.01, 0.15),
      num("shiftRed", "Red shift", -1, 1, 0.01, 0.3),
      num("shiftBlue", "Blue shift", -1, 1, 0.01, 0.3),
      num("distortion", "Distortion", 0, 1, 0.01, 0.1),
      num("contour", "Contour", 0, 1, 0.01, 0.4),
      num("angle", "Angle", 0, 360, 1, 70),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Chrome Emblem",
        params: {
          colorBack: "#09090b",
          colorTint: "#e2e8f0",
          ["shape"]: "circle",
          repetition: 4,
          softness: 0.08,
          shiftRed: 0.15,
          shiftBlue: 0.2,
        },
      },
      {
        name: "Molten Gold",
        params: {
          colorBack: "#1c1208",
          colorTint: "#fbbf24",
          ["shape"]: "metaballs",
          repetition: 3.2,
          distortion: 0.3,
          contour: 0.55,
        },
      },
    ],
  },
  {
    kind: "gem-smoke",
    group: "logo-animations",
    label: "Gem Smoke",
    componentName: "GemSmoke",
    animated: true,
    defaultSpeed: 1,
    image: "optional",
    imageProcessor: "gem-smoke",
    hasIsImageUniform: true,
    sizingMode: "object",
    colors: {
      min: 1,
      max: 6,
      default: ["#ff6b6b", "#a855f7", "#38bdf8", "#34d399"],
    },
    params: [
      color("colorBack", "Background", "#0a0a12"),
      color("colorInner", "Inner tint", "#ffffff"),
      choice("shape", "Mask shape", logoMaskOptions, "diamond"),
      num("innerDistortion", "Inner distort", 0, 1, 0.01, 0.45),
      num("outerDistortion", "Outer distort", 0, 1, 0.01, 0.55),
      num("outerGlow", "Outer glow", 0, 1, 0.01, 0.6),
      num("innerGlow", "Inner glow", 0, 1, 0.01, 0.55),
      num("offset", "Vertical offset", -1, 1, 0.01, 0),
      num("angle", "Angle", 0, 360, 1, 0),
      num("size", "Smoke size", 0, 1, 0.01, 0.55),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Amethyst Bloom",
        colors: ["#c084fc", "#ec4899", "#6366f1"],
        params: {
          colorBack: "#090414",
          ["shape"]: "daisy",
          outerGlow: 0.75,
          innerGlow: 0.65,
          size: 0.65,
        },
      },
      {
        name: "Emerald Vapor",
        colors: ["#10b981", "#22d3ee", "#a3e635"],
        params: {
          colorBack: "#03120e",
          ["shape"]: "circle",
          angle: 120,
          outerDistortion: 0.7,
        },
      },
    ],
  },

  // Effects
  {
    kind: "mesh-gradient",
    group: "effects",
    label: "Mesh Gradient",
    componentName: "MeshGradient",
    animated: true,
    defaultSpeed: 1,
    image: "none",
    sizingMode: "object",
    colors: {
      min: 1,
      max: 10,
      default: ["#e0eaff", "#241d9a", "#f75092", "#9f50d3"],
    },
    params: [
      num("distortion", "Distortion", 0, 1, 0.01, 0.8),
      num("swirl", "Swirl", 0, 1, 0.01, 0.25),
      num("grainMixer", "Grain mix", 0, 1, 0.01, 0),
      num("grainOverlay", "Grain overlay", 0, 1, 0.01, 0),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Sunset Silk",
        colors: ["#ff6b6b", "#ffd166", "#f472b6", "#4f46e5"],
        params: { distortion: 0.9, swirl: 0.45, grainOverlay: 0.08 },
      },
      {
        name: "Ocean Mist",
        colors: ["#0ea5e9", "#22d3ee", "#1e3a8a", "#a7f3d0"],
        params: { distortion: 0.55, swirl: 0.15, grainMixer: 0.1 },
      },
    ],
  },
  {
    kind: "static-mesh-gradient",
    group: "effects",
    label: "Static Mesh Gradient",
    componentName: "StaticMeshGradient",
    animated: false,
    defaultSpeed: 0,
    image: "none",
    sizingMode: "object",
    colors: {
      min: 1,
      max: 10,
      default: ["#ffad0a", "#6200ff", "#e2a3ff", "#ff99fd"],
    },
    params: [
      num("positions", "Positions", 0, 100, 1, 2),
      num("waveX", "Wave X", 0, 1, 0.01, 0.6),
      num("waveXShift", "Wave X shift", 0, 1, 0.01, 0.25),
      num("waveY", "Wave Y", 0, 1, 0.01, 0.6),
      num("waveYShift", "Wave Y shift", 0, 1, 0.01, 0.4),
      num("mixing", "Mixing", 0, 1, 0.01, 0.5),
      num("grainMixer", "Grain mix", 0, 1, 0.01, 0.1),
      num("grainOverlay", "Grain overlay", 0, 1, 0.01, 0.05),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Citrus Aura",
        colors: ["#f97316", "#facc15", "#ec4899", "#fef3c7"],
        params: { positions: 18, waveX: 0.75, waveY: 0.45, mixing: 0.65 },
      },
      {
        name: "Twilight Velvet",
        colors: ["#0f172a", "#312e81", "#7c3aed", "#38bdf8"],
        params: { positions: 42, mixing: 0.7, grainOverlay: 0.12 },
      },
    ],
  },
  {
    kind: "static-radial-gradient",
    group: "effects",
    label: "Static Radial Gradient",
    componentName: "StaticRadialGradient",
    animated: false,
    defaultSpeed: 0,
    image: "none",
    sizingMode: "object",
    colors: {
      min: 1,
      max: 10,
      default: ["#ffb84d", "#ff4f81", "#6d28d9"],
    },
    params: [
      color("colorBack", "Background", "#0f0b1e"),
      num("radius", "Radius", 0, 3, 0.05, 0.9),
      num("focalDistance", "Focal distance", 0, 3, 0.05, 0.35),
      num("focalAngle", "Focal angle", 0, 360, 1, 30),
      num("falloff", "Falloff", -1, 1, 0.01, 0.2),
      num("mixing", "Mixing", 0, 1, 0.01, 0.55),
      num("distortion", "Distortion", 0, 1, 0.01, 0.2),
      num("distortionShift", "Distort shift", -1, 1, 0.01, 0),
      num("distortionFreq", "Distort freq", 0, 40, 0.5, 12),
      num("grainMixer", "Grain mix", 0, 1, 0.01, 0.1),
      num("grainOverlay", "Grain overlay", 0, 1, 0.01, 0.05),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Solar Flare",
        colors: ["#fef08a", "#fb923c", "#e11d48"],
        params: { colorBack: "#18040e", radius: 1.15, focalDistance: 0.6, distortion: 0.35 },
      },
      {
        name: "Biolume",
        colors: ["#a7f3d0", "#2dd4bf", "#1d4ed8"],
        params: { colorBack: "#020617", radius: 0.85, falloff: -0.2, mixing: 0.7 },
      },
    ],
  },
  {
    kind: "dithering",
    group: "effects",
    label: "Dithering",
    componentName: "Dithering",
    animated: true,
    defaultSpeed: 0.6,
    image: "none",
    sizingMode: "object",
    params: [
      color("colorBack", "Background", "#0a0a0f"),
      color("colorFront", "Foreground", "#00d4ff"),
      choice(
        "shape",
        "Pattern",
        [
          { value: "simplex", label: "Simplex", uniformValue: 1 },
          { value: "warp", label: "Warp", uniformValue: 2 },
          { value: "dots", label: "Dots", uniformValue: 3 },
          { value: "wave", label: "Wave", uniformValue: 4 },
          { value: "ripple", label: "Ripple", uniformValue: 5 },
          { value: "swirl", label: "Swirl", uniformValue: 6 },
          { value: "sphere", label: "Sphere", uniformValue: 7 },
        ],
        "warp",
      ),
      choice("type", "Matrix", ditheringTypeOptions, "4x4"),
      num("size", "Pixel size", 1, 32, 0.5, 3, "u_pxSize"),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Amber Sphere",
        params: {
          colorBack: "#140b05",
          colorFront: "#f59e0b",
          ["shape"]: "sphere",
          type: "8x8",
          size: 3,
        },
      },
      {
        name: "Monochrome Ripple",
        params: {
          colorBack: "#f8fafc",
          colorFront: "#111827",
          ["shape"]: "ripple",
          type: "2x2",
          size: 4,
        },
      },
    ],
  },
  {
    kind: "grain-gradient",
    group: "effects",
    label: "Grain Gradient",
    componentName: "GrainGradient",
    animated: true,
    defaultSpeed: 1,
    image: "none",
    usesNoiseTexture: true,
    sizingMode: "object",
    colors: {
      min: 1,
      max: 7,
      default: ["#7300ff", "#eba8ff", "#00bfff", "#2a00ff"],
    },
    params: [
      color("colorBack", "Background", "#0c0b16"),
      choice(
        "shape",
        "Form",
        [
          { value: "wave", label: "Wave", uniformValue: 1 },
          { value: "dots", label: "Dots", uniformValue: 2 },
          { value: "truchet", label: "Truchet", uniformValue: 3 },
          { value: "corners", label: "Corners", uniformValue: 4 },
          { value: "ripple", label: "Ripple", uniformValue: 5 },
          { value: "blob", label: "Blob", uniformValue: 6 },
          { value: "sphere", label: "Sphere", uniformValue: 7 },
        ],
        "corners",
      ),
      num("softness", "Softness", 0, 1, 0.01, 0.5),
      num("intensity", "Intensity", 0, 1, 0.01, 0.5),
      num("noise", "Grain", 0, 1, 0.01, 0.35),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Warm Dusk",
        colors: ["#ff6b35", "#f7c59f", "#ef476f"],
        params: { colorBack: "#1a1423", ["shape"]: "wave", softness: 0.65, noise: 0.45 },
      },
      {
        name: "Noir Orb",
        colors: ["#f4e8c1", "#a3b18a", "#588157"],
        params: { colorBack: "#141917", ["shape"]: "sphere", softness: 0.45, noise: 0.55 },
      },
    ],
  },
  {
    kind: "dot-orbit",
    group: "effects",
    label: "Dot Orbit",
    componentName: "DotOrbit",
    animated: true,
    defaultSpeed: 1,
    image: "none",
    usesNoiseTexture: true,
    sizingMode: "pattern",
    colors: {
      min: 1,
      max: 10,
      default: ["#d25353", "#cc823d", "#3c9973", "#3e62b5"],
    },
    params: [
      color("colorBack", "Background", "#0d1117"),
      num("size", "Dot size", 0, 1, 0.01, 0.55),
      num("sizeRange", "Size variance", 0, 1, 0.01, 0.25),
      num("spreading", "Orbit spread", -2, 2, 0.05, 0.6),
      int("stepsPerColor", "Color steps", 1, 4, 2),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Confetti",
        colors: ["#fb7185", "#fbbf24", "#34d399", "#60a5fa", "#a78bfa"],
        params: { colorBack: "#ffffff", size: 0.65, sizeRange: 0.4, spreading: 0.85 },
      },
      {
        name: "Constellation",
        colors: ["#e0f2fe", "#7dd3fc", "#38bdf8"],
        params: { colorBack: "#030712", size: 0.3, sizeRange: 0.65, spreading: 0.9 },
      },
    ],
  },
  {
    kind: "dot-grid",
    group: "effects",
    label: "Dot Grid",
    componentName: "DotGrid",
    animated: false,
    defaultSpeed: 0,
    image: "none",
    sizingMode: "pattern",
    params: [
      color("colorBack", "Background", "#f5f2eb"),
      color("colorFill", "Fill", "#1e293b"),
      color("colorStroke", "Stroke", "#e11d48"),
      choice(
        "shape",
        "Shape",
        [
          { value: "circle", label: "Circle", uniformValue: 0 },
          { value: "diamond", label: "Diamond", uniformValue: 1 },
          { value: "square", label: "Square", uniformValue: 2 },
          { value: "triangle", label: "Triangle", uniformValue: 3 },
        ],
        "circle",
      ),
      num("size", "Dot size", 1, 100, 1, 8, "u_dotSize"),
      num("gapX", "Gap X", 2, 200, 1, 24),
      num("gapY", "Gap Y", 2, 200, 1, 24),
      num("strokeWidth", "Stroke width", 0, 40, 0.5, 1.5),
      num("sizeRange", "Size variance", 0, 1, 0.01, 0.2),
      num("opacityRange", "Opacity variance", 0, 1, 0.01, 0.15),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Blueprint Diamonds",
        params: {
          colorBack: "#0c1b33",
          colorFill: "#38bdf8",
          colorStroke: "#bae6fd",
          ["shape"]: "diamond",
          size: 7,
          gapX: 20,
          gapY: 20,
          strokeWidth: 1,
        },
      },
      {
        name: "Bauhaus Tiles",
        params: {
          colorBack: "#fafaf9",
          colorFill: "#18181b",
          colorStroke: "#f59e0b",
          ["shape"]: "square",
          size: 12,
          gapX: 28,
          gapY: 28,
          strokeWidth: 2,
          sizeRange: 0.45,
        },
      },
    ],
  },
  {
    kind: "warp",
    group: "effects",
    label: "Warp",
    componentName: "Warp",
    animated: true,
    defaultSpeed: 1,
    image: "none",
    usesNoiseTexture: true,
    sizingMode: "pattern",
    colors: {
      min: 1,
      max: 10,
      default: ["#121212", "#9470ff", "#121212", "#8838ff"],
    },
    params: [
      choice(
        "shape",
        "Pattern",
        [
          { value: "checks", label: "Checks", uniformValue: 0 },
          { value: "stripes", label: "Stripes", uniformValue: 1 },
          { value: "edge", label: "Edge", uniformValue: 2 },
        ],
        "checks",
      ),
      num("proportion", "Proportion", 0, 1, 0.01, 0.45),
      num("softness", "Softness", 0, 1, 0.01, 1),
      num("shapeScale", "Pattern scale", 0, 2, 0.01, 0.25),
      num("distortion", "Distortion", 0, 2, 0.01, 0.25),
      num("swirl", "Swirl", 0, 2, 0.01, 0.8),
      int("swirlIterations", "Swirl passes", 1, 20, 10),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Silk Stripes",
        colors: ["#0f172a", "#38bdf8", "#f472b6", "#fef08a"],
        params: { ["shape"]: "stripes", softness: 0.85, distortion: 0.45, swirl: 1.1 },
      },
      {
        name: "Liquid Marble",
        colors: ["#f8fafc", "#334155", "#0ea5e9"],
        params: { ["shape"]: "edge", ["shapeScale"]: 0.5, distortion: 0.8, swirl: 1.4 },
      },
    ],
  },
  {
    kind: "spiral",
    group: "effects",
    label: "Spiral",
    componentName: "Spiral",
    animated: true,
    defaultSpeed: 1,
    image: "none",
    sizingMode: "pattern",
    params: [
      color("colorBack", "Background", "#0b1220"),
      color("colorFront", "Foreground", "#f59e0b"),
      num("density", "Density", 0, 1, 0.01, 0.4),
      num("distortion", "Distortion", 0, 1, 0.01, 0.15),
      num("strokeWidth", "Stroke width", 0, 1, 0.01, 0.5),
      num("strokeTaper", "Stroke taper", -1, 1, 0.01, 0.2),
      num("strokeCap", "Stroke cap", 0, 1, 0.01, 0.5),
      num("noise", "Noise", 0, 1, 0.01, 0.2),
      num("noiseFrequency", "Noise freq", 0, 2, 0.05, 0.4),
      num("softness", "Softness", 0, 1, 0.01, 0.15),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Hypnotic Ink",
        params: {
          colorBack: "#fafaf9",
          colorFront: "#111827",
          density: 0.7,
          strokeWidth: 0.45,
          softness: 0.04,
          noise: 0,
        },
      },
      {
        name: "Neon Vortex",
        params: {
          colorBack: "#090418",
          colorFront: "#ec4899",
          density: 0.55,
          distortion: 0.4,
          softness: 0.5,
        },
      },
    ],
  },
  {
    kind: "swirl",
    group: "effects",
    label: "Swirl",
    componentName: "Swirl",
    animated: true,
    defaultSpeed: 0.6,
    image: "none",
    sizingMode: "object",
    colors: {
      min: 1,
      max: 10,
      default: ["#ff6b6b", "#ffd166", "#06d6a0", "#118ab2"],
    },
    params: [
      color("colorBack", "Background", "#071e26"),
      int("bandCount", "Bands", 0, 15, 4),
      num("twist", "Twist", 0, 1, 0.01, 0.35),
      num("center", "Center", 0, 1, 0.01, 0.1),
      num("proportion", "Proportion", 0, 1, 0.01, 0.5),
      num("softness", "Softness", 0, 1, 0.01, 0.2),
      num("noise", "Noise", 0, 1, 0.01, 0.25),
      num("noiseFrequency", "Noise freq", 0, 2, 0.05, 0.4),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Candy Twist",
        colors: ["#ff4d6d", "#ffb3c1", "#ffffff", "#c9184a"],
        params: { colorBack: "#590d22", bandCount: 6, twist: 0.55, softness: 0.1 },
      },
      {
        name: "Aurora Bands",
        colors: ["#22d3ee", "#818cf8", "#34d399"],
        params: { colorBack: "#030712", bandCount: 3, twist: 0.25, softness: 0.75, noise: 0.5 },
      },
    ],
  },
  {
    kind: "waves",
    group: "effects",
    label: "Waves",
    componentName: "Waves",
    animated: false,
    defaultSpeed: 0,
    image: "none",
    sizingMode: "pattern",
    params: [
      color("colorFront", "Foreground", "#ff5e5b"),
      color("colorBack", "Background", "#10172a"),
      num("shape", "Wave shape", 0, 3, 0.05, 1),
      num("frequency", "Frequency", 0, 2, 0.05, 0.8),
      num("amplitude", "Amplitude", 0, 10, 0.1, 0.8),
      num("spacing", "Spacing", 0.1, 10, 0.1, 1.5),
      num("proportion", "Proportion", 0, 1, 0.01, 0.45),
      num("softness", "Softness", 0, 1, 0.01, 0.15),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Zigzag Pop",
        params: {
          colorFront: "#facc15",
          colorBack: "#1e1b4b",
          ["shape"]: 0,
          frequency: 1.2,
          amplitude: 1.4,
          softness: 0.02,
        },
      },
      {
        name: "Soft Dunes",
        params: {
          colorFront: "#e2e8f0",
          colorBack: "#334155",
          ["shape"]: 2.2,
          frequency: 0.5,
          amplitude: 1.1,
          softness: 0.65,
        },
      },
    ],
  },
  {
    kind: "neuro-noise",
    group: "effects",
    label: "Neuro Noise",
    componentName: "NeuroNoise",
    animated: true,
    defaultSpeed: 1,
    image: "none",
    sizingMode: "pattern",
    params: [
      color("colorFront", "Highlight", "#ffffff"),
      color("colorMid", "Midtone", "#47a6ff"),
      color("colorBack", "Background", "#060b16"),
      num("brightness", "Brightness", 0, 1, 0.01, 0.25),
      num("contrast", "Contrast", 0, 1, 0.01, 0.4),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Synapse Gold",
        params: {
          colorFront: "#fef9c3",
          colorMid: "#f59e0b",
          colorBack: "#1a0b04",
          brightness: 0.35,
          contrast: 0.5,
        },
      },
      {
        name: "Magenta Web",
        params: {
          colorFront: "#fdf4ff",
          colorMid: "#d946ef",
          colorBack: "#0c0514",
          brightness: 0.3,
          contrast: 0.45,
        },
      },
    ],
  },
  {
    kind: "perlin-noise",
    group: "effects",
    label: "Perlin Noise",
    componentName: "PerlinNoise",
    animated: true,
    defaultSpeed: 0.5,
    image: "none",
    sizingMode: "pattern",
    params: [
      color("colorFront", "Foreground", "#f59e0b"),
      color("colorBack", "Background", "#1e1b4b"),
      num("proportion", "Proportion", 0, 1, 0.01, 0.45),
      num("softness", "Softness", 0, 1, 0.01, 0.25),
      int("octaveCount", "Octaves", 1, 8, 3),
      num("persistence", "Persistence", 0, 1, 0.01, 0.5),
      num("lacunarity", "Lacunarity", 1.5, 10, 0.1, 2),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Topographic",
        params: {
          colorFront: "#10b981",
          colorBack: "#062019",
          softness: 0.04,
          octaveCount: 4,
          persistence: 0.55,
        },
      },
      {
        name: "Cloud Drift",
        params: {
          colorFront: "#f8fafc",
          colorBack: "#38bdf8",
          softness: 0.85,
          octaveCount: 5,
          persistence: 0.65,
        },
      },
    ],
  },
  {
    kind: "simplex-noise",
    group: "effects",
    label: "Simplex Noise",
    componentName: "SimplexNoise",
    animated: true,
    defaultSpeed: 0.5,
    image: "none",
    sizingMode: "pattern",
    colors: {
      min: 1,
      max: 10,
      default: ["#0f766e", "#2dd4bf", "#fef08a", "#fb7185"],
    },
    params: [
      int("stepsPerColor", "Steps per color", 1, 10, 2),
      num("softness", "Softness", 0, 1, 0.01, 0.4),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Contour Bands",
        colors: ["#1e1b4b", "#4338ca", "#38bdf8", "#f0f9ff"],
        params: { stepsPerColor: 4, softness: 0.08 },
      },
      {
        name: "Pastel Drift",
        colors: ["#fde68a", "#fbcfe8", "#c7d2fe", "#a7f3d0"],
        params: { stepsPerColor: 2, softness: 0.9 },
      },
    ],
  },
  {
    kind: "voronoi",
    group: "effects",
    label: "Voronoi",
    componentName: "Voronoi",
    animated: true,
    defaultSpeed: 0.5,
    image: "none",
    usesNoiseTexture: true,
    sizingMode: "pattern",
    colors: {
      min: 1,
      max: 5,
      default: ["#ff8247", "#ffe53d", "#38bdf8"],
    },
    params: [
      color("colorGap", "Gap color", "#1e1b4b"),
      color("colorGlow", "Glow color", "#ffffff"),
      int("stepsPerColor", "Steps per color", 1, 5, 2),
      num("distortion", "Distortion", 0, 0.5, 0.01, 0.35),
      num("gap", "Gap width", 0, 0.1, 0.005, 0.04),
      num("glow", "Inner glow", 0, 1, 0.01, 0.35),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Stained Glass",
        colors: ["#ef4444", "#f59e0b", "#3b82f6", "#10b981"],
        params: { colorGap: "#09090b", gap: 0.06, glow: 0.5, distortion: 0.2 },
      },
      {
        name: "Biocellular",
        colors: ["#0ea5e9", "#2dd4bf", "#a7f3d0"],
        params: { colorGap: "#022c22", colorGlow: "#ecfeff", gap: 0.025, glow: 0.7 },
      },
    ],
  },
  {
    kind: "pulsing-border",
    group: "effects",
    label: "Pulsing Border",
    componentName: "PulsingBorder",
    animated: true,
    defaultSpeed: 1,
    image: "none",
    usesNoiseTexture: true,
    sizingMode: "object",
    colors: {
      min: 1,
      max: 5,
      default: ["#0dc1fd", "#d915ef", "#ff3f2e"],
    },
    params: [
      color("colorBack", "Background", "#0b0d14"),
      choice(
        "aspectRatio",
        "Aspect ratio",
        [
          { value: "auto", label: "Auto", uniformValue: 0 },
          { value: "square", label: "Square", uniformValue: 1 },
        ],
        "auto",
      ),
      num("roundness", "Roundness", 0, 1, 0.01, 0.25),
      num("thickness", "Thickness", 0, 1, 0.01, 0.12),
      num("softness", "Softness", 0, 1, 0.01, 0.6),
      num("intensity", "Intensity", 0, 1, 0.01, 0.5),
      num("bloom", "Bloom", 0, 1, 0.01, 0.4),
      int("spots", "Spots", 1, 4, 3),
      num("spotSize", "Spot size", 0, 1, 0.01, 0.45),
      num("pulse", "Pulse", 0, 1, 0.01, 0.3),
      num("smoke", "Smoke", 0, 1, 0.01, 0.35),
      num("smokeSize", "Smoke size", 0, 1, 0.01, 0.5),
      num("marginLeft", "Margin left", 0, 1, 0.01, 0.08),
      num("marginRight", "Margin right", 0, 1, 0.01, 0.08),
      num("marginTop", "Margin top", 0, 1, 0.01, 0.08),
      num("marginBottom", "Margin bottom", 0, 1, 0.01, 0.08),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Neon Halo",
        colors: ["#22d3ee", "#a855f7", "#f43f5e"],
        params: { roundness: 0.9, thickness: 0.16, bloom: 0.7, smoke: 0.5 },
      },
      {
        name: "Crisp Frame",
        colors: ["#38bdf8", "#818cf8"],
        params: { roundness: 0.12, thickness: 0.08, softness: 0.2, smoke: 0 },
      },
    ],
  },
  {
    kind: "metaballs",
    group: "effects",
    label: "Metaballs",
    componentName: "Metaballs",
    animated: true,
    defaultSpeed: 1,
    image: "none",
    usesNoiseTexture: true,
    sizingMode: "object",
    colors: {
      min: 1,
      max: 8,
      default: ["#6e33cc", "#ff5caa", "#ff9433", "#33d6ff"],
    },
    params: [
      color("colorBack", "Background", "#0b0a14"),
      num("count", "Balls", 1, 20, 0.5, 10),
      num("size", "Ball size", 0.01, 1.25, 0.01, 0.78),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Lava Lamp",
        colors: ["#ff4d00", "#ff9e00", "#ff006e"],
        params: { colorBack: "#14050c", count: 8, size: 0.9 },
      },
      {
        name: "Pastel Bubbles",
        colors: ["#93c5fd", "#f9a8d4", "#a7f3d0", "#fde68a"],
        params: { colorBack: "#f8fafc", count: 14, size: 0.65 },
      },
    ],
  },
  {
    kind: "color-panels",
    group: "effects",
    label: "Color Panels",
    componentName: "ColorPanels",
    animated: true,
    defaultSpeed: 0.6,
    image: "none",
    sizingMode: "object",
    colors: {
      min: 1,
      max: 7,
      default: ["#ff9d00", "#fd4f30", "#809bff", "#6d2eff", "#333aff"],
    },
    params: [
      color("colorBack", "Background", "#08090f"),
      num("density", "Density", 0, 7, 0.1, 3),
      num("angle1", "Skew 1", -1, 1, 0.05, 0.3),
      num("angle2", "Skew 2", -1, 1, 0.05, 0.3),
      num("length", "Length", 0, 3, 0.05, 1.1),
      bool("edges", "Highlight edges", false),
      num("blur", "Edge blur", 0, 0.5, 0.01, 0.05),
      num("fadeIn", "Fade in", 0, 1, 0.01, 0.85),
      num("fadeOut", "Fade out", 0, 1, 0.01, 0.3),
      num("gradient", "Panel gradient", 0, 1, 0.01, 0.25),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Glass Fins",
        colors: ["#38bdf8", "#818cf8", "#e879f9"],
        params: { density: 4.5, edges: true, blur: 0.08, gradient: 0.6 },
      },
      {
        name: "Warm Ribbons",
        colors: ["#f97316", "#f43f5e", "#facc15"],
        params: { colorBack: "#180a08", angle1: -0.45, angle2: 0.5, length: 1.5 },
      },
    ],
  },
  {
    kind: "smoke-ring",
    group: "effects",
    label: "Smoke Ring",
    componentName: "SmokeRing",
    animated: true,
    defaultSpeed: 0.6,
    image: "none",
    usesNoiseTexture: true,
    sizingMode: "object",
    colors: {
      min: 1,
      max: 10,
      default: ["#47d1ff", "#3b82f6", "#a855f7"],
    },
    params: [
      color("colorBack", "Background", "#050a14"),
      num("thickness", "Thickness", 0, 1, 0.01, 0.65),
      num("radius", "Radius", 0, 1, 0.01, 0.3),
      num("innerShape", "Inner fill", 0, 2, 0.05, 0.7),
      num("noiseScale", "Noise scale", 0, 5, 0.1, 2.5),
      int("noiseIterations", "Noise layers", 1, 8, 5),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Solar Eclipse",
        colors: ["#fef08a", "#f97316", "#dc2626"],
        params: { colorBack: "#050406", radius: 0.42, thickness: 0.45, ["innerShape"]: 1.2 },
      },
      {
        name: "Ether Portal",
        colors: ["#67e8f9", "#34d399", "#6366f1"],
        params: { colorBack: "#030914", radius: 0.35, noiseScale: 3.5, noiseIterations: 7 },
      },
    ],
  },
  {
    kind: "god-rays",
    group: "effects",
    label: "God Rays",
    componentName: "GodRays",
    animated: true,
    defaultSpeed: 0.75,
    image: "none",
    usesNoiseTexture: true,
    sizingMode: "object",
    colors: {
      min: 1,
      max: 5,
      default: ["#a600ff", "#6200ff", "#ffffff", "#33fff5"],
    },
    params: [
      color("colorBack", "Background", "#06070d"),
      color("colorBloom", "Bloom", "#2563eb"),
      num("bloom", "Bloom strength", 0, 1, 0.01, 0.4),
      num("intensity", "Intensity", 0, 1, 0.01, 0.8),
      num("density", "Density", 0, 1, 0.01, 0.45),
      num("spotty", "Spotty", 0, 1, 0.01, 0.3),
      num("midSize", "Center size", 0, 10, 0.1, 0.5),
      num("midIntensity", "Center glow", 0, 1, 0.01, 0.65),
    ],
    presets: [
      { name: "Default" },
      {
        name: "Golden Dawn",
        colors: ["#fde047", "#fb923c", "#ffffff"],
        params: { colorBack: "#120904", colorBloom: "#f59e0b", bloom: 0.55, intensity: 0.85 },
      },
      {
        name: "Cyber Beams",
        colors: ["#22d3ee", "#ec4899", "#a855f7"],
        params: { colorBack: "#05030d", colorBloom: "#6366f1", density: 0.7, spotty: 0.5 },
      },
    ],
  },
];

const registryByKind = new Map<ShaderKind, ShaderDefinition>(
  shaderRegistry.map((entry) => [entry.kind, entry]),
);

const kindSet = new Set<string>(shaderKinds);

/** Type guard checking whether a string is a supported shader kind identifier. */
export function isShaderKind(value: string): value is ShaderKind {
  return kindSet.has(value);
}

/** Look up the typed registry entry for a validated shader kind. */
export function shaderDefinition(kind: ShaderKind): ShaderDefinition {
  const entry = registryByKind.get(kind);

  if (entry === undefined) throw new Error("Unknown shader kind: " + kind);

  return entry;
}

const shaderHexColor = Schema.String.check(Schema.isPattern(/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i));

const legacyHexColor = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/i));

const isShaderHexColor = Schema.is(shaderHexColor);

const shaderImageDataUrl = Schema.String.check(
  Schema.makeFilter((src) => {
    const prefix =
      /^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/|webp;base64,UklGR|gif;base64,R0lGOD[dl]h)/.test(
        src,
      );

    if (!prefix) return false;
    const payload = src.slice(src.indexOf(",") + 1);

    return payload.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(payload);
  }),
);

const isShaderImageDataUrl = Schema.is(shaderImageDataUrl);

const shaderParamValueSchema = Schema.Union([Schema.Finite, Schema.Boolean, Schema.String]);

function validParamValue(param: ShaderParamDef, value: ShaderParamValue): boolean {
  switch (param.type) {
    case "number":
      return (
        Predicate.isNumber(value) &&
        Number.isFinite(value) &&
        value >= param.min &&
        value <= param.max
      );
    case "integer":
      return (
        Predicate.isNumber(value) &&
        Number.isInteger(value) &&
        value >= param.min &&
        value <= param.max
      );
    case "boolean":
      return Predicate.isBoolean(value);
    case "color":
      return Predicate.isString(value) && isShaderHexColor(value);
    case "enum":
      return Predicate.isString(value) && param.options.some((option) => option.value === value);
  }

  return param satisfies never;
}

/** Validate a shader fill object against its registry definition. */
export function validShaderFill(fill: ModernShaderFill): boolean {
  const def = registryByKind.get(fill.kind);

  if (def === undefined) return false;

  if (def.colors === undefined) {
    if (fill.colors !== undefined) return false;
  } else {
    if (
      fill.colors === undefined ||
      fill.colors.length < def.colors.min ||
      fill.colors.length > def.colors.max ||
      !fill.colors.every((entry) => isShaderHexColor(entry))
    )
      return false;
  }

  if (def.image === "none" && fill.image !== undefined) return false;

  if (fill.image !== undefined && !isShaderImageDataUrl(fill.image)) return false;

  const keys = Object.keys(fill.params);

  if (keys.length !== def.params.length) return false;

  for (const param of def.params) {
    const value = fill.params[param.key];

    if (value === undefined || !validParamValue(param, value)) return false;
  }

  return true;
}

/** Structural schema for modern registry-driven shader fills. */
export const ShaderFillStruct = Schema.Struct({
  kind: ShaderKind,
  params: Schema.Record(Schema.String, shaderParamValueSchema),
  colors: Schema.optionalKey(Schema.Array(shaderHexColor)),
  image: Schema.optionalKey(shaderImageDataUrl),
  speed: Schema.Finite.check(Schema.isBetween(shaderSpeedBounds)),
  paused: Schema.Boolean,
  frame: Schema.optionalKey(Schema.Finite.check(Schema.isBetween(shaderFrameBounds))),
  scale: Schema.optionalKey(Schema.Finite.check(Schema.isBetween(shaderScaleBounds))),
  rotation: Schema.optionalKey(Schema.Finite.check(Schema.isBetween(shaderRotationBounds))),
  offsetX: Schema.optionalKey(Schema.Finite.check(Schema.isBetween(shaderOffsetBounds))),
  offsetY: Schema.optionalKey(Schema.Finite.check(Schema.isBetween(shaderOffsetBounds))),
  fit: Schema.optionalKey(ShaderFit),
});

const ModernShaderFillSchema = ShaderFillStruct.check(Schema.makeFilter(validShaderFill));

type ModernShaderFill = typeof ModernShaderFillSchema.Type;

/** Structural schema for legacy procedural shader fills (`mesh`, `grain`, `halftone`). */
export const LegacyShaderFillStruct = Schema.Struct({
  kind: Schema.Literals(legacyShaderKinds),
  colors: Schema.Array(legacyHexColor).check(
    Schema.makeFilter((colors) => colors.length >= 2 && colors.length <= 4),
  ),
  scale: Schema.Finite.check(Schema.isBetween({ minimum: 0.1, maximum: 10 })),
  intensity: Schema.Finite.check(Schema.isBetween(shaderIntensityBounds)),
  seed: Schema.Int.check(Schema.isBetween(shaderSeedBounds)),
  speed: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
  paused: Schema.Boolean,
});

/** Legacy procedural shader fill representation prior to registry migration. */
export type LegacyShaderFill = typeof LegacyShaderFillStruct.Type;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function defaultParamsFor(def: ShaderDefinition) {
  const params: Record<string, ShaderParamValue> = {};

  for (const param of def.params) params[param.key] = param.default;

  return params;
}

/** Migrate a legacy `mesh`, `grain`, or `halftone` fill to its closest registry shader. */
export function migrateLegacyShaderFill(legacy: LegacyShaderFill): ModernShaderFill {
  const baseScale = clamp(legacy.scale, shaderScaleBounds.minimum, shaderScaleBounds.maximum);
  const frame = clamp(legacy.seed * 250, shaderFrameBounds.minimum, shaderFrameBounds.maximum);

  switch (legacy.kind) {
    case "mesh": {
      const def = shaderDefinition("mesh-gradient");

      return {
        kind: "mesh-gradient",
        colors: [...legacy.colors],
        params: {
          ...defaultParamsFor(def),
          distortion: clamp(legacy.intensity, 0, 1),
          swirl: clamp(Number((legacy.intensity * 0.5).toFixed(2)), 0, 1),
        },
        speed: legacy.speed,
        paused: legacy.paused,
        frame,
        scale: baseScale,
      };
    }

    case "grain": {
      const def = shaderDefinition("grain-gradient");
      const [first, ...rest] = legacy.colors;
      const palette = rest.length > 0 ? rest : [...legacy.colors];

      return {
        kind: "grain-gradient",
        colors: palette,
        params: {
          ...defaultParamsFor(def),
          colorBack: first ?? "#262636",
          intensity: clamp(legacy.intensity, 0, 1),
          noise: clamp(legacy.intensity, 0, 1),
        },
        speed: legacy.speed,
        paused: legacy.paused,
        frame,
        scale: baseScale,
      };
    }

    case "halftone": {
      const def = shaderDefinition("dot-orbit");
      const [first, ...rest] = legacy.colors;
      const palette = rest.length > 0 ? rest : ["#2d2a4a"];
      const angle = Number(((22.5 + (legacy.seed % 67)) % 360).toFixed(2));

      const orbitScale = clamp(
        Number((0.65 / legacy.scale).toFixed(2)),
        shaderScaleBounds.minimum,
        shaderScaleBounds.maximum,
      );

      return {
        kind: "dot-orbit",
        colors: palette,
        params: {
          ...defaultParamsFor(def),
          colorBack: first ?? "#f7f3e8",
          size: clamp(Number((0.72 + 0.28 * legacy.intensity).toFixed(2)), 0, 1),
          sizeRange: clamp(Number((0.18 + 0.16 * legacy.intensity).toFixed(2)), 0, 1),
          spreading: 0,
          stepsPerColor: 3,
        },
        speed: legacy.speed,
        paused: legacy.paused,
        frame,
        scale: orbitScale,
        rotation: angle,
      };
    }
  }

  return legacy.kind satisfies never;
}

function toLegacyFallback(fill: ModernShaderFill): LegacyShaderFill {
  const palette = shaderPrimaryColors(fill)
    .map((entry) => entry.slice(0, 7))
    .filter((entry) => Schema.is(legacyHexColor)(entry))
    .slice(0, 4);

  const colors = palette.length >= 2 ? palette : ["#6346ed", "#f472b6"];

  let legacyKind: LegacyShaderKind = "mesh";

  if (fill.kind === "grain-gradient") legacyKind = "grain";
  else if (fill.kind === "dot-orbit" || fill.kind === "halftone-dots") legacyKind = "halftone";

  return {
    kind: legacyKind,
    colors,
    scale: clamp(fill.scale ?? 1, 0.1, 10),
    intensity: 0.7,
    seed: clamp(Math.round((fill.frame ?? 0) / 250), 0, shaderSeedBounds.maximum),
    speed: clamp(fill.speed, 0, 2),
    paused: fill.paused,
  };
}

const MigratedLegacyShaderFill = LegacyShaderFillStruct.pipe(
  Schema.decodeTo(
    ModernShaderFillSchema,
    SchemaTransformation.transform({
      decode: migrateLegacyShaderFill,
      encode: toLegacyFallback,
    }),
  ),
);

/**
 * Validated shader fill schema derived from the registry.
 * Automatically migrates legacy `mesh`, `grain`, and `halftone` fills on decode.
 */
export const ShaderFill = Schema.Union([ModernShaderFillSchema, MigratedLegacyShaderFill]);

/** Validated registry-backed shader fill. */
export type ShaderFill = ModernShaderFill;

/** Options when constructing a default shader fill. */
export type DefaultShaderOptions = {
  readonly colors?: readonly string[];
  readonly image?: string;
};

/** Create a deterministic default shader fill from the registry, preserving valid seed colors or image. */
export function defaultShaderFill(kind: ShaderKind, options?: DefaultShaderOptions): ShaderFill {
  const def = shaderDefinition(kind);
  const params = defaultParamsFor(def);
  const validColors = options?.colors?.filter((entry) => isShaderHexColor(entry));

  const colors =
    def.colors === undefined
      ? undefined
      : validColors !== undefined && validColors.length >= def.colors.min
        ? validColors.slice(0, def.colors.max)
        : [...def.colors.default];

  if (def.colors === undefined && validColors !== undefined && validColors.length > 0) {
    const first = validColors[0];
    const second = validColors[1];

    if (first !== undefined && "colorFront" in params) params.colorFront = first;

    if (second !== undefined && "colorBack" in params) params.colorBack = second;
  }

  const image =
    def.image !== "none" && options?.image !== undefined && isShaderImageDataUrl(options.image)
      ? options.image
      : undefined;

  let fill: ShaderFill = {
    kind,
    params,
    speed: def.defaultSpeed,
    paused: false,
  };

  if (colors !== undefined) fill = { ...fill, colors };

  if (image !== undefined) fill = { ...fill, image };

  return fill;
}

/** Apply a named preset from the shader registry while preserving any attached image and pause state. */
export function applyShaderPreset(fill: ShaderFill, presetName: string): ShaderFill {
  const def = shaderDefinition(fill.kind);
  const preset = def.presets.find((entry) => entry.name === presetName);

  if (preset === undefined) return fill;

  const params = defaultParamsFor(def);

  if (preset.params !== undefined) {
    for (const param of def.params) {
      const value = preset.params[param.key];

      if (value !== undefined && validParamValue(param, value)) params[param.key] = value;
    }
  }

  const colors =
    def.colors === undefined
      ? undefined
      : preset.colors !== undefined &&
          preset.colors.length >= def.colors.min &&
          preset.colors.length <= def.colors.max
        ? [...preset.colors]
        : [...def.colors.default];

  let next: ShaderFill = {
    kind: fill.kind,
    params,
    speed: preset.speed ?? def.defaultSpeed,
    paused: fill.paused,
  };

  if (colors !== undefined) next = { ...next, colors };

  if (fill.image !== undefined) next = { ...next, image: fill.image };

  if (fill.frame !== undefined) next = { ...next, frame: fill.frame };

  if (preset.scale !== undefined) next = { ...next, scale: preset.scale };

  if (preset.rotation !== undefined) next = { ...next, rotation: preset.rotation };

  return validShaderFill(next) ? next : fill;
}

/** Partial update accepted when editing a shader fill through the inspector or MCP. */
export type ShaderFillPatch = {
  readonly params?: Readonly<Record<string, ShaderParamValue>>;
  readonly colors?: readonly string[];
  readonly image?: string | null;
  readonly speed?: number;
  readonly paused?: boolean;
  readonly frame?: number | null;
  readonly scale?: number | null;
  readonly rotation?: number | null;
  readonly offsetX?: number | null;
  readonly offsetY?: number | null;
  readonly fit?: ShaderFit | null;
};

/** Apply a validated partial patch to a shader fill, returning undefined if any value violates constraints. */
export function patchShaderFill(fill: ShaderFill, patch: ShaderFillPatch): ShaderFill | undefined {
  const def = shaderDefinition(fill.kind);
  const params = { ...fill.params };

  if (patch.params !== undefined) {
    const known = new Map(def.params.map((param) => [param.key, param]));

    for (const [key, value] of Object.entries(patch.params)) {
      const param = known.get(key);

      if (param === undefined || !validParamValue(param, value)) return undefined;
      params[key] = value;
    }
  }

  let colors = fill.colors;

  if (patch.colors !== undefined) {
    if (def.colors === undefined) return undefined;
    colors = [...patch.colors];
  }

  let image = fill.image;

  if (patch.image !== undefined) {
    if (patch.image === null) image = undefined;
    else if (def.image === "none" || !isShaderImageDataUrl(patch.image)) return undefined;
    else image = patch.image;
  }

  const speed = patch.speed ?? fill.speed;
  const paused = patch.paused ?? fill.paused;
  const frame = patch.frame === undefined ? fill.frame : (patch.frame ?? undefined);
  const scale = patch.scale === undefined ? fill.scale : (patch.scale ?? undefined);
  const rotation = patch.rotation === undefined ? fill.rotation : (patch.rotation ?? undefined);
  const offsetX = patch.offsetX === undefined ? fill.offsetX : (patch.offsetX ?? undefined);
  const offsetY = patch.offsetY === undefined ? fill.offsetY : (patch.offsetY ?? undefined);
  const fit = patch.fit === undefined ? fill.fit : (patch.fit ?? undefined);

  let candidate: ShaderFill = {
    kind: fill.kind,
    params,
    speed,
    paused,
  };

  if (colors !== undefined) candidate = { ...candidate, colors };

  if (image !== undefined) candidate = { ...candidate, image };

  if (frame !== undefined) candidate = { ...candidate, frame };

  if (scale !== undefined) candidate = { ...candidate, scale };

  if (rotation !== undefined) candidate = { ...candidate, rotation };

  if (offsetX !== undefined) candidate = { ...candidate, offsetX };

  if (offsetY !== undefined) candidate = { ...candidate, offsetY };

  if (fit !== undefined) candidate = { ...candidate, fit };

  return Schema.is(ModernShaderFillSchema)(candidate) ? candidate : undefined;
}

/** Extract representative colors from any shader fill for solid or gradient conversions. */
export function shaderPrimaryColors(fill: ShaderFill): readonly string[] {
  if (fill.colors !== undefined && fill.colors.length > 0) return fill.colors;

  const def = shaderDefinition(fill.kind);
  const extracted: string[] = [];

  for (const param of def.params) {
    if (param.type !== "color") continue;
    const value = fill.params[param.key];

    if (Predicate.isString(value) && value.length >= 7) {
      if (value.length === 9 && value.slice(7).toLowerCase() === "00") continue;
      extracted.push(value.slice(0, 7));
    }
  }

  return extracted.length > 0 ? extracted : ["#6346ed", "#f472b6"];
}
