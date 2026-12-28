import { Array as Arr, Effect, Equal, Predicate, Schema } from "effect";
import {
  applyMatrix,
  applyShaderPreset,
  arrangePages,
  borderInsets,
  changeColorToken,
  changeComponent,
  changeNumberVariable,
  changePage,
  changeThemeToken,
  changeTypographyToken,
  ColorTokenId,
  commit,
  copyLayers,
  decomposeOrthogonal,
  defaultShaderFill,
  descendants,
  DividerId,
  extractFillImage,
  findLostEdit,
  fontStack,
  freezeFill,
  genericFontFamilies,
  getGuide,
  googleFamilyName,
  googleFamilyOf,
  identityMatrix,
  indexBranches,
  instanceStructure,
  invertOrthogonal,
  isGoogleFamily,
  isShaderFill,
  layerColorBindings,
  LayerId,
  layerMatrix,
  layerModes,
  lostEditReason,
  parentsFirst,
  movableLayer,
  mulMatrix,
  needsColorEngine,
  newLayer,
  updatedIds,
  nextPageName,
  numberProperties,
  NumberVariableId,
  PageId,
  pageList,
  parseCssColor,
  parseTokenColor,
  patchLayer,
  patchShaderFill,
  readBreakText,
  savedStyles,
  settleEdit,
  shaderDefinition,
  shaderGroupLabels,
  shaderGroups,
  shaderImageSrc,
  shaderPrimaryColors,
  shaderRegistry,
  stylePatch,
  svgGroupIds,
  ThemeTokenId,
  themeTokenValue,
  tokenBindingProperties,
  tokenValue,
  typographyOf,
  TypographyTokenId,
  updatePages,
  variantValue,
  webFontFor,
  webFonts,
  type Box,
  type ColorToken,
  type Command,
  type ComponentCommand,
  type ComponentId,
  type DesignFile,
  type EditCall,
  type Layer,
  type ModeValue,
  type NoImageFill,
  type NumberVariable,
  type Patch,
  type Point,
  type ReadCall,
  type ReparentPlacement,
  type Reply,
  type ShaderFillPatch,
  type ShaderParamDef,
  type ShaderPresetDef,
  type Sheet,
  type SlotOverrides,
  type StyleHost,
  type ThemeModeId,
  type ThemeToken,
  type ThemeTokenCommand,
  type TokenCommand,
  type TypographyToken,
} from "@draftroom/core";

/** Typed failure returned when a tool requires a live browser renderer, layout engine, or DOM parser. */
export class BrowserRequired extends Schema.TaggedError<
  BrowserRequired,
  { readonly brand: unique symbol }
>()("BrowserRequired", {
  tool: Schema.String,
  requires: Schema.String,
  message: Schema.String,
}) {}

/** Typed failure returned when a requested node ID does not exist in the document. */
export class RemoteNodeNotFound extends Schema.TaggedError<
  RemoteNodeNotFound,
  { readonly brand: unique symbol }
>()("RemoteNodeNotFound", {
  nodeId: Schema.String,
}) {}

/** Typed failure returned when a search or page scope cannot be found. */
export class RemoteSearchScopeNotFound extends Schema.TaggedError<
  RemoteSearchScopeNotFound,
  { readonly brand: unique symbol }
>()("RemoteSearchScopeNotFound", {}) {}

/** Typed failure returned when an edit violates document or layer invariants. */
export class RemoteInvalidEdit extends Schema.TaggedError<
  RemoteInvalidEdit,
  { readonly brand: unique symbol }
>()("RemoteInvalidEdit", {
  /** The editor reports page and component failures under their own codes. */
  code: Schema.Literals(["InvalidEdit", "InvalidPageEdit", "InvalidComponent"]),
  reason: Schema.String,
}) {}

/** Typed failure returned when a style update contains an unsupported or invalid CSS property. */
export class RemoteInvalidStyle extends Schema.TaggedError<
  RemoteInvalidStyle,
  { readonly brand: unique symbol }
>()("RemoteInvalidStyle", {
  property: Schema.String,
}) {}

type DesignReadCall = Exclude<
  ReadCall,
  { readonly name: "list_comment_threads" | "get_comment_thread" | "list_comment_thread_authors" }
>;

type DesignEditCall = Exclude<EditCall, { readonly name: "set_comment_thread_status" }>;

/** Pure result of executing a read-only MCP tool on the server. */
export type ServerReadResult = {
  readonly data: Schema.JsonObject;
  readonly attachment?: Reply["attachment"];
};

/** Pure result of planning a mutating MCP tool on the server (committed by the HTTP handler). */
export type ServerEditPlan =
  | {
      readonly kind: "noop";
      readonly data: Schema.JsonObject;
      readonly affectedBoards?: readonly LayerId[] | null;
    }
  | {
      readonly kind: "commit";
      readonly design: DesignFile;
      readonly data: Schema.JsonObject;
      readonly activePageId: PageId;
      readonly touchedBoards: readonly LayerId[];
    };

type Page = DesignFile["pages"][number];

type PureScene = {
  readonly children: ReadonlyMap<LayerId | null, readonly Layer[]>;
  readonly byId: ReadonlyMap<LayerId, Layer>;
};

const genericFontSet = new Set<string>(genericFontFamilies);

function reject(
  reason: string,
  code: RemoteInvalidEdit["code"] = "InvalidEdit",
): RemoteInvalidEdit {
  return new RemoteInvalidEdit({ code, reason });
}

function freshLayerId(): LayerId {
  return LayerId.make(crypto.randomUUID());
}

function pageSheet(file: DesignFile, page: Page): Sheet {
  return { version: 1, name: file.name, layers: page.layers };
}

function replaceLayers(file: DesignFile, id: PageId, layers: readonly Layer[]): DesignFile {
  return {
    ...file,
    pages: Arr.map(file.pages, (page) => (page.id === id ? { ...page, layers } : page)),
  };
}

function describePages(file: DesignFile) {
  const ids = new Set(file.pages.flatMap((page) => page.layers.map((layer) => layer.id)));
  const colors = new Map((file.colorTokens ?? []).map((token) => [token.id, token]));
  const docMode = file.themeMode ?? null;

  return pageList(file).map((entry) => {
    if (entry.type === "divider") return entry;
    const { id, name, layers, icon, fill } = entry;
    let rootNodeId = LayerId.make("page:" + id);

    while (ids.has(rootNodeId)) rootNodeId = LayerId.make(":" + rootNodeId);
    const fillToken = fill?.colorToken === undefined ? undefined : colors.get(fill.colorToken);

    if (fillToken === undefined) {
      return {
        id,
        name,
        type: entry.type,
        icon: icon ?? null,
        fill: fill ?? null,
        isActive: id === file.activePageId,
        layerCount: layers.length,
        rootNodeId,
      };
    }

    return {
      id,
      name,
      type: entry.type,
      icon: icon ?? null,
      fill: fill ?? null,
      fillBinding: {
        kind: "color" as const,
        id: fillToken.id,
        name: fillToken.name,
        alias: fillToken.alias ?? null,
        value: tokenValue(fillToken, docMode),
      },
      isActive: id === file.activePageId,
      layerCount: layers.length,
      rootNodeId,
    };
  });
}

function indexFile(file: DesignFile) {
  const pages = describePages(file);
  const owners = new Map<LayerId, Page>();
  const layers = new Map<LayerId, Layer>();
  const roots = new Map<LayerId, Page>();
  const sources = new Map(file.pages.map((page) => [page.id, page]));
  const summaries = new Map<PageId, Extract<(typeof pages)[number], { type: "page" }>>();

  for (const page of pages) {
    if (page.type !== "page") continue;
    summaries.set(page.id, page);
    const source = sources.get(page.id);

    if (source !== undefined) roots.set(page.rootNodeId, source);
  }

  for (const page of file.pages) {
    for (const layer of page.layers) {
      owners.set(layer.id, page);
      layers.set(layer.id, layer);
    }
  }

  return { pages, summaries, owners, layers, roots, sources };
}

function indexPureScene(sheet: Sheet): PureScene {
  const children = new Map<LayerId | null, Layer[]>();
  const byId = new Map<LayerId, Layer>();

  for (const layer of sheet.layers) {
    byId.set(layer.id, layer);
    const siblings = children.get(layer.parent);

    if (siblings === undefined) children.set(layer.parent, [layer]);
    else siblings.push(layer);
  }

  return { children, byId };
}

function ancestry(scene: PureScene, parent: LayerId | null): Layer[] {
  const ancestors: Layer[] = [];
  let node = parent === null ? undefined : scene.byId.get(parent);

  while (node !== undefined) {
    ancestors.push(node);
    node = node.parent === null ? undefined : scene.byId.get(node.parent);
  }

  return ancestors;
}

function contentOffset(layer: Layer): Point {
  const inset = borderInsets(layer.border);

  return { x: -inset.left, y: -inset.top };
}

function worldMatrix(scene: PureScene, parent: LayerId | null) {
  let matrix = identityMatrix;

  for (const frame of ancestry(scene, parent).toReversed()) {
    matrix = mulMatrix(matrix, layerMatrix(frame));
  }

  return matrix;
}

function localPoint(layer: Layer): (point: Point) => Point {
  const flipX = layer.flipX === true;
  const flipY = layer.flipY === true;

  if (layer.rotation === 0 && !flipX && !flipY) {
    return (point) => ({ x: point.x - layer.x, y: point.y - layer.y });
  }

  const inverse = invertOrthogonal(layerMatrix(layer));
  const halfWidth = layer.width / 2;
  const halfHeight = layer.height / 2;
  const centerX = layer.x + halfWidth;
  const centerY = layer.y + halfHeight;

  return (point) => {
    const local = applyMatrix(inverse, { x: point.x - centerX, y: point.y - centerY });

    return { x: local.x + halfWidth, y: local.y + halfHeight };
  };
}

function insideParent(scene: PureScene, parent: LayerId | null, world: Point): Point {
  let point = world;

  for (const group of ancestry(scene, parent).toReversed()) {
    const local = localPoint(group)(point);
    const offset = contentOffset(group);
    point = { x: local.x + offset.x, y: local.y + offset.y };
  }

  return point;
}

