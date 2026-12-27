import { applyTextEdit } from "./rich-text.ts";
import { Array as Arr, Effect, Equal, Schema, Struct } from "effect";
import { indexBranches } from "./copy.ts";
import {
  ComponentId,
  ComponentPropId,
  LayerId,
  VariantId,
  type ComponentLink,
  type ComponentProp,
  Layer,
  validTree,
  ordinaryLayer,
  type SlotOverrides,
  numberProperties,
  textTokenBindingProperties,
  tokenBindingProperties,
  type ThemeTokenId,
  type TokenBindingProperty,
} from "./model.ts";
import type { DesignFile } from "./pages.ts";
import { detachNumber, followTokens, reconcileTokens } from "./token-links.ts";

type Selection = NonNullable<Layer["variantProps"]>;

type Overrides = NonNullable<Layer["overrides"]>;

type Pages = readonly Pick<DesignFile["pages"][number], "layers">[];

/** Read the option for this axis, including a set's default on older variants. */
export function variantValue(
  frame: Layer,
  axis: Extract<ComponentProp, { kind: "variant" }>,
): string {
  return frame.variantProps?.[axis.id] ?? axis.defaultValue;
}

function matches(main: Layer, frame: Layer, values: Selection) {
  return (
    main.componentProps?.every(
      (prop) =>
        prop.kind !== "variant" ||
        variantValue(frame, prop) === (values[prop.id] ?? prop.defaultValue),
    ) ?? true
  );
}

function componentIndex(pages: Pages) {
  const mains = new Map<ComponentId, Layer>();
  const variants = new Map<ComponentId, Layer[]>();
  const dependencies = new Map<ComponentId, Set<ComponentId>>();
  const owners = new Map<LayerId, ComponentId>();
  const ids = new Set<VariantId>();

  for (const page of pages) {
    for (const node of page.layers) {
      const parent = node.parent === null ? undefined : owners.get(node.parent);
      const own = node.componentId ?? node.variantOf;
      const target = own ?? node.instanceOf;

      if (parent && target) {
        const edges = dependencies.get(parent) ?? new Set<ComponentId>();
        edges.add(target);
        dependencies.set(parent, edges);
      }

      const owner = own ?? parent;

      if (owner) owners.set(node.id, owner);

      if (node.componentId) {
        if (mains.has(node.componentId)) return undefined;
        mains.set(node.componentId, node);
      }

      if (node.variantOf && node.variantId) {
        if (ids.has(node.variantId)) return undefined;
        ids.add(node.variantId);
        const frames = variants.get(node.variantOf) ?? [];
        frames.push(node);
        variants.set(node.variantOf, frames);
      }
    }
  }

  const visiting = new Set<ComponentId>();
  const ordered = new Set<ComponentId>();

  function visit(id: ComponentId): boolean {
    if (visiting.has(id)) return false;

    if (ordered.has(id)) return true;
    visiting.add(id);

    for (const child of dependencies.get(id) ?? []) if (!visit(child)) return false;
    visiting.delete(id);
    ordered.add(id);

    return true;
  }

  for (const id of mains.keys()) if (!visit(id)) return undefined;

  return { mains, variants, ordered };
}

