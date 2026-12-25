import { Schema } from "effect";

/** Supported procedural shader and texture fill kinds. */
export const shaderKinds = ["mesh", "grain", "halftone"] as const;

/** Schema for supported procedural shader and texture kinds. */
export const ShaderKind = Schema.Literals(shaderKinds);

/** Procedural shader or texture kind identifier. */
export type ShaderKind = typeof ShaderKind.Type;

/** Validated bounds for procedural shader spatial scale. */
export const shaderScaleBounds = { minimum: 0.1, maximum: 10 } as const;

/** Validated bounds for procedural shader effect intensity. */
export const shaderIntensityBounds = { minimum: 0, maximum: 1 } as const;

/** Validated bounds for procedural shader animation speed. */
export const shaderSpeedBounds = { minimum: 0, maximum: 2 } as const;

/** Validated bounds for deterministic procedural shader seeds. */
export const shaderSeedBounds = { minimum: 0, maximum: 999_999 } as const;

const hexColor = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/i));

const shaderColors = Schema.Array(hexColor).check(
  Schema.makeFilter((colors) => colors.length >= 2 && colors.length <= 4),
);

const shaderScale = Schema.Finite.check(Schema.isBetween(shaderScaleBounds));

const shaderIntensity = Schema.Finite.check(Schema.isBetween(shaderIntensityBounds));

const shaderSeed = Schema.Int.check(Schema.isBetween(shaderSeedBounds));

const shaderSpeed = Schema.Finite.check(Schema.isBetween(shaderSpeedBounds));

/** Procedural shader or texture fill with deterministic, serializable parameters. */
export const ShaderFill = Schema.Struct({
  kind: ShaderKind,
  colors: shaderColors,
  scale: shaderScale,
  intensity: shaderIntensity,
  seed: shaderSeed,
  speed: shaderSpeed,
  paused: Schema.Boolean,
});

/** Validated procedural shader or texture paint. */
export type ShaderFill = typeof ShaderFill.Type;

const defaultPalettes: Record<ShaderKind, readonly string[]> = {
  mesh: ["#6346ed", "#f472b6", "#38bdf8"],
  grain: ["#262636", "#f4e8c1"],
  halftone: ["#f7f3e8", "#2d2a4a", "#e85d75"],
};

const defaultSettings: Record<ShaderKind, Pick<ShaderFill, "scale" | "intensity">> = {
  mesh: { scale: 1, intensity: 0.7 },
  grain: { scale: 1, intensity: 0.65 },
  halftone: { scale: 1.5, intensity: 0.75 },
};

/** Create a deterministic default shader fill, preserving valid seed colors when provided. */
export function defaultShaderFill(kind: ShaderKind, colors?: readonly string[]): ShaderFill {
  const valid = colors?.filter((entry) => Schema.is(hexColor)(entry)).slice(0, 4);

  const palette = valid !== undefined && valid.length >= 2 ? valid : [...defaultPalettes[kind]];

  return ShaderFill.make({
    kind,
    colors: palette,
    ...defaultSettings[kind],
    seed: 1,
    speed: 0.5,
    paused: false,
  });
}