function worldPose(scene: PureScene, parent: LayerId | null, point: Point) {
  let { x, y } = point;

  for (const frame of ancestry(scene, parent)) {
    const offset = contentOffset(frame);

    const local = applyMatrix(layerMatrix(frame), {
      x: x - frame.width / 2 - offset.x,
      y: y - frame.height / 2 - offset.y,
    });

    x = frame.x + frame.width / 2 + local.x;
    y = frame.y + frame.height / 2 + local.y;
  }

  const decomposed = decomposeOrthogonal(worldMatrix(scene, parent));

  return {
    x,
    y,
    rotation: decomposed.rotation,
    ...(decomposed.flipX && { flipX: true }),
    ...(decomposed.flipY && { flipY: true }),
  };
}

function relativePose(scene: PureScene, item: Layer, parent: LayerId | null, delta: Point) {
  const { x, y } = worldPose(scene, item.parent, {
    x: item.x + item.width / 2,
    y: item.y + item.height / 2,
  });

  const local = insideParent(scene, parent, { x: x + delta.x, y: y + delta.y });

  if (parent === item.parent) {
    return {
      x: local.x - item.width / 2,
      y: local.y - item.height / 2,
      rotation: item.rotation,
      ...(item.flipX !== undefined && { flipX: item.flipX }),
      ...(item.flipY !== undefined && { flipY: item.flipY }),
    };
  }

  const worldLinear = mulMatrix(worldMatrix(scene, item.parent), layerMatrix(item));
  const localLinear = mulMatrix(invertOrthogonal(worldMatrix(scene, parent)), worldLinear);
  const decomposed = decomposeOrthogonal(localLinear);

  return {
    x: local.x - item.width / 2,
    y: local.y - item.height / 2,
    rotation: decomposed.rotation,
    flipX: decomposed.flipX,
    flipY: decomposed.flipY,
  };
}

function enclosingBox(items: readonly (Box & { readonly rotation: number })[]): Box {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  for (const item of items) {
    const angle = (item.rotation * Math.PI) / 180;
    const sin = Math.abs(Math.sin(angle));
    const cos = Math.abs(Math.cos(angle));
    const halfWidth = (item.width * cos + item.height * sin) / 2;
    const halfHeight = (item.height * cos + item.width * sin) / 2;
    const x = item.x + item.width / 2;
    const y = item.y + item.height / 2;

    left = Math.min(left, x - halfWidth);
    right = Math.max(right, x + halfWidth);
    top = Math.min(top, y - halfHeight);
    bottom = Math.max(bottom, y + halfHeight);
  }

  return { x: left, y: top, width: right - left, height: bottom - top };
}

function nextArtboardX(layers: Iterable<Layer>): number {
  const roots = Array.from(layers).filter((layer) => layer.parent === null);

  if (roots.length === 0) return 0;
  const box = enclosingBox(roots);

  return Math.max(0, Math.ceil(box.x + box.width + 40));
}

function editable(sheet: Sheet) {
  const scene = indexPureScene(sheet);

  return (id: LayerId): Effect.Effect<Layer, RemoteInvalidEdit> => {
    const node = scene.byId.get(id);

    if (node === undefined) return Effect.fail(reject("Missing layer"));

    if (ancestry(scene, id).some((item) => item.hidden || item.locked)) {
      return Effect.fail(reject("Protected layer"));
    }

    return Effect.succeed(node);
  };
}

function tokenLists(design: DesignFile) {
  return {
    colorTokens: design.colorTokens ?? [],
    themeTokens: design.themeTokens ?? [],
    numberVariables: design.numberVariables ?? [],
    typographyTokens: design.typographyTokens ?? [],
  };
}

function describeTokenBinding<const Kind extends string, Id extends string, Value>(
  kind: Kind,
  token: ModeValue<Value> & { readonly id: Id; readonly name: string; readonly alias?: Id },
  mode: ThemeModeId | null,
) {
  return {
    kind,
    id: token.id,
    name: token.name,
    alias: token.alias ?? null,
    value: tokenValue(token, mode),
  };
}

function bindingReader(file: DesignFile) {
  const colors = new Map(file.colorTokens?.map((token) => [token.id, token]));
  const typography = new Map(file.typographyTokens?.map((token) => [token.id, token]));
  const numbers = new Map(file.numberVariables?.map((token) => [token.id, token]));
  const typed = new Map(file.themeTokens?.map((token) => [token.id, token]));

  const modes = layerModes(
    file.pages.flatMap((page) => page.layers),
    file.themeMode,
  );

  return (layer: Layer) => {
    const effectiveModeId = modes.get(layer.id) ?? null;

    type BindingEntry = {
      readonly kind: "color" | "typography" | "number" | ThemeToken["kind"];
      readonly id: string;
      readonly name: string;
      readonly alias: string | null;
      readonly value:
        | ColorToken["value"]
        | TypographyToken["value"]
        | NumberVariable["value"]
        | ThemeToken["value"];
    };

    const bindings: Record<string, BindingEntry> = {};

    for (const [property, tokenId] of layerColorBindings(layer)) {
      const token = colors.get(tokenId);

      if (token !== undefined)
        bindings[property] = describeTokenBinding("color", token, effectiveModeId);
    }

    const type =
      layer.typographyToken === undefined ? undefined : typography.get(layer.typographyToken);

    if (type !== undefined)
      bindings.typography = describeTokenBinding("typography", type, effectiveModeId);

    if (layer.numberBindings !== undefined) {
      for (const property of numberProperties) {
        const id = layer.numberBindings[property];

        if (id === undefined) continue;
        const token = numbers.get(id);

        if (token !== undefined) {
          bindings[property] = describeTokenBinding("number", token, effectiveModeId);
        }
      }
    }

    if (layer.tokenBindings !== undefined) {
      for (const property of tokenBindingProperties) {
        const id = layer.tokenBindings[property];

        if (id === undefined) continue;
        const token = typed.get(id);

        if (token !== undefined) {
          bindings[property] = {
            kind: token.kind,
            id: token.id,
            name: token.name,
            alias: token.alias ?? null,
            value: themeTokenValue(token, effectiveModeId),
          };
        }
      }
    }

    return { effectiveModeId, bindings };
  };
}

function summarizeLayer(scene: PureScene, pageId: PageId, node: Layer) {
  const layer = scene.byId.get(node.id) ?? node;
  const { id, name, parent, kind, width, height, x, y, rotation } = layer;
  const pose = relativePose(scene, layer, null, { x: 0, y: 0 });

  return {
    id,
    pageId,
    worldX: pose.x,
    worldY: pose.y,
    width,
    height,
    x,
    y,
    name,
    parent,
    kind,
    geometry: { x, y, width, height, rotation },
    world: { ...pose, width, height },
    rendered: false,
    measured: false,
    childCount: scene.children.get(id)?.length ?? 0,
  };
}

function formatDimension(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function formatTextPreview(text: string): string {
  const preview: string[] = [];

  for (const point of text) {
    if (preview.length === 60) return JSON.stringify(preview.join("")) + "...";
    preview.push(point);
  }

  return JSON.stringify(text);
}

type TreeNode = Layer | { readonly kind: "Page"; readonly id: LayerId; readonly name: string };

function formatTreeLine(scene: PureScene, node: TreeNode, level: number): string {
  const indent = "  ".repeat(level);
  const label = indent + node.kind + " " + JSON.stringify(node.name) + " (" + node.id + ")";

  if (node.kind === "Page") return label;
  const layer = scene.byId.get(node.id) ?? node;
  const dims = formatDimension(layer.width) + "x" + formatDimension(layer.height);
  const preview = node.kind === "Text" ? " " + formatTextPreview(node.text) : "";

  return label + " " + dims + preview;
}

function wildcardMatches(pattern: string, value: string): boolean {
  const target = value.toLowerCase();
  const parts = pattern.toLowerCase().split("*");
  const start = parts[0] ?? "";

  if (parts.length === 1) return start === target;
  const end = parts.at(-1) ?? "";

  if (!target.startsWith(start) || !target.endsWith(end)) return false;
  let offset = start.length;

  for (const part of parts.slice(1, -1)) {
    const index = target.indexOf(part, offset);

    if (index < 0) return false;
    offset = index + part.length;
  }

  return offset + end.length <= target.length;
}

// Stands in for pixels that only a browser can rasterize.
const unrenderedShader = 'url("data:image/png;base64,';

const savedStyleHost: StyleHost = {
  shader: () => ({
    backgroundImage: unrenderedShader,
    backgroundSize: "100% 100%",
    backgroundRepeat: "no-repeat",
    backgroundPosition: "center",
    backgroundOrigin: "border-box",
  }),
  fontFamily: (family) =>
    isGoogleFamily(family) ? '"' + googleFamilyName(family) + '"' : fontStack(family),
};

/**
 * The part of a saved value that is certain without a browser. Undefined means all of it is.
 * An installed copy of a Google family and the catalog's fallback both change its stack.
 */
function certainPrefix(node: Layer, name: string, value: string): string | undefined {
  if (name === "font-family" && isGoogleFamily(typographyOf(node).family)) return '"';

  const shader = name === "background-image" ? value.indexOf(unrenderedShader) : -1;

  return shader < 0 ? undefined : value.slice(0, shader + unrenderedShader.length);
}

/** Whether a pattern can match some completion of a partly known value. */
function mayMatch(pattern: string, prefix: string): boolean {
  const known = prefix.toLowerCase();
  const start = pattern.toLowerCase().split("*")[0] ?? "";

  return start.startsWith(known) || (pattern.includes("*") && known.startsWith(start));
}

function describeShaderParam(param: ShaderParamDef): Schema.JsonObject {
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

function describeShaderPreset(preset: ShaderPresetDef): Schema.JsonObject {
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

function describeShaders(
  args: Extract<ReadCall, { name: "list_shaders" }>["arguments"],
): Schema.JsonObject {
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
      params: entry.params.map(describeShaderParam),
      presets: entry.presets.map(describeShaderPreset),
    });
  }

  return { groups, shaders };
}

function bundledFontFaces(canonical: keyof typeof webFonts): readonly Schema.JsonObject[] {
  const info = webFonts[canonical];

  if (!info.variable && "weights" in info) {
    return info.weights.map((weight) => ({ style: "normal", weight: String(weight) }));
  }

  const weight = String(info.min) + " " + String(info.max);

  return [
    { style: "normal", weight },
    { style: "italic", weight },
  ];
}