/** Check references and reject recursive expansion before accepting a stored file. */
export function validComponents(pages: Pages): boolean {
  const index = componentIndex(pages);

  if (!index) return false;

  if (index.mains.size === 0)
    return pages.every((page) =>
      page.layers.every((layer) => !layer.variantOf && !layer.instanceOf && !layer.sourceNodeId),
    );

  const children = new Map<LayerId, Layer[]>();
  const projected = new Map<LayerId, Layer>();

  for (const page of pages) {
    for (const layer of page.layers) {
      if (layer.parent === null) continue;
      const siblings = children.get(layer.parent) ?? [];
      siblings.push(layer);
      children.set(layer.parent, siblings);
    }
  }

  for (const page of pages) {
    for (const layer of page.layers) {
      const parent = layer.parent === null ? undefined : projected.get(layer.parent);

      if ((parent !== undefined) !== (layer.sourceNodeId !== undefined)) return false;

      const id = layer.variantOf ?? layer.instanceOf;

      if (id) {
        const main = index.mains.get(id);

        if (!main) return false;

        for (const key of Object.keys(layer.variantProps ?? {})) {
          if (
            main.componentProps?.some((prop) => prop.kind === "variant" && prop.id === key) !== true
          )
            return false;
        }

        const options = [main, ...(index.variants.get(id) ?? [])];

        const matching = options.filter((frame) => matches(main, frame, layer.variantProps ?? {}));
        const [source] = matching;

        if (!source || matching.length !== 1) return false;

        if (layer.instanceOf) projected.set(layer.id, source);
      }

      const source = projected.get(layer.id);

      if (source) {
        const original = children.get(source.id) ?? [];
        const copies = children.get(layer.id) ?? [];

        if (original.length !== copies.length) return false;

        for (const [position, child] of original.entries()) {
          const copy = copies[position];

          if (!copy || copy.kind !== child.kind || copy.sourceNodeId !== (child.slotId ?? child.id))
            return false;
          projected.set(copy.id, child);
        }
      }

      if (layer.componentProps) {
        const props = layer.componentProps;

        if (
          new Set(props.map((prop) => prop.id)).size !== props.length ||
          new Set(props.map((prop) => prop.name.toLowerCase())).size !== props.length
        )
          return false;
      }
    }
  }

  return true;
}

const paints = ["fill", "fillToken", "fillStack", "fillEnabled", "fillOpacity"] as const;

const typeFields = [
  "typography",
  "fontSize",
  "bold",
  "typographyToken",
  "textWrap",
  "keepWords",
  "verticalAlign",
] as const;

/** The token links that each value override decides, instead of the main component. */
const linksOfValue = {
  opacity: ["opacity"],
  fill: ["fillOpacity"],
  typography: textTokenBindingProperties,
} as const satisfies Partial<Record<keyof SlotOverrides, readonly TokenBindingProperty[]>>;

const valuesWithLinks = Struct.keys(linksOfValue);

type TokenLinks = Partial<Record<TokenBindingProperty, ThemeTokenId | null>>;

function withTokenLinks(value: SlotOverrides, links: TokenLinks): SlotOverrides {
  const rest = Struct.omit(value, ["tokenBindings"]);

  return Object.keys(links).length === 0 ? rest : { ...rest, tokenBindings: links };
}

function withoutTokenLinks(
  value: SlotOverrides,
  properties: readonly TokenBindingProperty[],
): SlotOverrides {
  return value.tokenBindings === undefined
    ? value
    : withTokenLinks(value, Struct.omit(value.tokenBindings, properties));
}

/** Keep what the layer shows in one value override. */
function withShownValue(
  value: SlotOverrides,
  layer: Layer,
  key: keyof typeof linksOfValue,
): SlotOverrides {
  switch (key) {
    case "opacity":
      return { ...value, opacity: layer.opacity };
    case "fill":
      return layer.group === true ? value : { ...value, fill: Struct.pick(layer, paints) };
    case "typography":
      return layer.kind === "Text"
        ? { ...value, typography: Struct.pick(layer, typeFields) }
        : value;
  }

  return key satisfies never;
}

/** Record the links that changed, and those of every value that this instance now decides. */
function captureTokenLinks(before: Layer, node: Layer, value: SlotOverrides): SlotOverrides {
  const links: TokenLinks = { ...value.tokenBindings };
  let result = value;

  for (const property of tokenBindingProperties) {
    const id = node.tokenBindings?.[property];

    if (id !== before.tokenBindings?.[property]) links[property] = id ?? null;
  }

  for (const key of valuesWithLinks) {
    const properties = linksOfValue[key];

    // Without its token, the value on screen is this instance's own.
    if (
      properties.some(
        (property) =>
          before.tokenBindings?.[property] !== undefined &&
          node.tokenBindings?.[property] === undefined,
      )
    )
      result = withShownValue(result, node, key);

    if (result[key] === undefined) continue;

    for (const property of properties) {
      const id = node.tokenBindings?.[property];

      if (id !== undefined) links[property] = id;
    }
  }

  return withTokenLinks(result, links);
}

