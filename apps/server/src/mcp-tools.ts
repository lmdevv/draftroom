import { Array as Arr, Effect, Equal, Option, Predicate, Schema, Struct } from "effect";
import {
  applyMatrix,
  applyShaderPreset,
  arrangePages,
  blurFilter,
  changeColorToken,
  changeComponent,
  changeNumberVariable,
  changePage,
  changeTypographyToken,
  Color,
  ColorTokenId,
  commit,
  decomposeOrthogonal,
  defaultShaderFill,
  descendants,
  displayP3,
  DividerId,
  FontAxes,
  FontFeatures,
  genericFontFamilies,
  googleFamilyOf,
  identityMatrix,
  indexBranches,
  invertOrthogonal,
  isShaderFill,
  LayerId,
  layerMatrix,
  layerModes,
  LocalFamily,
  movableLayer,
  mulMatrix,
  newLayer,
  nextPageName,
  numberProperties,
  NumberVariableId,
  outlineOf,
  outlineStyles,
  PageId,
  pageList,
  parseFilterCss,
  parseLayerTransformCss,
  patchShaderFill,
  shaderDefinition,
  shaderGroupLabels,
  shaderGroups,
  shaderPrimaryColors,
  shaderRegistry,
  tokenValue,
  typographyOf,
  TypographyTokenId,
  underlineBounds,
  underlineStyles,
  updatePages,
  variantValue,
  visibleStroke,
  webFontFamilies,
  type Border,
  type Box,
  type ColorToken,
  type Command,
  type ComponentCommand,
  type ComponentId,
  type DesignFile,
  type EditCall,
  type FilterTarget,
  type Layer,
  type LayerFilter,
  type ModeValue,
  type NumberVariable,
  type Outline,
  type Patch,
  type Point,
  type ReadCall,
  type ReparentPlacement,
  type ShaderFillPatch,
  type ShaderParamDef,
  type ShaderPresetDef,
  type Sheet,
  type SlotOverrides,
  type TextUnderline,
  type ThemeModeId,
  type TokenCommand,
  type Typography,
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
  { readonly name: "list_comment_threads" | "get_comment_thread" }
>;

type DesignEditCall = Exclude<EditCall, { readonly name: "set_comment_thread_status" }>;

/** Pure result of executing a read-only MCP tool on the server. */
export type ServerReadResult = {
  readonly data: Schema.JsonObject;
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

const webFontSpecs = {
  "Inter Variable": { label: "Inter", min: 100, max: 900 },
  "Source Serif 4 Variable": { label: "Source Serif 4", min: 200, max: 900 },
  "JetBrains Mono Variable": { label: "JetBrains Mono", min: 100, max: 800 },
} as const;

const genericFontSet = new Set<string>(genericFontFamilies);

const underlineStyleSet = new Set<string>(underlineStyles);

function webFontFor(name: string) {
  const key = name.trim().toLowerCase();

  return webFontFamilies.find(
    (family) => family.toLowerCase() === key || webFontSpecs[family].label.toLowerCase() === key,
  );
}

function reject(reason: string): RemoteInvalidEdit {
  return new RemoteInvalidEdit({ reason });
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

  return pageList(file).map((entry) => {
    if (entry.type === "divider") return entry;
    const { id, name, layers, icon, fill } = entry;
    let rootNodeId = LayerId.make("page:" + id);

    while (ids.has(rootNodeId)) rootNodeId = LayerId.make(":" + rootNodeId);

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

function borderInsets(border: Border | undefined) {
  const stroke = visibleStroke(border);

  if (stroke === undefined || stroke.placement === "outside") {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }

  const width = (edge: number) =>
    stroke.placement === "center" ? Math.floor(edge / 2) : Math.max(0, edge);

  const sides = stroke.sides;

  if (sides === undefined) {
    const inset = width(stroke.width);

    return { top: inset, right: inset, bottom: inset, left: inset };
  }

  return {
    top: width(stroke.width),
    right: width(sides.right.width),
    bottom: width(sides.bottom.width),
    left: width(sides.left.width),
  };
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

  const modes = layerModes(
    file.pages.flatMap((page) => page.layers),
    file.themeMode,
  );

  return (layer: Layer) => {
    const effectiveModeId = modes.get(layer.id) ?? null;

    type BindingEntry = {
      readonly kind: "color" | "typography" | "number";
      readonly id: string;
      readonly name: string;
      readonly alias: string | null;
      readonly value: ColorToken["value"] | TypographyToken["value"] | NumberVariable["value"];
    };

    const bindings: Record<string, BindingEntry> = {};
    const fill = layer.fillToken === undefined ? undefined : colors.get(layer.fillToken);

    const type =
      layer.typographyToken === undefined ? undefined : typography.get(layer.typographyToken);

    if (fill !== undefined) bindings.fill = describeTokenBinding("color", fill, effectiveModeId);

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

function parseHexColor(
  lower: string,
): { readonly color: string; readonly opacity: number } | undefined {
  if (/^#[0-9a-f]{6}$/.test(lower)) return { color: lower, opacity: 1 };

  if (/^#[0-9a-f]{3}$/.test(lower)) {
    const r = lower.charAt(1);
    const g = lower.charAt(2);
    const b = lower.charAt(3);

    return { color: "#" + r + r + g + g + b + b, opacity: 1 };
  }

  if (/^#[0-9a-f]{8}$/.test(lower)) {
    return { color: lower.slice(0, 7), opacity: Number.parseInt(lower.slice(7, 9), 16) / 255 };
  }

  if (/^#[0-9a-f]{4}$/.test(lower)) {
    const r = lower.charAt(1);
    const g = lower.charAt(2);
    const b = lower.charAt(3);
    const a = lower.charAt(4);

    return {
      color: "#" + r + r + g + g + b + b,
      opacity: Number.parseInt(a + a, 16) / 255,
    };
  }

  return undefined;
}

function byteHex(channel: number): string {
  return Math.round(channel).toString(16).padStart(2, "0");
}

function importPureColor(
  value: string,
): { readonly color: string; readonly opacity: number } | undefined {
  const lower = value.trim().toLowerCase();

  if (lower === "" || lower === "currentcolor") return undefined;

  if (lower === "transparent") return { color: "#000000", opacity: 0 };

  if (lower.startsWith("#")) return parseHexColor(lower);

  const comma =
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(\d+(?:\.\d+)?|\.\d+)(%?))?\s*\)$/.exec(
      lower,
    );

  const spaced =
    comma ??
    /^rgba?\(\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s*\/\s*(\d+(?:\.\d+)?|\.\d+)(%?))?\s*\)$/.exec(
      lower,
    );

  if (spaced !== null) {
    const r = Number(spaced[1]);
    const g = Number(spaced[2]);
    const b = Number(spaced[3]);
    const rawAlpha = spaced[4] === undefined ? 1 : Number(spaced[4]);
    const opacity = spaced[5] === "%" ? rawAlpha / 100 : rawAlpha;

    if (r > 255 || g > 255 || b > 255 || !Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
      return undefined;
    }

    return { color: "#" + byteHex(r) + byteHex(g) + byteHex(b), opacity };
  }

  if (lower.startsWith("color(display-p3 ")) {
    const match =
      /^color\(display-p3 ([\d.e+-]+) ([\d.e+-]+) ([\d.e+-]+)(?: \/ ([\d.e+-]+))?\)$/.exec(lower);

    if (match === null) return undefined;
    const r = Number(match[1]);
    const g = Number(match[2]);
    const b = Number(match[3]);
    const opacity = Number(match[4] ?? 1);

    if (![r, g, b, opacity].every((component) => component >= 0 && component <= 1)) {
      return undefined;
    }

    return { color: displayP3([r, g, b]), opacity };
  }

  return undefined;
}

function savedLayerStyleMap(node: Layer): Map<string, string> {
  const map = new Map<string, string>();
  map.set("width", String(node.width) + "px");
  map.set("height", String(node.height) + "px");
  map.set("left", String(node.x) + "px");
  map.set("top", String(node.y) + "px");
  map.set("opacity", String(node.opacity));

  if (Predicate.isString(node.fill) && node.fillEnabled !== false) {
    map.set(node.kind === "Text" ? "color" : "background-color", node.fill);
  }

  if (node.kind === "Text") {
    const type = typographyOf(node);
    map.set("font-size", String(node.fontSize) + "px");
    map.set("font-family", type.family);
    map.set("font-weight", String(type.weight));
    map.set("font-style", type.italic === true ? "italic" : "normal");
    map.set("text-align", type.align);
    map.set("text-transform", type.transform);
    map.set("text-decoration", type.decoration);
  }

  if (node.kind === "Frame" && node.layout !== undefined) {
    const dir = node.layout.direction;

    if (dir === "row" || dir === "column") {
      map.set("display", "flex");
      map.set("flex-direction", dir);
      map.set("gap", String(node.layout.gap) + "px");
    } else if (dir === "grid") {
      map.set("display", "grid");
      map.set("gap", String(node.layout.gap) + "px");
    }
  }

  const border = visibleStroke(node.border);

  if (border !== undefined) {
    map.set("border-color", border.color);
    map.set("border-width", String(border.width) + "px");
    map.set("border-style", border.style ?? "solid");
    map.set(
      "border",
      String(border.width) + "px " + (border.style ?? "solid") + " " + border.color,
    );
  }

  if (Predicate.isNumber(node.radius)) {
    map.set("border-radius", String(node.radius) + "px");
  } else {
    map.set(
      "border-radius",
      String(node.radius.topLeft) +
        "px " +
        String(node.radius.topRight) +
        "px " +
        String(node.radius.bottomRight) +
        "px " +
        String(node.radius.bottomLeft) +
        "px",
    );
  }

  return map;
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

function describeFontFamilyServer(family: string): Schema.JsonObject {
  const raw = family
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .trim();

  const requested = raw.startsWith("google:") ? raw.slice(7).trim() : raw;
  const key = requested.toLowerCase();
  const canonical = webFontFor(requested);

  if (canonical !== undefined) {
    const spec = webFontSpecs[canonical];
    const weightRange = String(spec.min) + " " + String(spec.max);

    return {
      family: canonical,
      source: "web",
      faces: [
        { style: "normal", weight: weightRange },
        { style: "italic", weight: weightRange },
      ],
      localFontsChecked: false,
    };
  }

  if (genericFontSet.has(key)) {
    return {
      family: key,
      source: "generic",
      faces: [],
      localFontsChecked: false,
    };
  }

  return {
    family: requested,
    source: "missing",
    faces: [],
    localFontsChecked: false,
  };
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
  BrowserRequired | RemoteNodeNotFound | RemoteSearchScopeNotFound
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
    case "get_jsx_component":
      return yield* new BrowserRequired({
        tool: call.name,
        requires: "browser DOM exporter and layout measurement",
        message:
          "get_jsx_component requires a browser DOM environment and layout measurement to emit accurate TSX component modules.",
      });
    case "get_font_family_info":
      return { data: describeFontFamilyServer(call.arguments.family) };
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

      const preparedFilters = query.filters?.map((filter) => {
        const key = (filter.styleName ?? "*").replace(
          /[A-Z]/g,
          (letter) => "-" + letter.toLowerCase(),
        );

        const value = filter.styleValue ?? "*";
        const paint = value.includes("*") ? undefined : importPureColor(value);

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
            const candidates = savedLayerStyleMap(item);
            const found = new Map<string, string>();
            let allMatched = true;

            for (const { key, value, color } of preparedFilters) {
              let hit = false;

              for (const [name, raw] of candidates) {
                if (!wildcardMatches(key, name)) continue;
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

/* ---------- Pure style patching (mirrors apps/editor/src/mcp-style.ts) ---------- */

type StyleProperty =
  | "width"
  | "height"
  | "left"
  | "top"
  | "fontSize"
  | "opacity"
  | "backgroundColor"
  | "color"
  | "transform"
  | "fontFamily"
  | "fontWeight"
  | "fontStyle"
  | "fontOpticalSizing"
  | "fontVariationSettings"
  | "fontFeatureSettings"
  | "textDecoration"
  | "textDecorationColor"
  | "textDecorationThickness"
  | "textUnderlineOffset"
  | "textDecorationStyle";

type StyleValue = string | number;

const styleProperties: ReadonlyMap<string, StyleProperty> = new Map([
  ["width", "width"],
  ["height", "height"],
  ["left", "left"],
  ["top", "top"],
  ["fontSize", "fontSize"],
  ["font-size", "fontSize"],
  ["opacity", "opacity"],
  ["backgroundColor", "backgroundColor"],
  ["background-color", "backgroundColor"],
  ["color", "color"],
  ["fontFamily", "fontFamily"],
  ["font-family", "fontFamily"],
  ["fontWeight", "fontWeight"],
  ["font-weight", "fontWeight"],
  ["transform", "transform"],
  ["fontStyle", "fontStyle"],
  ["font-style", "fontStyle"],
  ["fontOpticalSizing", "fontOpticalSizing"],
  ["font-optical-sizing", "fontOpticalSizing"],
  ["fontVariationSettings", "fontVariationSettings"],
  ["font-variation-settings", "fontVariationSettings"],
  ["fontFeatureSettings", "fontFeatureSettings"],
  ["font-feature-settings", "fontFeatureSettings"],
  ["textDecoration", "textDecoration"],
  ["text-decoration", "textDecoration"],
  ["textDecorationLine", "textDecoration"],
  ["text-decoration-line", "textDecoration"],
  ["textDecorationColor", "textDecorationColor"],
  ["text-decoration-color", "textDecorationColor"],
  ["textDecorationThickness", "textDecorationThickness"],
  ["text-decoration-thickness", "textDecorationThickness"],
  ["textUnderlineOffset", "textUnderlineOffset"],
  ["text-underline-offset", "textUnderlineOffset"],
  ["textDecorationStyle", "textDecorationStyle"],
  ["text-decoration-style", "textDecorationStyle"],
]);

type Corner = keyof Exclude<Layer["radius"], number>;

const radiusProperties: ReadonlyMap<string, Corner | "all"> = new Map([
  ["borderRadius", "all"],
  ["border-radius", "all"],
  ["borderTopLeftRadius", "topLeft"],
  ["border-top-left-radius", "topLeft"],
  ["borderTopRightRadius", "topRight"],
  ["border-top-right-radius", "topRight"],
  ["borderBottomRightRadius", "bottomRight"],
  ["border-bottom-right-radius", "bottomRight"],
  ["borderBottomLeftRadius", "bottomLeft"],
  ["border-bottom-left-radius", "bottomLeft"],
]);

type OutlineProperty =
  | "outline"
  | "outlineWidth"
  | "outlineStyle"
  | "outlineColor"
  | "outlineOffset";

const outlineProperties: ReadonlyMap<string, OutlineProperty> = new Map([
  ["outline", "outline"],
  ["outlineWidth", "outlineWidth"],
  ["outline-width", "outlineWidth"],
  ["outlineStyle", "outlineStyle"],
  ["outline-style", "outlineStyle"],
  ["outlineColor", "outlineColor"],
  ["outline-color", "outlineColor"],
  ["outlineOffset", "outlineOffset"],
  ["outline-offset", "outlineOffset"],
]);

type FilterInput = { readonly target: FilterTarget; readonly legacyBlur: boolean };

const filterProperties: ReadonlyMap<string, FilterInput> = new Map([
  ["filter", { target: "layer", legacyBlur: false }],
  ["backdropFilter", { target: "backdrop", legacyBlur: false }],
  ["backdrop-filter", { target: "backdrop", legacyBlur: false }],
  ["WebkitBackdropFilter", { target: "backdrop", legacyBlur: false }],
  ["-webkit-backdrop-filter", { target: "backdrop", legacyBlur: false }],
  ["blur", { target: "layer", legacyBlur: true }],
  ["backdropBlur", { target: "backdrop", legacyBlur: true }],
]);

const pixelPattern = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))px$/i;

const decimalPattern = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

const isColor = Schema.is(Color);

const isLocalFamily = Schema.is(LocalFamily);

const decodeAxes = Schema.decodeUnknownOption(FontAxes);

const decodeFeatures = Schema.decodeUnknownOption(FontFeatures);

const weightPattern = /^[1-9]\d*$/;

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function parsePixel(value: StyleValue): number | undefined {
  if (Predicate.isNumber(value)) return Number.isFinite(value) ? normalizeZero(value) : undefined;
  const match = pixelPattern.exec(value.trim());

  if (match?.[1] === undefined) return undefined;
  const parsed = Number.parseFloat(match[1]);

  return Number.isFinite(parsed) ? normalizeZero(parsed) : undefined;
}

function parseRadius(parts: readonly (string | number)[]): Layer["radius"] | undefined {
  if (parts.length < 1 || parts.length > 4) return undefined;
  const values: number[] = [];

  for (const part of parts) {
    const px = parsePixel(part);

    if (px === undefined || px < 0) return undefined;
    values.push(px);
  }

  const [a, b, c, d] = values;

  if (a === undefined) return undefined;

  if (values.length === 1) return a;

  const topRight = b ?? a;
  const bottomRight = c ?? a;
  const bottomLeft = d ?? topRight;

  if (a === topRight && a === bottomRight && a === bottomLeft) return a;

  return { topLeft: a, topRight, bottomRight, bottomLeft };
}

function expandedCorners(radius: Layer["radius"]): Exclude<Layer["radius"], number> {
  if (Predicate.isNumber(radius)) {
    return { topLeft: radius, topRight: radius, bottomRight: radius, bottomLeft: radius };
  }

  return radius;
}

function parseOutlineShorthand(raw: string): Outline | null | undefined {
  const trimmed = raw.trim();

  if (trimmed === "" || trimmed.toLowerCase() === "none") return null;

  const tokens = trimmed.split(/\s+/);
  let width: number | undefined;
  let style: Outline["style"] | undefined;
  let color: { readonly color: string; readonly opacity: number } | undefined;

  for (const token of tokens) {
    const lower = token.toLowerCase();

    if (lower === "none") return null;

    if (style === undefined) {
      const matchedStyle = outlineStyles.find((candidate) => candidate === lower);

      if (matchedStyle !== undefined) {
        style = matchedStyle;
        continue;
      }
    }

    if (width === undefined) {
      const px = parsePixel(token);

      if (px !== undefined && px >= 0) {
        width = px;
        continue;
      }
    }

    if (color === undefined) {
      const parsedColor = importPureColor(token);

      if (parsedColor !== undefined) {
        color = parsedColor;
        continue;
      }
    }

    return undefined;
  }

  if (width === undefined && style === undefined && color === undefined) return undefined;
  const finalWidth = width ?? 1;

  return {
    width: finalWidth,
    style: style ?? "solid",
    color: color?.color ?? "#000000",
    opacity: color?.opacity ?? 1,
    enabled: finalWidth > 0,
  };
}

function fixedDimensions(
  layer: Layer,
  width: number | undefined,
  height: number | undefined,
): Patch {
  let patch: Patch = {};

  if (width !== undefined) {
    patch = { ...patch, width };

    if (layer.widthSizing !== undefined) {
      patch = { ...patch, widthSizing: { ...layer.widthSizing, mode: "fixed" } };
    }
  }

  if (height !== undefined) {
    patch = { ...patch, height };

    if (layer.heightSizing !== undefined) {
      patch = { ...patch, heightSizing: { ...layer.heightSizing, mode: "fixed" } };
    }
  }

  return patch;
}

function freezeFill(
  layer: Layer,
): Partial<Pick<Layer, "width" | "height" | "widthSizing" | "heightSizing">> {
  let patch: Partial<Pick<Layer, "width" | "height" | "widthSizing" | "heightSizing">> = {};

  if (layer.widthSizing?.mode === "fill") {
    patch = { ...patch, width: layer.width, widthSizing: { ...layer.widthSizing, mode: "fixed" } };
  }

  if (layer.heightSizing?.mode === "fill") {
    patch = {
      ...patch,
      height: layer.height,
      heightSizing: { ...layer.heightSizing, mode: "fixed" },
    };
  }

  return patch;
}

function parseOpacity(value: StyleValue): number | undefined {
  let parsed: number;

  if (Predicate.isNumber(value)) {
    parsed = value;
  } else {
    const trimmed = value.trim();

    if (!decimalPattern.test(trimmed)) return undefined;
    parsed = Number.parseFloat(trimmed);
  }

  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return undefined;

  return normalizeZero(parsed);
}

function parsePaint(value: StyleValue): string | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim();

  if (!isColor(trimmed)) return undefined;

  return trimmed.toLowerCase();
}

function parseFontFamily(value: StyleValue): Typography["family"] | undefined {
  if (Predicate.isNumber(value)) return undefined;

  const trimmed = value
    .trim()
    .replace(/^(['"])(.*)\1$/, "$2")
    .trim();

  if (trimmed === "") return undefined;

  const web = webFontFor(trimmed);

  if (web !== undefined) return web;
  const lower = trimmed.toLowerCase();

  for (const generic of genericFontFamilies) {
    if (generic === lower && genericFontSet.has(lower)) return generic;
  }

  if (isLocalFamily(trimmed)) return trimmed;

  return googleFamilyOf(trimmed);
}

function parseFontWeight(value: StyleValue): number | undefined {
  if (Predicate.isNumber(value)) {
    return Number.isInteger(value) && value >= 1 && value <= 1000 ? value : undefined;
  }

  const trimmed = value.trim().toLowerCase();

  if (trimmed === "normal") return 400;

  if (trimmed === "bold") return 700;

  if (!weightPattern.test(trimmed)) return undefined;
  const parsed = Number.parseInt(trimmed, 10);

  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 1000 ? parsed : undefined;
}

function parseVariationSettings(value: StyleValue) {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim();

  if (trimmed.toLowerCase() === "normal") return { kind: "clear" } as const;

  if (trimmed === "") return undefined;
  const record: Record<string, number> = {};

  for (const part of trimmed.split(",")) {
    const match = /^\s*["']([^"']{4})["']\s+([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*$/.exec(part);

    if (match?.[1] === undefined || match[2] === undefined) return undefined;
    const num = Number.parseFloat(match[2]);

    if (!Number.isFinite(num)) return undefined;
    record[match[1]] = normalizeZero(num);
  }

  if (Object.keys(record).length === 0) return undefined;
  const decoded = decodeAxes(record);

  return Option.isSome(decoded) ? ({ kind: "set", axes: decoded.value } as const) : undefined;
}

function parseFeatureSettings(value: StyleValue) {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim();

  if (trimmed.toLowerCase() === "normal") return { kind: "clear" } as const;

  if (trimmed === "") return undefined;
  const record: Record<string, number> = {};

  for (const part of trimmed.split(",")) {
    const match = /^\s*["']([^"']{4})["'](?:\s+(on|off|\d+))?\s*$/i.exec(part);

    if (match?.[1] === undefined) return undefined;
    const rawVal = match[2]?.toLowerCase();

    const num =
      rawVal === undefined || rawVal === "on"
        ? 1
        : rawVal === "off"
          ? 0
          : Number.parseInt(rawVal, 10);

    if (!Number.isInteger(num)) return undefined;
    record[match[1]] = num;
  }

  if (Object.keys(record).length === 0) return undefined;
  const decoded = decodeFeatures(record);

  return Option.isSome(decoded) ? ({ kind: "set", features: decoded.value } as const) : undefined;
}

function updateUnderline(
  current: Typography,
  updater: (underline: TextUnderline) => TextUnderline,
): Patch {
  const next = updater(current.underline ?? {});
  const base = Struct.omit(current, ["underline"]);

  return {
    typography: Object.keys(next).length > 0 ? { ...base, underline: next } : base,
  };
}

function propertyPatch(layer: Layer, key: StyleProperty, value: StyleValue): Patch | undefined {
  if (key === "color" || key === "backgroundColor") {
    if ((key === "color") !== (layer.kind === "Text") || layer.group === true) return undefined;
    const fill = parsePaint(value);

    if (fill === undefined) return undefined;

    return layer.fillEnabled === false ? { fill, fillEnabled: true } : { fill };
  }

  if (key === "opacity") {
    const opacity = parseOpacity(value);

    return opacity === undefined ? undefined : { opacity };
  }

  if (key === "fontFamily") {
    const family = parseFontFamily(value);

    if (layer.kind !== "Text" || family === undefined) return undefined;

    return { typography: { ...typographyOf(layer), family } };
  }

  if (key === "fontWeight") {
    const weight = parseFontWeight(value);

    if (layer.kind !== "Text" || weight === undefined) return undefined;

    return { bold: weight >= 700, typography: { ...typographyOf(layer), weight } };
  }

  if (key === "transform") {
    if (Predicate.isNumber(value)) return undefined;
    const parsed = parseLayerTransformCss(value);

    return parsed === undefined
      ? undefined
      : { rotation: parsed.rotation, flipX: parsed.flipX, flipY: parsed.flipY };
  }

  if (key === "fontStyle") {
    if (layer.kind !== "Text" || Predicate.isNumber(value)) return undefined;
    const trimmed = value.trim().toLowerCase();

    if (trimmed !== "normal" && trimmed !== "italic") return undefined;

    return { typography: { ...typographyOf(layer), italic: trimmed === "italic" } };
  }

  if (key === "fontOpticalSizing") {
    if (layer.kind !== "Text" || Predicate.isNumber(value)) return undefined;
    const trimmed = value.trim().toLowerCase();

    if (trimmed !== "auto" && trimmed !== "none") return undefined;

    return { typography: { ...typographyOf(layer), opticalSizing: trimmed } };
  }

  if (key === "fontVariationSettings") {
    const parsed = parseVariationSettings(value);

    if (layer.kind !== "Text" || parsed === undefined) return undefined;
    const base = Struct.omit(typographyOf(layer), ["axes"]);

    return { typography: parsed.kind === "clear" ? base : { ...base, axes: parsed.axes } };
  }

  if (key === "fontFeatureSettings") {
    const parsed = parseFeatureSettings(value);

    if (layer.kind !== "Text" || parsed === undefined) return undefined;
    const base = Struct.omit(typographyOf(layer), ["features"]);

    return { typography: parsed.kind === "clear" ? base : { ...base, features: parsed.features } };
  }

  if (key === "textDecoration") {
    if (layer.kind !== "Text" || Predicate.isNumber(value)) return undefined;
    const trimmed = value.trim().toLowerCase();

    if (trimmed !== "none" && trimmed !== "underline" && trimmed !== "line-through") {
      return undefined;
    }

    return { typography: { ...typographyOf(layer), decoration: trimmed } };
  }

  if (key === "textDecorationColor") {
    if (layer.kind !== "Text" || Predicate.isNumber(value)) return undefined;
    const trimmed = value.trim().toLowerCase();

    if (trimmed === "auto" || trimmed === "currentcolor") {
      return updateUnderline(typographyOf(layer), (u) => Struct.omit(u, ["color"]));
    }

    const color = parsePaint(value);

    if (color === undefined) return undefined;

    return updateUnderline(typographyOf(layer), (u) => ({ ...u, color }));
  }

  if (key === "textDecorationThickness") {
    if (layer.kind !== "Text") return undefined;

    if (Predicate.isString(value) && value.trim().toLowerCase() === "auto") {
      return updateUnderline(typographyOf(layer), (u) => Struct.omit(u, ["thickness"]));
    }

    const px = parsePixel(value);

    if (
      px === undefined ||
      px < underlineBounds.thicknessMin ||
      px > underlineBounds.thicknessMax
    ) {
      return undefined;
    }

    return updateUnderline(typographyOf(layer), (u) => ({ ...u, thickness: px }));
  }

  if (key === "textUnderlineOffset") {
    if (layer.kind !== "Text") return undefined;

    if (Predicate.isString(value) && value.trim().toLowerCase() === "auto") {
      return updateUnderline(typographyOf(layer), (u) => Struct.omit(u, ["offset"]));
    }

    const px = parsePixel(value);

    if (px === undefined || px < underlineBounds.offsetMin || px > underlineBounds.offsetMax) {
      return undefined;
    }

    return updateUnderline(typographyOf(layer), (u) => ({ ...u, offset: px }));
  }

  if (key === "textDecorationStyle") {
    if (layer.kind !== "Text" || Predicate.isNumber(value)) return undefined;
    const trimmed = value.trim().toLowerCase();

    const matched = underlineStyles.find(
      (item) => item === trimmed && underlineStyleSet.has(trimmed),
    );

    if (matched === undefined) return undefined;

    return updateUnderline(typographyOf(layer), (u) => ({ ...u, style: matched }));
  }

  const px = parsePixel(value);

  if (px === undefined) return undefined;

  switch (key) {
    case "width":
      return px > 0 ? fixedDimensions(layer, px, undefined) : undefined;
    case "height":
      return px > 0 ? fixedDimensions(layer, undefined, px) : undefined;
    case "left":
      return { x: px };
    case "top":
      return { y: px };
    case "fontSize":
      return layer.kind === "Text" && px > 0 ? { fontSize: px } : undefined;
  }

  return key satisfies never;
}

function parseFilterUpdate(
  raw: StyleValue,
  input: FilterInput,
): readonly LayerFilter[] | undefined {
  if (input.legacyBlur) {
    const px = parsePixel(raw);

    if (px === undefined || px < 0) return undefined;

    return px > 0 ? [blurFilter(px, input.target, true)] : [];
  }

  if (Predicate.isNumber(raw)) return undefined;
  const parsed = parseFilterCss(raw, input.target);

  if (parsed === undefined || parsed.unsupported) return undefined;

  return parsed.filters;
}

function stylePatch(
  layer: Layer,
  styles: Readonly<Record<string, StyleValue>>,
): Effect.Effect<Patch, RemoteInvalidStyle> {
  const seen = new Set<StyleProperty>();
  const corners = new Set<Corner | "all">();
  const filterTargetsSeen = new Set<FilterTarget>();
  const outlinePropsSeen = new Set<OutlineProperty>();
  const patch: Patch = {};

  for (const [property, raw] of Object.entries(styles)) {
    const outlineProp = outlineProperties.get(property);

    if (outlineProp !== undefined) {
      if (layer.group === true || outlinePropsSeen.has(outlineProp)) {
        return Effect.fail(new RemoteInvalidStyle({ property }));
      }

      const current = patch.outline ?? outlineOf(layer.outline);

      if (outlineProp === "outline") {
        if (Predicate.isNumber(raw)) return Effect.fail(new RemoteInvalidStyle({ property }));
        const parsed = parseOutlineShorthand(raw);

        if (parsed === undefined) return Effect.fail(new RemoteInvalidStyle({ property }));

        let next: Outline = parsed ?? { ...current, width: 0, enabled: false };

        if (parsed !== null && current.offset !== undefined && current.offset !== 0) {
          next = { ...next, offset: current.offset };
        }

        Object.assign(patch, { outline: next });
      } else if (outlineProp === "outlineWidth") {
        const px = parsePixel(raw);

        if (px === undefined || px < 0) return Effect.fail(new RemoteInvalidStyle({ property }));
        Object.assign(patch, { outline: { ...current, width: px, enabled: px > 0 } });
      } else if (outlineProp === "outlineStyle") {
        if (Predicate.isNumber(raw)) return Effect.fail(new RemoteInvalidStyle({ property }));
        const lower = raw.trim().toLowerCase();

        if (lower === "none") {
          Object.assign(patch, { outline: { ...current, enabled: false } });
        } else {
          const matched = outlineStyles.find((candidate) => candidate === lower);

          if (matched === undefined) return Effect.fail(new RemoteInvalidStyle({ property }));
          Object.assign(patch, { outline: { ...current, style: matched } });
        }
      } else if (outlineProp === "outlineColor") {
        if (Predicate.isNumber(raw)) return Effect.fail(new RemoteInvalidStyle({ property }));
        const parsed = importPureColor(raw);

        if (parsed === undefined) return Effect.fail(new RemoteInvalidStyle({ property }));
        Object.assign(patch, {
          outline: { ...current, color: parsed.color, opacity: parsed.opacity },
        });
      } else {
        const px = parsePixel(raw);

        if (px === undefined) return Effect.fail(new RemoteInvalidStyle({ property }));
        Object.assign(patch, { outline: { ...current, offset: px } });
      }

      outlinePropsSeen.add(outlineProp);
      continue;
    }

    const filterInput = filterProperties.get(property);

    if (filterInput !== undefined) {
      if (layer.group === true || filterTargetsSeen.has(filterInput.target)) {
        return Effect.fail(new RemoteInvalidStyle({ property }));
      }

      const parsed = parseFilterUpdate(raw, filterInput);

      if (parsed === undefined) return Effect.fail(new RemoteInvalidStyle({ property }));
      const existing = patch.filters ?? layer.filters ?? [];
      const preserved = existing.filter((entry) => entry.target !== filterInput.target);
      Object.assign(patch, { filters: [...preserved, ...parsed] });
      filterTargetsSeen.add(filterInput.target);
      continue;
    }

    const corner = radiusProperties.get(property);

    if (corner !== undefined) {
      const parts = Predicate.isNumber(raw) ? [raw] : raw.trim().split(/\s+/);
      const radius = parseRadius(parts);

      if (
        layer.kind === "Path" ||
        layer.kind === "Ellipse" ||
        layer.kind === "Text" ||
        layer.group === true ||
        corners.has("all") ||
        corners.has(corner) ||
        radius === undefined
      ) {
        return Effect.fail(new RemoteInvalidStyle({ property }));
      }

      if (corner === "all") {
        if (corners.size > 0) return Effect.fail(new RemoteInvalidStyle({ property }));
        Object.assign(patch, { radius });
      } else {
        if (parts.length !== 1 || !Predicate.isNumber(radius)) {
          return Effect.fail(new RemoteInvalidStyle({ property }));
        }

        Object.assign(patch, {
          radius: { ...expandedCorners(patch.radius ?? layer.radius), [corner]: radius },
        });
      }

      corners.add(corner);
      continue;
    }

    const key = styleProperties.get(property);

    if (key === undefined || seen.has(key))
      return Effect.fail(new RemoteInvalidStyle({ property }));
    const change = propertyPatch({ ...layer, ...patch }, key, raw);

    if (change === undefined) return Effect.fail(new RemoteInvalidStyle({ property }));
    Object.assign(patch, change);
    seen.add(key);
  }

  if (
    seen.size === 0 &&
    corners.size === 0 &&
    filterTargetsSeen.size === 0 &&
    outlinePropsSeen.size === 0
  ) {
    return Effect.fail(new RemoteInvalidStyle({ property: "styles" }));
  }

  return Effect.succeed(patch);
}

/* ---------- Pure escaped HTML + <br> text parser ---------- */

const htmlNamedEntities: ReadonlyMap<string, string> = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", "\u00a0"],
]);

function decodeHtmlEntities(raw: string): string {
  return raw.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g, (full, hex, dec, named) => {
    if (Predicate.isString(hex)) {
      const code = Number.parseInt(hex, 16);

      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }

    if (Predicate.isString(dec)) {
      const code = Number.parseInt(dec, 10);

      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }

    if (Predicate.isString(named)) {
      return htmlNamedEntities.get(named) ?? full;
    }

    return full;
  });
}

function parsePureTextHtml(html: string): Effect.Effect<string, RemoteInvalidEdit> {
  const tagPattern = /<[^>]*>/g;
  let result = "";
  let lastIndex = 0;

  for (const match of html.matchAll(tagPattern)) {
    const index = match.index;
    const textChunk = html.slice(lastIndex, index);

    if (textChunk.includes("<")) return Effect.fail(reject("Use escaped text and br elements"));
    result += decodeHtmlEntities(textChunk);

    const tag = match[0];

    if (/^<br\s*\/?>$/i.test(tag)) {
      result += "\n";
    } else {
      return Effect.fail(reject("Use escaped text and br elements"));
    }

    lastIndex = index + tag.length;
  }

  const tail = html.slice(lastIndex);

  if (tail.includes("<")) return Effect.fail(reject("Use escaped text and br elements"));
  result += decodeHtmlEntities(tail);

  return Effect.succeed(result);
}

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
    } else {
      const cmd = yield* buildTokenCommand(change, design.typographyTokens, () =>
        TypographyTokenId.make(crypto.randomUUID()),
      );

      design = yield* changeTypographyToken(design, cmd).pipe(
        Effect.mapError(({ reason }) => reject(reason)),
      );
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

    return fill.image !== undefined ? { colors, image: fill.image } : { colors };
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

    if (layer.kind === "Frame" && layer.group === true) {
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

function needsLayoutMeasurementForReparent(
  scene: PureScene,
  layer: Layer,
  targetParent: LayerId | null,
): boolean {
  if (layer.widthSizing !== undefined || layer.heightSizing !== undefined) return true;

  for (const ancestor of [...ancestry(scene, layer.parent), ...ancestry(scene, targetParent)]) {
    if (ancestor.layout !== undefined && ancestor.layout.direction !== "free") {
      return true;
    }

    if (ancestor.widthSizing !== undefined || ancestor.heightSizing !== undefined) {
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
  if (call.name === "write_html") {
    return yield* new BrowserRequired({
      tool: call.name,
      requires: "browser HTML/CSS parser",
      message:
        "write_html requires a browser DOM and CSS parser to translate HTML/JSX markup into layers.",
    });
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
    const design = yield* planServerTokens(file, call);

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

    const design = changePage(file, {
      kind: "add",
      id: pageId,
      focus: "preserve",
      ...call.arguments,
      name: call.arguments.name ?? nextPageName(file.pages),
    });

    if (design === file) return yield* reject("Could not add page");

    return {
      kind: "commit",
      design,
      data: { pages: describePages(design), pageId },
      activePageId: pageId,
      touchedBoards: [],
    } satisfies ServerEditPlan;
  }

  if (call.name === "update_pages") {
    const design = yield* updatePages(file, call.arguments.updates).pipe(
      Effect.mapError(({ reason }) => reject(reason)),
    );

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

    const design = yield* arrangePages(file, order, call.arguments.removeDividerIds ?? []).pipe(
      Effect.mapError(({ reason }) => reject(reason)),
    );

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

      for (const [key, value] of Object.entries(update.props)) {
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
        }).pipe(Effect.mapError(({ reason }) => reject(reason)));
      }

      for (const entry of slotOverrides) {
        current = yield* changeComponent(current, {
          kind: "override",
          id: update.nodeId,
          slot: entry.slot,
          value: entry.value,
        }).pipe(Effect.mapError(({ reason }) => reject(reason)));
      }

      if (!changed.includes(update.nodeId)) changed.push(update.nodeId);
    }

    return {
      kind: "commit",
      design: current,
      data: { nodes: summarizeChangedNodes(current, changed), removed: [], measured: false },
      activePageId: current.activePageId,
      touchedBoards: topArtboardsFor(current, changed),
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
          Effect.mapError(({ reason }) => reject(reason)),
        );
      } else {
        const found = findMainComponent(current, componentId);
        const branch = indexBranches(current)(nodeId);

        if (found === undefined || branch === undefined) {
          return yield* reject("Component not found");
        }

        let resolvedSlots: readonly LayerId[] | undefined;

        if (call.arguments.slots !== undefined) {
          const list: LayerId[] = [];

          for (const requested of call.arguments.slots) {
            if (requested === found.main.id || requested === nodeId) {
              list.push(found.main.id);
              continue;
            }

            if (branch.some((item) => item.sourceNodeId === requested)) {
              list.push(requested);
              continue;
            }

            const byInstanceChild = branch.find(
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

        if (call.arguments.keys !== undefined) command = { ...command, keys: call.arguments.keys };

        current = yield* changeComponent(current, command).pipe(
          Effect.mapError(({ reason }) => reject(reason)),
        );
      }

      if (!changed.includes(nodeId)) changed.push(nodeId);
    }

    return {
      kind: "commit",
      design: current,
      data: { nodes: summarizeChangedNodes(current, changed), removed: [], measured: false },
      activePageId: current.activePageId,
      touchedBoards: topArtboardsFor(current, changed),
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

    const design = unchanged
      ? file
      : yield* changeComponent(file, {
          kind: "link",
          id: owned.layer.id,
          link: call.arguments.link,
        }).pipe(Effect.mapError(({ reason }) => reject(reason)));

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

          if (needsLayoutMeasurementForReparent(scene, layer, parent)) {
            return yield* new BrowserRequired({
              tool: "move_nodes",
              requires: "browser layout measurement",
              message:
                "Reparenting layers with flow layout or responsive sizing requires a browser layout engine to preserve rendered positions.",
            });
          }

          const grabbed = movableLayer(scene.byId, id, parent);

          if (grabbed === undefined) return yield* reject("Invalid parent");
          const anchor = relativePose(scene, grabbed, parent, { x: 0, y: 0 });

          const placements = new Map<LayerId, ReparentPlacement>([
            [id, { ...freezeFill(grabbed), ...anchor }],
          ]);

          const combined: Sheet =
            from === to ? source : { ...source, layers: [...source.layers, ...dest.layers] };

          const moved = yield* commit(combined, { kind: "reparent", parent, placements });

          if (from === to) {
            dest = moved;
          } else {
            dest = yield* commit(dest, {
              kind: "add",
              layers: moved.layers.filter((item) => branch.has(item.id)),
            });
          }
        } else {
          dest = yield* commit(dest, {
            kind: "add",
            layers: source.layers.filter((item) => branch.has(item.id)),
          });
        }

        if (from !== to) {
          const remaining = yield* commit(source, { kind: "remove", ids: new Set([id]) });
          nextDesign = replaceLayers(design, from.id, remaining.layers);
        }
      }

      const sorted = yield* commit(dest, {
        kind: "insert",
        id,
        before: siblings[index]?.id ?? null,
      });

      design = replaceLayers(nextDesign, to.id, sorted.layers);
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

    return {
      kind: "commit",
      design,
      data: {
        nodes: summarizeChangedNodes(design, changedIds),
        removed: [],
        measured: false,
        moves: resolved,
        affectedParents,
      },
      activePageId: design.activePageId,
      touchedBoards: topArtboardsFor(design, changedIds),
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
      const style = yield* stylePatch(frame, styles);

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
      const layer = { ...frame, ...style, x, name };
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
        edits.set(nodeId, { text: yield* parsePureTextHtml(html) });
      }

      commands = [{ kind: "change", edits }];
      changed = [...edits.keys()];
      removed = [];
      break;
    }

    case "update_styles": {
      const edits = new Map<LayerId, Patch>();

      for (const { nodeIds, styles } of call.arguments.updates) {
        for (const id of nodeIds) {
          const layer = yield* lookup(id);
          const previous = edits.get(id);
          const patch = yield* stylePatch({ ...layer, ...previous }, styles);
          edits.set(id, { ...previous, ...patch });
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

  return {
    kind: "commit",
    design: nextDesign,
    data: {
      nodes: summarizeChangedNodes(nextDesign, changed),
      removed: [...removed],
      measured: false,
    },
    activePageId: firstPage.id,
    touchedBoards: topArtboardsFor(nextDesign, changed),
  } satisfies ServerEditPlan;
});
