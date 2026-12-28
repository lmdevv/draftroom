import { Predicate, Schema, SchemaTransformation } from "effect";
import { ColorTokenId } from "./token-ids.ts";
import { paperShaderPresets } from "./vendor/paper-shaders-presets/presets.ts";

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
export const shaderSpeedBounds = { minimum: -10, maximum: 20 } as const;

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

/** Display unit for numeric shader parameters in the inspector. */
export type ShaderNumberUnit = "number" | "percent" | "degrees";

/** Slider range descriptor for shader speed and scale controls. */
export type ShaderRange = {
  readonly min: number;
  readonly max: number;
  readonly step: number;
};

/** Numeric or integer shader parameter descriptor. */
export type ShaderNumberParam = {
  readonly key: string;
  readonly uniform?: string;
  readonly label: string;
  readonly type: "number" | "integer";
  readonly unit: ShaderNumberUnit;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly schemaMin?: number;
  readonly schemaMax?: number;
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
  readonly offsetX?: number;
  readonly offsetY?: number;
  readonly fit?: ShaderFit;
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
  readonly defaultScale: number;
  readonly defaultRotation: number;
  readonly defaultOffsetX: number;
  readonly defaultOffsetY: number;
  readonly defaultFit: ShaderFit;
  readonly speedRange?: ShaderRange;
  readonly scaleRange: ShaderRange;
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

type NumberSpec = Omit<ShaderNumberParam, "default">;

type BoolSpec = Omit<ShaderBooleanParam, "default">;

type ColorSpec = Omit<ShaderColorParam, "default">;

type EnumSpec = Omit<ShaderEnumParam, "default">;

type ParamSpec = NumberSpec | BoolSpec | ColorSpec | EnumSpec;

function pct(
  key: string,
  label: string,
  min: number,
  max: number,
  step = 0.01,
  extra?: { readonly uniform?: string; readonly schemaMin?: number; readonly schemaMax?: number },
): NumberSpec {
  return {
    key,
    label,
    type: "number",
    unit: "percent",
    min,
    max,
    step,
    ...(extra?.uniform !== undefined && { uniform: extra.uniform }),
    ...(extra?.schemaMin !== undefined && { schemaMin: extra.schemaMin }),
    ...(extra?.schemaMax !== undefined && { schemaMax: extra.schemaMax }),
  };
}

function deg(key: string, label: string, min = -360, max = 360, step = 1): NumberSpec {
  return { key, label, type: "number", unit: "degrees", min, max, step };
}

function num(
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  uniform?: string,
): NumberSpec {
  return uniform === undefined
    ? { key, label, type: "number", unit: "number", min, max, step }
    : { key, uniform, label, type: "number", unit: "number", min, max, step };
}

function int(key: string, label: string, min: number, max: number, uniform?: string): NumberSpec {
  return uniform === undefined
    ? { key, label, type: "integer", unit: "number", min, max, step: 1 }
    : { key, uniform, label, type: "integer", unit: "number", min, max, step: 1 };
}

function bool(key: string, label: string, uniform?: string): BoolSpec {
  return uniform === undefined
    ? { key, label, type: "boolean" }
    : { key, uniform, label, type: "boolean" };
}

function color(key: string, label: string, uniform?: string): ColorSpec {
  return uniform === undefined
    ? { key, label, type: "color" }
    : { key, uniform, label, type: "color" };
}

function choice(
  key: string,
  label: string,
  options: readonly ShaderEnumOption[],
  uniform?: string,
): EnumSpec {
  return uniform === undefined
    ? { key, label, type: "enum", options }
    : { key, uniform, label, type: "enum", options };
}

const ditheringTypeOptions: readonly ShaderEnumOption[] = [
  { value: "random", label: "Random", uniformValue: 1 },
  { value: "2x2", label: "2x2", uniformValue: 2 },
  { value: "4x4", label: "4x4", uniformValue: 3 },
  { value: "8x8", label: "8x8", uniformValue: 4 },
];

const logoMaskOptions: readonly ShaderEnumOption[] = [
  { value: "none", label: "None", uniformValue: 0 },
  { value: "circle", label: "Circle", uniformValue: 1 },
  { value: "daisy", label: "Daisy", uniformValue: 2 },
  { value: "diamond", label: "Diamond", uniformValue: 3 },
  { value: "metaballs", label: "Metaballs", uniformValue: 4 },
];

type ShaderSpec = Omit<
  ShaderDefinition,
  | "defaultSpeed"
  | "defaultScale"
  | "defaultRotation"
  | "defaultOffsetX"
  | "defaultOffsetY"
  | "defaultFit"
  | "colors"
  | "params"
  | "presets"
> & {
  readonly colors?: { readonly min: number; readonly max: number };
  readonly params: readonly ParamSpec[];
};

function resolveParamDefault(
  kind: ShaderKind,
  spec: ParamSpec,
  raw: ShaderParamValue | undefined,
): ShaderParamDef {
  switch (spec.type) {
    case "number":
    case "integer":
      if (!Predicate.isNumber(raw))
        throw new Error("Missing numeric default for " + kind + "." + spec.key);

      return { ...spec, default: raw };
    case "boolean":
      if (!Predicate.isBoolean(raw))
        throw new Error("Missing boolean default for " + kind + "." + spec.key);

      return { ...spec, default: raw };
    case "color":
    case "enum":
      if (!Predicate.isString(raw))
        throw new Error("Missing string default for " + kind + "." + spec.key);

      return { ...spec, default: raw };
  }

  return spec satisfies never;
}

function buildDefinition(spec: ShaderSpec): ShaderDefinition {
  const presets = paperShaderPresets[spec.kind];
  const base = presets[0];

  if (base === undefined) throw new Error("Missing default preset for shader: " + spec.kind);

  const params = spec.params.map((param) =>
    resolveParamDefault(spec.kind, param, base.params?.[param.key]),
  );

  let colors: ShaderColorLimits | undefined;

  if (spec.colors !== undefined) {
    if (base.colors === undefined)
      throw new Error("Missing default colors for shader: " + spec.kind);
    colors = {
      min: spec.colors.min,
      max: spec.colors.max,
      default: base.colors,
    };
  }

  const defaultFit: ShaderFit = base.fit ?? (spec.sizingMode === "object" ? "contain" : "none");

  const { colors: _c, params: _p, ...rest } = spec;

  return {
    ...rest,
    defaultSpeed: spec.animated ? (base.speed ?? 1) : 0,
    defaultScale: base.scale ?? 1,
    defaultRotation: base.rotation ?? 0,
    defaultOffsetX: base.offsetX ?? 0,
    defaultOffsetY: base.offsetY ?? 0,
    defaultFit,
    ...(colors !== undefined && { colors }),
    params,
    presets,
  };
}

const imageScaleRange: ShaderRange = { min: 0.1, max: 4, step: 0.01 };

const objectScaleRange: ShaderRange = { min: 0.01, max: 4, step: 0.01 };

const wideScaleRange: ShaderRange = { min: 0.01, max: 10, step: 0.01 };

const tightScaleRange: ShaderRange = { min: 0.01, max: 2, step: 0.01 };

/** Complete typed shader library registry in menu order. */
export const shaderRegistry: readonly ShaderDefinition[] = (
  [
    // Image filters
    {
      kind: "paper-texture",
      group: "image-filters",
      label: "Paper Texture",
      componentName: "PaperTexture",
      animated: false,
      scaleRange: imageScaleRange,
      image: "optional",
      hasIsImageUniform: true,
      mipmapImage: true,
      usesNoiseTexture: true,
      sizingMode: "object",
      params: [
        color("colorBack", "Background"),
        color("colorPaper", "Paper"),
        color("colorShadow", "Shadow"),
        pct("blending", "Blending", 0, 1),
        pct("distortion", "Distortion", -1, 1),
        bool("clip", "Clip"),
        deg("angle", "Light angle"),
        num("seed", "Seed", 0, 1000, 1),
        pct("roughness", "Roughness", 0, 1),
        pct("roughnessSize", "Roughness size", 0, 1),
        pct("roughnessRows", "Roughness rows", 0, 1),
        pct("fiber", "Fiber", 0, 1),
        pct("fiberSize", "Fiber size", 0, 1),
        pct("folds", "Strength", 0, 1),
        pct("foldSizeX", "Size X", 0, 1),
        pct("foldSizeY", "Size Y", 0, 1),
        pct("foldOffsetX", "Offset X", 0, 1),
        pct("foldOffsetY", "Offset Y", 0, 1),
        pct("wrinkles", "Strength", 0, 1),
        pct("wrinkleSize", "Size", 0, 1),
        pct("crumples", "Strength", 0, 1),
        int("crumpleCount", "Count", 2, 15),
        pct("drops", "Drops", 0, 1),
      ],
    },
    {
      kind: "fluted-glass",
      group: "image-filters",
      label: "Fluted Glass",
      componentName: "FlutedGlass",
      animated: false,
      scaleRange: imageScaleRange,
      image: "required",
      sizingMode: "object",
      params: [
        color("colorBack", "Background"),
        color("colorShadow", "Shadow"),
        color("colorHighlight", "Highlight"),
        choice("shape", "Shape", [
          { value: "lines", label: "Lines", uniformValue: 1 },
          { value: "linesIrregular", label: "Irregular lines", uniformValue: 2 },
          { value: "wave", label: "Wave", uniformValue: 3 },
          { value: "zigzag", label: "Zigzag", uniformValue: 4 },
          { value: "pattern", label: "Pattern", uniformValue: 5 },
        ]),
        choice("distortionShape", "Distortion shape", [
          { value: "prism", label: "Prism", uniformValue: 1 },
          { value: "lens", label: "Lens", uniformValue: 2 },
          { value: "contour", label: "Contour", uniformValue: 3 },
          { value: "cascade", label: "Cascade", uniformValue: 4 },
          { value: "flat", label: "Flat", uniformValue: 5 },
        ]),
        pct("size", "Size", 0.01, 1),
        deg("angle", "Flute angle"),
        pct("distortion", "Distortion", 0, 1),
        pct("shift", "Shift", -1, 1),
        pct("stretch", "Stretch", 0, 1),
        pct("shadows", "Shadows", 0, 1),
        pct("highlights", "Highlights", 0, 1),
        pct("blur", "Blur", 0, 1),
        pct("edges", "Soft edges", 0, 1),
        pct("marginLeft", "Left", 0, 1),
        pct("marginRight", "Right", 0, 1),
        pct("marginTop", "Top", 0, 1),
        pct("marginBottom", "Bottom", 0, 1),
        pct("grainMixer", "Mixing", 0, 1),
        pct("grainOverlay", "Overlay", 0, 1),
      ],
    },
    {
      kind: "water",
      group: "image-filters",
      label: "Water",
      componentName: "Water",
      animated: true,
      speedRange: { min: 0, max: 2, step: 0.01 },
      scaleRange: imageScaleRange,
      image: "optional",
      sizingMode: "object",
      params: [
        color("colorBack", "Background"),
        color("colorHighlight", "Highlight"),
        pct("highlights", "Highlights", 0, 1),
        pct("layering", "Layering", 0, 1),
        pct("edges", "Edges distortion", 0, 1),
        pct("caustic", "Caustic distortion", 0, 1),
        pct("waves", "Waves", 0, 1),
        pct("size", "Size", 0.01, 7),
      ],
    },
    {
      kind: "image-dithering",
      group: "image-filters",
      label: "Image Dithering",
      componentName: "ImageDithering",
      animated: false,
      scaleRange: imageScaleRange,
      image: "required",
      sizingMode: "object",
      params: [
        color("colorBack", "Background"),
        color("colorFront", "Foreground"),
        color("colorHighlight", "Highlight"),
        choice("type", "Type", ditheringTypeOptions),
        num("size", "Dither size", 0.1, 120, 0.1, "u_pxSize"),
        int("colorSteps", "Color steps", 1, 7),
        bool("originalColors", "Original colors"),
        bool("inverted", "Inverted"),
      ],
    },
    {
      kind: "halftone-dots",
      group: "image-filters",
      label: "Halftone Dots",
      componentName: "HalftoneDots",
      animated: false,
      scaleRange: imageScaleRange,
      image: "required",
      sizingMode: "object",
      params: [
        color("colorFront", "Foreground"),
        color("colorBack", "Background"),
        choice("type", "Type", [
          { value: "classic", label: "Classic", uniformValue: 0 },
          { value: "gooey", label: "Gooey", uniformValue: 1 },
          { value: "holes", label: "Holes", uniformValue: 2 },
          { value: "soft", label: "Soft", uniformValue: 3 },
        ]),
        choice("grid", "Grid", [
          { value: "hex", label: "Hex", uniformValue: 1 },
          { value: "square", label: "Square", uniformValue: 0 },
        ]),
        pct("size", "Size", 0.01, 1),
        pct("radius", "Radius", 0, 2),
        pct("contrast", "Contrast", 0, 1),
        bool("originalColors", "Original colors"),
        bool("inverted", "Inverted"),
        pct("grainMixer", "Mixing", 0, 1),
        pct("grainOverlay", "Overlay", 0, 1),
        pct("grainSize", "Size", 0, 1),
      ],
    },
    {
      kind: "halftone-cmyk",
      group: "image-filters",
      label: "Halftone CMYK",
      componentName: "HalftoneCmyk",
      animated: false,
      scaleRange: imageScaleRange,
      image: "required",
      usesNoiseTexture: true,
      sizingMode: "object",
      params: [
        color("colorBack", "Background"),
        color("colorC", "Cyan"),
        color("colorM", "Magenta"),
        color("colorY", "Yellow"),
        color("colorK", "Black"),
        choice("type", "Type", [
          { value: "dots", label: "Dots", uniformValue: 0 },
          { value: "ink", label: "Ink", uniformValue: 1 },
          { value: "sharp", label: "Sharp", uniformValue: 2 },
        ]),
        pct("size", "Size", 0.01, 1),
        pct("contrast", "Contrast", 0, 2),
        pct("softness", "Softness", 0, 1),
        pct("gridNoise", "Grid noise", 0, 1),
        pct("grainMixer", "Mixing", 0, 1),
        pct("grainOverlay", "Overlay", 0, 1),
        pct("grainSize", "Size", 0, 1),
        pct("floodC", "Cyan", 0, 1),
        pct("floodM", "Magenta", 0, 1),
        pct("floodY", "Yellow", 0, 1),
        pct("floodK", "Black", 0, 1),
        pct("gainC", "Cyan", -1, 1),
        pct("gainM", "Magenta", -1, 1),
        pct("gainY", "Yellow", -1, 1),
        pct("gainK", "Black", -1, 1),
      ],
    },
    {
      kind: "lens-distortion",
      group: "image-filters",
      label: "Lens Distortion",
      componentName: "LensDistortion",
      animated: false,
      scaleRange: imageScaleRange,
      image: "required",
      sizingMode: "object",
      params: [
        pct("spread", "Spread", 0, 1),
        pct("bias", "Bias", -1, 1),
        deg("angle", "Spread angle"),
        pct("perspective", "Perspective", 0, 1),
        int("count", "Count", 2, 50),
        pct("dispersion", "Dispersion", 0, 1),
        pct("dispersionShift", "Dispersion shift", -1, 1),
        pct("dispersionColor", "Dispersion color", 0, 1),
        pct("focusCenter", "Focus center", 0, 1),
        pct("focusEdges", "Focus edges", 0, 1),
        pct("swirl", "Swirl", -1, 1),
        pct("noise", "Noise", 0, 1),
        pct("noiseFrequency", "Noise frequency", 0, 1),
        pct("noiseOffset", "Noise offset", 0, 1),
        pct("lensBulge", "Lens bulge", -1, 1),
        pct("lensCircle", "Lens circle", 0, 1),
        pct("grainMixer", "Mixing", 0, 1),
        pct("grainOverlay", "Overlay", 0, 1),
        pct("imageX", "Position X", -1, 1),
        pct("imageY", "Position Y", -1, 1),
      ],
    },

    // Logo animations
    {
      kind: "heatmap",
      group: "logo-animations",
      label: "Heatmap",
      componentName: "Heatmap",
      animated: true,
      speedRange: { min: 0, max: 5, step: 0.01 },
      scaleRange: objectScaleRange,
      image: "required",
      imageProcessor: "heatmap",
      sizingMode: "object",
      colors: { min: 1, max: 10 },
      params: [
        color("colorBack", "Background"),
        pct("contour", "Contour", 0, 1),
        deg("angle", "Flow angle"),
        pct("noise", "Noise", 0, 1),
        pct("innerGlow", "Inner glow", 0, 1),
        pct("outerGlow", "Outer glow", 0, 1),
      ],
    },
    {
      kind: "liquid-metal",
      group: "logo-animations",
      label: "Liquid Metal",
      componentName: "LiquidMetal",
      animated: true,
      speedRange: { min: 0, max: 5, step: 0.01 },
      scaleRange: objectScaleRange,
      image: "optional",
      imageProcessor: "liquid-metal",
      hasIsImageUniform: true,
      sizingMode: "object",
      params: [
        color("colorBack", "Background"),
        color("colorTint", "Tint"),
        choice("shape", "Shape", logoMaskOptions),
        pct("repetition", "Repetition", 1, 10),
        pct("softness", "Softness", 0, 1),
        pct("shiftRed", "Shift red", -1, 1),
        pct("shiftBlue", "Shift blue", -1, 1),
        pct("distortion", "Distortion", 0, 1),
        pct("contour", "Contour", 0, 1),
        deg("angle", "Flow angle"),
      ],
    },
    {
      kind: "gem-smoke",
      group: "logo-animations",
      label: "Gem Smoke",
      componentName: "GemSmoke",
      animated: true,
      speedRange: { min: 0, max: 3, step: 0.01 },
      scaleRange: objectScaleRange,
      image: "optional",
      imageProcessor: "gem-smoke",
      hasIsImageUniform: true,
      sizingMode: "object",
      colors: { min: 1, max: 6 },
      params: [
        color("colorBack", "Background"),
        color("colorInner", "Inner"),
        choice("shape", "Shape", logoMaskOptions),
        pct("innerDistortion", "Inner distortion", 0, 1),
        pct("outerDistortion", "Outer distortion", 0, 1),
        pct("outerGlow", "Outer glow", 0, 1),
        pct("innerGlow", "Inner glow", 0, 1),
        pct("offset", "Offset", -1, 1),
        deg("angle", "Flow angle"),
        pct("size", "Size", 0, 1),
      ],
    },

    // Effects
    {
      kind: "mesh-gradient",
      group: "effects",
      label: "Mesh Gradient",
      componentName: "MeshGradient",
      animated: true,
      speedRange: { min: 0, max: 5, step: 0.01 },
      scaleRange: wideScaleRange,
      image: "none",
      sizingMode: "object",
      colors: { min: 1, max: 10 },
      params: [
        pct("distortion", "Distortion", 0, 1),
        pct("swirl", "Swirl", 0, 1),
        pct("grainMixer", "Mixing", 0, 1),
        pct("grainOverlay", "Overlay", 0, 1),
      ],
    },
    {
      kind: "static-mesh-gradient",
      group: "effects",
      label: "Static Mesh Gradient",
      componentName: "StaticMeshGradient",
      animated: false,
      scaleRange: wideScaleRange,
      image: "none",
      sizingMode: "object",
      colors: { min: 1, max: 10 },
      params: [
        num("positions", "Positions", 0, 100, 0.01),
        pct("waveX", "Horizontal wave", 0, 1),
        pct("waveXShift", "Horizontal wave shift", 0, 1),
        pct("waveY", "Vertical wave", 0, 1),
        pct("waveYShift", "Vertical wave shift", 0, 1),
        pct("mixing", "Mixing", 0, 1),
        pct("grainMixer", "Mixing", 0, 1),
        pct("grainOverlay", "Overlay", 0, 1),
      ],
    },
    {
      kind: "static-radial-gradient",
      group: "effects",
      label: "Static Radial Gradient",
      componentName: "StaticRadialGradient",
      animated: false,
      scaleRange: wideScaleRange,
      image: "none",
      sizingMode: "object",
      colors: { min: 1, max: 10 },
      params: [
        color("colorBack", "Background"),
        pct("radius", "Radius", 0, 3),
        pct("focalDistance", "Focal distance", 0, 3),
        deg("focalAngle", "Focal angle"),
        pct("falloff", "Falloff", -1, 1),
        pct("mixing", "Mixing", 0, 1),
        pct("distortion", "Strength", 0, 1),
        pct("distortionShift", "Shift", -1, 1),
        num("distortionFreq", "Frequency", 0, 40, 0.01),
        pct("grainMixer", "Mixing", 0, 1),
        pct("grainOverlay", "Overlay", 0, 1),
      ],
    },
    {
      kind: "dithering",
      group: "effects",
      label: "Dithering",
      componentName: "Dithering",
      animated: true,
      speedRange: { min: 0, max: 5, step: 0.01 },
      scaleRange: objectScaleRange,
      image: "none",
      sizingMode: "pattern",
      params: [
        color("colorBack", "Background"),
        color("colorFront", "Foreground"),
        choice("shape", "Shape", [
          { value: "simplex", label: "Simplex", uniformValue: 1 },
          { value: "warp", label: "Warp", uniformValue: 2 },
          { value: "dots", label: "Dots", uniformValue: 3 },
          { value: "wave", label: "Wave", uniformValue: 4 },
          { value: "ripple", label: "Ripple", uniformValue: 5 },
          { value: "swirl", label: "Swirl", uniformValue: 6 },
          { value: "sphere", label: "Sphere", uniformValue: 7 },
        ]),
        choice("type", "Type", ditheringTypeOptions),
        num("size", "Dither size", 0.1, 120, 0.1, "u_pxSize"),
      ],
    },
    {
      kind: "grain-gradient",
      group: "effects",
      label: "Grain Gradient",
      componentName: "GrainGradient",
      animated: true,
      speedRange: { min: 0, max: 10, step: 0.01 },
      scaleRange: objectScaleRange,
      image: "none",
      usesNoiseTexture: true,
      sizingMode: "object",
      colors: { min: 1, max: 7 },
      params: [
        color("colorBack", "Background"),
        choice("shape", "Shape", [
          { value: "wave", label: "Wave", uniformValue: 1 },
          { value: "dots", label: "Dots", uniformValue: 2 },
          { value: "truchet", label: "Truchet", uniformValue: 3 },
          { value: "corners", label: "Corners", uniformValue: 4 },
          { value: "ripple", label: "Ripple", uniformValue: 5 },
          { value: "blob", label: "Blob", uniformValue: 6 },
          { value: "sphere", label: "Sphere", uniformValue: 7 },
        ]),
        pct("softness", "Softness", 0, 1),
        pct("intensity", "Intensity", 0, 1),
        pct("noise", "Noise", 0, 1),
      ],
    },
    {
      kind: "dot-orbit",
      group: "effects",
      label: "Dot Orbit",
      componentName: "DotOrbit",
      animated: true,
      speedRange: { min: 0, max: 10, step: 0.01 },
      scaleRange: objectScaleRange,
      image: "none",
      usesNoiseTexture: true,
      sizingMode: "pattern",
      colors: { min: 1, max: 10 },
      params: [
        color("colorBack", "Background"),
        pct("size", "Size", 0, 1),
        pct("sizeRange", "Size range", 0, 1),
        pct("spreading", "Spreading", 0, 1, 0.01, { schemaMin: -2, schemaMax: 2 }),
        int("stepsPerColor", "Steps per color", 1, 4),
      ],
    },
    {
      kind: "dot-grid",
      group: "effects",
      label: "Dot Grid",
      componentName: "DotGrid",
      animated: false,
      scaleRange: wideScaleRange,
      image: "none",
      sizingMode: "pattern",
      params: [
        color("colorBack", "Background"),
        color("colorFill", "Foreground"),
        color("colorStroke", "Stroke"),
        choice("shape", "Shape", [
          { value: "circle", label: "Circle", uniformValue: 0 },
          { value: "diamond", label: "Diamond", uniformValue: 1 },
          { value: "square", label: "Square", uniformValue: 2 },
          { value: "triangle", label: "Triangle", uniformValue: 3 },
        ]),
        num("size", "Size", 0, 100, 0.1, "u_dotSize"),
        num("gapX", "Gap X", 0, 1000, 1),
        num("gapY", "Gap Y", 0, 1000, 1),
        num("strokeWidth", "Stroke width", 0, 100, 0.1),
        pct("sizeRange", "Size range", 0, 1),
        pct("opacityRange", "Opacity range", 0, 1),
      ],
    },
    {
      kind: "warp",
      group: "effects",
      label: "Warp",
      componentName: "Warp",
      animated: true,
      speedRange: { min: 0, max: 20, step: 0.01 },
      scaleRange: wideScaleRange,
      image: "none",
      usesNoiseTexture: true,
      sizingMode: "pattern",
      colors: { min: 1, max: 10 },
      params: [
        choice("shape", "Shape", [
          { value: "checks", label: "Checks", uniformValue: 0 },
          { value: "stripes", label: "Stripes", uniformValue: 1 },
          { value: "edge", label: "Edge", uniformValue: 2 },
        ]),
        pct("proportion", "Proportion", 0, 1),
        pct("softness", "Softness", 0, 1),
        pct("shapeScale", "Shape scale", 0, 2),
        pct("distortion", "Distortion", 0, 2),
        pct("swirl", "Swirl", 0, 2),
        int("swirlIterations", "Swirl iterations", 1, 20),
      ],
    },
    {
      kind: "spiral",
      group: "effects",
      label: "Spiral",
      componentName: "Spiral",
      animated: true,
      speedRange: { min: -10, max: 10, step: 0.01 },
      scaleRange: objectScaleRange,
      image: "none",
      sizingMode: "pattern",
      params: [
        color("colorBack", "Background"),
        color("colorFront", "Foreground"),
        pct("density", "Density", 0, 1),
        pct("distortion", "Distortion", 0, 1),
        pct("strokeWidth", "Stroke width", 0, 1),
        pct("strokeTaper", "Stroke taper", 0, 1, 0.01, { schemaMin: -1, schemaMax: 1 }),
        pct("strokeCap", "Stroke cap", 0, 1),
        pct("noise", "Noise power", 0, 1),
        pct("noiseFrequency", "Noise frequency", 0, 2),
        pct("softness", "Softness", 0, 1),
      ],
    },
    {
      kind: "swirl",
      group: "effects",
      label: "Swirl",
      componentName: "Swirl",
      animated: true,
      speedRange: { min: -10, max: 10, step: 0.01 },
      scaleRange: objectScaleRange,
      image: "none",
      sizingMode: "object",
      colors: { min: 1, max: 10 },
      params: [
        color("colorBack", "Background"),
        int("bandCount", "Band count", 0, 15),
        pct("twist", "Twist", 0, 1),
        pct("center", "Center", 0, 1),
        pct("proportion", "Proportion", 0, 1),
        pct("softness", "Softness", 0, 1),
        pct("noise", "Noise power", 0, 1),
        pct("noiseFrequency", "Noise frequency", 0, 2),
      ],
    },
    {
      kind: "waves",
      group: "effects",
      label: "Waves",
      componentName: "Waves",
      animated: false,
      scaleRange: wideScaleRange,
      image: "none",
      sizingMode: "pattern",
      params: [
        color("colorFront", "Foreground"),
        color("colorBack", "Background"),
        pct("shape", "Shape", 0, 3),
        pct("frequency", "Frequency", 0, 2),
        pct("amplitude", "Amplitude", 0, 10),
        pct("spacing", "Spacing", 0, 10),
        pct("proportion", "Proportion", 0, 1),
        pct("softness", "Softness", 0, 1),
      ],
    },
    {
      kind: "neuro-noise",
      group: "effects",
      label: "Neuro Noise",
      componentName: "NeuroNoise",
      animated: true,
      speedRange: { min: 0, max: 10, step: 0.01 },
      scaleRange: objectScaleRange,
      image: "none",
      sizingMode: "pattern",
      params: [
        color("colorFront", "Foreground"),
        color("colorMid", "Tint"),
        color("colorBack", "Background"),
        pct("brightness", "Brightness", 0, 1),
        pct("contrast", "Contrast", 0, 1),
      ],
    },
    {
      kind: "perlin-noise",
      group: "effects",
      label: "Perlin Noise",
      componentName: "PerlinNoise",
      animated: true,
      speedRange: { min: 0, max: 3, step: 0.01 },
      scaleRange: wideScaleRange,
      image: "none",
      sizingMode: "pattern",
      params: [
        color("colorFront", "Foreground"),
        color("colorBack", "Background"),
        pct("proportion", "Proportion", 0, 1),
        pct("softness", "Softness", 0, 1),
        int("octaveCount", "Octaves", 1, 8),
        pct("persistence", "Persistence", 0, 1),
        num("lacunarity", "Lacunarity", 1.5, 10, 0.01),
      ],
    },
    {
      kind: "simplex-noise",
      group: "effects",
      label: "Simplex Noise",
      componentName: "SimplexNoise",
      animated: true,
      speedRange: { min: 0, max: 10, step: 0.01 },
      scaleRange: wideScaleRange,
      image: "none",
      sizingMode: "pattern",
      colors: { min: 1, max: 10 },
      params: [int("stepsPerColor", "Steps per color", 1, 10), pct("softness", "Softness", 0, 1)],
    },
    {
      kind: "voronoi",
      group: "effects",
      label: "Voronoi",
      componentName: "Voronoi",
      animated: true,
      speedRange: { min: 0, max: 10, step: 0.01 },
      scaleRange: wideScaleRange,
      image: "none",
      usesNoiseTexture: true,
      sizingMode: "pattern",
      colors: { min: 1, max: 5 },
      params: [
        color("colorGap", "Gap"),
        color("colorGlow", "Glow"),
        int("stepsPerColor", "Steps per color", 1, 5),
        pct("distortion", "Distortion", 0, 0.5),
        pct("gap", "Gap", 0, 0.1),
        pct("glow", "Inner glow", 0, 1),
      ],
    },
    {
      kind: "pulsing-border",
      group: "effects",
      label: "Pulsing Border",
      componentName: "PulsingBorder",
      animated: true,
      speedRange: { min: 0, max: 5, step: 0.01 },
      scaleRange: tightScaleRange,
      image: "none",
      usesNoiseTexture: true,
      sizingMode: "object",
      colors: { min: 1, max: 5 },
      params: [
        color("colorBack", "Background"),
        choice("aspectRatio", "Aspect ratio", [
          { value: "auto", label: "Auto", uniformValue: 0 },
          { value: "square", label: "Square", uniformValue: 1 },
        ]),
        pct("roundness", "Roundness", 0, 1),
        pct("thickness", "Thickness", 0, 1),
        pct("softness", "Softness", 0, 1),
        pct("intensity", "Intensity", 0, 1),
        pct("bloom", "Bloom", 0, 1),
        int("spots", "Spot count", 1, 4),
        pct("spotSize", "Spot size", 0, 1),
        pct("pulse", "Pulse", 0, 1),
        pct("smoke", "Smoke", 0, 1),
        pct("smokeSize", "Smoke size", 0, 1),
        pct("marginLeft", "Left", 0, 1),
        pct("marginRight", "Right", 0, 1),
        pct("marginTop", "Top", 0, 1),
        pct("marginBottom", "Bottom", 0, 1),
      ],
    },
    {
      kind: "metaballs",
      group: "effects",
      label: "Metaballs",
      componentName: "Metaballs",
      animated: true,
      speedRange: { min: 0, max: 10, step: 0.01 },
      scaleRange: objectScaleRange,
      image: "none",
      usesNoiseTexture: true,
      sizingMode: "object",
      colors: { min: 1, max: 8 },
      params: [
        color("colorBack", "Background"),
        num("count", "Count", 1, 20, 0.01),
        pct("size", "Size", 0.01, 1.25),
      ],
    },
    {
      kind: "color-panels",
      group: "effects",
      label: "Color Panels",
      componentName: "ColorPanels",
      animated: true,
      speedRange: { min: 0, max: 20, step: 0.01 },
      scaleRange: objectScaleRange,
      image: "none",
      sizingMode: "object",
      colors: { min: 1, max: 7 },
      params: [
        color("colorBack", "Background"),
        pct("density", "Density", 0, 7),
        pct("angle1", "Skew left", -1, 1),
        pct("angle2", "Skew right", -1, 1),
        pct("length", "Length", 0, 3),
        bool("edges", "Edges"),
        pct("blur", "Blur", 0, 0.5),
        pct("fadeIn", "Fade in", 0, 1),
        pct("fadeOut", "Fade out", 0, 1),
        pct("gradient", "Gradient", 0, 1),
      ],
    },
    {
      kind: "smoke-ring",
      group: "effects",
      label: "Smoke Ring",
      componentName: "SmokeRing",
      animated: true,
      speedRange: { min: -10, max: 10, step: 0.01 },
      scaleRange: tightScaleRange,
      image: "none",
      usesNoiseTexture: true,
      sizingMode: "object",
      colors: { min: 1, max: 10 },
      params: [
        color("colorBack", "Background"),
        pct("thickness", "Thickness", 0, 1),
        pct("radius", "Radius", 0, 1),
        pct("innerShape", "Inner shape", 0, 2),
        pct("noiseScale", "Noise scale", 0, 5),
        int("noiseIterations", "Noise iterations", 1, 8),
      ],
    },
    {
      kind: "god-rays",
      group: "effects",
      label: "God Rays",
      componentName: "GodRays",
      animated: true,
      speedRange: { min: -10, max: 10, step: 0.01 },
      scaleRange: objectScaleRange,
      image: "none",
      usesNoiseTexture: true,
      sizingMode: "object",
      colors: { min: 1, max: 5 },
      params: [
        color("colorBack", "Background"),
        color("colorBloom", "Bloom"),
        pct("bloom", "Bloom", 0, 1),
        pct("intensity", "Intensity", 0, 1),
        pct("density", "Density", 0, 1),
        pct("spotty", "Spotty", 0, 1),
        pct("midSize", "Mid size", 0, 10),
        pct("midIntensity", "Mid intensity", 0, 1),
      ],
    },
  ] satisfies readonly ShaderSpec[]
).map(buildDefinition);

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

/** Implicit fit mode used by older Draftroom files that omitted `fit`. */
export function legacyShaderDefaultFit(kind: ShaderKind): ShaderFit {
  const def = shaderDefinition(kind);

  if (def.image !== "none" && def.imageProcessor === undefined) return "cover";

  if (kind === "dithering") return "contain";

  return def.sizingMode === "object" ? "contain" : "none";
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

/**
 * Canonical 1×1 transparent PNG marking a shader whose picture was explicitly cleared.
 * Valid under the existing shader image schema so old files with omitted `image` keep
 * their built-in sample picture while cleared shaders render without any picture.
 */
const EMPTY_SHADER_IMAGE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/** Whether a shader image slot was explicitly cleared to no picture. */
export function isClearedShaderImage(image: string | undefined): boolean {
  return image === EMPTY_SHADER_IMAGE;
}

/** Return the custom shader image data URL, or undefined when omitted or explicitly cleared. */
export function shaderImageSrc(image: string | undefined): string | undefined {
  return image === undefined || image === EMPTY_SHADER_IMAGE ? undefined : image;
}

/** Remove a shader fill's picture without falling back to the built-in sample picture. */
export function clearShaderImage(fill: ShaderFill): ShaderFill {
  const def = shaderDefinition(fill.kind);

  if (def.image === "none") return fill;

  if (def.image === "required") return { ...fill, image: EMPTY_SHADER_IMAGE };
  const { image: _removed, ...rest } = fill;

  return rest;
}

const shaderParamValueSchema = Schema.Union([Schema.Finite, Schema.Boolean, Schema.String]);

const colorSlotPattern = /^colors\.(\d+)$/;

function validParamValue(param: ShaderParamDef, value: ShaderParamValue): boolean {
  switch (param.type) {
    case "number": {
      const lo = param.schemaMin ?? param.min;
      const hi = param.schemaMax ?? param.max;

      return Predicate.isNumber(value) && Number.isFinite(value) && value >= lo && value <= hi;
    }

    case "integer": {
      const lo = param.schemaMin ?? param.min;
      const hi = param.schemaMax ?? param.max;

      return Predicate.isNumber(value) && Number.isInteger(value) && value >= lo && value <= hi;
    }

    case "boolean":
      return Predicate.isBoolean(value);
    case "color":
      return Predicate.isString(value) && isShaderHexColor(value);
    case "enum":
      return Predicate.isString(value) && param.options.some((option) => option.value === value);
  }

  return param satisfies never;
}

/** Read the hex color stored in a shader color slot (`colors.<index>` or a color param key). */
export function shaderColorSlotValue(fill: ModernShaderFill, slot: string): string | undefined {
  const match = colorSlotPattern.exec(slot);

  if (match !== null) {
    const index = Number(match[1]);

    return Number.isInteger(index) ? fill.colors?.[index] : undefined;
  }

  const def = registryByKind.get(fill.kind);
  const param = def?.params.find((entry) => entry.type === "color" && entry.key === slot);

  if (param === undefined) return undefined;
  const raw = fill.params[slot];

  return Predicate.isString(raw) ? raw : undefined;
}

/** Every color slot that a shader has a value for, in a fixed order. */
export function shaderColorSlots(fill: ModernShaderFill): readonly string[] {
  const params = registryByKind.get(fill.kind)?.params ?? [];

  return [
    ...(fill.colors ?? []).map((_color, index) => "colors." + String(index)),
    ...params.flatMap(({ type, key }) => (type === "color" ? [key] : [])),
  ].filter((slot) => shaderColorSlotValue(fill, slot) !== undefined);
}

/** Write a 6-digit sRGB hex into a shader color slot while preserving any 2-digit alpha suffix. */
export function setShaderColorSlot(
  fill: ModernShaderFill,
  slot: string,
  rgbHex: string,
): ModernShaderFill {
  const current = shaderColorSlotValue(fill, slot);

  if (current === undefined) return fill;
  const alpha = current.length === 9 ? current.slice(7) : "";
  const nextHex = rgbHex.slice(0, 7) + alpha;

  if (nextHex.toLowerCase() === current.toLowerCase()) return fill;

  const match = colorSlotPattern.exec(slot);

  if (match !== null) {
    const index = Number(match[1]);

    if (fill.colors === undefined || !Number.isInteger(index)) return fill;

    return { ...fill, colors: fill.colors.with(index, nextHex) };
  }

  return { ...fill, params: { ...fill.params, [slot]: nextHex } };
}

/** Bind or clear one shader color slot's token link, omitting `colorTokens` when empty. */
export function withShaderColorToken(
  fill: ModernShaderFill,
  slot: string,
  tokenId: ColorTokenId | null,
): ModernShaderFill {
  const entries = new Map<string, ColorTokenId>(Object.entries(fill.colorTokens ?? {}));

  if (tokenId === null) entries.delete(slot);
  else entries.set(slot, tokenId);

  if (entries.size === 0) {
    const { colorTokens: _removed, ...rest } = fill;

    return rest;
  }

  return { ...fill, colorTokens: Object.fromEntries(entries) };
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

  if (fill.colorTokens !== undefined) {
    const slots = Object.keys(fill.colorTokens);

    if (slots.length === 0) return false;

    for (const slot of slots) {
      if (shaderColorSlotValue(fill, slot) === undefined) return false;
    }
  }

  return true;
}

/** Structural schema for modern registry-driven shader fills. */
export const ShaderFillStruct = Schema.Struct({
  kind: ShaderKind,
  params: Schema.Record(Schema.String, shaderParamValueSchema),
  colors: Schema.optionalKey(Schema.Array(shaderHexColor)),
  colorTokens: Schema.optionalKey(Schema.Record(Schema.String, ColorTokenId)),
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

/**
 * Fill in the old implicit defaults (`scale: 1`, `rotation: 0`, `offsetX: 0`, `offsetY: 0`,
 * and the previous fit mode) on saved fills that omitted those keys, so changing shader defaults
 * never alters existing files, clipboards, overrides, or rooms.
 */
export function migrateOmittedShaderDefaults(fill: ModernShaderFill): ModernShaderFill {
  if (
    fill.scale !== undefined &&
    fill.rotation !== undefined &&
    fill.offsetX !== undefined &&
    fill.offsetY !== undefined &&
    fill.fit !== undefined
  )
    return fill;

  return {
    ...fill,
    scale: fill.scale ?? 1,
    rotation: fill.rotation ?? 0,
    offsetX: fill.offsetX ?? 0,
    offsetY: fill.offsetY ?? 0,
    fit: fill.fit ?? legacyShaderDefaultFit(fill.kind),
  };
}

const MigratedModernShaderFill = ModernShaderFillSchema.pipe(
  Schema.decodeTo(
    Schema.toType(ModernShaderFillSchema),
    SchemaTransformation.transform({
      decode: migrateOmittedShaderDefaults,
      encode: (fill) => fill,
    }),
  ),
);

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
        rotation: 0,
        offsetX: 0,
        offsetY: 0,
        fit: legacyShaderDefaultFit("mesh-gradient"),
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
        rotation: 0,
        offsetX: 0,
        offsetY: 0,
        fit: legacyShaderDefaultFit("grain-gradient"),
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
        offsetX: 0,
        offsetY: 0,
        fit: legacyShaderDefaultFit("dot-orbit"),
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
    Schema.toType(ModernShaderFillSchema),
    SchemaTransformation.transform({
      decode: migrateLegacyShaderFill,
      encode: toLegacyFallback,
    }),
  ),
);

/**
 * Validated shader fill schema derived from the registry.
 * Automatically migrates legacy `mesh`, `grain`, and `halftone` fills and materializes
 * omitted sizing defaults on older modern fills so saved drawings keep their appearance.
 */
export const ShaderFill = Schema.Union([MigratedModernShaderFill, MigratedLegacyShaderFill]);

/** Validated registry-backed shader fill. */
export type ShaderFill = ModernShaderFill;

/** Options when constructing a default shader fill. */
export type DefaultShaderOptions = {
  readonly colors?: readonly string[];
  readonly image?: string;
};

/** Create a deterministic shader fill from the "Default" preset, preserving valid seed colors or image. */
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
    scale: def.defaultScale,
    rotation: def.defaultRotation,
    offsetX: def.defaultOffsetX,
    offsetY: def.defaultOffsetY,
    fit: def.defaultFit,
  };

  if (colors !== undefined) fill = { ...fill, colors };

  if (image !== undefined) fill = { ...fill, image };

  return fill;
}