function resolveTokenLinks(layer: Layer, override: SlotOverrides): Layer {
  const links: Partial<Record<TokenBindingProperty, ThemeTokenId>> = { ...layer.tokenBindings };
  let result = layer;

  for (const key of valuesWithLinks) {
    if (override[key] === undefined) continue;

    for (const property of linksOfValue[key]) delete links[property];
  }

  for (const property of tokenBindingProperties) {
    const id = override.tokenBindings?.[property];

    if (id === undefined) continue;

    if (id === null) delete links[property];
    else {
      links[property] = id;
      const number = numberProperties.find((key) => key === property);

      if (number !== undefined) result = detachNumber(result, number);
    }
  }

  return Object.keys(links).length === 0
    ? Struct.omit(result, ["tokenBindings"])
    : { ...result, tokenBindings: links };
}

function capture(before: Layer, node: Layer, existing: SlotOverrides): SlotOverrides {
  let result = existing;

  if (before.text !== node.text || !Equal.equals(before.runs, node.runs))
    result = { ...result, text: node.text, runs: node.runs ?? [] };

  if (before.hidden !== node.hidden) result = { ...result, hidden: node.hidden };

  if (before.opacity !== node.opacity) result = { ...result, opacity: node.opacity };
  const fill = Struct.pick(node, paints);

  if (!Equal.equals(Struct.pick(before, paints), fill)) result = { ...result, fill };
  const typography = Struct.pick(node, typeFields);

  if (!Equal.equals(Struct.pick(before, typeFields), typography))
    result = { ...result, typography };

  if (!Equal.equals(before.exports ?? [], node.exports ?? []))
    result = { ...result, exports: node.exports ?? [] };

  return captureTokenLinks(before, node, result);
}

function resolve(node: Layer, override: SlotOverrides | undefined): Layer {
  if (!override) return node;
  const { fill, typography, exports, tokenBindings: _links, ...rest } = override;
  let result = { ...node, ...rest };

  if (override.text !== undefined && override.runs === undefined && node.runs !== undefined)
    result = { ...result, runs: applyTextEdit(node.text, override.text, node.runs) };

  if (fill) result = { ...Struct.omit(result, paints), ...fill };

  if (typography && node.kind === "Text")
    result = { ...Struct.omit(result, typeFields), ...typography };

  if (exports !== undefined) result = { ...result, exports };

  return resolveTokenLinks(result, override);
}

function collectOverrides(
  branch: readonly Layer[],
  main: Layer,
  before: ReadonlyMap<LayerId, Layer>,
): Overrides {
  const edits = new Map<LayerId, SlotOverrides>();

  for (const node of branch) {
    const prior = before.get(node.id);

    if (!prior) continue;
    const slot = node.sourceNodeId ?? main.id;
    const value = capture(prior, node, branch[0]?.overrides?.[slot] ?? {});

    if (Object.keys(value).length > 0) edits.set(slot, value);
  }

  return { ...branch[0]?.overrides, ...Object.fromEntries(edits) };
}