const describeFontFamily = Effect.fnUntraced(function* (family: string) {
  const raw = family
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .trim();

  const requested = raw.startsWith("google:") ? raw.slice(7).trim() : raw;
  const key = requested.toLowerCase();
  const canonical = webFontFor(requested);

  if (canonical !== undefined) {
    return {
      family: canonical,
      source: "web",
      faces: bundledFontFaces(canonical),
      localFontsChecked: false,
    };
  }

  if (genericFontSet.has(key)) {
    return { family: key, source: "generic", faces: [], localFontsChecked: false };
  }

  if (googleFamilyOf(requested) !== undefined) {
    return yield* new BrowserRequired({
      tool: "get_font_family_info",
      requires: "Google Fonts catalog",
      message:
        "Only an open editor carries the Google Fonts catalog. The server knows the bundled and generic families. Setting fontFamily to a Google family name still works here.",
    });
  }

  return { family: requested, source: "missing", faces: [], localFontsChecked: false };
});

function describeFontFamilyBatch(familyNames: readonly string[]): Schema.JsonObject {
  const fontsPerFamily: Record<string, Schema.JsonObject> = {};
  const errors: Record<string, Schema.JsonObject> = {};

  for (const name of familyNames) {
    const trimmed = name.trim();
    const raw = trimmed.replace(/^(["'])(.*)\1$/, "$2").trim();
    const requested = raw.startsWith("google:") ? raw.slice(7).trim() : raw;
    const key = requested.toLowerCase();
    const canonical = webFontFor(requested);

    if (canonical !== undefined) {
      fontsPerFamily[trimmed] = {
        family: canonical,
        source: "web",
        faces: bundledFontFaces(canonical),
        localFontsChecked: false,
      };
      continue;
    }

    if (genericFontSet.has(key)) {
      fontsPerFamily[trimmed] = {
        family: key,
        source: "generic",
        faces: [],
        localFontsChecked: false,
      };
      continue;
    }

    if (googleFamilyOf(requested) !== undefined) {
      errors[trimmed] = {
        code: "BrowserRequired",
        message:
          "Only an open editor carries the Google Fonts catalog. The server knows the bundled and generic families. Setting fontFamily to a Google family name still works here.",
      };
      continue;
    }

    errors[trimmed] = {
      code: "FontNotFound",
      message:
        'Font family "' +
        trimmed +
        '" was not found in bundled or generic fonts. Local and Google Fonts catalogs require an open editor.',
    };
  }

  return { fontsPerFamily, errors, localFontsChecked: false };
}

/**
 * Execute any read-only MCP tool against a normalized `DesignFile` with no browser open.
 * Browser-only tools fail explicitly with `BrowserRequired` instead of guessing rendered geometry.
 */
export const executeServerReadTool = Effect.fn("mcp.server.read")(function* (
  call: DesignReadCall,
  design: DesignFile,
): Effect.fn.Return<
  ServerReadResult,
  BrowserRequired | RemoteNodeNotFound | RemoteSearchScopeNotFound | NoImageFill
> {
  switch (call.name) {
    case "get_selection":
      return yield* new BrowserRequired({
        tool: call.name,
        requires: "open editor session",
        message:
          "get_selection requires an open Draftroom editor; selection and camera viewport are per-tab state and are not stored on the server.",
      });
    case "get_computed_styles":
      return yield* new BrowserRequired({
        tool: call.name,
        requires: "browser CSS layout engine",
        message:
          "get_computed_styles requires a browser layout engine to resolve computed CSS values. Use get_node_info to inspect stored properties without an editor.",
      });
    case "get_screenshot":
      return yield* new BrowserRequired({
        tool: call.name,
        requires: "browser renderer",
        message:
          "get_screenshot requires a browser renderer to rasterize layers into PNG pixels. Open the document in Draftroom or use a local MCP session for screenshots.",
      });
    case "export":
      return yield* new BrowserRequired({
        tool: call.name,
        requires: "browser renderer",
        message:
          "export requires a browser renderer to encode images, SVG, PDF, or MP4 video. Open the document in Draftroom or use a local MCP session to export assets.",
      });
    case "export_combined_pdf":
      return yield* new BrowserRequired({
        tool: call.name,
        requires: "browser renderer",
        message:
          "export_combined_pdf requires a browser renderer to print artboards to PDF. Open the document in Draftroom or use a local MCP session for PDF export.",
      });
    case "get_jsx":
      return yield* new BrowserRequired({
        tool: call.name,
        requires: "browser DOM exporter and layout measurement",
        message:
          "get_jsx requires a browser DOM environment and layout measurement to emit accurate React markup.",
      });
    case "export_jsx":
      return yield* new BrowserRequired({
        tool: call.name,
        requires: "browser DOM exporter and layout measurement",
        message:
          "export_jsx requires a browser DOM environment and layout measurement to emit accurate React markup.",
      });
    case "get_jsx_component":
      return yield* new BrowserRequired({
        tool: call.name,
        requires: "browser DOM exporter and layout measurement",
        message:
          "get_jsx_component requires a browser DOM environment and layout measurement to emit accurate TSX component modules.",
      });
    case "export_jsx_component":
      return yield* new BrowserRequired({
        tool: call.name,
        requires: "browser DOM exporter and layout measurement",
        message:
          "export_jsx_component requires a browser DOM environment and layout measurement to emit accurate TSX component modules.",
      });
    case "get_guide":
      return { data: getGuide(call.arguments.topic) };
    case "get_fill_image":
      return yield* extractFillImage(design, call.arguments.nodeId, call.arguments.fillIndex).pipe(
        Effect.catchTag("FillImageLayerNotFound", ({ nodeId }) =>
          Effect.fail(new RemoteNodeNotFound({ nodeId })),
        ),
      );
    case "get_font_family_info":
      if (call.arguments.familyNames !== undefined) {
        return { data: describeFontFamilyBatch(call.arguments.familyNames) };
      }

      return { data: yield* describeFontFamily(call.arguments.family ?? "") };
    case "list_shaders":
      return { data: describeShaders(call.arguments) };
    case "get_tokens": {
      const document = {
        name: design.name,
        version: design.version,
        themeMode: design.themeMode ?? null,
        themeModes: design.themeModes ?? [],
      };

      return { data: { document, ...tokenLists(design) } };
    }

    case "get_basic_info": {
      const { pages, sources, summaries } = indexFile(design);
      const pageId = call.arguments.pageId ?? design.activePageId;
      const page = summaries.get(pageId);
      const source = sources.get(pageId);

      if (page === undefined || source === undefined) {
        return yield* new RemoteSearchScopeNotFound();
      }

      const scene = indexPureScene(pageSheet(design, source));
      const roots = scene.children.get(null) ?? [];
      const artboards = roots.filter((layer) => layer.kind === "Frame" && layer.group !== true);

      const fontFamilies = Array.from(
        new Set(
          source.layers.flatMap((node) =>
            node.kind === "Text" ? [typographyOf(node).family] : [],
          ),
        ),
      );

      return {
        data: {
          document: {
            name: design.name,
            version: design.version,
            themeMode: design.themeMode ?? null,
            themeModes: design.themeModes ?? [],
          },
          page,
          pages,
          fontFamilies,
          artboards: artboards.map((layer) => summarizeLayer(scene, pageId, layer)),
          roots: roots.map((layer) => summarizeLayer(scene, pageId, layer)),
        },
      };
    }

    case "find_nodes": {
      const query = call.arguments;
      const { pageId, nodeId } = query;

      const pageRoot =
        nodeId === undefined
          ? undefined
          : describePages(design).find(
              (page) => page.type === "page" && page.rootNodeId === nodeId,
            );

      const targetPages = design.pages.filter((page) => {
        if (pageRoot !== undefined) return page.id === pageRoot.id;

        if (nodeId !== undefined) return page.layers.some((node) => node.id === nodeId);

        return pageId === undefined || pageId === page.id;
      });

      if (targetPages.length === 0) return yield* new RemoteSearchScopeNotFound();

      const mains = new Map<ComponentId, Layer>();

      for (const page of design.pages) {
        for (const layer of page.layers) {
          if (layer.componentId !== undefined) mains.set(layer.componentId, layer);
        }
      }

      const readBindings =
        query.tokenId !== undefined || query.tokenName !== undefined
          ? bindingReader(design)
          : undefined;

      const engineColor = query.filters?.find(
        ({ styleValue }) =>
          styleValue !== undefined && !styleValue.includes("*") && needsColorEngine(styleValue),
      );

      if (engineColor !== undefined) {
        return yield* new BrowserRequired({
          tool: "find_nodes",
          requires: "browser CSS color parser",
          message:
            "Matching this color requires a browser CSS parser. Search for its hexadecimal value instead.",
        });
      }

      const preparedFilters = query.filters?.map((filter) => {
        const key = (filter.styleName ?? "*").replace(
          /[A-Z]/g,
          (letter) => "-" + letter.toLowerCase(),
        );

        const value = filter.styleValue ?? "*";
        const paint = value.includes("*") ? undefined : parseCssColor(value);

        return {
          key,
          value,
          color: paint?.opacity === 1 ? paint.color : undefined,
        };
      });

      const includePage = nodeId === undefined && pageId === undefined;
      const rootScope = pageRoot === undefined ? nodeId : undefined;
      const results: Schema.JsonObject[] = [];

      for (const page of targetPages) {
        const byId = new Map(page.layers.map((item) => [item.id, item]));
        const children = Map.groupBy(page.layers, (item) => item.parent);
        const svgGroups = svgGroupIds(page.layers);
        const branch = new Set<LayerId>();

        for (const item of page.layers) {
          if (rootScope !== undefined) {
            if (item.id !== rootScope && (item.parent === null || !branch.has(item.parent))) {
              continue;
            }

            branch.add(item.id);
          }

          if (query.name !== undefined && !wildcardMatches(query.name, item.name)) continue;

          if (
            query.textValue !== undefined &&
            (item.kind !== "Text" || !wildcardMatches(query.textValue, item.text))
          ) {
            continue;
          }

          const componentRole =
            item.componentId !== undefined
              ? "component"
              : item.variantOf !== undefined
                ? "variant"
                : item.instanceOf !== undefined
                  ? "instance"
                  : undefined;

          const componentId = item.componentId ?? item.variantOf ?? item.instanceOf;
          const main = componentId === undefined ? undefined : mains.get(componentId);

          if (query.componentId !== undefined && componentId !== query.componentId) continue;

          if (query.role !== undefined && componentRole !== query.role) continue;

          if (
            query.componentName !== undefined &&
            (main === undefined || !wildcardMatches(query.componentName, main.name))
          ) {
            continue;
          }

          const tokenMatches: Schema.JsonObject[] = [];

          if (readBindings !== undefined) {
            const { bindings } = readBindings(item);
            let idMatched = query.tokenId === undefined;
            let nameMatched = query.tokenName === undefined;

            for (const [property, binding] of Object.entries(bindings)) {
              const matchesId = query.tokenId !== undefined && binding.id === query.tokenId;

              const matchesName =
                query.tokenName !== undefined && wildcardMatches(query.tokenName, binding.name);

              if (matchesId) idMatched = true;

              if (matchesName) nameMatched = true;

              if (matchesId || matchesName) {
                tokenMatches.push({
                  tokenProperty: property,
                  tokenKind: binding.kind,
                  tokenId: binding.id,
                  tokenName: binding.name,
                });
              }
            }

            if (!idMatched || !nameMatched) continue;
          }

          const matchedStyles: Schema.JsonObject[] = [];

          if (preparedFilters !== undefined) {
            const candidates = savedStyles(
              item,
              item.parent === null ? undefined : byId.get(item.parent),
              children.get(item.id),
              savedStyleHost,
              svgGroups.has(item.id),
            );

            const found = new Map<string, string>();
            let allMatched = true;

            for (const { key, value, color } of preparedFilters) {
              let hit = false;

              for (const [name, raw] of candidates) {
                if (!wildcardMatches(key, name)) continue;
                const prefix = certainPrefix(item, name, raw);

                if (prefix !== undefined) {
                  if (!mayMatch(value, prefix)) continue;

                  return yield* new BrowserRequired({
                    tool: "find_nodes",
                    requires: "browser renderer",
                    message:
                      "This filter could match a rendered shader image or a Google font stack, which only an open editor resolves. Name another styleName, or a styleValue that excludes them.",
                  });
                }

                const fragment = name === "border" ? candidates.get("border-color") : raw;

                if (wildcardMatches(value, raw)) {
                  found.set(name, raw);
                  hit = true;
                } else if (color !== undefined && color === fragment?.toLowerCase()) {
                  found.set(name, color);
                  hit = true;
                }
              }

              if (!hit) {
                allMatched = false;
                break;
              }
            }

            if (!allMatched) continue;

            for (const [styleName, styleValue] of found) {
              matchedStyles.push({ styleName, styleValue });
            }
          }

          const location: string[] = [];
          let top = item;

          while (top.parent !== null) {
            const ancestor = byId.get(top.parent);

            if (ancestor === undefined) break;
            location.push(ancestor.name);
            top = ancestor;
          }

          if (includePage) location.push(page.name);

          const matched: Schema.JsonObject[] = [...matchedStyles];

          if (query.textValue !== undefined) matched.push({ textValue: item.text });

          for (const entry of tokenMatches) matched.push(entry);

          const base = {
            id: item.id,
            name: item.name,
            component: item.kind,
            pageId: page.id,
            parentId: item.parent,
            artboardId: top.kind === "Frame" && top.group !== true ? top.id : null,
            location: location.toReversed(),
            matched,
          };

          if (componentId !== undefined && componentRole !== undefined) {
            results.push({
              ...base,
              componentId,
              componentRole,
              componentName: main?.name ?? item.name,
            });
          } else {
            results.push(base);
          }
        }
      }

      return { data: { nodes: results, total: results.length } };
    }

    case "get_node_info":
    case "get_children":
    case "get_tree_summary": {
      const { owners, layers, roots, summaries } = indexFile(design);
      const summaryMode = call.name === "get_tree_summary";
      const fullMode = call.name === "get_node_info";
      const readBindings = fullMode ? bindingReader(design) : undefined;
      const depth = summaryMode ? (call.arguments.depth ?? Infinity) : fullMode ? Infinity : 1;
      const summaryLines: { nodeId: LayerId; summary: string }[] = [];
      let remaining = summaryMode ? 1000 : 500;
      let truncated = false;

      const take = (): boolean => {
        if (remaining === 0) {
          truncated = true;

          return false;
        }

        remaining -= 1;

        return true;
      };

      const scenes = new Map<PageId, PureScene>();

      const sceneFor = (page: Page): PureScene => {
        let existing = scenes.get(page.id);

        if (existing === undefined) {
          existing = indexPureScene(pageSheet(design, page));
          scenes.set(page.id, existing);
        }

        return existing;
      };

      const nodes: Schema.JsonObject[] = [];
      const notFound: LayerId[] = [];
      const usedPages = new Set<PageId>();

      for (const id of call.arguments.nodeIds) {
        const source = owners.get(id) ?? roots.get(id);

        if (source === undefined) {
          notFound.push(id);
          continue;
        }

        if (summaryMode && !take()) continue;
        usedPages.add(source.id);
        const scene = sceneFor(source);
        const rootChildren = scene.children.get(null) ?? [];
        const lines: string[] = [];

        const visit = (node: TreeNode, level: number): Schema.JsonObject => {
          if (summaryMode) lines.push(formatTreeLine(scene, node, level));
          const direct = node.kind === "Page" ? rootChildren : (scene.children.get(node.id) ?? []);

          let entry: Schema.JsonObject;

          if (node.kind === "Page") {
            entry = { ...node, pageId: source.id, childCount: direct.length };
          } else if (readBindings !== undefined) {
            const { x, y, width, height, rotation } = node;

            const baseEntry = {
              ...node,
              ...summarizeLayer(scene, source.id, node),
              ...readBindings(node),
              savedGeometry: { x, y, width, height, rotation },
            };

            entry = node.kind === "Text" ? { ...baseEntry, textContent: node.text } : baseEntry;
          } else {
            entry = summarizeLayer(scene, source.id, node);
          }

          if (level === depth) return entry;

          const children: Schema.JsonObject[] = [];
          const childIds: LayerId[] = [];

          for (const child of direct) {
            if (!take()) break;

            if (fullMode) childIds.push(child.id);
            children.push(visit(child, level + 1));
          }

          return fullMode
            ? Object.assign({}, entry, { children, childIds })
            : Object.assign({}, entry, { children });
        };

        const targetNode: TreeNode = layers.get(id) ?? {
          kind: "Page",
          id,
          name: source.name,
        };

        const visited = visit(targetNode, 0);

        if (summaryMode) summaryLines.push({ nodeId: id, summary: lines.join("\n") });
        nodes.push(visited);
      }

      if (nodes.length === 0) {
        return yield* new RemoteNodeNotFound({ nodeId: call.arguments.nodeIds[0] });
      }

      const [onlyPageId] = usedPages;

      const page =
        usedPages.size === 1 && onlyPageId !== undefined
          ? (summaries.get(onlyPageId) ?? null)
          : null;

      const identity = { name: design.name, version: design.version };

      const document = fullMode
        ? { ...identity, themeMode: design.themeMode ?? null, themeModes: design.themeModes ?? [] }
        : identity;

      const base = { document, page, nodes, notFound };

      if (summaryMode) return { data: { ...base, summaries: summaryLines, truncated } };

      if (fullMode) return { data: { ...base, truncated } };

      return { data: { ...base, parents: nodes, truncated } };
    }
  }

  return call satisfies never;
});

/* ---------- Style and text planning ---------- */

const serverColorVarRef = /--color-[a-z0-9-]+/i;

/** Apply the shared style rules, resolving color tokens and reporting browser-only CSS colors. */
function serverStylePatch(
  tool: string,
  layer: Layer,
  styles: Parameters<typeof stylePatch>[1],
  parent?: Layer,
  file?: DesignFile,
  mode: ThemeModeId | null = file?.themeMode ?? null,
  svgGroup = false,
) {
  const byId = new Map<string, ColorToken>(
    (file?.colorTokens ?? []).map((token) => [token.id, token]),
  );

  const parseColor = (value: string) => {
    if (file !== undefined) {
      const tokenColor = parseTokenColor(value, (id) => {
        const token = byId.get(id);

        return token === undefined ? undefined : { id: token.id, color: tokenValue(token, mode) };
      });

      if (tokenColor !== undefined) return tokenColor;

      if (serverColorVarRef.test(value)) return undefined;
    }

    return parseCssColor(value);
  };

  return stylePatch(layer, styles, parseColor, parent, svgGroup).pipe(
    Effect.mapError(({ property }) => {
      const value = styles[property];

      return (/^outline(?:-?color)?$/i.test(property) ||
        /^border(?:-?(?:top|right|bottom|left))?$/i.test(property) ||
        /^background-?image$/i.test(property)) &&
        Predicate.isString(value) &&
        needsColorEngine(value)
        ? new BrowserRequired({
            tool,
            requires: "browser CSS color parser",
            message:
              "Evaluating this color requires a browser CSS parser. Pass a hexadecimal, rgb(), display-p3 or named color instead.",
          })
        : new RemoteInvalidStyle({ property });
    }),
  );
}

const serverTextContent = Effect.fnUntraced(function* (html: string) {
  const content = readBreakText(html);

  switch (content.kind) {
    case "text":
      return content.text;
    case "markup":
      return yield* reject("Use escaped text and br elements");
    case "unknownEntity":
      return yield* new BrowserRequired({
        tool: "set_text_content",
        requires: "browser HTML parser",
        message:
          "Resolving the character reference &" +
          content.name +
          "; requires a browser HTML parser. Write the character itself, or escape a literal ampersand as &amp;.",
      });
  }

  return content satisfies never;
});

/* ---------- Pure token, shader, component, and move planners ---------- */

type TokenCall = Extract<EditCall, { name: "create_tokens" | "set_tokens" }>;

function buildTokenCommand<Id extends string, Value>(
  change:
    | { readonly name: string; readonly value: Value }
    | { readonly id: Id; readonly delete: true }
    | { readonly id: Id; readonly name: string }
    | {
        readonly id: Id;
        readonly name?: string;
        readonly value: Value;
        readonly modeId?: ThemeModeId;
      },
  items:
    | readonly {
        readonly id: Id;
        readonly name: string;
        readonly value: Value;
        readonly alias?: Id;
      }[]
    | undefined,
  fresh: () => Id,
): Effect.Effect<
  Extract<TokenCommand<Id, Value>, { kind: "define" | "edit" | "alias" | "delete" }>,
  RemoteInvalidEdit
> {
  if (!("id" in change)) {
    return Effect.succeed({ kind: "define", id: fresh(), name: change.name, value: change.value });
  }

  if ("delete" in change) return Effect.succeed({ kind: "delete", id: change.id });
  const current = items?.find((item) => item.id === change.id);

  if (current === undefined) return Effect.fail(reject("Token not found."));

  if (!("value" in change)) {
    return Effect.succeed({
      kind: "alias",
      id: change.id,
      name: change.name,
      target: current.alias ?? null,
    });
  }

  const edit = {
    kind: "edit",
    id: change.id,
    name: change.name ?? current.name,
    value: change.value,
  } as const;

  return Effect.succeed(change.modeId === undefined ? edit : { ...edit, modeId: change.modeId });
}

type ServerCreateTokenInput = Extract<
  TokenCall,
  { name: "create_tokens" }
>["arguments"]["tokens"][number];

function makeDefineThemeTokenCommand(
  change: Exclude<ServerCreateTokenInput, { kind: "color" | "number" | "typography" }>,
): ThemeTokenCommand {
  const id = ThemeTokenId.make(crypto.randomUUID());

  switch (change.kind) {
    case "opacity":
      return { kind: "define", tokenKind: "opacity", id, name: change.name, value: change.value };
    case "radius":
      return { kind: "define", tokenKind: "radius", id, name: change.name, value: change.value };
    case "spacing":
      return { kind: "define", tokenKind: "spacing", id, name: change.name, value: change.value };
    case "container":
      return {
        kind: "define",
        tokenKind: "container",
        id,
        name: change.name,
        value: change.value,
      };
    case "breakpoint":
      return {
        kind: "define",
        tokenKind: "breakpoint",
        id,
        name: change.name,
        value: change.value,
      };
    case "fontFamily":
      return {
        kind: "define",
        tokenKind: "fontFamily",
        id,
        name: change.name,
        value: change.value,
      };
    case "fontWeight":
      return {
        kind: "define",
        tokenKind: "fontWeight",
        id,
        name: change.name,
        value: change.value,
      };
    case "fontSize":
      return {
        kind: "define",
        tokenKind: "fontSize",
        id,
        name: change.name,
        value: change.value,
      };
    case "lineHeight":
      return {
        kind: "define",
        tokenKind: "lineHeight",
        id,
        name: change.name,
        value: change.value,
      };
    case "letterSpacing":
      return {
        kind: "define",
        tokenKind: "letterSpacing",
        id,
        name: change.name,
        value: change.value,
      };
  }

  return change satisfies never;
}

const planServerTokens = Effect.fn("mcp.server.planTokens")(function* (
  file: DesignFile,
  call: TokenCall,
) {
  const changes = call.name === "create_tokens" ? call.arguments.tokens : call.arguments.updates;
  const seen = new Set<string>();
  let design = file;

  for (const change of changes) {
    if ("id" in change) {
      const key = change.kind + ":" + change.id;

      if (seen.has(key)) return yield* reject("Update a token only once per batch.");
      seen.add(key);
    }

    if (change.kind === "color") {
      const cmd = yield* buildTokenCommand(change, design.colorTokens, () =>
        ColorTokenId.make(crypto.randomUUID()),
      );

      design = yield* changeColorToken(design, cmd).pipe(
        Effect.mapError(({ reason }) => reject(reason)),
      );
    } else if (change.kind === "number") {
      const cmd = yield* buildTokenCommand(change, design.numberVariables, () =>
        NumberVariableId.make(crypto.randomUUID()),
      );

      design = yield* changeNumberVariable(design, cmd).pipe(
        Effect.mapError(({ reason }) => reject(reason)),
      );
    } else if (change.kind === "typography") {
      const cmd = yield* buildTokenCommand(change, design.typographyTokens, () =>
        TypographyTokenId.make(crypto.randomUUID()),
      );

      design = yield* changeTypographyToken(design, cmd).pipe(
        Effect.mapError(({ reason }) => reject(reason)),
      );
    } else if (!("id" in change)) {
      const define: ThemeTokenCommand = makeDefineThemeTokenCommand(change);

      design = yield* changeThemeToken(design, define).pipe(
        Effect.mapError(({ reason }) => reject(reason)),
      );
    } else {
      const current = design.themeTokens?.find(
        (item) => item.id === change.id && item.kind === change.kind,
      );

      if ("delete" in change) {
        if (current === undefined) return yield* reject("Token not found.");
        design = yield* changeThemeToken(design, { kind: "delete", id: change.id }).pipe(
          Effect.mapError(({ reason }) => reject(reason)),
        );
      } else if (current === undefined) {
        return yield* reject("Token not found.");
      } else if (!("value" in change)) {
        design = yield* changeThemeToken(design, {
          kind: "alias",
          id: change.id,
          name: change.name,
          target: current.alias ?? null,
        }).pipe(Effect.mapError(({ reason }) => reject(reason)));
      } else {
        design = yield* changeThemeToken(design, {
          kind: "edit",
          id: change.id,
          name: change.name ?? current.name,
          value: change.value,
          ...(change.modeId !== undefined && { modeId: change.modeId }),
        }).pipe(Effect.mapError(({ reason }) => reject(reason)));
      }
    }
  }

  for (const [index, page] of file.pages.entries()) {
    const after = design.pages[index];

    if (after === page) continue;
    const lookup = editable(pageSheet(file, page));

    for (const [offset, layer] of page.layers.entries()) {
      if (layer !== after?.layers[offset]) yield* lookup(layer.id);
    }
  }

  return design;
});

function buildShaderPatch(
  args: Extract<EditCall, { name: "set_shader_fill" }>["arguments"],
): ShaderFillPatch {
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

function seedFromLayer(layer: Layer) {
  const { fill } = layer;

  if (Predicate.isString(fill)) return { colors: [fill] };

  if (fill.kind === "image") return { image: fill.src };

  if (fill.kind === "linear" || fill.kind === "radial" || fill.kind === "conic") {
    return { colors: fill.stops.map((stop) => stop.color) };
  }

  if (isShaderFill(fill)) {
    const colors = shaderPrimaryColors(fill);

    const image = shaderImageSrc(fill.image);

    return image !== undefined ? { colors, image } : { colors };
  }

  return undefined;
}

const planServerShaderFill = Effect.fn("mcp.server.planShaderFill")(function* (
  args: Extract<EditCall, { name: "set_shader_fill" }>["arguments"],
  sheet: Sheet,
) {
  const lookup = editable(sheet);

  const configureShader = Effect.fn("mcp.server.configureShader")(function* (
    base: ReturnType<typeof defaultShaderFill>,
  ) {
    let current = base;

    if (args.preset !== undefined) {
      const def = shaderDefinition(current.kind);

      if (!def.presets.some((preset) => preset.name === args.preset)) {
        return yield* reject("Unknown shader preset: " + args.preset);
      }

      current = applyShaderPreset(current, args.preset);
    }

    const next = patchShaderFill(current, buildShaderPatch(args));

    if (next === undefined) return yield* reject("Invalid shader parameters, colors, or image");

    return next;
  });

  if (args.nodeId !== undefined) {
    const layer = yield* lookup(args.nodeId);
    const svgGroups = svgGroupIds(sheet.layers);

    if (layer.kind === "Frame" && layer.group === true && !svgGroups.has(layer.id)) {
      return yield* reject("Groups cannot have shader fills");
    }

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

    const fill = yield* configureShader(base);
    let patch: Patch = { fill, fillEnabled: true };

    if (args.name !== undefined) patch = { ...patch, name: args.name };

    if (args.x !== undefined) patch = { ...patch, x: args.x };

    if (args.y !== undefined) patch = { ...patch, y: args.y };

    if (args.width !== undefined) patch = { ...patch, width: args.width };

    if (args.height !== undefined) patch = { ...patch, height: args.height };

    const changed: readonly LayerId[] = [args.nodeId];
    const removed: readonly LayerId[] = [];

    return {
      commands: [
        { kind: "change" as const, edits: new Map<LayerId, Patch>([[args.nodeId, patch]]) },
      ],
      changed,
      removed,
    };
  }

  if (args.kind === undefined) {
    return yield* reject("Shader kind is required when creating a shader layer");
  }

  let parent: LayerId | null = null;
  let defaultX = nextArtboardX(sheet.layers);

  if (args.targetNodeId !== undefined) {
    const target = yield* lookup(args.targetNodeId);

    if (target.kind !== "Frame" || target.group === true) {
      return yield* reject("Target parent must be a frame");
    }

    parent = target.id;
    defaultX = 0;
  }

  const fill = yield* configureShader(defaultShaderFill(args.kind));
  const def = shaderDefinition(args.kind);

  const base = newLayer(
    freshLayerId(),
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

  const changed: readonly LayerId[] = [layer.id];
  const removed: readonly LayerId[] = [];

  return {
    commands: [{ kind: "add" as const, layers: [layer] }],
    changed,
    removed,
  };
});

function findLayerOwner(file: DesignFile, nodeId: LayerId): { page: Page; layer: Layer } | null {
  for (const page of file.pages) {
    for (const layer of page.layers) {
      if (layer.id === nodeId) return { page, layer };
    }
  }

  return null;
}

function findMainComponent(file: DesignFile, componentId: ComponentId) {
  for (const page of file.pages) {
    for (const layer of page.layers) {
      if (layer.componentId === componentId) return { page, main: layer };
    }
  }

  return undefined;
}

function collectVariants(file: DesignFile, componentId: ComponentId): Layer[] {
  const result: Layer[] = [];

  for (const page of file.pages) {
    for (const layer of page.layers) {
      if (layer.variantOf === componentId) result.push(layer);
    }
  }

  return result;
}

function topArtboardsFor(design: DesignFile, ids: readonly LayerId[]): readonly LayerId[] {
  const { owners } = indexFile(design);
  const boards = new Set<LayerId>();

  for (const id of ids) {
    const page = owners.get(id);

    if (page === undefined) continue;
    const byId = new Map(page.layers.map((item) => [item.id, item]));
    let cursor = byId.get(id);

    while (cursor !== undefined && cursor.parent !== null) {
      cursor = byId.get(cursor.parent);
    }

    if (cursor !== undefined && cursor.kind === "Frame" && cursor.group !== true) {
      boards.add(cursor.id);
    }
  }

  return [...boards];
}

/** Settle an edit into a document that survives the room's normalization unchanged. */
function settlePlan(before: DesignFile, design: DesignFile): DesignFile {
  return design === before ? before : settleEdit(before, design, false);
}

function summarizeChangedNodes(
  design: DesignFile,
  changed: readonly LayerId[],
): Schema.JsonObject[] {
  const { owners, layers } = indexFile(design);
  const nodes: Schema.JsonObject[] = [];

  for (const nodeId of changed) {
    const source = owners.get(nodeId);
    const node = layers.get(nodeId);

    if (source === undefined || node === undefined) continue;
    const { name, parent, kind, x, y, width, height, rotation } = node;

    nodes.push({
      id: nodeId,
      pageId: source.id,
      name,
      parent,
      kind,
      geometry: { x, y, width, height, rotation },
    });
  }

  return nodes;
}

function isResponsiveSizing(sizing: Layer["widthSizing"]): boolean {
  return (
    sizing !== undefined && (sizing.mode !== "fixed" || sizing.min !== null || sizing.max !== null)
  );
}

function hasResponsiveSizing(layer: Layer): boolean {
  return isResponsiveSizing(layer.widthSizing) || isResponsiveSizing(layer.heightSizing);
}

function needsLayoutMeasurementForReparent(
  scene: PureScene,
  layer: Layer,
  targetParent: LayerId | null,
): boolean {
  if (hasResponsiveSizing(layer)) return true;

  for (const ancestor of [...ancestry(scene, layer.parent), ...ancestry(scene, targetParent)]) {
    if (ancestor.layout !== undefined && ancestor.layout.direction !== "free") {
      return true;
    }

    if (hasResponsiveSizing(ancestor)) {
      return true;
    }
  }

  return false;
}

/**
 * Plan a mutating MCP tool directly against a normalized `DesignFile` with no browser open.
 * Returns a pure `DesignFile` diff to commit through the collaboration server's patch pipeline.
 */
export const planServerEditTool = Effect.fn("mcp.server.edit")(function* (
  call: DesignEditCall,
  file: DesignFile,
): Effect.fn.Return<
  ServerEditPlan,
  BrowserRequired | RemoteInvalidEdit | RemoteInvalidStyle | Schema.SchemaError
> {
  if (call.name === "switch_page") {
    return yield* new BrowserRequired({
      tool: call.name,
      requires: "live editor tab",
      message:
        "switch_page requires an open editor tab; the hosted server has no shown page to switch. Pass pageId directly to get_basic_info, find_nodes, create_artboard, or set_shader_fill instead.",
    });
  }

  if (call.name === "write_html") {
    return yield* new BrowserRequired({
      tool: call.name,
      requires: "browser HTML/CSS parser",
      message:
        "write_html requires a browser DOM and CSS parser to translate HTML/JSX markup into layers.",
    });
  }

  if (call.name === "write_jsx") {
    return yield* new BrowserRequired({
      tool: call.name,
      requires: "browser HTML/CSS parser",
      message:
        "write_jsx requires a browser DOM and CSS parser to translate JSX markup into layers.",
    });
  }

  if (call.name === "duplicate_nodes") {
    const { owners, roots, sources } = indexFile(file);
    const requestedUnique: LayerId[] = [];
    const seen = new Set<LayerId>();

    for (const id of call.arguments.nodeIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      requestedUnique.push(id);
    }

    const entries: { readonly page: Page; readonly layer: Layer }[] = [];

    for (const id of requestedUnique) {
      const page = owners.get(id);

      if (page === undefined) return yield* reject("Missing layer");
      const layer = yield* editable(pageSheet(file, page))(id);
      entries.push({ page, layer });
    }

    const topEntries = entries.filter(({ page, layer }) => {
      const byId = new Map(page.layers.map((item) => [item.id, item]));
      let cursor = layer.parent;

      while (cursor !== null) {
        if (seen.has(cursor)) return false;
        cursor = byId.get(cursor)?.parent ?? null;
      }

      return true;
    });

    const hasExplicitParent = call.arguments.parentId !== undefined;
    let explicitPage: Page | undefined;
    let explicitParentId: LayerId | null = null;

    if (hasExplicitParent) {
      const targetParent = call.arguments.parentId;

      if (targetParent === null) {
        const pageSet = new Set(topEntries.map((entry) => entry.page.id));
        explicitPage = pageSet.size === 1 ? topEntries[0]?.page : sources.get(file.activePageId);
        explicitParentId = null;
      } else {
        const pageRoot =
          targetParent === "root" && !owners.has(targetParent)
            ? (topEntries[0]?.page ?? sources.get(file.activePageId))
            : roots.get(targetParent);

        if (pageRoot !== undefined) {
          explicitPage = pageRoot;
          explicitParentId = null;
        } else {
          const owner = owners.get(targetParent);

          if (owner === undefined) return yield* reject("Missing parent");
          const parentLayer = yield* editable(pageSheet(file, owner))(targetParent);

          if (parentLayer.kind !== "Frame") return yield* reject("Expected a frame parent");
          explicitPage = owner;
          explicitParentId = parentLayer.id;
        }
      }

      if (explicitPage === undefined) return yield* reject("Missing page");
    }

    const perDestPage = new Map<
      PageId,
      {
        readonly page: Page;
        readonly items: {
          readonly sourcePage: Page;
          readonly source: Layer;
          readonly destParent: LayerId | null;
        }[];
      }
    >();

    for (const { page, layer } of topEntries) {
      const destPage = explicitPage ?? page;
      const destParent = hasExplicitParent ? explicitParentId : layer.parent;
      let bucket = perDestPage.get(destPage.id);

      if (bucket === undefined) {
        bucket = { page: destPage, items: [] };
        perDestPage.set(destPage.id, bucket);
      }

      bucket.items.push({ sourcePage: page, source: layer, destParent });
    }

    let nextDesign = file;
    const changed: LayerId[] = [];
    const duplicates: { readonly sourceId: LayerId; readonly nodeId: LayerId }[] = [];
    let activePageId = file.activePageId;

    for (const { page: destPage, items } of perDestPage.values()) {
      activePageId = destPage.id;
      const destSheet = pageSheet(nextDesign, destPage);
      const needsBlankSpace = items.some((entry) => entry.destParent === null);
      let cursorX = 0;

      if (needsBlankSpace) {
        const hasResponsiveRoot = destSheet.layers.some(
          (root) =>
            root.parent === null &&
            (root.widthSizing !== undefined || root.heightSizing !== undefined),
        );

        if (hasResponsiveRoot) {
          return yield* new BrowserRequired({
            tool: "duplicate_nodes",
            requires: "browser layout measurement",
            message:
              "Auto-placing duplicated artboards beside responsive roots requires a browser layout engine.",
          });
        }

        cursorX = nextArtboardX(destSheet.layers);
      }

      const copiedLayers: Layer[] = [];
      const copySources = new Map<LayerId, LayerId>();

      for (const { sourcePage, source, destParent } of items) {
        const sourceSheet = pageSheet(file, sourcePage);
        const included = descendants(sourceSheet, new Set([source.id]));
        const branch = sourceSheet.layers.filter((item) => included.has(item.id));
        const sameParent = destPage.id === sourcePage.id && source.parent === destParent;

        if (
          !sameParent &&
          [source.widthSizing?.mode, source.heightSizing?.mode].some(
            (mode) => mode === "fill" || mode === "relative",
          )
        )
          return yield* new BrowserRequired({
            tool: "duplicate_nodes",
            requires: "browser layout measurement",
            message:
              "Duplicating a layer sized by its container into another container requires a browser layout engine to keep its shown size.",
          });

        const copy = copyLayers(branch, freshLayerId, (item) => {
          if (destParent === null) {
            const box = enclosingBox([item]);
            const x = cursorX;
            cursorX += Math.ceil(box.width + 40);

            return { parent: null, x, y: item.y, pins: null };
          }

          return {
            parent: destParent,
            x: sameParent ? item.x : 0,
            y: sameParent ? item.y : 0,
            pins: sameParent ? (item.pins ?? null) : null,
          };
        });

        const copiedRoot = copy.roots[0];

        if (copiedRoot === undefined) continue;

        if (destPage.id === sourcePage.id) {
          copySources.set(copiedRoot, source.id);
        }

        duplicates.push({ sourceId: source.id, nodeId: copiedRoot });

        for (const layer of copy.layers) {
          copiedLayers.push(layer);
          changed.push(layer.id);
        }
      }

      const updated = yield* commit(destSheet, {
        kind: "duplicate",
        layers: copiedLayers,
        sources: copySources,
      });

      nextDesign = replaceLayers(nextDesign, destPage.id, updated.layers);
    }

    const settled = settlePlan(file, nextDesign);

    if (findLostEdit(file, nextDesign, settled, { changed, removed: [] }) !== undefined)
      return yield* reject(lostEditReason);

    return {
      kind: "commit",
      design: settled,
      data: {
        nodes: summarizeChangedNodes(settled, changed),
        removed: [],
        measured: false,
        duplicates,
      },
      activePageId,
      touchedBoards: topArtboardsFor(settled, changed),
    } satisfies ServerEditPlan;
  }

  if (call.name === "write_jsx_component") {
    return yield* new BrowserRequired({
      tool: call.name,
      requires: "browser HTML/CSS parser",
      message:
        "write_jsx_component requires a browser DOM and CSS parser to translate HTML/JSX markup into component layers.",
    });
  }

  if (call.name === "generate_image") {
    return yield* new BrowserRequired({
      tool: call.name,
      requires: "browser canvas/SVG renderer",
      message:
        "generate_image requires a browser canvas/SVG renderer to generate raster or vector artwork.",
    });
  }

  if (call.name === "finish_working_on_nodes") {
    const affectedBoards =
      call.arguments.nodeIds === undefined ? null : topArtboardsFor(file, call.arguments.nodeIds);

    return {
      kind: "noop",
      data: { finished: true },
      affectedBoards,
    } satisfies ServerEditPlan;
  }

  if (call.name === "create_tokens" || call.name === "set_tokens") {
    const design = settlePlan(file, yield* planServerTokens(file, call));

    return {
      kind: "commit",
      design,
      data: tokenLists(design),
      activePageId: design.activePageId,
      touchedBoards: [],
    } satisfies ServerEditPlan;
  }

  if (call.name === "create_page") {
    const pageId = PageId.make(crypto.randomUUID());

    const planned = changePage(file, {
      kind: "add",
      id: pageId,
      focus: "preserve",
      ...call.arguments,
      name: call.arguments.name ?? nextPageName(file.pages),
    });

    if (planned === file) return yield* reject("Could not add page");
    const design = settlePlan(file, planned);

    return {
      kind: "commit",
      design,
      data: { pages: describePages(design), pageId },
      activePageId: pageId,
      touchedBoards: [],
    } satisfies ServerEditPlan;
  }

  if (call.name === "update_pages") {
    const planned = yield* updatePages(file, call.arguments.updates).pipe(
      Effect.mapError(({ reason }) => reject(reason, "InvalidPageEdit")),
    );

    const design = settlePlan(file, planned);

    return {
      kind: "commit",
      design,
      data: { pages: describePages(design) },
      activePageId: design.activePageId,
      touchedBoards: [],
    } satisfies ServerEditPlan;
  }

  if (call.name === "arrange_pages") {
    const order = call.arguments.order.map((entry) =>
      Predicate.isString(entry) ? entry : { ...entry, id: DividerId.make(crypto.randomUUID()) },
    );

    const planned = yield* arrangePages(file, order, call.arguments.removeDividerIds ?? []).pipe(
      Effect.mapError(({ reason }) => reject(reason, "InvalidPageEdit")),
    );

    const design = settlePlan(file, planned);

    return {
      kind: "commit",
      design,
      data: { pages: describePages(design) },
      activePageId: design.activePageId,
      touchedBoards: [],
    } satisfies ServerEditPlan;
  }

  if (call.name === "update_props") {
    let current = file;
    const changed: LayerId[] = [];

    for (const update of call.arguments.updates) {
      const owned = findLayerOwner(current, update.nodeId);

      if (owned === null) return yield* reject("Missing layer");
      yield* editable(pageSheet(current, owned.page))(owned.layer.id);

      const componentId = owned.layer.instanceOf;

      if (componentId === undefined) return yield* reject("Expected a component instance");
      const found = findMainComponent(current, componentId);

      if (found === undefined) return yield* reject("Component not found");
      const definitions = found.main.componentProps ?? [];
      const seenPropIds = new Set<string>();
      const variantChanges = new Map<string, string>();
      const slotOverrides: { readonly slot: LayerId; readonly value: SlotOverrides }[] = [];

      for (const [key, value] of Object.entries(update.props ?? {})) {
        const prop =
          definitions.find((item) => item.id === key) ??
          definitions.find((item) => item.name === key) ??
          definitions.find((item) => item.name.toLowerCase() === key.toLowerCase());

        if (prop === undefined) return yield* reject("Unknown component property: " + key);

        if (seenPropIds.has(prop.id)) {
          return yield* reject("Duplicate property update: " + prop.name);
        }

        seenPropIds.add(prop.id);

        if (prop.kind === "variant") {
          if (!Predicate.isString(value)) {
            return yield* reject("Variant property requires a string value");
          }

          variantChanges.set(prop.id, value);
          continue;
        }

        if (prop.kind === "text") {
          if (!Predicate.isString(value)) {
            return yield* reject("Text property requires a string value");
          }

          slotOverrides.push({ slot: prop.slot, value: { text: value } });
          continue;
        }

        if (!Predicate.isBoolean(value)) {
          return yield* reject("Boolean property requires a boolean value");
        }

        slotOverrides.push({ slot: prop.slot, value: { hidden: !value } });
      }

      if (variantChanges.size > 0) {
        const targetValues = new Map<string, string>(
          Object.entries(owned.layer.variantProps ?? {}),
        );

        for (const [propId, value] of variantChanges) targetValues.set(propId, value);
        const frames = [found.main, ...collectVariants(current, componentId)];

        const matching = frames.filter((frame) =>
          definitions.every(
            (prop) =>
              prop.kind !== "variant" ||
              variantValue(frame, prop) === (targetValues.get(prop.id) ?? prop.defaultValue),
          ),
        );

        const [match] = matching;

        if (match === undefined || matching.length !== 1) {
          return yield* reject("No matching variant for requested properties");
        }

        current = yield* changeComponent(current, {
          kind: "switch",
          id: update.nodeId,
          frame: match.id,
        }).pipe(Effect.mapError(({ reason }) => reject(reason, "InvalidComponent")));
      }

      if (update.overrides !== undefined) {
        const branch = indexBranches(current)(update.nodeId);

        if (branch === undefined) return yield* reject("Component not found");
        const structural = instanceStructure(branch);

        for (const [rawSlot, value] of Object.entries(update.overrides)) {
          const requested = LayerId.make(rawSlot);
          let resolvedSlot: LayerId | undefined;

          if (requested === found.main.id || requested === update.nodeId) {
            resolvedSlot = found.main.id;
          } else if (structural.some((item) => item.sourceNodeId === requested)) {
            resolvedSlot = requested;
          } else {
            const byInstanceChild = structural.find(
              (item) => item.id === requested && item.sourceNodeId !== undefined,
            );

            resolvedSlot = byInstanceChild?.sourceNodeId;
          }

          if (resolvedSlot === undefined) return yield* reject("Slot not found on instance");
          slotOverrides.push({ slot: resolvedSlot, value });
        }
      }

      for (const entry of slotOverrides) {
        current = yield* changeComponent(current, {
          kind: "override",
          id: update.nodeId,
          slot: entry.slot,
          value: entry.value,
        }).pipe(Effect.mapError(({ reason }) => reject(reason, "InvalidComponent")));
      }

      if (!changed.includes(update.nodeId)) changed.push(update.nodeId);
    }

    const design = settleEdit(file, current, true);

    return {
      kind: "commit",
      design,
      data: { nodes: summarizeChangedNodes(design, changed), removed: [], measured: false },
      activePageId: design.activePageId,
      touchedBoards: topArtboardsFor(design, changed),
    } satisfies ServerEditPlan;
  }

  if (call.name === "reset_overrides") {
    let current = file;
    const changed: LayerId[] = [];

    for (const nodeId of call.arguments.nodeIds) {
      const owned = findLayerOwner(current, nodeId);

      if (owned === null) return yield* reject("Missing layer");
      yield* editable(pageSheet(current, owned.page))(owned.layer.id);

      const componentId = owned.layer.instanceOf;

      if (componentId === undefined) return yield* reject("Expected a component instance");

      if (call.arguments.slots === undefined && call.arguments.keys === undefined) {
        current = yield* changeComponent(current, { kind: "reset", id: nodeId }).pipe(
          Effect.mapError(({ reason }) => reject(reason, "InvalidComponent")),
        );
      } else {
        const found = findMainComponent(current, componentId);
        const branch = indexBranches(current)(nodeId);

        if (found === undefined || branch === undefined) {
          return yield* reject("Component not found");
        }

        let resolvedSlots: readonly LayerId[] | undefined;

        if (call.arguments.slots !== undefined) {
          const structural = instanceStructure(branch);
          const list: LayerId[] = [];

          for (const requested of call.arguments.slots) {
            if (requested === found.main.id || requested === nodeId) {
              list.push(found.main.id);
              continue;
            }

            if (structural.some((item) => item.sourceNodeId === requested)) {
              list.push(requested);
              continue;
            }

            const byInstanceChild = structural.find(
              (item) => item.id === requested && item.sourceNodeId !== undefined,
            );

            if (byInstanceChild?.sourceNodeId !== undefined) {
              list.push(byInstanceChild.sourceNodeId);
              continue;
            }

            return yield* reject("Slot not found on instance");
          }

          resolvedSlots = list;
        }

        let command: Extract<ComponentCommand, { kind: "resetSlots" }> = {
          kind: "resetSlots",
          id: nodeId,
        };

        if (resolvedSlots !== undefined) command = { ...command, slots: resolvedSlots };

        if (call.arguments.keys !== undefined) {
          const expanded = call.arguments.keys.flatMap((key): readonly (keyof SlotOverrides)[] =>
            key === "size" ? ["width", "height", "widthSizing", "heightSizing"] : [key],
          );

          command = { ...command, keys: expanded };
        }

        current = yield* changeComponent(current, command).pipe(
          Effect.mapError(({ reason }) => reject(reason, "InvalidComponent")),
        );
      }

      if (!changed.includes(nodeId)) changed.push(nodeId);
    }

    const design = settleEdit(file, current, true);

    return {
      kind: "commit",
      design,
      data: { nodes: summarizeChangedNodes(design, changed), removed: [], measured: false },
      activePageId: design.activePageId,
      touchedBoards: topArtboardsFor(design, changed),
    } satisfies ServerEditPlan;
  }

  if (call.name === "set_component_link") {
    const owned = findLayerOwner(file, call.arguments.nodeId);

    if (owned === null) return yield* reject("Missing layer");
    yield* editable(pageSheet(file, owned.page))(owned.layer.id);

    if (owned.layer.componentId === undefined) return yield* reject("Expected a main component");

    const unchanged =
      (call.arguments.link === null && owned.layer.componentLink === undefined) ||
      (call.arguments.link !== null &&
        owned.layer.componentLink !== undefined &&
        Equal.equals(owned.layer.componentLink, call.arguments.link));

    const planned = unchanged
      ? file
      : yield* changeComponent(file, {
          kind: "link",
          id: owned.layer.id,
          link: call.arguments.link,
        }).pipe(Effect.mapError(({ reason }) => reject(reason, "InvalidComponent")));

    const design = settleEdit(file, planned, true);

    return {
      kind: "commit",
      design,
      data: {
        nodes: summarizeChangedNodes(design, [owned.layer.id]),
        removed: [],
        measured: false,
        nodeId: owned.layer.id,
        componentId: owned.layer.componentId,
        link: call.arguments.link,
      },
      activePageId: owned.page.id,
      touchedBoards: topArtboardsFor(design, [owned.layer.id]),
    } satisfies ServerEditPlan;
  }

  if (call.name === "move_nodes") {
    let design = file;
    const affected = new Set<LayerId>();
    const changed = new Set<LayerId>();

    const resolved: {
      readonly nodeId: LayerId;
      readonly parentId: LayerId;
      readonly index: number;
    }[] = [];

    for (const move of call.arguments.moves) {
      const { owners, roots, summaries } = indexFile(design);
      const id = move.nodeId;
      const from = owners.get(id);

      if (from === undefined) return yield* reject("Missing layer");
      const source = pageSheet(design, from);
      const layer = yield* editable(source)(id);
      const relative = "before" in move ? move.before : "after" in move ? move.after : null;

      if (relative === id) return yield* reject("Cannot position relative to self");
      const target = "parentId" in move ? move.parentId : relative;

      const pageRoot =
        target === null || (target === "root" && !owners.has(target)) ? from : roots.get(target);

      const to = target === null ? from : (pageRoot ?? owners.get(target));

      if (to === undefined) return yield* reject("Missing destination");
      let dest = pageSheet(design, to);
      const sibling = relative === null ? undefined : yield* editable(dest)(relative);

      const parent =
        "parentId" in move
          ? pageRoot === undefined
            ? move.parentId
            : null
          : (sibling?.parent ?? null);

      const siblings = dest.layers.filter((item) => item.parent === parent && item.id !== id);

      const index =
        "parentId" in move
          ? Math.max(0, Math.min(siblings.length, move.index ?? siblings.length))
          : siblings.findIndex((item) => item.id === relative) + ("after" in move ? 1 : 0);

      const sourceRoot = summaries.get(from.id)?.rootNodeId;
      const destRoot = summaries.get(to.id)?.rootNodeId;

      if (sourceRoot === undefined || destRoot === undefined) return yield* reject("Missing page");
      const branch = descendants(source, new Set([id]));
      let nextDesign = design;

      const before = siblings[index]?.id ?? null;

      if (from !== to || layer.parent !== parent) {
        if (layer.parent !== parent) {
          const originScene = indexPureScene(source);
          const destScene = from === to ? originScene : indexPureScene(dest);

          const scene: PureScene =
            from === to
              ? originScene
              : {
                  byId: new Map([...originScene.byId, ...destScene.byId]),
                  children: new Map([...originScene.children, ...destScene.children]),
                };

          const grabbed = movableLayer(scene.byId, id, parent);

          if (grabbed === undefined) return yield* reject("Invalid parent");

          if (needsLayoutMeasurementForReparent(scene, layer, parent)) {
            return yield* new BrowserRequired({
              tool: "move_nodes",
              requires: "browser layout measurement",
              message:
                "Reparenting layers with flow layout or responsive sizing requires a browser layout engine to preserve rendered positions.",
            });
          }

          const anchor = relativePose(scene, grabbed, parent, { x: 0, y: 0 });

          const placements = new Map<LayerId, ReparentPlacement>([
            [id, { ...freezeFill(grabbed), ...anchor }],
          ]);

          const combined: Sheet =
            from === to ? source : { ...source, layers: [...source.layers, ...dest.layers] };

          const moved = yield* commit(
            combined,
            from === to
              ? { kind: "reparent", parent, placements, before }
              : { kind: "reparent", parent, placements },
          );

          if (from === to) {
            dest = moved;
          } else {
            dest = yield* commit(dest, {
              kind: "add",
              layers: moved.layers.filter((item) => branch.has(item.id)),
              before,
            });
          }
        } else {
          dest = yield* commit(dest, {
            kind: "add",
            layers: source.layers.filter((item) => branch.has(item.id)),
            before,
          });
        }

        if (from !== to) {
          const remaining = yield* commit(source, { kind: "remove", ids: new Set([id]) });
          nextDesign = replaceLayers(design, from.id, remaining.layers);
        }
      } else {
        dest = yield* commit(dest, { kind: "insert", id, before });
      }

      design = replaceLayers(nextDesign, to.id, dest.layers);
      affected.add(layer.parent ?? sourceRoot);
      affected.add(parent ?? destRoot);
      changed.add(id);
      resolved.push({ nodeId: id, parentId: parent ?? destRoot, index });
    }

    const { owners, roots } = indexFile(design);

    const affectedParents = Array.from(affected, (parentId) => {
      const root = roots.get(parentId);
      const page = root ?? owners.get(parentId);
      const parent = root === undefined ? parentId : null;

      const children =
        page?.layers.flatMap((item) => (item.parent === parent ? [item.id] : [])) ?? [];

      return { parentId, children };
    });

    const changedIds = [...changed];
    const settled = settlePlan(file, design);

    if (findLostEdit(file, design, settled, { changed, removed: [] }) !== undefined)
      return yield* reject(lostEditReason);

    return {
      kind: "commit",
      design: settled,
      data: {
        nodes: summarizeChangedNodes(settled, changedIds),
        removed: [],
        measured: false,
        moves: resolved,
        affectedParents,
      },
      activePageId: settled.activePageId,
      touchedBoards: topArtboardsFor(settled, changedIds),
    } satisfies ServerEditPlan;
  }

  // Remaining layer edits: create_artboard, rename_nodes, set_text_content, update_styles,
  // set_shader_fill, delete_nodes.
  const { owners, sources } = indexFile(file);
  const involved = new Set<Page>();

  if (call.name === "set_shader_fill") {
    const targetId = call.arguments.nodeId ?? call.arguments.targetNodeId;

    const page =
      targetId !== undefined
        ? owners.get(targetId)
        : sources.get(call.arguments.pageId ?? file.activePageId);

    if (page === undefined) {
      return yield* reject(targetId !== undefined ? "Missing layer" : "Missing page");
    }

    involved.add(page);
  } else if (call.name === "create_artboard") {
    const page = sources.get(call.arguments.pageId ?? file.activePageId);

    if (page === undefined) return yield* reject("Missing page");
    involved.add(page);
  } else {
    const ids =
      "nodeIds" in call.arguments
        ? call.arguments.nodeIds
        : call.arguments.updates.flatMap((update) =>
            "nodeIds" in update ? update.nodeIds : [update.nodeId],
          );

    for (const id of ids) {
      const page = owners.get(id);

      if (page === undefined) return yield* reject("Missing layer");
      involved.add(page);
    }
  }

  const [firstPage] = involved;

  if (firstPage === undefined) return yield* reject("No targets");

  let sheet: Sheet =
    involved.size === 1
      ? pageSheet(file, firstPage)
      : {
          version: 1,
          name: file.name,
          layers: Array.from(involved).flatMap((page) => page.layers),
        };

  const lookup = editable(sheet);
  let commands: readonly Command[];
  let changed: readonly LayerId[];
  let removed: readonly LayerId[];

  switch (call.name) {
    case "create_artboard": {
      const { styles, name } = call.arguments;

      if (styles.width === undefined || styles.height === undefined) {
        return yield* reject("Width and height required");
      }

      const frame = newLayer(freshLayerId(), "Frame", { x: 0, y: 0, width: 1, height: 1 });

      const style = yield* serverStylePatch(
        call.name,
        frame,
        styles,
        undefined,
        file,
        file.themeMode ?? null,
      );

      const hasResponsiveRoot = sheet.layers.some(
        (root) =>
          root.parent === null &&
          (root.widthSizing !== undefined || root.heightSizing !== undefined),
      );

      if (style.x === undefined && hasResponsiveRoot) {
        return yield* new BrowserRequired({
          tool: "create_artboard",
          requires: "browser layout measurement",
          message:
            "Auto-placing a new artboard beside a responsive root requires a browser layout engine. Pass an explicit styles.left coordinate to create it without an editor.",
        });
      }

      const x = style.x ?? nextArtboardX(sheet.layers);
      const layer = patchLayer(frame, { ...style, x, name });
      commands = [{ kind: "add", layers: [layer] }];
      changed = [layer.id];
      removed = [];
      break;
    }

    case "rename_nodes": {
      const edits = new Map<LayerId, Patch>();

      for (const { nodeId, name } of call.arguments.updates) {
        yield* lookup(nodeId);
        edits.set(nodeId, { name });
      }

      commands = [{ kind: "change", edits }];
      changed = [...edits.keys()];
      removed = [];
      break;
    }

    case "set_text_content": {
      const edits = new Map<LayerId, Patch>();

      for (const { nodeId, html } of call.arguments.updates) {
        const layer = yield* lookup(nodeId);

        if (layer.kind !== "Text") return yield* reject("Expected a text layer");
        edits.set(nodeId, { text: yield* serverTextContent(html) });
      }

      commands = [{ kind: "change", edits }];
      changed = [...edits.keys()];
      removed = [];
      break;
    }

    case "update_styles": {
      const edits = new Map<LayerId, Patch>();
      const { updates } = call.arguments;
      const byId = new Map(sheet.layers.map((item) => [item.id, item]));
      const modes = layerModes(sheet.layers, file.themeMode);
      const svgGroups = svgGroupIds(sheet.layers);

      for (const { id, styles } of parentsFirst(sheet.layers, updates)) {
        const layer = yield* lookup(id);
        const parent = layer.parent === null ? undefined : byId.get(layer.parent);
        const parentEdit = parent === undefined ? undefined : edits.get(parent.id);

        const outer =
          parent && (parentEdit === undefined ? parent : patchLayer(parent, parentEdit));

        const currentEdit = edits.get(id);

        const patch = yield* serverStylePatch(
          call.name,
          currentEdit === undefined ? layer : patchLayer(layer, currentEdit),
          styles,
          outer,
          file,
          modes.get(id) ?? file.themeMode ?? null,
          svgGroups.has(id),
        );

        edits.set(id, { ...currentEdit, ...patch });
      }

      commands = [{ kind: "change", edits }];
      changed = updatedIds(updates);
      removed = [];
      break;
    }

    case "set_exports": {
      const edits = new Map<LayerId, Patch>();

      for (const { nodeIds, exports } of call.arguments.updates) {
        for (const id of nodeIds) {
          yield* lookup(id);
          edits.set(id, { exports });
        }
      }

      commands = [{ kind: "change", edits }];
      changed = [...edits.keys()];
      removed = [];
      break;
    }

    case "set_shader_fill": {
      const batch = yield* planServerShaderFill(call.arguments, sheet);
      commands = batch.commands;
      changed = batch.changed;
      removed = batch.removed;
      break;
    }

    case "delete_nodes": {
      for (const id of call.arguments.nodeIds) yield* lookup(id);
      const all = descendants(sheet, new Set(call.arguments.nodeIds));

      if (sheet.layers.some((item) => all.has(item.id) && (item.hidden || item.locked))) {
        return yield* reject("Protected descendant");
      }

      removed = [...all];
      commands = [{ kind: "remove", ids: new Set(removed) }];
      changed = [];
      break;
    }
  }

  for (const command of commands) {
    sheet = yield* commit(sheet, command);
  }

  let nextDesign: DesignFile;

  if (involved.size === 1) {
    nextDesign = replaceLayers(file, firstPage.id, sheet.layers);
  } else {
    const groups = new Map<Page, Layer[]>();

    for (const page of involved) groups.set(page, []);

    for (const layer of sheet.layers) {
      const owner = owners.get(layer.id);
      const group = owner === undefined ? undefined : groups.get(owner);

      if (group === undefined) return yield* reject("Missing page");
      group.push(layer);
    }

    nextDesign = {
      ...file,
      pages: Arr.map(file.pages, (page) => {
        const layers = groups.get(page);

        return layers === undefined ? page : { ...page, layers };
      }),
    };
  }

  const settled = settlePlan(file, nextDesign);

  if (findLostEdit(file, nextDesign, settled, { changed, removed }) !== undefined)
    return yield* reject(lostEditReason);

  return {
    kind: "commit",
    design: settled,
    data: {
      nodes: summarizeChangedNodes(settled, changed),
      removed: [...removed],
      measured: false,
    },
    activePageId: firstPage.id,
    touchedBoards: topArtboardsFor(settled, changed),
  } satisfies ServerEditPlan;
});