/** Apply a named preset from the shader registry while preserving any attached image, pause state, and frame. */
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
    speed: def.animated ? (preset.speed ?? def.defaultSpeed) : 0,
    paused: fill.paused,
    scale: preset.scale ?? def.defaultScale,
    rotation: preset.rotation ?? def.defaultRotation,
    offsetX: preset.offsetX ?? def.defaultOffsetX,
    offsetY: preset.offsetY ?? def.defaultOffsetY,
    fit: preset.fit ?? def.defaultFit,
  };

  if (colors !== undefined) next = { ...next, colors };

  if (fill.image !== undefined) next = { ...next, image: fill.image };

  if (fill.frame !== undefined) next = { ...next, frame: fill.frame };

  return validShaderFill(next) ? next : fill;
}

/** Partial update accepted when editing a shader fill through the inspector or MCP. */
export type ShaderFillPatch = {
  readonly params?: Readonly<Record<string, ShaderParamValue>>;
  readonly colors?: readonly string[];
  readonly colorTokens?: Readonly<Record<string, ColorTokenId | null>> | null;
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

/** Whether two shader colors only differ in opacity. A token sets the color, not its opacity. */
export function sameShaderColor(first: string, second: string): boolean {
  return first.slice(0, 7).toLowerCase() === second.slice(0, 7).toLowerCase();
}

function identicalColor(first: string, second: string): boolean {
  return first.toLowerCase() === second.toLowerCase();
}

/**
 * Follow each color of a shader into a new color list, so that its token link goes with it.
 *
 * Two equal colors with different links cannot be told apart once one of them is gone. The one
 * that stays then has no link, because a wrong link would change its color later.
 */
function carriedColorLinks(
  fill: ShaderFill,
  colors: readonly string[],
): readonly (readonly [string, ColorTokenId])[] {
  const previous = fill.colors ?? [];
  const before = new Set(previous.keys());
  const after = new Set(colors.keys());
  const links: (readonly [string, ColorTokenId])[] = [];
  const linkAt = (index: number) => fill.colorTokens?.[`colors.${index}`];

  const pair = (from: number, to: number) => {
    const id = linkAt(from);
    before.delete(from);
    after.delete(to);

    if (id !== undefined) links.push([`colors.${to}`, id]);
  };

  const inPlace = (same: (first: string, second: string) => boolean) => {
    if (previous.length !== colors.length) return;

    for (const [index, value] of colors.entries())
      if (before.has(index) && after.has(index) && same(previous[index] ?? "", value))
        pair(index, index);
  };

  const byValue = (
    same: (first: string, second: string) => boolean,
    settles: (sources: readonly number[], targets: readonly number[]) => boolean,
  ) => {
    for (const to of after) {
      const value = colors[to] ?? "";
      const targets = [...after].filter((index) => same(colors[index] ?? "", value));
      const sources = [...before].filter((index) => same(previous[index] ?? "", value));

      if (!settles(sources, targets)) continue;

      for (const [order, from] of sources.entries()) {
        const target = targets[order];

        if (target !== undefined) pair(from, target);
      }
    }
  };

  byValue(identicalColor, (sources, targets) => sources.length === targets.length);
  inPlace(identicalColor);
  inPlace(sameShaderColor);

  byValue(
    sameShaderColor,
    (sources, targets) =>
      sources.length <= targets.length || new Set(sources.map(linkAt)).size === 1,
  );

  return links;
}

/** The token links that still hold once a shader has these parameters and colors. */
function carriedLinks(
  fill: ShaderFill,
  params: ShaderFill["params"],
  colors: readonly string[],
): Record<string, ColorTokenId> | undefined {
  if (fill.colorTokens === undefined) return undefined;

  const kept = Object.entries(fill.colorTokens).filter(
    ([slot]) =>
      !colorSlotPattern.test(slot) &&
      sameShaderColor(String(fill.params[slot]), String(params[slot])),
  );

  return Object.fromEntries([...kept, ...carriedColorLinks(fill, colors)]);
}

/**
 * Give an edited copy of a shader the token links of the original, for every color that the edit
 * left alone. The opacity of a color can change without losing its link.
 */
export function carryShaderLinks(original: ShaderFill, edited: ShaderFill): ShaderFill {
  const { colorTokens: _links, ...plain } = edited;

  if (original.kind !== edited.kind) return plain;
  const links = carriedLinks(original, edited.params, edited.colors ?? []);

  return links === undefined || Object.keys(links).length === 0
    ? plain
    : { ...plain, colorTokens: links };
}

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
    if (patch.image === null) image = def.image === "required" ? EMPTY_SHADER_IMAGE : undefined;
    else if (def.image === "none" || !isShaderImageDataUrl(patch.image)) return undefined;
    else image = patch.image;
  }

  const speed = patch.speed ?? fill.speed;
  const paused = patch.paused ?? fill.paused;
  const frame = patch.frame === undefined ? fill.frame : (patch.frame ?? undefined);
  const scale = patch.scale === undefined ? fill.scale : (patch.scale ?? def.defaultScale);

  const rotation =
    patch.rotation === undefined ? fill.rotation : (patch.rotation ?? def.defaultRotation);

  const offsetX =
    patch.offsetX === undefined ? fill.offsetX : (patch.offsetX ?? def.defaultOffsetX);

  const offsetY =
    patch.offsetY === undefined ? fill.offsetY : (patch.offsetY ?? def.defaultOffsetY);

  const fit = patch.fit === undefined ? fill.fit : (patch.fit ?? def.defaultFit);

  let nextTokens: Record<string, ColorTokenId> | undefined =
    patch.colorTokens === null ? undefined : carriedLinks(fill, params, colors ?? []);

  if (patch.colorTokens !== undefined && patch.colorTokens !== null) {
    nextTokens ??= {};

    for (const [slot, id] of Object.entries(patch.colorTokens)) {
      if (id === null) delete nextTokens[slot];
      else nextTokens[slot] = id;
    }
  }

  if (nextTokens !== undefined && Object.keys(nextTokens).length === 0) nextTokens = undefined;

  let candidate: ShaderFill = {
    kind: fill.kind,
    params,
    speed,
    paused,
  };

  if (colors !== undefined) candidate = { ...candidate, colors };

  if (nextTokens !== undefined) candidate = { ...candidate, colorTokens: nextTokens };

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
  if (fill.colors !== undefined && fill.colors.length > 0) {
    if (fill.colors.length >= 2) return fill.colors;
    const back = fill.params.colorBack;

    if (
      Predicate.isString(back) &&
      back.length >= 7 &&
      !(back.length === 9 && back.slice(7).toLowerCase() === "00")
    ) {
      const backRgb = back.slice(0, 7);

      if (backRgb.toLowerCase() !== fill.colors[0]?.slice(0, 7).toLowerCase()) {
        return [...fill.colors, backRgb];
      }
    }

    return fill.colors;
  }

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