function cloneInstance(
  instance: Layer,
  main: Layer,
  source: readonly Layer[],
  previous: readonly Layer[],
  overrides: Overrides,
  fresh: (slot: LayerId) => LayerId,
): Layer[] {
  const current = new Map(previous.map((layer) => [layer.sourceNodeId, layer]));
  const ids = new Map<LayerId, LayerId>();
  const result: Layer[] = [];

  for (const layer of source) {
    if (result.length === 0) {
      ids.set(layer.id, instance.id);

      const root = {
        ...Struct.omit(ordinaryLayer(layer), ["pins", "gridCell"]),
        ...Struct.pick(instance, [
          "id",
          "name",
          "parent",
          "x",
          "y",
          "rotation",
          "pins",
          "gridCell",
          "locked",
          "instanceOf",
          "variantProps",
          "slotId",
        ]),
        overrides,
      };

      result.push(resolve(root, overrides[main.id]));
      continue;
    }

    const slot = layer.slotId ?? layer.id;
    const old = current.get(slot);
    const id = old?.id ?? fresh(slot);
    const parent = layer.parent === null ? undefined : ids.get(layer.parent);

    if (!parent) continue;
    ids.set(layer.id, id);
    const child = { ...ordinaryLayer(layer), id, parent, sourceNodeId: slot };
    result.push(resolve(old?.slotId ? { ...child, slotId: old.slotId } : child, overrides[slot]));
  }

  return result;
}

function replaceBranches(
  file: DesignFile,
  replacements: ReadonlyMap<LayerId, readonly Layer[]>,
): DesignFile {
  const pages = Arr.map(file.pages, (page) => {
    const replaced = new Set<LayerId>();
    const layers: Layer[] = [];

    for (const node of page.layers) {
      if (node.parent !== null && replaced.has(node.parent)) {
        replaced.add(node.id);
        continue;
      }

      const branch = replacements.get(node.id);

      if (branch) {
        replaced.add(node.id);

        for (const item of branch) layers.push(item);
      } else layers.push(node);
    }

    return replaced.size === 0 ? page : { ...page, layers };
  });

  return { ...file, pages };
}

/** Freeze a rendered branch in place, retaining every layer ID and resolved style. */
export function detachInstance(file: DesignFile, id: LayerId): DesignFile {
  const branch = indexBranches(file)(id);

  if (!branch?.[0]?.instanceOf) return file;

  return replaceBranches(file, new Map([[id, branch.map(ordinaryLayer)]]));
}

/**
 * Resolve inner sets first so outer slots see the final nested tree. Compare only the
 * user's pre-resolution edits with the last snapshot, never two inherited versions.
 * Invalid structural moves (including cycles) leave the previous revision intact.
 */
export function propagateComponents(edited: DesignFile, previous: DesignFile): DesignFile {
  if (
    !edited.pages.some((page) =>
      page.layers.some(
        (node) => node.componentId ?? node.variantOf ?? node.instanceOf ?? node.sourceNodeId,
      ),
    )
  )
    return edited;

  // From here a layer names a token only when its value comes from that token.
  const file = reconcileTokens(edited, previous);
  const index = componentIndex(file.pages);

  if (!index) return previous;

  const before = new Map(
    previous.pages.flatMap((page) => page.layers.map((node) => [node.id, node] as const)),
  );

  const taken = new Set(file.pages.flatMap((page) => page.layers.map((node) => node.id)));
  const instances = new Map<ComponentId, Layer[]>();
  const orphans = new Map<LayerId, readonly Layer[]>();
  const branch = indexBranches(file);

  for (const page of file.pages) {
    for (const node of page.layers) {
      const target = node.instanceOf ?? node.variantOf;

      if (!target) continue;

      if (!index.mains.has(target)) {
        const frozen = branch(node.id) ?? [];
        orphans.set(
          node.id,
          node.instanceOf
            ? frozen.map(ordinaryLayer)
            : frozen.map((item) =>
                item.id === node.id ? ordinaryLayer(item) : Struct.omit(item, ["slotId"]),
              ),
        );
      } else if (node.instanceOf) {
        const group = instances.get(target) ?? [];
        group.push(node);
        instances.set(target, group);
      }
    }
  }

  let next = orphans.size === 0 ? file : replaceBranches(file, orphans);

  for (const id of index.ordered) {
    const group = instances.get(id);
    const main = index.mains.get(id);

    if (!main || !group) continue;
    const lookup = indexBranches(next);
    const replacements = new Map<LayerId, readonly Layer[]>();

    for (const instance of group) {
      const old = lookup(instance.id) ?? [];

      if (old.slice(1).some((node) => node.sourceNodeId === undefined)) return previous;

      const variant = index.variants
        .get(id)
        ?.find((frame) => matches(main, frame, instance.variantProps ?? {}));

      const source = lookup(variant?.id ?? main.id);

      if (!source) return previous;
      const overrides = collectOverrides(old, main, before);
      const root = variant ? instance : Struct.omit(instance, ["variantProps"]);

      const resolved = cloneInstance(root, main, source, old, overrides, (slot) => {
        const base = instance.id + "/" + slot;
        let key = LayerId.make(base);

        while (taken.has(key)) key = LayerId.make(key + "-");
        taken.add(key);

        return key;
      });

      replacements.set(instance.id, resolved);
    }

    next = replaceBranches(next, replacements);
  }

  // A main and its instances can sit in different theme modes.
  const settled = followTokens(
    next,
    (layer) => layer.instanceOf !== undefined || layer.sourceNodeId !== undefined,
  );

  return validComponents(settled.pages) ? settled : previous;
}

