import { Effect, Predicate, type Schema } from "effect";
import {
  applyShaderPreset,
  defaultShaderFill,
  isShaderFill,
  newLayer,
  patchShaderFill,
  shaderDefinition,
  shaderGroupLabels,
  shaderGroups,
  shaderImageSrc,
  shaderPrimaryColors,
  shaderRegistry,
  svgGroupIds,
  type Command,
  type Layer,
  type LayerId,
  type Patch,
  type ShaderFillPatch,
  type ShaderFit,
  type ShaderGroup,
  type ShaderKind,
  type ShaderParamDef,
  type ShaderParamValue,
  type ShaderPresetDef,
  type Sheet,
} from "@draftroom/core";
import { nextArtboardX } from "./artboard.ts";
import { editable, reject } from "./mcp-pages.ts";

/** Filter arguments accepted by the MCP `list_shaders` read tool. */
export type ListShadersArgs = {
  readonly group?: ShaderGroup;
  readonly kind?: ShaderKind;
};

/** Arguments accepted by the MCP `set_shader_fill` edit tool. */
export type SetShaderFillArgs = {
  readonly nodeId?: LayerId;
  readonly targetNodeId?: LayerId;
  readonly name?: string;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly kind?: ShaderKind;
  readonly preset?: string;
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

type ShaderEditBatch = {
  readonly commands: readonly Command[];
  readonly changed: readonly LayerId[];
  readonly removed: readonly LayerId[];
};

function describeParam(param: ShaderParamDef): Schema.JsonObject {
  switch (param.type) {
    case "number":
    case "integer":
      return {
        key: param.key,
        label: param.label,
        type: param.type,
        min: param.min,
        max: param.max,
        step: param.step,
        default: param.default,
      };
    case "boolean":
    case "color":
      return {
        key: param.key,
        label: param.label,
        type: param.type,
        default: param.default,
      };
    case "enum":
      return {
        key: param.key,
        label: param.label,
        type: param.type,
        options: param.options.map((option) => ({ value: option.value, label: option.label })),
        default: param.default,
      };
  }

  return param satisfies never;
}

function describePreset(preset: ShaderPresetDef): Schema.JsonObject {
  return {
    name: preset.name,
    colors: preset.colors ? [...preset.colors] : null,
    params: preset.params ? { ...preset.params } : {},
    speed: preset.speed ?? null,
    scale: preset.scale ?? null,
    rotation: preset.rotation ?? null,
    offsetX: preset.offsetX ?? null,
    offsetY: preset.offsetY ?? null,
    fit: preset.fit ?? null,
  };
}

/** Return JSON-serializable metadata for the shader library derived directly from the registry. */
export function describeShaders(args: ListShadersArgs): Schema.JsonObject {
  const groups = shaderGroups.map((id) => ({ id, label: shaderGroupLabels[id] }));

  const shaders: Schema.JsonObject[] = [];

  for (const entry of shaderRegistry) {
    if (args.group !== undefined && entry.group !== args.group) continue;

    if (args.kind !== undefined && entry.kind !== args.kind) continue;

    shaders.push({
      kind: entry.kind,
      group: entry.group,
      groupLabel: shaderGroupLabels[entry.group],
      label: entry.label,
      componentName: entry.componentName,
      animated: entry.animated,
      defaultSpeed: entry.defaultSpeed,
      image: entry.image,
      colors: entry.colors
        ? {
            min: entry.colors.min,
            max: entry.colors.max,
            default: [...entry.colors.default],
          }
        : null,
      params: entry.params.map(describeParam),
      presets: entry.presets.map(describePreset),
    });
  }

  return { groups, shaders };
}

function seedFromLayer(layer: Layer) {
  const { fill } = layer;

  if (Predicate.isString(fill)) return { colors: [fill] };

  if (fill.kind === "image") return { image: fill.src };

  if (fill.kind === "linear" || fill.kind === "radial" || fill.kind === "conic")
    return { colors: fill.stops.map((stop) => stop.color) };

  if (isShaderFill(fill)) {
    const colors = shaderPrimaryColors(fill);
    const image = shaderImageSrc(fill.image);

    return image !== undefined ? { colors, image } : { colors };
  }

  return undefined;
}

function buildShaderPatch(args: SetShaderFillArgs): ShaderFillPatch {
  let patch: ShaderFillPatch = {};

  if (args.params !== undefined) patch = { ...patch, params: args.params };

  if (args.colors !== undefined) patch = { ...patch, colors: args.colors };

  if (args.image !== undefined) patch = { ...patch, image: args.image };

  if (args.speed !== undefined) patch = { ...patch, speed: args.speed };

  if (args.paused !== undefined) patch = { ...patch, paused: args.paused };

  if (args.frame !== undefined) patch = { ...patch, frame: args.frame };

  if (args.scale !== undefined) patch = { ...patch, scale: args.scale };

  if (args.rotation !== undefined) patch = { ...patch, rotation: args.rotation };

  if (args.offsetX !== undefined) patch = { ...patch, offsetX: args.offsetX };

  if (args.offsetY !== undefined) patch = { ...patch, offsetY: args.offsetY };

  if (args.fit !== undefined) patch = { ...patch, fit: args.fit };

  return patch;
}

const configureShader = Effect.fn("mcp.configureShader")(function* (
  base: ReturnType<typeof defaultShaderFill>,
  args: SetShaderFillArgs,
) {
  let current = base;

  if (args.preset !== undefined) {
    const def = shaderDefinition(current.kind);

    if (!def.presets.some((preset) => preset.name === args.preset))
      return yield* reject("Unknown shader preset: " + args.preset);

    current = applyShaderPreset(current, args.preset);
  }

  const next = patchShaderFill(current, buildShaderPatch(args));

  if (next === undefined) return yield* reject("Invalid shader parameters, colors, or image");

  return next;
});

/** Plan a single-step MCP command creating a shader layer or editing a layer's shader fill. */
export const planShaderFill = Effect.fn("mcp.planShaderFill")(function* (
  args: SetShaderFillArgs,
  sheet: Sheet,
  fresh: () => LayerId,
) {
  const lookup = editable(sheet);

  if (args.nodeId !== undefined) {
    const layer = yield* lookup(args.nodeId);
    const svgGroups = svgGroupIds(sheet.layers);

    if (layer.kind === "Frame" && layer.group === true && !svgGroups.has(layer.id))
      return yield* reject("Groups cannot have shader fills");

    let base;

    if (args.kind !== undefined) {
      base =
        isShaderFill(layer.fill) && layer.fill.kind === args.kind
          ? layer.fill
          : defaultShaderFill(args.kind, seedFromLayer(layer));
    } else if (isShaderFill(layer.fill)) {
      base = layer.fill;
    } else {
      return yield* reject("Shader kind is required when layer does not have a shader fill");
    }

    const fill = yield* configureShader(base, args);

    let patch: Patch = { fill, fillEnabled: true };

    if (args.name !== undefined) patch = { ...patch, name: args.name };

    if (args.x !== undefined) patch = { ...patch, x: args.x };

    if (args.y !== undefined) patch = { ...patch, y: args.y };

    if (args.width !== undefined) patch = { ...patch, width: args.width };

    if (args.height !== undefined) patch = { ...patch, height: args.height };

    const edits = new Map<LayerId, Patch>([[args.nodeId, patch]]);

    return {
      commands: [{ kind: "change", edits }],
      changed: [args.nodeId],
      removed: [],
    } satisfies ShaderEditBatch;
  }

  if (args.kind === undefined)
    return yield* reject("Shader kind is required when creating a shader layer");

  let parent: LayerId | null = null;
  let defaultX = nextArtboardX(sheet.layers);

  if (args.targetNodeId !== undefined) {
    const target = yield* lookup(args.targetNodeId);

    if (target.kind !== "Frame" || target.group === true)
      return yield* reject("Target parent must be a frame");

    parent = target.id;
    defaultX = 0;
  }

  const fill = yield* configureShader(defaultShaderFill(args.kind), args);
  const def = shaderDefinition(args.kind);

  const base = newLayer(
    fresh(),
    "Rectangle",
    {
      x: args.x ?? defaultX,
      y: args.y ?? 0,
      width: args.width ?? 320,
      height: args.height ?? 240,
    },
    parent,
  );

  const layer: Layer = {
    ...base,
    name: args.name ?? def.label,
    fill,
    fillEnabled: true,
  };

  return {
    commands: [{ kind: "add", layers: [layer] }],
    changed: [layer.id],
    removed: [],
  } satisfies ShaderEditBatch;
});