function withoutLostToken(value: SlotOverrides, layer: Layer): SlotOverrides {
  const { fill, typography, tokenBindings } = value;
  let next = value;

  if (fill?.fillToken !== undefined && layer.fillToken === undefined)
    next = { ...next, fill: Struct.omit(fill, ["fillToken"]) };

  if (typography?.typographyToken !== undefined && layer.typographyToken === undefined)
    next = { ...next, typography: Struct.omit(typography, ["typographyToken"]) };

  const lost = tokenBindingProperties.filter(
    (property) =>
      tokenBindings?.[property] != null && layer.tokenBindings?.[property] === undefined,
  );

  if (lost.length === 0) return next;

  for (const key of valuesWithLinks) {
    if (linksOfValue[key].some((property) => lost.includes(property)))
      next = withShownValue(next, layer, key);
  }

  return withTokenLinks(next, {
    ...next.tokenBindings,
    ...Object.fromEntries(lost.map((property) => [property, null])),
  });
}

/**
 * Drop token links from overrides whose layer no longer has them.
 *
 * An override is captured before a changed value is detached from its token, so it can still name
 * the token. A shared room rebuilds instances from overrides and trusts tokens over saved values,
 * so such an override would put the token's value back.
 */
export function dropLostOverrideTokens(file: DesignFile): DesignFile {
  const roots = file.pages.flatMap((page) =>
    page.layers.filter((layer) =>
      Object.values(layer.overrides ?? {}).some(
        ({ fill, typography, tokenBindings }) =>
          fill?.fillToken !== undefined ||
          typography?.typographyToken !== undefined ||
          tokenBindings !== undefined,
      ),
    ),
  );

  if (roots.length === 0) return file;
  const branch = indexBranches(file);

  const mains = new Map(
    file.pages.flatMap((page) => page.layers.map((layer) => [layer.componentId, layer.id])),
  );

  const repaired = new Map<LayerId, Overrides>();

  for (const root of roots) {
    const slots = new Map(branch(root.id)?.map((layer) => [layer.sourceNodeId, layer]));
    // The root's own override is stored under its main component's layer ID.
    slots.set(mains.get(root.instanceOf), root);
    let changed = false;
    const next: Record<LayerId, SlotOverrides> = {};

    for (const [key, value] of Object.entries(root.overrides ?? {})) {
      const slot = LayerId.make(key);
      const layer = slots.get(slot);
      const kept = layer === undefined ? value : withoutLostToken(value, layer);
      next[slot] = kept;
      changed ||= kept !== value;
    }

    if (changed) repaired.set(root.id, next);
  }

  if (repaired.size === 0) return file;

  const pages = Arr.map(file.pages, (page) => ({
    ...page,
    layers: page.layers.map((layer) => {
      const overrides = repaired.get(layer.id);

      return overrides === undefined ? layer : { ...layer, overrides };
    }),
  }));

  return { ...file, pages };
}

/** Mutations address frames by layer ID. New frames are placed on the active page. */
export type ComponentCommand =
  | { kind: "promote" | "detach"; id: LayerId }
  | {
      kind: "instantiate";
      id: LayerId;
      source: LayerId;
      parent: LayerId | null;
      x: number;
      y: number;
    }
  | {
      kind: "variant";
      id: LayerId;
      source: LayerId;
      axis: string;
      option: string;
      defaultValue: string;
    }
  | { kind: "property"; id: LayerId; property: ComponentProp }
  | { kind: "option"; id: LayerId; axis: ComponentPropId; value: string }
  | { kind: "switch"; id: LayerId; frame: LayerId }
  | { kind: "override"; id: LayerId; slot: LayerId; value: SlotOverrides }
  | { kind: "reset"; id: LayerId; field?: { slot: LayerId; key: keyof SlotOverrides } }
  | {
      kind: "resetSlots";
      id: LayerId;
      slots?: readonly LayerId[];
      keys?: readonly (keyof SlotOverrides)[];
    }
  | { kind: "link"; id: LayerId; link: ComponentLink | null };

class ComponentError extends Schema.TaggedError<
  ComponentError,
  { readonly brand: unique symbol }
>()("ComponentError", { reason: Schema.String }) {}

function revise(file: DesignFile, layer: Layer): DesignFile {
  return {
    ...file,
    pages: Arr.map(file.pages, (page) =>
      page.layers.some((node) => node.id === layer.id)
        ? { ...page, layers: page.layers.map((node) => (node.id === layer.id ? layer : node)) }
        : page,
    ),
  };
}

function append(file: DesignFile, layers: readonly Layer[]): DesignFile {
  return {
    ...file,
    pages: Arr.map(file.pages, (page) =>
      page.id === file.activePageId ? { ...page, layers: [...page.layers, ...layers] } : page,
    ),
  };
}

function variantCopy(source: readonly Layer[], root: Layer): Layer[] {
  const copies = [root];
  const ids = new Map<LayerId, LayerId>();

  for (const node of source) {
    if (node === source[0]) {
      ids.set(node.id, root.id);
      continue;
    }

    const parent = node.parent === null ? undefined : ids.get(node.parent);

    if (!parent) continue;
    const id = LayerId.make(root.id + "/" + node.id);
    ids.set(node.id, id);
    const content = node.componentId || node.variantOf ? ordinaryLayer(node) : node;
    copies.push({ ...content, id, parent, slotId: node.slotId ?? node.id });
  }

  return copies;
}

function setProperty(main: Layer, property: ComponentProp): Layer {
  const props = main.componentProps ?? [];

  const componentProps = props.some((prop) => prop.id === property.id)
    ? props.map((prop) => (prop.id === property.id ? property : prop))
    : [...props, property];

  return { ...main, componentProps };
}

/** A value that goes back to the main component also gets the main component's token links. */
function withoutFields(
  value: SlotOverrides,
  keys: readonly (keyof SlotOverrides)[],
): SlotOverrides {
  const links = valuesWithLinks
    .filter((key) => keys.includes(key))
    .flatMap((key) => linksOfValue[key]);

  return Struct.omit(
    withoutTokenLinks(value, links),
    keys.includes("text") ? [...keys, "runs"] : keys,
  );
}

function reset(
  overrides: Overrides,
  field: { slot: LayerId; key: keyof SlotOverrides },
): Overrides {
  const { slot, key } = field;
  const rest = withoutFields(overrides[slot] ?? {}, [key]);

  return Object.keys(rest).length === 0
    ? Struct.omit(overrides, [slot])
    : { ...overrides, [slot]: rest };
}

function resetSlots(
  overrides: Overrides,
  slots: readonly LayerId[],
  keys: readonly (keyof SlotOverrides)[] | undefined,
): Overrides {
  let next = overrides;

  for (const slot of slots) {
    const existing = next[slot];

    if (existing === undefined) continue;

    if (keys === undefined) {
      next = Struct.omit(next, [slot]);
      continue;
    }

    const rest = withoutFields(existing, keys);
    next = Object.keys(rest).length === 0 ? Struct.omit(next, [slot]) : { ...next, [slot]: rest };
  }

  return next;
}

function edit(file: DesignFile, command: ComponentCommand): DesignFile | undefined {
  const lookup = indexBranches(file);
  const node = lookup(command.id)?.[0];

  if (command.kind === "instantiate" || command.kind === "variant") {
    const branch = lookup(command.source);
    const source = branch?.[0];
    const id = source?.componentId ?? source?.variantOf;

    if (node || !branch || !source || !id) return undefined;
    const main = componentIndex(file.pages)?.mains.get(id);

    if (!main) return undefined;

    if (command.kind === "instantiate") {
      const { x, y, parent } = command;
      const frame = Struct.omit(ordinaryLayer(source), ["pins", "gridCell"]);

      return append(file, [
        {
          ...frame,
          id: command.id,
          instanceOf: id,
          parent,
          x,
          y,
          variantProps: source.variantProps ?? {},
          name: main.name + " instance",
        },
      ]);
    }

    const name = command.axis.trim();
    const option = command.option.trim();
    const existing = main.componentProps?.find((prop) => prop.name === name);

    if (existing && existing.kind !== "variant") return undefined;

    const axis =
      existing ??
      ({
        kind: "variant",
        name,
        id: ComponentPropId.make(command.id),
        defaultValue: command.defaultValue.trim(),
      } as const);

    const siblings = file.pages
      .flatMap((page) => page.layers)
      .filter(
        (layer) =>
          layer.parent === source.parent && (layer.componentId === id || layer.variantOf === id),
      );

    const y =
      siblings.reduce(
        (bottom, layer) => Math.max(bottom, layer.y + layer.height),
        source.y + source.height,
      ) + 32;

    const frame = {
      ...ordinaryLayer(source),
      id: command.id,
      variantOf: id,
      variantId: VariantId.make(command.id),
      variantProps: { ...source.variantProps, [axis.id]: option },
      name: main.name + " · " + option,
      y,
    };

    return append(revise(file, setProperty(main, axis)), variantCopy(branch, frame));
  }

  if (!node || node.kind !== "Frame" || node.group || node.sourceNodeId) return undefined;

  switch (command.kind) {
    case "promote":
      if (node.componentId || node.instanceOf || node.variantOf) return undefined;

      return revise(file, { ...node, componentId: ComponentId.make(node.id) });
    case "property": {
      const prop = command.property;

      if (!node.componentId) return undefined;

      if (prop.kind !== "variant") {
        if (
          node.componentProps?.some(
            (item) => item.id !== prop.id && item.kind === prop.kind && item.slot === prop.slot,
          ) === true
        )
          return undefined;

        const child = lookup(node.id)?.find((candidate) => candidate.id === prop.slot);

        if (!child || (prop.kind === "text" && child.kind !== "Text")) return undefined;
      }

      return revise(file, setProperty(node, prop));
    }

    case "option": {
      const { axis, value } = command;
      const target = node.variantOf ?? node.componentId;

      if (!target) return undefined;
      const main = componentIndex(file.pages)?.mains.get(target);
      const prop = main?.componentProps?.find((item) => item.id === axis);

      if (!main || prop?.kind !== "variant") return undefined;
      const prior = variantValue(node, prop);

      const pages = Arr.map(file.pages, (page) => ({
        ...page,
        layers: page.layers.map((layer) => {
          if (layer.componentId === target && prior === prop.defaultValue)
            return setProperty(layer, { ...prop, defaultValue: value });

          if (
            (layer.variantOf === target || layer.instanceOf === target) &&
            layer.variantProps?.[axis] === prior
          )
            return { ...layer, variantProps: { ...layer.variantProps, [axis]: value } };

          return layer;
        }),
      }));

      return { ...file, pages };
    }

    case "switch": {
      const frame = lookup(command.frame)?.[0];

      if (!node.instanceOf || !frame || (frame.componentId ?? frame.variantOf) !== node.instanceOf)
        return undefined;

      return revise(file, { ...node, variantProps: frame.variantProps ?? {} });
    }

    case "override": {
      if (!node.instanceOf) return undefined;
      const slot = command.slot;
      const main = componentIndex(file.pages)?.mains.get(node.instanceOf);

      const target =
        slot === main?.id ? node : lookup(node.id)?.find((child) => child.sourceNodeId === slot);

      if (
        !target ||
        (target.kind !== "Text" &&
          (command.value.text !== undefined || command.value.typography !== undefined))
      )
        return undefined;

      const replaced = valuesWithLinks
        .filter((key) => command.value[key] !== undefined)
        .flatMap((key) => linksOfValue[key]);

      const prior = withoutTokenLinks(node.overrides?.[slot] ?? {}, replaced);

      let value: SlotOverrides = withTokenLinks(
        { ...prior, ...command.value },
        { ...prior.tokenBindings, ...command.value.tokenBindings },
      );

      if (
        command.value.text !== undefined &&
        command.value.runs === undefined &&
        target.runs !== undefined
      )
        value = { ...value, runs: applyTextEdit(target.text, command.value.text, target.runs) };

      return revise(file, {
        ...node,
        overrides: { ...node.overrides, [slot]: value },
      });
    }

    case "reset":
      if (!node.instanceOf) return undefined;

      return revise(
        file,
        command.field
          ? { ...node, overrides: reset(node.overrides ?? {}, command.field) }
          : Struct.omit(node, ["overrides", "variantProps"]),
      );
    case "resetSlots": {
      if (!node.instanceOf) return undefined;
      const main = componentIndex(file.pages)?.mains.get(node.instanceOf);
      const branch = lookup(node.id);

      if (!main || !branch) return undefined;

      if (command.slots !== undefined) {
        const valid = new Set<LayerId>([main.id]);

        for (const item of branch) {
          if (item.sourceNodeId !== undefined) valid.add(item.sourceNodeId);
        }

        if (command.slots.some((slot) => !valid.has(slot))) return undefined;
      }

      const current = node.overrides ?? {};
      const targets = command.slots ?? Struct.keys(current);
      const next = resetSlots(current, targets, command.keys);

      return revise(
        file,
        Object.keys(next).length === 0
          ? Struct.omit(node, ["overrides"])
          : { ...node, overrides: next },
      );
    }

    case "link":
      if (!node.componentId) return undefined;

      return revise(
        file,
        command.link === null
          ? Struct.omit(node, ["componentLink"])
          : { ...node, componentLink: command.link },
      );
    case "detach":
      return node.instanceOf ? detachInstance(file, node.id) : undefined;
  }

  return command satisfies never;
}

/** Validate the entire transition before exposing a revision to history or autosave. */
export const changeComponent = Effect.fn("components.change")(function* (
  file: DesignFile,
  command: ComponentCommand,
) {
  const edited = edit(file, command);

  if (!edited)
    return yield* new ComponentError({ reason: "Choose a compatible component and layer." });
  const ids = new Set<LayerId>();
  const isLayer = Schema.is(Layer);

  for (const page of edited.pages) {
    if (!validTree(page))
      return yield* new ComponentError({ reason: "Choose a frame on the current page." });

    for (const layer of page.layers) {
      if (ids.has(layer.id) || !isLayer(layer))
        return yield* new ComponentError({
          reason: "Use a unique ID and a nonempty name and option.",
        });
      ids.add(layer.id);
    }
  }

  const result = propagateComponents(edited, file);

  if (result === file)
    return yield* new ComponentError({
      reason: "Check for a circular link or a duplicate property or variant.",
    });

  return result;
});
