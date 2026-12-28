import { applyTextEdit } from "./rich-text.ts";
import { Array as Arr, Effect, Equal, Predicate, Result, Schema, Struct } from "effect";
import { borderInsets } from "./borders.ts";
import { branchReader, indexBranches } from "./copy.ts";
import { flowAxis } from "./layer-style.ts";
import { isBaselineAlign, setLayoutDirection, type FrameLayout, type RowAlign } from "./layout.ts";
import {
  assignNumber,
  detachNumber,
  followThemeTokens,
  followTokens,
  reconcileTokens,
} from "./token-links.ts";
import {
  ComponentId,
  ComponentPropId,
  ContentSlotName,
  LayerId,
  VariantId,
  type BorderEdge,
  canBindTokenProperty,
  canSize,
  type ComponentLink,
  type ComponentProp,
  type GridDefinition,
  isUsablePropName,
  Layer,
  layerModes,
  type LayerSizing,
  type LayoutOverrides,
  numberProperties,
  numberValue,
  type NumberVariable,
  type NumberVariableId,
  type PaddingOverride,
  type SlotNumberProperty,
  type SlotTokenProperty,
  textTokenBindingProperties,
  type ThemeModeId,
  type ThemeToken,
  type ThemeTokenId,
  tokenBindingKind,
  tokenBindingProperties,
  tokenValue,
  validTree,
  ordinaryLayer,
  type SlotOverrides,
} from "./model.ts";
import { styleShift } from "./flow-styles.ts";
import { visibleOutline } from "./outline.ts";
import { normalizeOtherStylesDisabled } from "./other-styles.ts";
import type { DesignFile } from "./pages.ts";
import { textStrokeOrderOf, visibleStroke } from "./paints.ts";
import {
  alignColorTokens,
  hasOverrideColorLinks,
  lostBorderColorLinks,
  lostFillColorLinks,
  lostRunColorLinks,
  lostShadowColorLinks,
  lostUnderlineColorLink,
} from "./color-links.ts";
import {
  knownInstance,
  rememberInstance,
  sameItems,
  sameOrNext,
  type InstanceInputs,
} from "./settled-instances.ts";
import { nameFromText } from "./text-names.ts";
import {
  applyMatrix,
  decomposeOrthogonal,
  invertOrthogonal,
  layerMatrix,
  mulMatrix,
} from "./transforms.ts";
import { typographyOf } from "./typography.ts";
import {
  atSize,
  fixedSizing,
  followParent,
  freezeFill,
  parentContentBox,
  settleFitted,
  unmeasured,
  updateLayers,
  type ParentResize,
  type Shown,
} from "./resize.ts";
import { stackBoxes, type Box } from "./stack-boxes.ts";
import {
  axisFields,
  pinAxes,
  scalePinInsets,
  stretchShares,
  withShares,
  type PinAxis,
} from "./stretch.ts";

type Selection = NonNullable<Layer["variantProps"]>;

type Overrides = NonNullable<Layer["overrides"]>;

type Pages = readonly Pick<DesignFile["pages"][number], "layers">[];

/** Name of the default component content slot (maps to JSX `children`). */
export const defaultContentSlot = "children";

/** Whether `layer` is an own content slot frame declared inside a main component or variant. */
export function isOwnContentSlot(layer: Layer): boolean {
  return layer.contentSlot !== undefined && layer.sourceNodeId === undefined;
}

/** Whether `layer` is a projected content slot container inside a component instance. */
export function isInstanceContentSlot(layer: Layer): boolean {
  return layer.contentSlot !== undefined && layer.sourceNodeId !== undefined;
}

/**
 * Find the instance root that directly owns `layer` as structural content.
 * Ordinary layers placed inside a filled content slot return `undefined`.
 */
export function enclosingInstanceOf(
  byId: ReadonlyMap<LayerId, Layer>,
  layer: Layer,
): Layer | undefined {
  if (layer.instanceOf !== undefined) return layer;

  if (layer.sourceNodeId === undefined) return undefined;
  let cursor = layer.parent;

  while (cursor !== null) {
    const parent = byId.get(cursor);

    if (parent === undefined) return undefined;

    if (parent.instanceOf !== undefined) return parent;

    if (parent.sourceNodeId === undefined) return undefined;
    cursor = parent.parent;
  }

  return undefined;
}

/**
 * Return the owning main component or variant frame when `layer` can be marked or unmarked as a
 * content slot, or `undefined` otherwise.
 */
export function canBeContentSlot(
  byId: ReadonlyMap<LayerId, Layer>,
  layer: Layer,
): Layer | undefined {
  if (
    layer.kind !== "Frame" ||
    layer.group === true ||
    layer.parent === null ||
    layer.componentId !== undefined ||
    layer.variantOf !== undefined ||
    layer.instanceOf !== undefined ||
    layer.sourceNodeId !== undefined
  )
    return undefined;

  let cursor: LayerId | null = layer.parent;

  while (cursor !== null) {
    const parent = byId.get(cursor);

    if (parent === undefined) return undefined;

    if (parent.componentId !== undefined || parent.variantOf !== undefined) return parent;

    if (isOwnContentSlot(parent)) return undefined;
    cursor = parent.parent;
  }

  return undefined;
}

const slotNameTaken = "This component already has a slot with that name.";

const slotNameIsProperty = "This component already has a property with that name.";

const slotInSlot = "This frame has a slot inside. A slot cannot contain another slot.";

/**
 * Say why the slots of a component cannot work, for callers that get a whole component at once.
 *
 * @param branch - The main component or a variant, with everything in it.
 */
export function contentSlotProblem(branch: readonly Layer[]): string | undefined {
  const [root, ...parts] = branch;

  if (root === undefined) return undefined;

  if (root.contentSlot !== undefined)
    return (
      "The outermost element is the component itself, so it cannot be the slot “" +
      root.contentSlot +
      "”. Put the slot in an element inside it."
    );

  const byId = new Map(branch.map((layer) => [layer.id, layer]));
  const names = new Set<string>();
  const props = new Set((root.componentProps ?? []).map(({ name }) => name.toLowerCase()));

  for (const layer of parts) {
    if (layer.contentSlot === undefined || layer.sourceNodeId !== undefined) continue;
    const name = layer.contentSlot.toLowerCase();
    const inside = framesAround(byId, layer.parent);

    if (layer.kind !== "Frame" || layer.group === true || layer.instanceOf !== undefined)
      return "The slot “" + layer.contentSlot + "” has to be a plain frame.";

    if (inside.some(isOwnContentSlot)) return slotInSlot;

    if (inside.some(({ instanceOf }) => instanceOf !== undefined))
      return (
        "The slot “" +
        layer.contentSlot +
        "” is inside an instance of another component. Put it in an element of this component."
      );

    if (names.has(name)) return slotNameTaken;

    if (props.has(name)) return slotNameIsProperty;
    names.add(name);
  }

  return undefined;
}

/** Return the own content slot frames of a component or variant branch. */
export function contentSlotFrames(branch: readonly Layer[]): readonly Layer[] {
  const root = branch[0];

  if (root === undefined) return [];
  const nested = new Set<LayerId>();
  const result: Layer[] = [];

  for (const node of branch.slice(1)) {
    if (node.parent !== null && nested.has(node.parent)) {
      nested.add(node.id);
      continue;
    }

    if (node.instanceOf !== undefined) {
      nested.add(node.id);
      continue;
    }

    if (isOwnContentSlot(node)) result.push(node);
  }

  return result;
}

/**
 * Return the instance root and its own projected structural layers, stopping before any custom
 * layers placed inside filled content slots.
 */
export function instanceStructure(branch: readonly Layer[]): readonly Layer[] {
  const root = branch[0];

  if (root?.instanceOf === undefined) return [];
  const structure = new Set<LayerId>([root.id]);
  const result: Layer[] = [root];

  for (const node of branch.slice(1)) {
    if (node.parent !== null && structure.has(node.parent) && node.sourceNodeId !== undefined) {
      structure.add(node.id);
      result.push(node);
    }
  }

  return result;
}

/** Return the projected content slot frames directly owned by an instance branch. */
export function instanceContentSlots(branch: readonly Layer[]): readonly Layer[] {
  return instanceStructure(branch).filter(isInstanceContentSlot);
}

function camelCaseSlot(name: string): string {
  const parts = name
    .replaceAll(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);

  if (parts.length === 0) return "slot";
  const [first, ...rest] = parts;
  const head = (first ?? "slot").toLowerCase();
  const tail = rest.map((part) => (part[0]?.toUpperCase() ?? "") + part.slice(1)).join("");
  const combined = head + tail;

  return /^[A-Za-z_$]/.test(combined) ? combined : "slot" + combined;
}

/** Pick a unique default content slot name for a frame inside a component or variant. */
export function nextContentSlotName(file: DesignFile, owner: Layer, frameName: string): string {
  const branch = indexBranches(file)(owner.id) ?? [owner];
  const taken = new Set<string>();

  for (const slotFrame of contentSlotFrames(branch)) {
    if (slotFrame.contentSlot !== undefined) taken.add(slotFrame.contentSlot.toLowerCase());
  }

  const componentId = owner.componentId ?? owner.variantOf;

  const main =
    componentId === undefined
      ? undefined
      : file.pages
          .flatMap((page) => page.layers)
          .find((layer) => layer.componentId === componentId);

  for (const prop of main?.componentProps ?? []) taken.add(prop.name.toLowerCase());

  if (!taken.has(defaultContentSlot)) return defaultContentSlot;
  const name = camelCaseSlot(frameName);
  const base = isUsablePropName(name) ? name : name + "Slot";

  if (!taken.has(base.toLowerCase())) return base;
  let suffix = 2;

  while (taken.has((base + String(suffix)).toLowerCase())) suffix += 1;

  return base + String(suffix);
}

/**
 * Whether resetting content slots on `instanceId` (or a single `slotLayerId` inside it) would
 * change the rendered content of any targeted slot.
 */
export function canResetContentSlots(
  file: DesignFile,
  instanceId: LayerId,
  slotLayerId?: LayerId,
): boolean {
  const lookup = indexBranches(file);
  const branch = lookup(instanceId);
  const root = branch?.[0];

  if (!root?.instanceOf || !branch) return false;
  const index = componentIndex(file.pages);
  const main = index?.mains.get(root.instanceOf);

  if (!main || !index) return false;

  const variant = index.variants
    .get(root.instanceOf)
    ?.find((frame) => matches(main, frame, root.variantProps ?? {}));

  const source = lookup(variant?.id ?? main.id) ?? [];
  const sourceChildren = new Map<LayerId, Layer[]>();

  for (const item of source) {
    if (item.parent === null) continue;
    const siblings = sourceChildren.get(item.parent) ?? [];
    siblings.push(item);
    sourceChildren.set(item.parent, siblings);
  }

  const branchChildren = new Map<LayerId, Layer[]>();

  for (const item of branch) {
    if (item.parent === null) continue;
    const siblings = branchChildren.get(item.parent) ?? [];
    siblings.push(item);
    branchChildren.set(item.parent, siblings);
  }

  const targets = instanceContentSlots(branch).filter(
    (slotFrame) => slotLayerId === undefined || slotFrame.id === slotLayerId,
  );

  for (const slotFrame of targets) {
    const direct = branchChildren.get(slotFrame.id) ?? [];

    if (direct.some((child) => child.sourceNodeId === undefined)) return true;

    if (slotFrame.contentSlotCleared === true) {
      const sourceSlot =
        source.find((item) => (item.slotId ?? item.id) === slotFrame.sourceNodeId) ??
        source.find(
          (item) =>
            isOwnContentSlot(item) &&
            item.contentSlot?.toLowerCase() === slotFrame.contentSlot?.toLowerCase(),
        );

      if (sourceSlot !== undefined && (sourceChildren.get(sourceSlot.id)?.length ?? 0) > 0)
        return true;
    }
  }

  return false;
}

/** Read the option for this axis, including a set's default on older variants. */
export function variantValue(
  frame: Layer,
  axis: Extract<ComponentProp, { kind: "variant" }>,
): string {
  return frame.variantProps?.[axis.id] ?? axis.defaultValue;
}

/** Whether an instance has stored overrides or a non-default variant selection. */
export function isInstanceModified(layer: Layer): boolean {
  return (
    layer.instanceOf !== undefined &&
    (layer.variantProps !== undefined || Object.keys(layer.overrides ?? {}).length > 0)
  );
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

  const reachable = new Map<ComponentId, ReadonlySet<ComponentId>>();

  for (const id of mains.keys()) {
    const seen = new Set<ComponentId>([id]);

    for (const current of seen) {
      for (const dep of dependencies.get(current) ?? []) seen.add(dep);
    }

    reachable.set(id, seen);
  }

  return { mains, variants, ordered, reachable };
}

/** For every component in `pages`, compute itself plus all components transitively referenced inside it. */
export function reachableComponents(
  pages: Pages,
): ReadonlyMap<ComponentId, ReadonlySet<ComponentId>> {
  const dependencies = new Map<ComponentId, Set<ComponentId>>();
  const owners = new Map<LayerId, ComponentId>();
  const allComponents = new Set<ComponentId>();

  for (const page of pages) {
    for (const node of page.layers) {
      const parent = node.parent === null ? undefined : owners.get(node.parent);
      const own = node.componentId ?? node.variantOf;
      const target = own ?? node.instanceOf;

      if (node.componentId !== undefined) allComponents.add(node.componentId);

      if (parent !== undefined && target !== undefined) {
        const edges = dependencies.get(parent) ?? new Set<ComponentId>();
        edges.add(target);
        dependencies.set(parent, edges);
      }

      const owner = own ?? parent;

      if (owner !== undefined) owners.set(node.id, owner);
    }
  }

  const result = new Map<ComponentId, ReadonlySet<ComponentId>>();

  for (const id of allComponents) {
    const seen = new Set<ComponentId>([id]);

    for (const current of seen) {
      for (const dep of dependencies.get(current) ?? []) seen.add(dep);
    }

    result.set(id, seen);
  }

  return result;
}

/** Accepted pages by the layers of the first one. Saving an edit checks the same layers again. */
const acceptedPages = new WeakMap<readonly Layer[], readonly (readonly Layer[])[]>();

/** Check references and reject recursive expansion before accepting a stored file. */
export function validComponents(pages: Pages): boolean {
  const all = pages.map(({ layers }) => layers);
  const [first] = all;

  if (first === undefined) return checkComponents(pages);

  if (sameItems(acceptedPages.get(first) ?? [], all)) return true;
  const valid = checkComponents(pages);

  if (valid) acceptedPages.set(first, all);

  return valid;
}

function checkComponents(pages: Pages): boolean {
  const index = componentIndex(pages);

  if (!index) return false;

  if (index.mains.size === 0)
    return pages.every((page) =>
      page.layers.every(
        (layer) =>
          !layer.variantOf &&
          !layer.instanceOf &&
          !layer.sourceNodeId &&
          layer.contentSlot === undefined &&
          layer.contentSlotCleared === undefined,
      ),
    );

  const children = new Map<LayerId, Layer[]>();
  const projected = new Map<LayerId, Layer>();
  const ownSlotParents = new Set<LayerId>();

  for (const page of pages) {
    for (const layer of page.layers) {
      if (layer.parent === null) continue;
      const siblings = children.get(layer.parent) ?? [];
      siblings.push(layer);
      children.set(layer.parent, siblings);
    }
  }

  const slotNamesByOwner = new Map<LayerId, Set<string>>();

  for (const page of pages) {
    const ancestorComponents = new Map<LayerId, ReadonlySet<ComponentId>>();
    const ownComponentFrame = new Map<LayerId, LayerId>();
    const insideOwnSlot = new Set<LayerId>();

    for (const layer of page.layers) {
      const parentAncestors =
        layer.parent === null ? undefined : ancestorComponents.get(layer.parent);

      const targetComponent = layer.componentId ?? layer.variantOf ?? layer.instanceOf;

      if (targetComponent !== undefined) {
        const reached = index.reachable.get(targetComponent);

        if (parentAncestors !== undefined) {
          if (parentAncestors.has(targetComponent)) return false;

          if (reached !== undefined) {
            for (const dep of reached) {
              if (parentAncestors.has(dep)) return false;
            }
          }
        }

        const nextAncestors = new Set(parentAncestors ?? []);
        nextAncestors.add(targetComponent);
        ancestorComponents.set(layer.id, nextAncestors);
      } else if (parentAncestors !== undefined) {
        ancestorComponents.set(layer.id, parentAncestors);
      }

      if (layer.componentId !== undefined || layer.variantOf !== undefined) {
        ownComponentFrame.set(layer.id, layer.id);
      } else if (layer.instanceOf === undefined && layer.parent !== null) {
        const inheritedOwner = ownComponentFrame.get(layer.parent);

        if (inheritedOwner !== undefined) ownComponentFrame.set(layer.id, inheritedOwner);
      }

      const parentInOwnSlot = layer.parent !== null && insideOwnSlot.has(layer.parent);

      if (layer.contentSlot !== undefined && layer.sourceNodeId === undefined) {
        const ownerFrameId = ownComponentFrame.get(layer.id);

        if (ownerFrameId === undefined || parentInOwnSlot) return false;
        const lower = layer.contentSlot.toLowerCase();
        const taken = slotNamesByOwner.get(ownerFrameId) ?? new Set<string>();

        if (taken.has(lower)) return false;
        taken.add(lower);
        slotNamesByOwner.set(ownerFrameId, taken);

        const ownerLayer = page.layers.find((candidate) => candidate.id === ownerFrameId);
        const compId = ownerLayer?.componentId ?? ownerLayer?.variantOf;
        const mainLayer = compId === undefined ? undefined : index.mains.get(compId);

        if (mainLayer?.componentProps?.some((prop) => prop.name.toLowerCase() === lower) === true)
          return false;

        insideOwnSlot.add(layer.id);
      } else if (
        parentInOwnSlot &&
        layer.componentId === undefined &&
        layer.variantOf === undefined
      ) {
        insideOwnSlot.add(layer.id);
      }

      const parent = layer.parent === null ? undefined : projected.get(layer.parent);
      const parentIsOwnSlot = layer.parent !== null && ownSlotParents.has(layer.parent);

      if (parent !== undefined) {
        if (!parentIsOwnSlot && layer.sourceNodeId === undefined) return false;
      } else if (layer.sourceNodeId !== undefined) {
        return false;
      }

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
        const isSlot = isOwnContentSlot(source);
        const expectedSlotName = isSlot ? source.contentSlot : undefined;

        if (layer.contentSlot !== expectedSlotName) return false;

        const original = children.get(source.id) ?? [];
        const copies = children.get(layer.id) ?? [];

        if (!isSlot) {
          if (layer.contentSlotCleared !== undefined) return false;

          if (original.length !== copies.length) return false;

          for (const [position, child] of original.entries()) {
            const copy = copies[position];

            if (
              !copy ||
              copy.kind !== child.kind ||
              copy.sourceNodeId !== (child.slotId ?? child.id)
            )
              return false;
            projected.set(copy.id, child);
          }
        } else {
          ownSlotParents.add(layer.id);

          if (layer.contentSlotCleared === true) {
            if (copies.length !== 0) return false;
          } else if (copies.some((copy) => copy.sourceNodeId === undefined)) {
            if (copies.some((copy) => copy.sourceNodeId !== undefined)) return false;
          } else {
            if (original.length !== copies.length) return false;

            for (const [position, child] of original.entries()) {
              const copy = copies[position];

              if (
                !copy ||
                copy.kind !== child.kind ||
                copy.sourceNodeId !== (child.slotId ?? child.id)
              )
                return false;
              projected.set(copy.id, child);
            }
          }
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

  return overridesWithoutSlot(pages).size === 0;
}

/**
 * Drop the override fields that no layer in the slot could ever hold.
 *
 * Rectangles and ellipses turn into each other, so an override can stop fitting its slot and stays
 * stored until it fits again. No edit turns a layer into a frame, or text into a rectangle.
 */
function possibleOverride(kind: Layer["kind"], value: SlotOverrides): SlotOverrides {
  const lost: (keyof SlotOverrides)[] = [];

  if (value.layout !== undefined && kind !== "Frame") lost.push("layout");

  if (value.textStroke !== undefined && kind !== "Text") lost.push("textStroke");

  if (
    value.radius !== undefined &&
    !Predicate.isNumber(value.radius) &&
    (kind === "Text" || kind === "Path")
  )
    lost.push("radius");

  return lost.length === 0 ? value : Struct.omit(value, lost);
}

/** Overrides of every instance that stores a field its slot could never hold, without that field. */
function overridesWithoutSlot(pages: Pages): ReadonlyMap<LayerId, Overrides> {
  const repaired = new Map<LayerId, Overrides>();
  let kinds: Map<string, Layer["kind"]> | undefined;

  for (const page of pages) {
    for (const { id, overrides } of page.layers) {
      if (overrides === undefined) continue;

      kinds ??= new Map(
        pages.flatMap(({ layers }) =>
          layers.map((layer) => [layer.sourceNodeId ?? layer.slotId ?? layer.id, layer.kind]),
        ),
      );

      const next: Record<LayerId, SlotOverrides> = {};
      let changed = false;

      for (const slot of Struct.keys(overrides)) {
        const value = overrides[slot];
        const kind = kinds.get(slot);

        if (value === undefined) continue;
        const kept = kind === undefined ? value : possibleOverride(kind, value);
        changed ||= kept !== value;

        if (Object.keys(kept).length > 0) next[slot] = kept;
      }

      if (changed) repaired.set(id, next);
    }
  }

  return repaired;
}

/** Remove override fields that {@link validComponents} refuses, so one bad write in a shared room cannot unlink instances. */
export function dropImpossibleOverrides(file: DesignFile): DesignFile {
  return withOverrides(file, overridesWithoutSlot(file.pages));
}

function withOverrides(file: DesignFile, repaired: ReadonlyMap<LayerId, Overrides>): DesignFile {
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

const paints = [
  "fill",
  "fillToken",
  "fillStack",
  "fillEnabled",
  "fillOpacity",
  "fillBlendMode",
] as const;

const typeFields = [
  "typography",
  "fontSize",
  "bold",
  "typographyToken",
  "textWrap",
  "keepWords",
  "verticalAlign",
] as const;

const radiusLinks = ["radius", "topLeft", "topRight", "bottomRight", "bottomLeft"] as const;

const layoutLinks = ["padding", "gap", "lineGap"] as const;

const sizeNumbers = ["width", "height"] as const;

const sizeTokens = ["width", "minWidth", "maxWidth"] as const;

const slotNumbers = [...radiusLinks, ...layoutLinks, ...sizeNumbers] as const;

/** Properties of an instance slot that a typed token can drive. */
const slotLinks = [
  "opacity",
  "fillOpacity",
  ...textTokenBindingProperties,
  ...radiusLinks,
  ...layoutLinks,
  ...sizeTokens,
] as const satisfies readonly SlotTokenProperty[];

/** Property of an instance slot that either a typed token or a number variable can drive. */
type SlotLinkProperty = SlotTokenProperty | SlotNumberProperty;

const allSlotLinks: readonly SlotLinkProperty[] = [...slotLinks, "height"];

const defaultSizing: LayerSizing = { mode: "fixed", min: null, max: null };

function sameSizing(a: Layer["widthSizing"], b: Layer["widthSizing"]): boolean {
  return Equal.equals(a ?? defaultSizing, b ?? defaultSizing);
}

/** Where an override keeps the own size of a layer along one axis. */
const ownSizeFields = {
  horizontal: { ...axisFields.horizontal, offset: "offsetX", limits: ["minWidth", "maxWidth"] },
  vertical: { ...axisFields.vertical, offset: "offsetY", limits: [] },
} as const;

/** Whether an override gives its layer a size of its own along this axis. */
export function ownsAxis(value: SlotOverrides | undefined, axis: PinAxis): boolean {
  if (value === undefined) return false;
  const { length, sizing, limits } = ownSizeFields[axis];

  return (
    value[length] !== undefined ||
    value[sizing] !== undefined ||
    [length, ...limits].some((key) => hasLink(value, key))
  );
}

/** Whether a layer has a size or a place of its own inside its instance. */
function isOwnBox(value: SlotOverrides | undefined): boolean {
  return pinAxes.some(
    (axis) => ownsAxis(value, axis) || value?.[ownSizeFields[axis].offset] !== undefined,
  );
}

function sameOwnSize(a: SlotOverrides, b: SlotOverrides): boolean {
  return pinAxes.every((axis) => {
    const { length, sizing, limits } = ownSizeFields[axis];

    return (
      a[length] === b[length] &&
      Equal.equals(a[sizing], b[sizing]) &&
      sameLinks(a, b, [length, ...limits])
    );
  });
}

function withLength<T extends Layer | SlotOverrides>(item: T, axis: PinAxis, length: number): T {
  return { ...item, [axisFields[axis].length]: length };
}

function withRule<T extends Layer | SlotOverrides>(item: T, axis: PinAxis, rule: LayerSizing): T {
  return { ...item, [axisFields[axis].sizing]: rule };
}

function sizingMode(layer: Layer, axis: PinAxis) {
  return layer[axisFields[axis].sizing]?.mode ?? "fixed";
}

const defaultFreeLayout: FrameLayout = {
  direction: "free",
  gap: 0,
  padding: 0,
  align: "start",
  justify: "start",
};

/** Check that a new override applies to its slot now. Stored overrides may wait for a fitting slot. */
function validSlotOverride(target: Layer, value: SlotOverrides): boolean {
  if (
    target.kind !== "Text" &&
    (value.text !== undefined || value.typography !== undefined || value.textStroke !== undefined)
  )
    return false;

  if (value.layout !== undefined && (target.kind !== "Frame" || target.group === true))
    return false;

  if (
    value.radius !== undefined &&
    !Predicate.isNumber(value.radius) &&
    (target.group === true || (target.kind !== "Frame" && target.kind !== "Rectangle"))
  )
    return false;

  if (
    target.parent === null &&
    (value.widthSizing?.mode === "relative" || value.heightSizing?.mode === "relative")
  )
    return false;

  if (
    target.group === true &&
    (value.fill !== undefined ||
      value.border !== undefined ||
      value.outline !== undefined ||
      value.filters !== undefined ||
      value.otherStyles !== undefined ||
      (value.shadows !== undefined &&
        (value.shadows.shadows.length > 0 || value.shadows.shadowType !== undefined)))
  )
    return false;

  return true;
}

type FieldEquivalence = (a: Layer, b: Layer) => boolean;

/** Fields where an absent value and an explicit default paint the same. */
const sameStyles: ReadonlyMap<string, FieldEquivalence> = new Map<string, FieldEquivalence>([
  ["border", (a, b) => sameBorder(a.border, b.border)],
  ["textStroke", (a, b) => sameTextStroke(a.textStroke, b.textStroke)],
  ["outline", (a, b) => sameOutline(a.outline, b.outline)],
  ["shadows", sameShadows],
  ["shadowType", sameShadows],
  ["filters", (a, b) => Equal.equals(a.filters ?? [], b.filters ?? [])],
  ["otherStyles", sameOtherStyles],
  ["otherStylesDisabled", sameOtherStyles],
  ["exports", (a, b) => Equal.equals(a.exports ?? [], b.exports ?? [])],
  ["runs", (a, b) => Equal.equals(a.runs ?? [], b.runs ?? [])],
  ["layout", sameLayout],
  ["widthSizing", (a, b) => sameSizing(a.widthSizing, b.widthSizing)],
  ["heightSizing", (a, b) => sameSizing(a.heightSizing, b.heightSizing)],
  ...paints.map((key) => [key, sameFill] as const),
  ...typeFields.map((key) => [key, sameTypography] as const),
]);

/**
 * Check whether an instance shows the field an edit asked for.
 *
 * An instance stores no override for a value that paints like its main's, so removing a border that
 * the main does not have leaves nothing to compare.
 */
export function showsField(shown: Layer, asked: Layer, field: string): boolean {
  return sameStyles.get(field)?.(asked, shown) ?? false;
}

function normalizedStack(stack: Layer["fillStack"]) {
  if (stack === undefined || (stack.above.length === 0 && stack.below.length === 0))
    return undefined;

  return stack;
}

function sameFill(a: Layer, b: Layer): boolean {
  return (
    Equal.equals(a.fill, b.fill) &&
    (a.fillEnabled ?? true) === (b.fillEnabled ?? true) &&
    (a.fillOpacity ?? 1) === (b.fillOpacity ?? 1) &&
    (a.fillBlendMode ?? "normal") === (b.fillBlendMode ?? "normal") &&
    a.fillToken === b.fillToken &&
    Equal.equals(normalizedStack(a.fillStack), normalizedStack(b.fillStack))
  );
}

function sameTypography(a: Layer, b: Layer): boolean {
  return (
    a.fontSize === b.fontSize &&
    a.bold === b.bold &&
    a.typographyToken === b.typographyToken &&
    (a.textWrap ?? "normal") === (b.textWrap ?? "normal") &&
    (a.keepWords ?? false) === (b.keepWords ?? false) &&
    (a.verticalAlign ?? "top") === (b.verticalAlign ?? "top") &&
    Equal.equals(typographyOf(a), typographyOf(b))
  );
}

function normalizedEdge(edge: BorderEdge) {
  return {
    width: edge.width,
    color: edge.color.toLowerCase(),
    colorToken: edge.colorToken,
    opacity: edge.opacity ?? 1,
    style: edge.style ?? "solid",
    visible: edge.visible ?? true,
  };
}

function sameBorder(nodeBorder: Layer["border"], sourceBorder: Layer["border"]): boolean {
  if (nodeBorder === undefined && sourceBorder === undefined) return true;

  if (sourceBorder === undefined && visibleStroke(nodeBorder) === undefined) return true;

  if (nodeBorder === undefined || sourceBorder === undefined) return false;

  return (
    (nodeBorder.enabled ?? true) === (sourceBorder.enabled ?? true) &&
    (nodeBorder.placement ?? "inside") === (sourceBorder.placement ?? "inside") &&
    Equal.equals(normalizedEdge(nodeBorder), normalizedEdge(sourceBorder)) &&
    (nodeBorder.sides === undefined) === (sourceBorder.sides === undefined) &&
    (nodeBorder.sides === undefined ||
      sourceBorder.sides === undefined ||
      (Equal.equals(
        normalizedEdge(nodeBorder.sides.right),
        normalizedEdge(sourceBorder.sides.right),
      ) &&
        Equal.equals(
          normalizedEdge(nodeBorder.sides.bottom),
          normalizedEdge(sourceBorder.sides.bottom),
        ) &&
        Equal.equals(
          normalizedEdge(nodeBorder.sides.left),
          normalizedEdge(sourceBorder.sides.left),
        )))
  );
}

function sameOutline(nodeOutline: Layer["outline"], sourceOutline: Layer["outline"]): boolean {
  if (nodeOutline === undefined && sourceOutline === undefined) return true;

  if (sourceOutline === undefined && visibleOutline(nodeOutline) === undefined) return true;

  if (nodeOutline === undefined || sourceOutline === undefined) return false;

  return (
    nodeOutline.width === sourceOutline.width &&
    (nodeOutline.style ?? "solid") === (sourceOutline.style ?? "solid") &&
    nodeOutline.color.toLowerCase() === sourceOutline.color.toLowerCase() &&
    nodeOutline.colorToken === sourceOutline.colorToken &&
    (nodeOutline.opacity ?? 1) === (sourceOutline.opacity ?? 1) &&
    (nodeOutline.offset ?? 0) === (sourceOutline.offset ?? 0) &&
    (nodeOutline.enabled ?? true) === (sourceOutline.enabled ?? true)
  );
}

function sameTextStroke(
  nodeStroke: Layer["textStroke"],
  sourceStroke: Layer["textStroke"],
): boolean {
  if (nodeStroke === undefined && sourceStroke === undefined) return true;

  if (sourceStroke === undefined && visibleStroke(nodeStroke) === undefined) return true;

  if (nodeStroke === undefined || sourceStroke === undefined) return false;

  return (
    nodeStroke.width === sourceStroke.width &&
    nodeStroke.color.toLowerCase() === sourceStroke.color.toLowerCase() &&
    nodeStroke.colorToken === sourceStroke.colorToken &&
    (nodeStroke.opacity ?? 1) === (sourceStroke.opacity ?? 1) &&
    (nodeStroke.enabled ?? true) === (sourceStroke.enabled ?? true) &&
    textStrokeOrderOf(nodeStroke) === textStrokeOrderOf(sourceStroke)
  );
}

function sameOtherStyles(a: Layer, b: Layer): boolean {
  return (
    Equal.equals(a.otherStyles ?? {}, b.otherStyles ?? {}) &&
    Equal.equals(
      normalizeOtherStylesDisabled(a.otherStyles, a.otherStylesDisabled) ?? [],
      normalizeOtherStylesDisabled(b.otherStyles, b.otherStylesDisabled) ?? [],
    )
  );
}

function sameShadows(a: Layer, b: Layer): boolean {
  return (
    Equal.equals(a.shadows ?? [], b.shadows ?? []) &&
    (a.shadowType ?? "box") === (b.shadowType ?? "box")
  );
}

function paddingOfLayout(layout: FrameLayout): PaddingOverride {
  const sides = layout.paddingSides;

  if (
    sides === undefined ||
    (sides.right === layout.padding &&
      sides.bottom === layout.padding &&
      sides.left === layout.padding)
  )
    return { padding: layout.padding };

  return { padding: layout.padding, paddingSides: sides };
}

function logicalAlign(layout: FrameLayout): RowAlign {
  return layout.direction === "row" || layout.direction === "grid"
    ? layout.align
    : (layout.baseline ?? layout.align);
}

function sameWrap(a: FrameLayout["wrap"], b: FrameLayout["wrap"]): boolean {
  const aOn = a?.enabled === true;
  const bOn = b?.enabled === true;

  if (!aOn && !bOn) return true;

  if (aOn !== bOn) return false;

  return Equal.equals(a, b);
}

function normalizedGrid(grid: typeof GridDefinition.Type | undefined) {
  if (grid === undefined) return undefined;

  return {
    columns: grid.columns,
    rows: grid.rows,
    rowGap: grid.rowGap,
    autoFlow: grid.autoFlow === "row dense" ? "dense" : grid.autoFlow,
    packColumns: grid.packColumns ?? "stretch",
    packRows: grid.packRows ?? "stretch",
    autoColumns: grid.autoColumns ?? "auto",
    autoRows: grid.autoRows ?? "auto",
  };
}

function sameGrid(
  a: typeof GridDefinition.Type | undefined,
  b: typeof GridDefinition.Type | undefined,
): boolean {
  return Equal.equals(normalizedGrid(a), normalizedGrid(b));
}

function sameLayout(a: Layer, b: Layer): boolean {
  const first = a.layout ?? defaultFreeLayout;
  const second = b.layout ?? defaultFreeLayout;

  return (
    first.direction === second.direction &&
    first.gap === second.gap &&
    first.justify === second.justify &&
    logicalAlign(first) === logicalAlign(second) &&
    Equal.equals(paddingOfLayout(first), paddingOfLayout(second)) &&
    sameWrap(first.wrap, second.wrap) &&
    sameGrid(first.grid, second.grid)
  );
}

function defaultGridOf(layout: FrameLayout): typeof GridDefinition.Type {
  return {
    columns: "repeat(2, 1fr)",
    rows: "auto",
    rowGap: layout.wrap?.gap ?? layout.gap,
    autoFlow: "row",
  };
}

/** The variable and typed token links of a layer or of an override. */
type LinkSource = Pick<SlotOverrides, "numberBindings" | "tokenBindings">;

/** Two layers follow the same variable or typed token, or neither does. */
function sameLinks(a: LinkSource, b: LinkSource, properties: readonly SlotLinkProperty[]): boolean {
  return (
    properties.every((key) =>
      key === "height" ? true : a.tokenBindings?.[key] === b.tokenBindings?.[key],
    ) &&
    slotNumbers.every(
      (key) => !properties.includes(key) || a.numberBindings?.[key] === b.numberBindings?.[key],
    )
  );
}

/** A frame without this property active, such as a free layout, says nothing about its link. */
function relinked(before: Layer, node: Layer, property: (typeof slotNumbers)[number]): boolean {
  return (
    numberValue(before, property) !== undefined &&
    numberValue(node, property) !== undefined &&
    !sameLinks(before, node, [property])
  );
}

/** Give one property of a layer the value that another layer shows. */
function withValueOf(layer: Layer, other: Layer, property: SlotTokenProperty): Layer {
  switch (property) {
    case "opacity":
      return { ...layer, opacity: other.opacity };
    case "fillOpacity":
      return other.fillOpacity === undefined
        ? Struct.omit(layer, ["fillOpacity"])
        : { ...layer, fillOpacity: other.fillOpacity };
    case "fontSize":
      return { ...layer, fontSize: other.fontSize };
    case "fontFamily":
      return withType(layer, { family: typographyOf(other).family });
    case "fontWeight":
      return {
        ...withType(layer, { weight: typographyOf(other).weight }),
        bold: other.bold,
      };
    case "lineHeight":
      return withType(layer, { lineHeight: typographyOf(other).lineHeight });
    case "letterSpacing":
      return withType(layer, { letterSpacing: typographyOf(other).letterSpacing });
    case "radius":
    case "topLeft":
    case "topRight":
    case "bottomRight":
    case "bottomLeft":
    case "padding":
    case "gap":
    case "lineGap":
    case "width": {
      const value = numberValue(other, property);

      return value === undefined || numberValue(layer, property) === undefined
        ? layer
        : assignNumber(layer, property, value);
    }

    case "minWidth":
      return {
        ...layer,
        widthSizing: {
          ...(layer.widthSizing ?? defaultSizing),
          min: other.widthSizing?.min ?? null,
        },
      };

    case "maxWidth":
      return {
        ...layer,
        widthSizing: {
          ...(layer.widthSizing ?? defaultSizing),
          max: other.widthSizing?.max ?? null,
        },
      };
  }

  return property satisfies never;
}

function withType(layer: Layer, change: Partial<ReturnType<typeof typographyOf>>): Layer {
  return { ...layer, typography: { ...typographyOf(layer), ...change } };
}

/**
 * Show `node` with the values that `other` has wherever both follow the same token.
 *
 * A token resolves differently in each theme mode, so those differences are nobody's edit.
 */
function alignTokens(node: Layer, other: Layer): Layer {
  let result = alignColorTokens(node, other);

  if (node.typographyToken !== undefined && node.typographyToken === other.typographyToken)
    result = {
      ...Struct.omit(result, ["typography"]),
      ...Struct.pick(other, ["fontSize", "bold", "typography"]),
    };

  for (const key of slotLinks) {
    const id = node.tokenBindings?.[key];

    if (id !== undefined && id === other.tokenBindings?.[key])
      result = withValueOf(result, other, key);
  }

  if (node.numberBindings === undefined) return result;

  for (const key of numberProperties) {
    const id = node.numberBindings[key];
    const value = numberValue(other, key);

    if (
      id !== undefined &&
      id === other.numberBindings?.[key] &&
      value !== undefined &&
      numberValue(result, key) !== undefined
    )
      result = assignNumber(result, key, value);
  }

  return result;
}

function captureLayout(
  before: Layer,
  node: Layer,
  source: Layer | undefined,
  existing: SlotOverrides,
): SlotOverrides {
  const b = before.layout ?? defaultFreeLayout;
  const stored = node.layout ?? defaultFreeLayout;
  const n = alignTokens(node, before).layout ?? defaultFreeLayout;
  const own = source === undefined ? stored : (alignTokens(node, source).layout ?? stored);
  const s = source?.layout ?? defaultFreeLayout;

  let { direction, padding, gap, align, justify, wrap, grid } = existing.layout ?? {};
  let result = existing;

  const inherits = (property: SlotTokenProperty) =>
    source !== undefined && sameLinks(node, source, [property]);

  if (b.direction !== n.direction)
    direction = source !== undefined && n.direction === s.direction ? undefined : n.direction;

  if (relinked(before, node, "padding") || !Equal.equals(paddingOfLayout(b), paddingOfLayout(n))) {
    const inherited = inherits("padding") && Equal.equals(paddingOfLayout(own), paddingOfLayout(s));

    padding = inherited ? undefined : paddingOfLayout(stored);
    result = withLinks(result, ["padding"], inherited ? undefined : node);
  }

  if (relinked(before, node, "gap") || b.gap !== n.gap) {
    const inherited = inherits("gap") && own.gap === s.gap;
    gap = inherited ? undefined : stored.gap;
    result = withLinks(result, ["gap"], inherited ? undefined : node);
  }

  const beforeAlign = logicalAlign(b);
  const nextAlign = logicalAlign(n);

  if (beforeAlign !== nextAlign)
    align = source !== undefined && nextAlign === logicalAlign(s) ? undefined : nextAlign;

  if (b.justify !== n.justify)
    justify = source !== undefined && n.justify === s.justify ? undefined : n.justify;

  const lines = relinked(before, node, "lineGap");
  const isGrid = n.direction === "grid";

  if ((lines && !isGrid) || !sameWrap(b.wrap, n.wrap)) {
    const inherited =
      source !== undefined && (isGrid || inherits("lineGap")) && sameWrap(own.wrap, s.wrap);

    wrap = inherited ? undefined : (stored.wrap ?? null);

    if (!isGrid) result = withLinks(result, ["lineGap"], inherited ? undefined : node);
  }

  const synthesizedDefaultGrid =
    b.direction !== "grid" &&
    n.direction === "grid" &&
    b.grid === undefined &&
    sameGrid(n.grid, defaultGridOf(b));

  if (!synthesizedDefaultGrid && ((lines && isGrid) || !sameGrid(b.grid, n.grid))) {
    const inherited =
      source !== undefined && (!isGrid || inherits("lineGap")) && sameGrid(own.grid, s.grid);

    grid = inherited ? undefined : (stored.grid ?? null);

    if (isGrid) result = withLinks(result, ["lineGap"], inherited ? undefined : node);
  }

  const next: LayoutOverrides = {
    ...(direction !== undefined && { direction }),
    ...(padding !== undefined && { padding }),
    ...(gap !== undefined && { gap }),
    ...(align !== undefined && { align }),
    ...(justify !== undefined && { justify }),
    ...(wrap !== undefined && { wrap }),
    ...(grid !== undefined && { grid }),
  };

  return Object.keys(next).length === 0
    ? Struct.omit(result, ["layout"])
    : { ...result, layout: next };
}

function resolveLayout(base: FrameLayout | undefined, override: LayoutOverrides): FrameLayout {
  const directed =
    override.direction === undefined
      ? (base ?? defaultFreeLayout)
      : setLayoutDirection(base ?? defaultFreeLayout, override.direction);

  const padding = override.padding?.padding ?? directed.padding;

  const paddingSides =
    override.padding === undefined ? directed.paddingSides : override.padding.paddingSides;

  const gap = override.gap ?? directed.gap;
  const justify = override.justify ?? directed.justify;
  const wrap = override.wrap === undefined ? directed.wrap : (override.wrap ?? undefined);

  const grid =
    override.grid === undefined
      ? directed.grid
      : (override.grid ?? (directed.direction === "grid" ? directed.grid : undefined));

  const common = {
    gap,
    padding,
    justify,
    ...(paddingSides !== undefined && { paddingSides }),
    ...(wrap !== undefined && { wrap }),
  };

  if (directed.direction === "grid") {
    return {
      ...common,
      direction: "grid",
      align: override.align ?? directed.align,
      grid: grid ?? directed.grid,
    };
  }

  if (directed.direction === "row") {
    return {
      ...common,
      direction: "row",
      align: override.align ?? directed.align,
      ...(grid !== undefined && { grid }),
    };
  }

  const nextAlign = override.align;

  if (nextAlign === undefined) {
    return {
      ...common,
      direction: directed.direction,
      align: directed.align,
      ...(directed.baseline !== undefined && { baseline: directed.baseline }),
      ...(grid !== undefined && { grid }),
    };
  }

  if (isBaselineAlign(nextAlign)) {
    return {
      ...common,
      direction: directed.direction,
      align: "start",
      baseline: nextAlign,
      ...(grid !== undefined && { grid }),
    };
  }

  return {
    ...common,
    direction: directed.direction,
    align: nextAlign,
    ...(grid !== undefined && { grid }),
  };
}

/** Record what these properties follow, next to the values that override the main. */
function withLinks(
  value: SlotOverrides,
  properties: readonly SlotLinkProperty[],
  next: LinkSource | undefined,
): SlotOverrides {
  const numbers = { ...value.numberBindings };
  const tokens = { ...value.tokenBindings };

  for (const key of slotNumbers) {
    if (!properties.includes(key)) continue;
    const id = next?.numberBindings?.[key];

    if (id === undefined) delete numbers[key];
    else numbers[key] = id;
  }

  for (const key of properties) {
    if (key === "height") continue;
    const id = next?.tokenBindings?.[key];

    if (id === undefined) delete tokens[key];
    else tokens[key] = id;
  }

  return {
    ...Struct.omit(value, ["numberBindings", "tokenBindings"]),
    ...(Object.keys(numbers).length > 0 && { numberBindings: numbers }),
    ...(Object.keys(tokens).length > 0 && { tokenBindings: tokens }),
  };
}

/** An override says what drives this property, with or without a value of its own. */
function hasLink(links: LinkSource, property: SlotLinkProperty): boolean {
  return (
    (property !== "height" && links.tokenBindings?.[property] !== undefined) ||
    slotNumbers.some((key) => key === property && links.numberBindings?.[key] !== undefined)
  );
}

/** Let the override decide what these properties follow, instead of the main. */
function overrideLinks(
  layer: Layer,
  links: LinkSource,
  properties: readonly SlotLinkProperty[],
): Layer {
  if (properties.length === 0) return layer;
  let result = layer;

  for (const key of slotNumbers) {
    if (!properties.includes(key)) continue;
    const id = links.numberBindings?.[key];

    result =
      id === undefined
        ? detachNumber(result, key)
        : { ...result, numberBindings: { ...result.numberBindings, [key]: id } };
  }

  const tokens = { ...result.tokenBindings };

  for (const key of properties) {
    if (key === "height") continue;
    const id = links.tokenBindings?.[key];

    // Two people can link one property at once. The number variable wins, as on any other layer.
    if (
      id === undefined ||
      slotNumbers.some((n) => n === key && links.numberBindings?.[n] !== undefined)
    )
      delete tokens[key];
    else tokens[key] = id;
  }

  return { ...result, tokenBindings: tokens };
}

/** A property that is not in use, such as the gap of a free layout, cannot follow a token. */
function dropIdleLinks(layer: Layer): Layer {
  let result = layer;

  for (const key of numberProperties) {
    if (numberValue(layer, key) === undefined) result = detachNumber(result, key);
  }

  if (result.tokenBindings === undefined) return result;

  const idle = tokenBindingProperties.filter(
    (key) => result.tokenBindings?.[key] !== undefined && !canBindTokenProperty(layer, key),
  );

  const links = Struct.omit(result.tokenBindings, idle);

  if (Object.keys(links).length === 0) return Struct.omit(result, ["tokenBindings"]);

  return idle.length === 0 ? result : { ...result, tokenBindings: links };
}

function capture(
  before: Layer,
  node: Layer,
  source: Layer | undefined,
  existing: SlotOverrides,
): SlotOverrides {
  let result = existing;
  const current = alignTokens(node, before);
  const own = source === undefined ? node : alignTokens(node, source);

  if (before.text !== node.text || !Equal.equals(before.runs, current.runs)) {
    result =
      source !== undefined &&
      node.text === source.text &&
      Equal.equals(own.runs ?? [], source.runs ?? [])
        ? Struct.omit(result, ["text", "runs"])
        : { ...result, text: node.text, runs: node.runs ?? [] };
  }

  if (before.hidden !== node.hidden) {
    result =
      source !== undefined && node.hidden === source.hidden
        ? Struct.omit(result, ["hidden"])
        : { ...result, hidden: node.hidden };
  }

  if (before.opacity !== current.opacity || !sameLinks(before, node, ["opacity"])) {
    const inherited =
      source !== undefined &&
      sameLinks(node, source, ["opacity"]) &&
      own.opacity === source.opacity;

    result = withLinks(
      inherited ? Struct.omit(result, ["opacity"]) : { ...result, opacity: node.opacity },
      ["opacity"],
      inherited ? undefined : node,
    );
  }

  const fill = Struct.pick(node, paints);

  if (
    node.group !== true &&
    (!Equal.equals(Struct.pick(before, paints), Struct.pick(current, paints)) ||
      !sameLinks(before, node, ["fillOpacity"]))
  ) {
    const inherited =
      source !== undefined && sameLinks(node, source, ["fillOpacity"]) && sameFill(own, source);

    result = withLinks(
      inherited ? Struct.omit(result, ["fill"]) : { ...result, fill },
      ["fillOpacity"],
      inherited ? undefined : node,
    );
  }

  const typography = Struct.pick(node, typeFields);

  if (
    node.kind === "Text" &&
    (!Equal.equals(Struct.pick(before, typeFields), Struct.pick(current, typeFields)) ||
      !sameLinks(before, node, textTokenBindingProperties))
  ) {
    const inherited =
      source !== undefined &&
      sameLinks(node, source, textTokenBindingProperties) &&
      sameTypography(own, source);

    result = withLinks(
      inherited ? Struct.omit(result, ["typography"]) : { ...result, typography },
      textTokenBindingProperties,
      inherited ? undefined : node,
    );
  }

  if (!Equal.equals(before.exports ?? [], node.exports ?? [])) {
    result =
      source !== undefined && Equal.equals(node.exports ?? [], source.exports ?? [])
        ? Struct.omit(result, ["exports"])
        : { ...result, exports: node.exports ?? [] };
  }

  if (node.group !== true && !Equal.equals(before.border, current.border)) {
    result =
      source !== undefined && sameBorder(own.border, source.border)
        ? Struct.omit(result, ["border"])
        : { ...result, border: node.border ?? null };
  }

  if (node.kind === "Text" && !Equal.equals(before.textStroke, current.textStroke)) {
    result =
      source !== undefined && sameTextStroke(own.textStroke, source.textStroke)
        ? Struct.omit(result, ["textStroke"])
        : { ...result, textStroke: node.textStroke ?? null };
  }

  if (
    !Equal.equals(before.radius, current.radius) ||
    radiusLinks.some((key) => relinked(before, node, key))
  ) {
    const inherited =
      source !== undefined &&
      sameLinks(node, source, radiusLinks) &&
      Equal.equals(own.radius, source.radius);

    result = withLinks(
      inherited ? Struct.omit(result, ["radius"]) : { ...result, radius: node.radius },
      radiusLinks,
      inherited ? undefined : node,
    );
  }

  if (node.group !== true && !Equal.equals(before.outline, current.outline)) {
    result =
      source !== undefined && sameOutline(own.outline, source.outline)
        ? Struct.omit(result, ["outline"])
        : { ...result, outline: node.outline ?? null };
  }

  if (
    node.group !== true &&
    (!Equal.equals(before.shadows ?? [], current.shadows ?? []) ||
      (before.shadowType ?? "box") !== (node.shadowType ?? "box"))
  ) {
    result =
      source !== undefined && sameShadows(own, source)
        ? Struct.omit(result, ["shadows"])
        : {
            ...result,
            shadows:
              node.shadowType === undefined
                ? { shadows: node.shadows ?? [] }
                : { shadows: node.shadows ?? [], shadowType: node.shadowType },
          };
  }

  if (node.group !== true && !Equal.equals(before.filters ?? [], node.filters ?? [])) {
    result =
      source !== undefined && Equal.equals(node.filters ?? [], source.filters ?? [])
        ? Struct.omit(result, ["filters"])
        : { ...result, filters: node.filters ?? [] };
  }

  if (node.group !== true && !sameOtherStyles(before, node)) {
    if (source !== undefined && sameOtherStyles(node, source)) {
      result = Struct.omit(result, ["otherStyles"]);
    } else {
      const disabled = normalizeOtherStylesDisabled(node.otherStyles, node.otherStylesDisabled);

      result = {
        ...result,
        otherStyles:
          disabled === undefined
            ? { otherStyles: node.otherStyles ?? {} }
            : { otherStyles: node.otherStyles ?? {}, otherStylesDisabled: disabled },
      };
    }
  }

  if (
    node.kind === "Frame" &&
    node.group !== true &&
    (!Equal.equals(before.layout, current.layout) ||
      layoutLinks.some((key) => relinked(before, node, key)))
  )
    result = captureLayout(before, node, source, result);

  for (const axis of pinAxes) result = captureSize(axis, { before, node, source }, result);

  return result;
}

/**
 * Record an own size along one axis.
 *
 * An own mode always comes with its length. Fixed would otherwise follow the main component after
 * all, and Fit and Fill keep the last size for pinned content, as on any frame.
 */
function captureSize(
  axis: PinAxis,
  { before, node, source }: { before: Layer; node: Layer; source: Layer | undefined },
  existing: SlotOverrides,
): SlotOverrides {
  const { length, sizing, limits } = ownSizeFields[axis];
  const current = alignTokens(node, before);
  const own = source === undefined ? node : alignTokens(node, source);
  const mode = sizingMode(node, axis);
  const ruled = !sameSizing(before[sizing], current[sizing]) || !sameLinks(before, node, limits);
  const linked = !sameLinks(before, node, [length]);
  let result = existing;

  if (ruled) {
    const inherited =
      source !== undefined &&
      sameLinks(node, source, limits) &&
      sameSizing(own[sizing], source[sizing]) &&
      (mode !== "fill" || own[length] === source[length]);

    result = withLinks(
      inherited
        ? Struct.omit(result, [sizing])
        : { ...result, [sizing]: node[sizing] ?? defaultSizing },
      limits,
      inherited ? undefined : node,
    );
  }

  // The parent decides a Relative length. Fit and Fill of the main component come with its length.
  if (mode === "relative" || (mode !== "fixed" && result[sizing] === undefined))
    return ruled || linked ? withLinks(Struct.omit(result, [length]), [length], undefined) : result;

  const isRoot = node.sourceNodeId === undefined;
  // Only the instance itself has pins of its own.
  const stretches = isRoot && node.pins?.[axis] === "scale";
  const repinned = isRoot && stretches !== (before.pins?.[axis] === "scale");

  const resized =
    before[length] !== current[length] && (mode === "fixed" || result[length] !== undefined);

  if (!ruled && !linked && !repinned && !resized) return result;

  const inherited =
    source !== undefined &&
    result[sizing] === undefined &&
    !stretches &&
    sameLinks(node, source, [length]) &&
    own[length] === source[length];

  return withLinks(
    inherited ? Struct.omit(result, [length]) : { ...result, [length]: node[length] },
    [length],
    inherited ? undefined : node,
  );
}

/** An instance has these of its own. Everything else on it comes from its main and its overrides. */
const placedFields = ["name", "x", "y", "rotation", "pins", "gridCell", "locked"] as const;

/** Layer fields that overrides can set. */
const heldFields = [
  "text",
  "runs",
  "hidden",
  "opacity",
  "width",
  "height",
  "widthSizing",
  "heightSizing",
  ...paints,
  ...typeFields,
  "exports",
  "border",
  "radius",
  "outline",
  "shadows",
  "shadowType",
  "filters",
  "layout",
  "numberBindings",
  "tokenBindings",
] as const satisfies readonly (keyof Layer)[];

const heldGroupFields = [
  "hidden",
  "opacity",
  "width",
  "height",
  "widthSizing",
  "heightSizing",
  "exports",
  "radius",
  "numberBindings",
  "tokenBindings",
] as const satisfies readonly (keyof Layer)[];

/**
 * Add the changes made to an independent layer to the overrides it gets when it is linked again.
 *
 * @param shown - The layer when it lost its link.
 * @param now - The same layer after the changes.
 * @param root - Whether this layer is the instance itself, which has a place of its own.
 * @param container - The layer around it.
 * @returns The overrides, or undefined when an instance cannot hold every change.
 */
export function overridesForEdits(
  shown: Layer,
  now: Layer,
  stored: SlotOverrides,
  root: boolean,
  container?: Layer,
): SlotOverrides | undefined {
  // An instance moves a layer along with its own margins and translations.
  const shift = root
    ? { x: 0, y: 0 }
    : styleShift(shown, now, { before: container, after: container });

  // Whoever changed a token did not change the layers that follow it.
  const current = alignTokens({ ...now, x: now.x - shift.x, y: now.y - shift.y }, shown);

  const own = [
    ...(now.group === true ? heldGroupFields : heldFields),
    ...(root ? placedFields : []),
    // A text layer that nobody renamed takes its name from its words.
    ...(now.kind === "Text" && now.name === nameFromText(now.text) ? (["name"] as const) : []),
  ];

  if (
    !Equal.equals(Struct.omit(ordinaryLayer(shown), own), Struct.omit(ordinaryLayer(current), own))
  )
    return undefined;

  return capture(shown, now, undefined, stored);
}

function resolve(node: Layer, override: SlotOverrides | undefined): Layer {
  if (!override) return node;

  const {
    fill,
    typography,
    exports,
    border,
    textStroke,
    radius,
    outline,
    shadows,
    filters,
    otherStyles,
    layout,
  } = override;

  let result: Layer = { ...node, ...Struct.pick(override, ["hidden", "opacity"]) };

  if (override.opacity !== undefined || hasLink(override, "opacity"))
    result = overrideLinks(result, override, ["opacity"]);

  if (override.widthSizing !== undefined) {
    result = { ...result, widthSizing: override.widthSizing };
  } else if (override.width !== undefined && (result.widthSizing?.mode ?? "fixed") !== "fixed") {
    result = { ...result, widthSizing: fixedSizing(result.widthSizing) };
  }

  if (override.width !== undefined) result = { ...result, width: override.width };

  if (override.width !== undefined || hasLink(override, "width"))
    result = overrideLinks(result, override, ["width"]);

  if (
    override.widthSizing !== undefined ||
    hasLink(override, "minWidth") ||
    hasLink(override, "maxWidth")
  )
    result = overrideLinks(result, override, ["minWidth", "maxWidth"]);

  if (override.heightSizing !== undefined) {
    result = { ...result, heightSizing: override.heightSizing };
  } else if (override.height !== undefined && (result.heightSizing?.mode ?? "fixed") !== "fixed") {
    result = { ...result, heightSizing: fixedSizing(result.heightSizing) };
  }

  if (override.height !== undefined) result = { ...result, height: override.height };

  if (override.height !== undefined || hasLink(override, "height"))
    result = overrideLinks(result, override, ["height"]);

  if (override.text !== undefined && node.kind === "Text") {
    const runs =
      override.runs ??
      (node.runs === undefined ? undefined : applyTextEdit(node.text, override.text, node.runs));

    result = { ...result, text: override.text, ...(runs !== undefined && { runs }) };
  }

  // The opacity link belongs to the overridden fill. Without one it would drive the main fill.
  if (fill && node.group !== true)
    result = overrideLinks({ ...Struct.omit(result, paints), ...fill }, override, ["fillOpacity"]);

  if (typography && node.kind === "Text")
    result = { ...Struct.omit(result, typeFields), ...typography };

  if (node.kind === "Text") {
    const styled = typography?.typographyToken !== undefined;

    const linked = textTokenBindingProperties.filter(
      (key) => typography !== undefined || hasLink(override, key),
    );

    // A type style in the override wins over its typed links, as on any other layer.
    if (!styled && linked.some((key) => hasLink(override, key)))
      result = Struct.omit(result, ["typographyToken"]);
    result = overrideLinks(result, styled ? {} : override, linked);
  }

  if (exports !== undefined) result = { ...result, exports };

  if (border !== undefined && result.group !== true) {
    result = border === null ? Struct.omit(result, ["border"]) : { ...result, border };
  }

  if (textStroke !== undefined && result.kind === "Text") {
    result = textStroke === null ? Struct.omit(result, ["textStroke"]) : { ...result, textStroke };
  }

  const fits = result.group !== true && (result.kind === "Frame" || result.kind === "Rectangle");

  if (radius !== undefined && (fits || Predicate.isNumber(radius))) result = { ...result, radius };

  if (radius !== undefined || radiusLinks.some((key) => hasLink(override, key)))
    result = overrideLinks(result, override, radiusLinks);

  if (outline !== undefined && result.group !== true) {
    result = outline === null ? Struct.omit(result, ["outline"]) : { ...result, outline };
  }

  if (shadows !== undefined && result.group !== true) {
    const withoutShadows = Struct.omit(result, ["shadows", "shadowType"]);

    result =
      shadows.shadowType === undefined
        ? { ...withoutShadows, shadows: shadows.shadows }
        : { ...withoutShadows, shadows: shadows.shadows, shadowType: shadows.shadowType };
  }

  if (filters !== undefined && result.group !== true) {
    result = { ...result, filters };
  }

  if (otherStyles !== undefined && result.group !== true) {
    const withoutExtra = Struct.omit(result, ["otherStyles", "otherStylesDisabled"]);

    if (Object.keys(otherStyles.otherStyles).length === 0) {
      result = withoutExtra;
    } else {
      const disabled = normalizeOtherStylesDisabled(
        otherStyles.otherStyles,
        otherStyles.otherStylesDisabled,
      );

      result =
        disabled === undefined
          ? { ...withoutExtra, otherStyles: otherStyles.otherStyles }
          : {
              ...withoutExtra,
              otherStyles: otherStyles.otherStyles,
              otherStylesDisabled: disabled,
            };
    }
  }

  if (result.kind === "Frame" && result.group !== true) {
    if (layout !== undefined) result = { ...result, layout: resolveLayout(result.layout, layout) };

    const lines = result.layout?.direction === "grid" ? layout?.grid : layout?.wrap;

    const values = { padding: layout?.padding, gap: layout?.gap, lineGap: lines };

    result = overrideLinks(
      result,
      override,
      layoutLinks.filter((key) => values[key] !== undefined || hasLink(override, key)),
    );
  }

  return dropIdleLinks(result);
}

/** Advance a child layer as `updateLayers` does when its parent resizes. */
function followExpectedParent(layer: Layer, moving: ParentResize): Layer {
  const next = followParent(layer, moving);
  const expected = atSize(next, moving.after);

  const sharedX =
    (next.widthSizing?.mode === "relative" || next.pins?.horizontal === "scale") &&
    next.width !== expected.width;

  const sharedY =
    (next.heightSizing?.mode === "relative" || next.pins?.vertical === "scale") &&
    next.height !== expected.height;

  return sharedX || sharedY
    ? {
        ...next,
        ...(sharedX && { width: expected.width }),
        ...(sharedY && { height: expected.height }),
      }
    : next;
}

/** Along which axes a frame inside an instance really changes size, and moves what it contains. */
type Growth = Readonly<Record<PinAxis, boolean>>;

/** A Stretch pin sizes the instance itself. Its own share of the container tells who resized it. */
function withoutContainerResize(
  prior: Layer,
  node: Layer,
  from: Layer | undefined,
  to: Layer | undefined,
): Layer {
  let result = prior;

  for (const axis of pinAxes) {
    const { length } = axisFields[axis];

    if (
      from === undefined ||
      to === undefined ||
      prior[length] === node[length] ||
      prior.pins?.[axis] !== "scale" ||
      node.pins?.[axis] !== "scale"
    )
      continue;
    const old = stretchShares(prior, axis, parentContentBox(from, false)[length]);
    const now = stretchShares(node, axis, parentContentBox(to, false)[length]);

    if (
      old !== undefined &&
      now !== undefined &&
      Math.abs(old.start - now.start) < 1e-6 &&
      Math.abs(old.end - now.end) < 1e-6
    )
      result = withLength(result, axis, node[length]);
  }

  return result;
}

type CollectedOverrides = {
  readonly overrides: Overrides;
  /** Edited layers with a size of their own. Their place is kept next to that size. */
  readonly placed: ReadonlyMap<LayerId, Layer>;
};

function collectOverrides(
  branch: readonly Layer[],
  main: Layer,
  source: readonly Layer[],
  before: ReadonlyMap<LayerId, Layer>,
  container: Layer | undefined,
  cleanLost: boolean,
): CollectedOverrides {
  const sourceBySlot = new Map<LayerId, Layer>();

  for (const [index, item] of source.entries()) {
    sourceBySlot.set(index === 0 ? main.id : (item.slotId ?? item.id), item);
  }

  const priorRoot = branch[0] === undefined ? undefined : before.get(branch[0].id);
  const next: Record<LayerId, SlotOverrides> = { ...branch[0]?.overrides };
  const resized = new Map<LayerId, ParentResize>();
  const sourceResized = new Map<LayerId, ParentResize>();
  const updated = new Map<LayerId, Layer>();
  const growth = new Map<LayerId, Growth>();
  const placed = new Map<LayerId, Layer>();

  for (const node of instanceStructure(branch)) {
    const rawPrior = before.get(node.id);

    if (!rawPrior) continue;
    const isRoot = node.sourceNodeId === undefined;
    const slot = node.sourceNodeId ?? main.id;
    const rawSource = sourceBySlot.get(slot);

    const movingPrior = isRoot || node.parent === null ? undefined : resized.get(node.parent);

    const prior =
      movingPrior !== undefined
        ? followExpectedParent(rawPrior, movingPrior)
        : isRoot && rawPrior.parent !== null
          ? withoutContainerResize(rawPrior, node, before.get(rawPrior.parent), container)
          : rawPrior;

    const movingSource =
      isRoot || node.parent === null ? undefined : sourceResized.get(node.parent);

    const expectedSource =
      rawSource === undefined || movingSource === undefined
        ? rawSource
        : followExpectedParent(rawSource, movingSource);

    const stored = next[slot];

    const baseOverride =
      stored === undefined
        ? {}
        : cleanLost && stored === priorRoot?.overrides?.[slot]
          ? withoutLostToken(stored, prior)
          : stored;

    let value = capture(prior, node, expectedSource, baseOverride);
    const grown = isRoot || node.parent === null ? undefined : growth.get(node.parent);

    // Whoever resizes the instance also resizes the layers in it that have a size of their own.
    for (const axis of pinAxes) {
      const { length } = axisFields[axis];

      if (
        grown?.[axis] === true &&
        sizingMode(node, axis) !== "relative" &&
        baseOverride[length] !== undefined &&
        value[length] === baseOverride[length] &&
        !hasLink(value, length) &&
        node[length] !== rawPrior[length]
      )
        value = withLength(value, axis, node[length]);
    }

    if (Object.keys(value).length === 0) delete next[slot];
    else next[slot] = value;

    const around = node.parent === null ? undefined : updated.get(node.parent);

    if (
      !isRoot &&
      flowAxis(around, node) === undefined &&
      (!sameOwnSize(baseOverride, value) ||
        (grown !== undefined && (grown.horizontal || grown.vertical) && isOwnBox(value)))
    )
      placed.set(node.id, node);

    const parentPrior = isRoot
      ? container
      : node.parent === null
        ? undefined
        : (resized.get(node.parent)?.before ?? updated.get(node.parent));

    const parentAfter = isRoot
      ? container
      : node.parent === null
        ? undefined
        : (resized.get(node.parent)?.after ?? updated.get(node.parent));

    const beforeBox = atSize(rawPrior, parentPrior);
    const afterBox = atSize(node, parentAfter);
    updated.set(node.id, node);

    if (
      rawPrior.kind === "Frame" &&
      (afterBox.width !== beforeBox.width ||
        afterBox.height !== beforeBox.height ||
        node.border !== rawPrior.border)
    ) {
      resized.set(node.id, { before: beforeBox, after: afterBox });

      const grows = (axis: PinAxis) =>
        afterBox[axisFields[axis].length] !== beforeBox[axisFields[axis].length] &&
        // A resize back to the size of the main component ends the own size, and is still a resize.
        (grown?.[axis] === true || ownsAxis(baseOverride, axis) || ownsAxis(value, axis));

      growth.set(node.id, { horizontal: grows("horizontal"), vertical: grows("vertical") });
    }

    if (rawSource !== undefined && rawSource.kind === "Frame") {
      const parentSourceBefore = isRoot
        ? undefined
        : node.parent === null
          ? undefined
          : (sourceResized.get(node.parent)?.before ?? updated.get(node.parent));

      let sourceBeforeBox = atSize(rawSource, parentSourceBefore);

      // Without a size of its own, the content keeps the layout of the main component.
      if (movingSource === undefined) {
        for (const axis of pinAxes) {
          const { length } = axisFields[axis];

          if (!ownsAxis(value, axis))
            sourceBeforeBox = withLength(sourceBeforeBox, axis, afterBox[length]);
        }
      }

      if (
        afterBox.width !== sourceBeforeBox.width ||
        afterBox.height !== sourceBeforeBox.height ||
        node.border !== rawSource.border
      )
        sourceResized.set(node.id, { before: sourceBeforeBox, after: afterBox });
    }
  }

  return { overrides: next, placed };
}

type OldContentSlot = {
  readonly oldSlot: Layer;
  readonly slotName: string;
  readonly state: "filled" | "cleared" | "default";
  readonly customSubtrees: readonly (readonly Layer[])[];
};

function collectSubtreeFrom(
  root: Layer,
  childrenByParent: ReadonlyMap<LayerId, readonly Layer[]>,
): Layer[] {
  const result: Layer[] = [];
  const stack: Layer[] = [root];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined) break;
    result.push(current);
    const direct = childrenByParent.get(current.id);

    if (direct === undefined) continue;

    for (let index = direct.length - 1; index >= 0; index -= 1) {
      const child = direct[index];

      if (child !== undefined) stack.push(child);
    }
  }

  return result;
}

function inspectOldInstance(
  old: readonly Layer[],
  source: readonly Layer[],
  before: ReadonlyMap<LayerId, Layer>,
  previousChildren: ReadonlyMap<LayerId, readonly Layer[]>,
  resetContentSlotIds?: ReadonlySet<LayerId>,
):
  | {
      readonly structural: readonly Layer[];
      readonly slots: readonly OldContentSlot[];
    }
  | undefined {
  const root = old[0];

  if (root === undefined) return { structural: [], slots: [] };
  const childrenByParent = new Map<LayerId, Layer[]>();

  for (const node of old.slice(1)) {
    if (node.parent === null) continue;
    const siblings = childrenByParent.get(node.parent) ?? [];
    siblings.push(node);
    childrenByParent.set(node.parent, siblings);
  }

  const sourceChildren = new Map<LayerId, Layer[]>();

  for (const node of source.slice(1)) {
    if (node.parent === null) continue;
    const siblings = sourceChildren.get(node.parent) ?? [];
    siblings.push(node);
    sourceChildren.set(node.parent, siblings);
  }

  const ownSourceSlots = contentSlotFrames(source);
  const structural: Layer[] = [root];
  const structuralSet = new Set<LayerId>([root.id]);
  const slotFrameSet = new Set<LayerId>();

  for (const node of old.slice(1)) {
    if (node.parent === null || !structuralSet.has(node.parent)) continue;

    if (node.sourceNodeId === undefined) {
      // Ordinary layers are only permitted directly inside a content slot frame.
      if (!slotFrameSet.has(node.parent)) return undefined;
      continue;
    }

    structural.push(node);
    structuralSet.add(node.id);
    const prior = before.get(node.id);

    if (node.contentSlot !== undefined || prior?.contentSlot !== undefined) {
      slotFrameSet.add(node.id);
    }
  }

  const slots: OldContentSlot[] = [];

  for (const oldSlot of structural) {
    if (!slotFrameSet.has(oldSlot.id)) continue;
    const prior = before.get(oldSlot.id);
    const slotName = oldSlot.contentSlot ?? prior?.contentSlot;

    if (slotName === undefined) continue;

    if (resetContentSlotIds?.has(oldSlot.id) === true) {
      slots.push({ oldSlot, slotName, state: "default", customSubtrees: [] });
      continue;
    }

    const direct = childrenByParent.get(oldSlot.id) ?? [];
    const ordinaryDirect = direct.filter((child) => child.sourceNodeId === undefined);
    const defaultDirect = direct.filter((child) => child.sourceNodeId !== undefined);
    const prevDirect = previousChildren.get(oldSlot.id) ?? [];
    const hadOrdinary = prevDirect.some((child) => child.sourceNodeId === undefined);
    const hadDefault = prevDirect.some((child) => child.sourceNodeId !== undefined);

    if (ordinaryDirect.length > 0) {
      slots.push({
        oldSlot,
        slotName,
        state: "filled",
        customSubtrees: ordinaryDirect.map((child) => collectSubtreeFrom(child, childrenByParent)),
      });
      continue;
    }

    if (oldSlot.contentSlotCleared === true || hadOrdinary) {
      slots.push({ oldSlot, slotName, state: "cleared", customSubtrees: [] });
      continue;
    }

    const matchedSourceSlot =
      ownSourceSlots.find((item) => (item.slotId ?? item.id) === oldSlot.sourceNodeId) ??
      ownSourceSlots.find((item) => item.contentSlot?.toLowerCase() === slotName.toLowerCase());

    const sourceHasDefault =
      matchedSourceSlot !== undefined &&
      (sourceChildren.get(matchedSourceSlot.id)?.length ?? 0) > 0;

    if (hadDefault && defaultDirect.length === 0 && sourceHasDefault) {
      slots.push({ oldSlot, slotName, state: "cleared", customSubtrees: [] });
      continue;
    }

    slots.push({ oldSlot, slotName, state: "default", customSubtrees: [] });
  }

  return { structural, slots };
}

/** The box of a layer on screen, in the coordinates of its parent. */
type Boxes = (layer: Layer) => Box;

/**
 * Prefer the box that a browser drew before the edit. A stack draws its children elsewhere than
 * their saved positions say, so without a browser that place is worked out. An edit that moved or
 * resized a layer itself wins over the old drawing.
 */
function drawnBoxes(before: ReadonlyMap<LayerId, Layer>, shown: Shown): Boxes {
  let stacked: Boxes | undefined;

  return (layer) => {
    const prior = before.get(layer.id);

    if (
      prior === undefined ||
      prior.parent !== layer.parent ||
      prior.x !== layer.x ||
      prior.y !== layer.y ||
      prior.width !== layer.width ||
      prior.height !== layer.height
    )
      return layer;

    const drawn = shown().get(layer.id);

    if (drawn !== undefined) return drawn;
    stacked ??= stackBoxes([...before.values()]);

    return stacked(prior);
  };
}

/** The frames around a layer, starting with `parent`. */
function framesAround(byId: ReadonlyMap<LayerId, Layer>, parent: LayerId | null): readonly Layer[] {
  const chain: Layer[] = [];
  let cursor = parent;

  while (cursor !== null) {
    const frame = byId.get(cursor);

    if (frame === undefined) break;
    chain.push(frame);
    cursor = frame.parent;
  }

  return chain;
}

/** Give a layer the position and turn in `parent` that keep it where it is on the page. */
function placedInParent(
  layer: Layer,
  parent: LayerId | null,
  byId: ReadonlyMap<LayerId, Layer>,
  boxOf: Boxes,
): Layer {
  const inner = framesAround(byId, layer.parent);
  const outer = framesAround(byId, parent).toReversed();
  const box = boxOf(layer);
  let x = box.x + box.width / 2;
  let y = box.y + box.height / 2;
  let linear = layerMatrix(layer);

  for (const frame of inner) {
    const around = boxOf(frame);
    const inset = borderInsets(frame.border);
    const matrix = layerMatrix(frame);

    const center = applyMatrix(matrix, {
      x: x - around.width / 2 + inset.left,
      y: y - around.height / 2 + inset.top,
    });

    x = around.x + around.width / 2 + center.x;
    y = around.y + around.height / 2 + center.y;
    linear = mulMatrix(matrix, linear);
  }

  for (const frame of outer) {
    const around = boxOf(frame);
    const inset = borderInsets(frame.border);
    const inverse = invertOrthogonal(layerMatrix(frame));

    const center = applyMatrix(inverse, {
      x: x - around.x - around.width / 2,
      y: y - around.y - around.height / 2,
    });

    x = center.x + around.width / 2 - inset.left;
    y = center.y + around.height / 2 - inset.top;
    linear = mulMatrix(inverse, linear);
  }

  const moved = {
    ...layer,
    parent,
    x: Math.round((x - box.width / 2) * 1000) / 1000 + 0,
    y: Math.round((y - box.height / 2) * 1000) / 1000 + 0,
  };

  if (Equal.equals(linear, layerMatrix(layer))) return moved;
  const { rotation, flipX, flipY } = decomposeOrthogonal(linear);

  return {
    ...Struct.omit(moved, ["flipX", "flipY"]),
    rotation,
    ...(flipX && { flipX }),
    ...(flipY && { flipY }),
  };
}

/** A layer in its new place, and the sibling that it comes right after. */
type Rescued = { readonly layer: Layer; readonly after: LayerId };

/**
 * Move a layer out of a frame that can no longer hold it, without moving it on the page.
 *
 * This is the one rule for slot content whose slot is gone, in a file as well as in a shared room:
 * the layer goes to the closest frame around the instance that can hold layers, right after the
 * branch it came from. It keeps its box, turn and size, and stays invisible when it was inside
 * something hidden.
 *
 * @param lost - Frames that cannot hold the layer although they are still in `byId`.
 */
function rescueLayer(
  layer: Layer,
  byId: ReadonlyMap<LayerId, Layer>,
  lost: ReadonlySet<LayerId>,
  boxOf: Boxes,
): Rescued {
  let after = layer.id;
  let refuge: Layer | undefined;
  let hidden = layer.hidden;

  for (const frame of framesAround(byId, layer.parent)) {
    const holds =
      !lost.has(frame.id) &&
      frame.instanceOf === undefined &&
      (frame.sourceNodeId === undefined || frame.contentSlot !== undefined);

    if (holds) {
      refuge = frame;
      break;
    }

    after = frame.id;
    hidden ||= frame.hidden;
  }

  const placed = placedInParent(layer, refuge?.id ?? null, byId, boxOf);
  const { width, height } = boxOf(layer);

  const stretched = {
    ...(layer.pins?.horizontal === "scale" && { width }),
    ...(layer.pins?.vertical === "scale" && { height }),
  };

  // A stack would line the layer up with its other children, so there it keeps its place by pins.
  const flows = refuge?.layout !== undefined && refuge.layout.direction !== "free";

  return {
    after,
    layer: {
      ...Struct.omit(placed, ["pins", "gridCell"]),
      ...stretched,
      ...freezeFill(placed, { width, height }),
      ...(flows && { pins: { horizontal: "start", vertical: "start" } }),
      hidden,
    },
  };
}

/** Whether the middle of a layer lies in a frame that is somewhere else in the tree. */
function liesIn(
  layer: Layer,
  frame: Layer,
  byId: ReadonlyMap<LayerId, Layer>,
  boxOf: Boxes,
): boolean {
  const { x, y } = placedInParent(layer, frame.id, byId, boxOf);
  const { width, height } = boxOf(layer);
  const around = boxOf(frame);
  const middle = { x: x + width / 2, y: y + height / 2 };

  return middle.x >= 0 && middle.y >= 0 && middle.x <= around.width && middle.y <= around.height;
}

/**
 * How far a stack moves its late layers along its axis, when its other layers were rescued before.
 *
 * The stack is empty by now, so the first late layer would get the first place in it, where it
 * covers or hides under the others. It goes after them instead, and the next ones follow it.
 */
function lateShift(
  first: Layer,
  stack: Layer,
  earlier: readonly Layer[],
  byId: ReadonlyMap<LayerId, Layer>,
  boxOf: Boxes,
): Pick<Layer, "x" | "y"> {
  const direction = flowAxis(stack, first);

  if (stack.layout === undefined || direction === undefined || earlier.length === 0)
    return { x: 0, y: 0 };

  const { origin, length } = axisFields[direction === "row" ? "horizontal" : "vertical"];

  const ends = earlier.map(
    (other) => placedInParent(other, stack.id, byId, boxOf)[origin] + boxOf(other)[length],
  );

  const by = Math.max(0, Math.max(...ends) + stack.layout.gap - boxOf(first)[origin]);

  return { x: 0, y: 0, [origin]: by };
}

/**
 * Rescue the layers of one page whose place is gone.
 *
 * Two people in a room can fill a frame and remove it at once. Then a layer sits in a frame that was
 * deleted, or in a part of an instance that is no slot.
 *
 * @param layers - The layers of a page, also the deleted frames that still have content.
 * @param deleted - The deleted frames in `layers`. They tell where their content was, and go.
 */
export function rescueStrandedLayers(
  layers: readonly Layer[],
  deleted: ReadonlySet<LayerId>,
): readonly Layer[] {
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const structure = new Set<LayerId>();
  const stranded: Layer[] = [];

  for (const layer of layers) {
    const parent = layer.parent === null ? undefined : byId.get(layer.parent);
    const inside = parent !== undefined && structure.has(parent.id);

    if (layer.instanceOf !== undefined || (inside && layer.sourceNodeId !== undefined))
      structure.add(layer.id);

    if (parent === undefined || deleted.has(layer.id)) continue;

    const misplaced =
      inside &&
      layer.sourceNodeId === undefined &&
      (parent.sourceNodeId === undefined || parent.contentSlot === undefined);

    if (deleted.has(parent.id) || misplaced) stranded.push(layer);
  }

  if (stranded.length === 0) return layers;
  const children = new Map<LayerId | null, LayerId[]>();

  for (const { id, parent } of layers) {
    const siblings = children.get(parent);

    if (siblings === undefined) children.set(parent, [id]);
    else siblings.push(id);
  }

  const newest = new Map<LayerId, LayerId>();
  const rescuedBefore = new Map<LayerId, readonly Layer[]>();
  const shifts = new Map<LayerId, Pick<Layer, "x" | "y">>();
  const boxOf = stackBoxes(layers);

  /** The person who removed the frame took its other layers out. They follow the branch directly. */
  const followers = (after: LayerId, refuge: LayerId | null): readonly Layer[] => {
    const branch = byId.get(after);
    const siblings = children.get(refuge) ?? [];
    const next = siblings.slice(siblings.indexOf(after) + 1).flatMap((id) => byId.get(id) ?? []);

    return branch === undefined
      ? []
      : Arr.takeWhile(
          next,
          (layer) => !deleted.has(layer.id) && liesIn(layer, branch, byId, boxOf),
        );
  };

  // Outer layers come first, so a layer inside a rescued instance starts from its new place.
  for (const { id } of stranded) {
    const layer = byId.get(id);

    if (layer === undefined || layer.parent === null) continue;
    const frame = byId.get(layer.parent);

    if (frame === undefined) continue;
    const { after, layer: found } = rescueLayer(layer, byId, deleted, boxOf);
    const others = rescuedBefore.get(after) ?? followers(after, found.parent);
    rescuedBefore.set(after, others);
    const earlier = others.filter((other) => liesIn(other, frame, byId, boxOf));
    const shift = shifts.get(frame.id) ?? lateShift(layer, frame, earlier, byId, boxOf);
    shifts.set(frame.id, shift);

    const { layer: rescued } = rescueLayer(layer, byId, deleted, (other) => {
      const box = boxOf(other);

      return other === layer ? { ...box, x: box.x + shift.x, y: box.y + shift.y } : box;
    });

    const old = children.get(layer.parent);
    old?.splice(old.indexOf(id), 1);
    const siblings = children.get(rescued.parent) ?? [];
    siblings.splice(siblings.indexOf(newest.get(after) ?? others.at(-1)?.id ?? after) + 1, 0, id);
    children.set(rescued.parent, siblings);
    newest.set(after, id);
    byId.set(id, rescued);
  }

  const result: Layer[] = [];

  const visit = (parent: LayerId | null) => {
    for (const id of children.get(parent) ?? []) {
      const layer = byId.get(id);

      if (layer !== undefined && !deleted.has(id)) result.push(layer);
      visit(id);
    }
  };

  visit(null);

  return result;
}

type ClonedInstanceResult = {
  readonly layers: Layer[];
  readonly lostSlots: readonly OldContentSlot[];
};

/** The part of its length by which a pin holds a layer: its start, its middle or its end. */
const heldShare = { start: 0, center: 0.5, end: 1, stretch: 0, scale: 0 } as const;

const noOverride: SlotOverrides = {};

type OwnBox = {
  /** The layer as the main component has it. */
  readonly source: Layer;
  /** The layer of the main component after its parent changed size. */
  readonly followed: Layer;
  readonly parent: Layer;
  /** The layer as an edit left it. */
  readonly edited: Layer | undefined;
};

/**
 * Place a layer with a size of its own inside an instance.
 *
 * The edge or the middle that its pins hold stays where the main component has it. Whatever an edit
 * moved it away from there is kept as an offset, so the layer stays where the edit put it.
 */
function placeOwnBox(own: Layer, stored: SlotOverrides, box: OwnBox) {
  let layer = own;
  let value = stored;

  if (flowAxis(box.parent, own) === undefined)
    for (const axis of pinAxes) {
      const offset = ownOffset(own, stored, axis, box);
      const placed = offset.at + offset.by;
      value = withOffset(value, axis, offset.by);
      layer = placeAlong(layer, axis, placed);

      if (own.pins?.[axis] === "scale" && ownsAxis(value, axis))
        layer = withOwnShares(layer, axis, box.parent);
    }

  return { layer, value };
}

function placeAlong(layer: Layer, axis: PinAxis, at: number): Layer {
  const { origin } = axisFields[axis];

  return layer[origin] === at ? layer : { ...layer, [origin]: at };
}

function withOffset(value: SlotOverrides, axis: PinAxis, by: number): SlotOverrides {
  const { offset } = ownSizeFields[axis];

  if ((value[offset] ?? 0) === by) return value;

  return by === 0 ? Struct.omit(value, [offset]) : { ...value, [offset]: by };
}

/** The length by which pins move a layer: a part of its parent, whatever its limits make of it. */
function heldLength(layer: Layer, axis: PinAxis, parent: Layer): number {
  const { length, sizing } = axisFields[axis];
  const rule = layer[sizing];

  if (rule?.mode === "relative") return (parent[length] * rule.percent) / 100;

  return rule?.mode === "fill" ? parent[length] : layer[length];
}

/** Where the pins hold a layer of this size, and how far from there it is. */
function ownOffset(
  own: Layer,
  stored: SlotOverrides,
  axis: PinAxis,
  { source, followed, parent, edited }: OwnBox,
) {
  const { origin, offset } = ownSizeFields[axis];
  const pin = own.pins?.[axis];
  const mode = sizingMode(own, axis);
  const held = pin === undefined ? 0 : heldShare[pin];

  // A mode other than Fixed ends a Stretch pin, and then nothing moves the layer.
  const at =
    pin === "scale" && mode !== "fixed"
      ? source[origin]
      : own[origin] +
        (held === 0
          ? 0
          : held * (heldLength(followed, axis, parent) - heldLength(own, axis, parent)));

  const by =
    edited === undefined
      ? (stored[offset] ?? 0)
      : Math.round((edited[origin] - at) * 1000) / 1000 + 0;

  return { at, by };
}

/** The shares of the main component describe its own box. A mode other than Fixed ends the pin. */
function withOwnShares(layer: Layer, axis: PinAxis, parent: Layer): Layer {
  if (layer.pins == null) return layer;
  const { origin, length } = axisFields[axis];

  if (sizingMode(layer, axis) !== "fixed")
    return { ...layer, pins: { ...withShares(layer.pins, axis, undefined), [axis]: "start" } };

  const inner = parentContentBox(parent, false)[length];

  return {
    ...layer,
    pins: withShares(layer.pins, axis, scalePinInsets(layer[origin], layer[length], inner)),
  };
}

/** Store where an edit put the layers with a size of their own. */
function withOffsets(
  layers: readonly Layer[],
  overrides: Overrides,
  offsets: ReadonlyMap<LayerId, SlotOverrides>,
): readonly Layer[] {
  const [root, ...rest] = layers;
  const moved = [...offsets].filter(([slot, value]) => value !== (overrides[slot] ?? noOverride));

  if (root === undefined || moved.length === 0) return layers;
  const next: Record<LayerId, SlotOverrides> = { ...overrides };

  for (const [slot, value] of moved) {
    if (Object.keys(value).length === 0) delete next[slot];
    else next[slot] = value;
  }

  return [
    Object.keys(next).length === 0
      ? Struct.omit(root, ["overrides"])
      : { ...root, overrides: next },
    ...rest,
  ];
}

function cloneInstance(
  instance: Layer,
  main: Layer,
  source: readonly Layer[],
  previousStructural: readonly Layer[],
  oldSlots: readonly OldContentSlot[],
  { overrides, placed }: CollectedOverrides,
  fresh: (slot: LayerId) => LayerId,
  container: Layer | undefined,
  resolveLinks?: (layer: Layer, mode: ThemeModeId | null) => Layer,
  rootMode: ThemeModeId | null = null,
  validModes?: ReadonlySet<ThemeModeId>,
): ClonedInstanceResult {
  const current = new Map(previousStructural.map((layer) => [layer.sourceNodeId, layer]));
  const ownSourceSlots = contentSlotFrames(source);
  const ownSourceSlotIds = new Set(ownSourceSlots.map((layer) => layer.id));

  // Match previous content slots to new source slots: first by sourceNodeId (preserves content on rename),
  // then by contentSlot name (preserves content across variant switches).
  const matchedOldBySourceId = new Map<LayerId, OldContentSlot>();
  const usedOld = new Set<OldContentSlot>();

  for (const sourceSlot of ownSourceSlots) {
    const key = sourceSlot.slotId ?? sourceSlot.id;

    const bySource = oldSlots.find(
      (entry) => !usedOld.has(entry) && entry.oldSlot.sourceNodeId === key,
    );

    if (bySource !== undefined) {
      matchedOldBySourceId.set(sourceSlot.id, bySource);
      usedOld.add(bySource);
    }
  }

  for (const sourceSlot of ownSourceSlots) {
    if (matchedOldBySourceId.has(sourceSlot.id) || sourceSlot.contentSlot === undefined) continue;
    const expected = sourceSlot.contentSlot.toLowerCase();

    const byName = oldSlots.find(
      (entry) => !usedOld.has(entry) && entry.slotName.toLowerCase() === expected,
    );

    if (byName !== undefined) {
      matchedOldBySourceId.set(sourceSlot.id, byName);
      usedOld.add(byName);
    }
  }

  const keys = new Set(source.map((layer) => layer.slotId ?? layer.id));

  // A slot name can go to another part. The old frame still stands for its own part if there is one.
  const freed = (frame: Layer) =>
    frame.sourceNodeId !== undefined && keys.has(frame.sourceNodeId) ? undefined : frame;

  const kept = new Set<OldContentSlot>();
  const ids = new Map<LayerId, LayerId>();
  const skipSourceDescendants = new Set<LayerId>();
  const baseStructural: Layer[] = [];
  const slotById = new Map<LayerId, LayerId>();
  const filledSlotById = new Map<LayerId, OldContentSlot>();
  const hasOverrides = Object.keys(overrides).length > 0;

  for (const layer of source) {
    if (baseStructural.length === 0) {
      ids.set(layer.id, instance.id);

      const base: Layer = {
        ...Struct.omit(ordinaryLayer(layer), ["pins", "gridCell"]),
        ...Struct.pick(instance, [
          "id",
          "parent",
          ...placedFields,
          "instanceOf",
          "variantProps",
          "slotId",
        ]),
        ...(hasOverrides && { overrides }),
      };

      baseStructural.push(base);
      slotById.set(instance.id, main.id);
      continue;
    }

    if (layer.parent !== null && skipSourceDescendants.has(layer.parent)) {
      skipSourceDescendants.add(layer.id);
      continue;
    }

    const slot = layer.slotId ?? layer.id;
    const isSlot = ownSourceSlotIds.has(layer.id) && layer.contentSlot !== undefined;
    const matchedSlot = isSlot ? matchedOldBySourceId.get(layer.id) : undefined;
    const old = current.get(slot) ?? (matchedSlot && freed(matchedSlot.oldSlot));
    const id = old?.id ?? fresh(slot);
    const parent = layer.parent === null ? undefined : ids.get(layer.parent);

    if (!parent) continue;
    ids.set(layer.id, id);

    const slotName = isSlot ? layer.contentSlot : undefined;

    const baseChild: Layer = {
      ...ordinaryLayer(layer),
      id,
      parent,
      sourceNodeId: slot,
      ...(slotName !== undefined && { contentSlot: slotName }),
      ...(matchedSlot?.state === "cleared" && { contentSlotCleared: true as const }),
    };

    const child = old?.slotId ? { ...baseChild, slotId: old.slotId } : baseChild;
    baseStructural.push(child);
    slotById.set(id, slot);

    if (matchedSlot?.state === "filled") {
      kept.add(matchedSlot);
      filledSlotById.set(id, matchedSlot);
      skipSourceDescendants.add(layer.id);
    } else if (matchedSlot?.state === "cleared") {
      skipSourceDescendants.add(layer.id);
    }
  }

  const sourceById = new Map(baseStructural.map((layer) => [layer.id, layer]));
  const resolvedById = new Map<LayerId, Layer>();
  const boxes = new Map<LayerId, Layer>();
  const offsets = new Map<LayerId, SlotOverrides>();
  const hasOwnBoxes = placed.size > 0 || Object.values(overrides).some(isOwnBox);
  const modeById = new Map<LayerId, ThemeModeId | null>();

  const modeFor = (layer: Layer): ThemeModeId | null => {
    const inherited =
      layer.id === instance.id || layer.parent === null
        ? rootMode
        : (modeById.get(layer.parent) ?? rootMode);

    if (layer.themeMode === null) return null;

    if (
      layer.themeMode !== undefined &&
      (validModes === undefined || validModes.has(layer.themeMode))
    )
      return layer.themeMode;

    return inherited;
  };

  const resolveNode = (layer: Layer): Layer => {
    const slot = slotById.get(layer.id);
    const mode = modeFor(layer);
    modeById.set(layer.id, mode);

    if (layer.id === instance.id) {
      let own = resolve(layer, slot === undefined ? undefined : overrides[slot]);

      if (resolveLinks !== undefined) own = resolveLinks(own, mode);

      // The page has no size to share, so there an instance keeps the one it was placed with.
      if (own.parent === null) {
        own = { ...own, ...freezeFill(own, instance) };
      } else if (container !== undefined) {
        const sized = atSize(own, container);

        for (const axis of pinAxes) {
          const { length, sizing } = axisFields[axis];
          const shared = own[sizing]?.mode === "relative" || own.pins?.[axis] === "scale";

          if (shared && ownsAxis(overrides[main.id], axis) && own[length] !== sized[length])
            own = withLength(own, axis, sized[length]);
        }
      }

      resolvedById.set(own.id, own);

      if (hasOwnBoxes) boxes.set(own.id, atSize(own, container));

      return own;
    }

    let own = resolve(layer, slot === undefined ? undefined : overrides[slot]);

    if (resolveLinks !== undefined) own = resolveLinks(own, mode);
    let finalLayer = own;

    if (slot !== undefined && overrides[slot]?.otherStyles !== undefined) {
      // Its place comes from the main component, where other margins count.
      const parentLayer = layer.parent === null ? undefined : resolvedById.get(layer.parent);
      const shift = styleShift(layer, own, { before: parentLayer, after: parentLayer });
      finalLayer = { ...own, x: own.x + shift.x, y: own.y + shift.y };
    }

    if (hasOwnBoxes && slot !== undefined) {
      const around = layer.parent === null ? undefined : boxes.get(layer.parent);
      const value = overrides[slot];
      const edited = placed.get(layer.id);

      if (around !== undefined && (edited !== undefined || isOwnBox(value))) {
        const settled = placeOwnBox(finalLayer, value ?? noOverride, {
          source: sourceById.get(layer.id) ?? layer,
          followed: layer,
          parent: around,
          edited,
        });

        finalLayer = settled.layer;

        if (edited !== undefined) offsets.set(slot, settled.value);
      }

      boxes.set(finalLayer.id, atSize(finalLayer, around));
    }

    resolvedById.set(finalLayer.id, finalLayer);

    return finalLayer;
  };

  const resolvedStructural = baseStructural.map(resolveNode);

  /**
   * Content only moves along an axis on which its frame has a size of its own. Elsewhere it keeps
   * the layout of the main component, also in older files where the two sizes differ.
   */
  const origins = baseStructural.map((layer, index) => {
    const shown = resolvedStructural[index];
    const slot = slotById.get(layer.id);
    let origin = layer;

    for (const axis of pinAxes) {
      const { length, sizing } = axisFields[axis];

      if (shown === undefined || (slot !== undefined && ownsAxis(overrides[slot], axis))) continue;

      if (shown[length] !== origin[length]) origin = withLength(origin, axis, shown[length]);

      if (shown[sizing] !== undefined && shown[sizing] !== origin[sizing])
        origin = withRule(origin, axis, shown[sizing]);
    }

    return origin;
  });

  // Only invoke the frame resize engine when a layer's size, sizing rule, or border changed.
  const needsReflow = resolvedStructural.some((layer, index) => {
    const prev = origins[index];

    return (
      prev !== undefined &&
      (layer.width !== prev.width ||
        layer.height !== prev.height ||
        layer.widthSizing !== prev.widthSizing ||
        layer.heightSizing !== prev.heightSizing ||
        layer.border !== prev.border)
    );
  });

  if (needsReflow) resolvedById.clear();

  const settledStructural = withOffsets(
    needsReflow ? updateLayers(origins, resolveNode) : resolvedStructural,
    overrides,
    offsets,
  );

  let result: Layer[];

  if (filledSlotById.size === 0) {
    result = [...settledStructural];
  } else {
    result = [];

    for (const node of settledStructural) {
      result.push(node);
      const matchedSlot = filledSlotById.get(node.id);

      if (matchedSlot === undefined) continue;
      const { oldSlot, customSubtrees } = matchedSlot;

      const slotResized =
        node.width !== oldSlot.width ||
        node.height !== oldSlot.height ||
        node.border !== oldSlot.border;

      for (const subtree of customSubtrees) {
        const [first, ...rest] = subtree;

        if (first === undefined) continue;

        const reparented =
          first.parent === node.id ? subtree : [{ ...first, parent: node.id }, ...rest];

        if (!slotResized) {
          for (const descendant of reparented) result.push(descendant);
        } else {
          const oldSlotFrame: Layer = { ...oldSlot, id: node.id };

          const adjusted = updateLayers([oldSlotFrame, ...reparented], (item) =>
            item === oldSlotFrame ? node : item,
          );

          for (const descendant of adjusted.slice(1)) result.push(descendant);
        }
      }
    }
  }

  // A slot can also be gone because the slot around it got content of its own.
  const lostSlots = oldSlots.filter((entry) => entry.state === "filled" && !kept.has(entry));

  return { layers: result, lostSlots };
}

function replaceBranches(
  file: DesignFile,
  replacements: ReadonlyMap<LayerId, readonly Layer[]>,
  rescuedAfter?: ReadonlyMap<LayerId, readonly Layer[]>,
): DesignFile {
  const pages = Arr.map(file.pages, (page) => {
    const replaced = new Set<LayerId>();
    const layers: Layer[] = [];
    let changed = false;

    for (const node of page.layers) {
      if (node.parent !== null && replaced.has(node.parent)) {
        replaced.add(node.id);
        continue;
      }

      const branch = replacements.get(node.id);

      if (branch) {
        changed = true;
        replaced.add(node.id);

        for (const item of branch) layers.push(item);

        const rescued = rescuedAfter?.get(node.id);

        if (rescued !== undefined) {
          for (const item of rescued) layers.push(item);
        }
      } else {
        layers.push(node);

        const rescued = rescuedAfter?.get(node.id);

        if (rescued !== undefined) {
          changed = true;

          for (const item of rescued) layers.push(item);
        }
      }
    }

    return !changed || sameItems(layers, page.layers) ? page : { ...page, layers };
  });

  return { ...file, pages };
}

/** An instance takes its sizing from its main, which can make it Relative inside a Fit stack. */
function settlePages(file: DesignFile, previous: DesignFile, shown: Shown): DesignFile {
  const pages = Arr.map(file.pages, (page) => {
    const before = previous.pages.find((item) => item.id === page.id)?.layers;
    const layers = settleFitted(page.layers, before, shown);

    return layers === page.layers ? page : { ...page, layers };
  });

  return { ...file, pages };
}

/**
 * Make a layer independent of its component.
 *
 * Instances of a variant store their overrides under the slots of the variant's layers, so a layer
 * inside a variant keeps its slot.
 */
function freezeLayer(layer: Layer, inVariant: boolean): Layer {
  const frozen = ordinaryLayer(layer);

  return inVariant && layer.slotId !== undefined ? { ...frozen, slotId: layer.slotId } : frozen;
}

function isInsideVariant(file: DesignFile, id: LayerId): boolean {
  const layers = file.pages.find((page) => page.layers.some((layer) => layer.id === id))?.layers;
  const byId = new Map(layers?.map((layer) => [layer.id, layer]));
  let parent = byId.get(id)?.parent ?? null;

  while (parent !== null) {
    const layer = byId.get(parent);

    if (layer?.variantOf !== undefined) return true;
    parent = layer?.parent ?? null;
  }

  return false;
}

/** Freeze a rendered branch in place, retaining every layer ID and resolved style. */
export function detachInstance(file: DesignFile, id: LayerId): DesignFile {
  const branch = indexBranches(file)(id);

  if (!branch?.[0]?.instanceOf) return file;
  const inVariant = isInsideVariant(file, id);
  const owned = new Set(instanceStructure(branch).map((layer) => layer.id));

  return replaceBranches(
    file,
    new Map([
      [id, branch.map((layer) => (owned.has(layer.id) ? freezeLayer(layer, inVariant) : layer))],
    ]),
  );
}

/** What a layer passes on to the layers inside it while orphans are frozen. */
type Enclosing = {
  /** An instance without a main component surrounds the layer. */
  readonly orphan: boolean;
  /** Whether the surrounding variant still has a main component. */
  readonly variant: "live" | "orphan" | undefined;
};

/** Make the instances and variants ordinary whose main component is gone. */
function freezeOrphans(file: DesignFile, mains: ReadonlyMap<ComponentId, Layer>): DesignFile {
  const pages = Arr.map(file.pages, (page) => {
    const enclosing = new Map<LayerId, Enclosing>();

    const layers = page.layers.map((layer) => {
      const outer = layer.parent === null ? undefined : enclosing.get(layer.parent);

      // Ordinary layers placed inside a content slot do not inherit an enclosing orphan instance.
      const inheritedOrphan = outer?.orphan === true && layer.sourceNodeId !== undefined;

      const orphan =
        inheritedOrphan || (layer.instanceOf !== undefined && !mains.has(layer.instanceOf));

      const own =
        layer.variantOf === undefined ? undefined : mains.has(layer.variantOf) ? "live" : "orphan";

      const variant = outer?.variant === "live" ? "live" : (own ?? outer?.variant);

      if (orphan || variant !== undefined) enclosing.set(layer.id, { orphan, variant });

      if (orphan || own === "orphan") return freezeLayer(layer, outer?.variant === "live");

      if (outer?.variant === "orphan") {
        let cleaned = layer;

        if (cleaned.slotId !== undefined) cleaned = Struct.omit(cleaned, ["slotId"]);

        if (isOwnContentSlot(cleaned)) cleaned = Struct.omit(cleaned, ["contentSlot"]);

        return cleaned;
      }

      return layer;
    });

    return layers.every((layer, index) => layer === page.layers[index])
      ? page
      : { ...page, layers };
  });

  return pages.every((page, index) => page === file.pages[index]) ? file : { ...file, pages };
}

/** Change layers one by one. Pages, and a file, without a change stay the same object. */
function mapLayers(file: DesignFile, change: (layer: Layer) => Layer): DesignFile {
  const pages = Arr.map(file.pages, (page) => {
    const layers = page.layers.map(change);

    return layers.every((layer, index) => layer === page.layers[index])
      ? page
      : { ...page, layers };
  });

  return pages.every((page, index) => page === file.pages[index]) ? file : { ...file, pages };
}

/** The closest component or variant frame around each layer that belongs to one. */
function componentFrames(pages: Pages): ReadonlyMap<LayerId, LayerId> {
  const frames = new Map<LayerId, LayerId>();

  for (const { layers } of pages) {
    for (const { id, parent, componentId, variantOf, instanceOf } of layers) {
      const around = parent === null ? undefined : frames.get(parent);

      if (componentId !== undefined || variantOf !== undefined) frames.set(id, id);
      else if (around !== undefined && instanceOf === undefined) frames.set(id, around);
    }
  }

  return frames;
}

/** Like {@link componentFrames}, with the layers inside instances. */
function nearestComponents(pages: Pages): ReadonlyMap<LayerId, LayerId> {
  const frames = new Map<LayerId, LayerId>();

  for (const { layers } of pages) {
    for (const { id, parent, componentId, variantOf } of layers) {
      const around = parent === null ? undefined : frames.get(parent);

      if (componentId !== undefined || variantOf !== undefined) frames.set(id, id);
      else if (around !== undefined) frames.set(id, around);
    }
  }

  return frames;
}

/**
 * A slot belongs to the component around it. A frame that an edit moves out of its component, or
 * into another slot, is an ordinary frame from then on.
 */
function dropMovedSlots(file: DesignFile, before: ReadonlyMap<LayerId, Layer>, previous: Pages) {
  if (!file.pages.some(({ layers }) => layers.some(isOwnContentSlot))) return file;
  const frames = componentFrames(file.pages);
  const framesBefore = componentFrames(previous);

  const byId = new Map(
    file.pages.flatMap(({ layers }) => layers.map((layer) => [layer.id, layer] as const)),
  );

  return mapLayers(file, (layer) => {
    if (!isOwnContentSlot(layer)) return layer;
    const around = framesAround(byId, layer.parent);
    const frame = around.findIndex(({ id }) => id === frames.get(layer.id));

    const owner =
      before.get(layer.id)?.contentSlot === undefined ? undefined : framesBefore.get(layer.id);

    return frame >= 0 &&
      !around.slice(0, frame).some(isOwnContentSlot) &&
      (owner === undefined || around.some(({ id }) => id === owner))
      ? layer
      : Struct.omit(layer, ["contentSlot"]);
  });
}

/**
 * A variant part names the part of the main component that it stands for. Two layers of one
 * component cannot stand for the same part, so a layer that joins one with that part gets none.
 */
function dropSharedParts(file: DesignFile, previous: Pages): DesignFile {
  if (!file.pages.some(({ layers }) => layers.some((layer) => layer.slotId !== undefined)))
    return file;

  const frames = nearestComponents(file.pages);
  const framesBefore = nearestComponents(previous);
  const claimed = new Map<LayerId, Map<LayerId, LayerId>>();

  const claim = (frame: LayerId, part: LayerId, id: LayerId) => {
    const parts = claimed.get(frame) ?? new Map<LayerId, LayerId>();
    claimed.set(frame, parts);

    if (!parts.has(part)) parts.set(part, id);
  };

  // The part itself cannot stand for anything else, so it comes before its copies. Among those, one
  // that was here already comes before one that joins.
  const rank = ({ id, slotId }: Layer) =>
    slotId === undefined ? 0 : framesBefore.get(id) === frames.get(id) ? 1 : 2;

  const all = file.pages.flatMap(({ layers }) => layers);

  for (const layer of all.toSorted((a, b) => rank(a) - rank(b))) {
    const frame = frames.get(layer.id);

    if (frame !== undefined) claim(frame, layer.slotId ?? layer.id, layer.id);
  }

  return mapLayers(file, (layer) => {
    const frame = frames.get(layer.id);

    return layer.slotId === undefined ||
      frame === undefined ||
      claimed.get(frame)?.get(layer.slotId) === layer.id
      ? layer
      : Struct.omit(layer, ["slotId"]);
  });
}

class ComponentError extends Schema.TaggedError<
  ComponentError,
  { readonly brand: unique symbol }
>()("ComponentError", { reason: Schema.String }) {}

const circularReason = "Check for a circular link or a duplicate property or variant.";

const structureReason = "Edit the main component to change its structure.";

type SettleOptions = {
  readonly resetContentSlotIds?: ReadonlySet<LayerId> | undefined;
  /** Bring only these instances up to date, for a preview. */
  readonly only?: ReadonlySet<LayerId>;
};

function isInstanceLayer(layer: Layer): boolean {
  return layer.instanceOf !== undefined || layer.sourceNodeId !== undefined;
}

/**
 * Resolve inner sets first so outer slots see the final nested tree. Compare only the
 * user's pre-resolution edits with the last snapshot, never two inherited versions.
 *
 * @param shown - The layers at their size on screen before the edit, when a browser can tell.
 * @returns The settled file, or why components cannot hold this edit. The result is always a file
 *   that can be saved.
 */
function settleComponents(
  edited: DesignFile,
  previous: DesignFile,
  shown: Shown,
  { resetContentSlotIds, only }: SettleOptions = {},
): Result.Result<DesignFile, ComponentError> {
  if (
    !edited.pages.some((page) =>
      page.layers.some(
        (node) =>
          node.componentId !== undefined ||
          node.variantOf !== undefined ||
          node.instanceOf !== undefined ||
          node.sourceNodeId !== undefined ||
          node.contentSlot !== undefined,
      ),
    )
  )
    return Result.succeed(edited);

  const before = new Map(
    previous.pages.flatMap((page) => page.layers.map((node) => [node.id, node] as const)),
  );

  // From here a layer names a token only when its value comes from that token.
  const file = dropSharedParts(
    dropMovedSlots(reconcileTokens(edited, previous), before, previous.pages),
    previous.pages,
  );

  const index = componentIndex(file.pages);

  if (!index) return Result.fail(new ComponentError({ reason: circularReason }));
  const boxOf = drawnBoxes(before, shown);

  const previousChildren = new Map<LayerId, Layer[]>();

  for (const page of previous.pages) {
    for (const node of page.layers) {
      if (node.parent === null) continue;
      const siblings = previousChildren.get(node.parent) ?? [];
      siblings.push(node);
      previousChildren.set(node.parent, siblings);
    }
  }

  const taken = new Set(file.pages.flatMap((page) => page.layers.map((node) => node.id)));
  const instances = new Map<ComponentId, Layer[]>();
  let next = freezeOrphans(file, index.mains);

  for (const page of next.pages) {
    for (const node of page.layers) {
      if (node.instanceOf === undefined || only?.has(node.id) === false) continue;
      const group = instances.get(node.instanceOf) ?? [];
      group.push(node);
      instances.set(node.instanceOf, group);
    }
  }

  const liveNumbers =
    next.numberVariables !== undefined && next.numberVariables.length > 0
      ? new Map<NumberVariableId, NumberVariable>(next.numberVariables.map((v) => [v.id, v]))
      : undefined;

  const liveTyped =
    next.themeTokens !== undefined && next.themeTokens.length > 0
      ? new Map<ThemeTokenId, ThemeToken>(next.themeTokens.map((t) => [t.id, t]))
      : undefined;

  const validModes =
    liveNumbers !== undefined || liveTyped !== undefined
      ? new Set((next.themeModes ?? []).map((m) => m.id))
      : undefined;

  const resolveLinks =
    liveNumbers === undefined && liveTyped === undefined
      ? undefined
      : (layer: Layer, mode: ThemeModeId | null): Layer => {
          let currentLayer = layer;

          const bindings = currentLayer.numberBindings;

          if (liveNumbers !== undefined && bindings !== undefined) {
            for (const prop of numberProperties) {
              const varId = bindings[prop];

              if (varId === undefined) continue;
              const variable = liveNumbers.get(varId);

              if (
                variable === undefined ||
                ((prop === "width" || prop === "height") && !canSize(variable)) ||
                numberValue(currentLayer, prop) === undefined
              )
                continue;
              const value = tokenValue(variable, mode);

              if (numberValue(currentLayer, prop) !== value)
                currentLayer = assignNumber(currentLayer, prop, value);
            }
          }

          if (liveTyped !== undefined && currentLayer.tokenBindings !== undefined)
            currentLayer = followThemeTokens(currentLayer, liveTyped, mode, true);

          return currentLayer;
        };

  const links =
    resolveLinks === undefined
      ? undefined
      : {
          numberVariables: next.numberVariables,
          themeTokens: next.themeTokens,
          themeModes: next.themeModes,
        };

  const indexFile = (current: DesignFile) => {
    // A room settles a file against itself, and its layers are in these maps already.
    const isPrevious = sameItems(current.pages, previous.pages);

    const modes =
      resolveLinks === undefined
        ? undefined
        : current.pages.map((page) => layerModes(page.layers, current.themeMode, validModes));

    return {
      pages: current.pages,
      lookup: isPrevious ? branchReader(before, previousChildren) : indexBranches(current),
      pageById: isPrevious
        ? before
        : new Map(
            current.pages.flatMap((page) => page.layers.map((layer) => [layer.id, layer] as const)),
          ),
      modeOf: (id: LayerId) => modes?.findLast((page) => page.has(id))?.get(id) ?? null,
    };
  };

  /** Whether the edit left every layer of this branch alone, and took none out of it. */
  const isUntouched = (branch: readonly Layer[]) => {
    let children = 0;

    for (const layer of branch) {
      if (before.get(layer.id) !== layer) return false;
      children += previousChildren.get(layer.id)?.length ?? 0;
    }

    return children === branch.length - 1;
  };

  let indexed: ReturnType<typeof indexFile> | undefined;

  for (const id of index.ordered) {
    const group = instances.get(id);
    const main = index.mains.get(id);

    if (!main || !group) continue;

    if (indexed === undefined || !sameItems(indexed.pages, next.pages)) indexed = indexFile(next);
    const { lookup, pageById, modeOf } = indexed;

    const replacements = new Map<LayerId, readonly Layer[]>();
    const rescuedAfter = new Map<LayerId, Layer[]>();

    for (const { id: instanceId } of group) {
      const old = lookup(instanceId) ?? [];
      // A component settled before this one can have moved the instance out of a slot it lost.
      const [instance] = old;

      if (instance === undefined) continue;

      const variant = index.variants
        .get(id)
        ?.find((frame) => matches(main, frame, instance.variantProps ?? {}));

      const source = lookup(variant?.id ?? main.id);

      if (!source) return Result.fail(new ComponentError({ reason: circularReason }));

      const container = instance.parent === null ? undefined : pageById.get(instance.parent);

      const parentMode =
        resolveLinks === undefined
          ? null
          : instance.parent === null
            ? (next.themeMode ?? null)
            : modeOf(instance.parent);

      const inputs: InstanceInputs | undefined =
        resetContentSlotIds === undefined && isUntouched(old)
          ? {
              branch: old,
              source,
              main: main.id,
              container,
              mode: parentMode,
              links,
              dropsLostLinks: previous !== file,
            }
          : undefined;

      const known = inputs === undefined ? undefined : knownInstance(inputs);

      if (known !== undefined) {
        replacements.set(instance.id, known);
        continue;
      }

      const inspected = inspectOldInstance(
        old,
        source,
        before,
        previousChildren,
        resetContentSlotIds,
      );

      if (inspected === undefined)
        return Result.fail(new ComponentError({ reason: structureReason }));

      const collected = collectOverrides(old, main, source, before, container, previous !== file);
      const root = variant ? instance : Struct.omit(instance, ["variantProps"]);

      const idsBefore = taken.size;

      const cloned = cloneInstance(
        root,
        main,
        source,
        inspected.structural,
        inspected.slots,
        collected,
        (slot) => {
          const base = instance.id + "/" + slot;
          let key = LayerId.make(base);

          while (taken.has(key)) key = LayerId.make(key + "-");
          taken.add(key);

          return key;
        },
        container,
        resolveLinks,
        parentMode,
        validModes,
      );

      const oldById = new Map(old.map((layer) => [layer.id, layer]));
      const layers = cloned.layers.map((layer) => sameOrNext(oldById.get(layer.id), layer));
      replacements.set(instance.id, layers);

      // Names for new layers depend on the whole file, and rescued content on what is around it.
      if (inputs !== undefined && taken.size === idsBefore && cloned.lostSlots.length === 0)
        rememberInstance(inputs, layers);

      const parts = new Set(inspected.structural.map((part) => part.id));

      for (const { customSubtrees } of cloned.lostSlots) {
        for (const [first, ...rest] of customSubtrees) {
          if (first === undefined) continue;
          const { after, layer } = rescueLayer(first, pageById, parts, boxOf);
          rescuedAfter.set(after, [...(rescuedAfter.get(after) ?? []), layer, ...rest]);
        }
      }
    }

    next = settlePages(replaceBranches(next, replacements, rescuedAfter), previous, shown);
  }

  // A main and its instances can sit in different theme modes.
  const settled = mapLayers(followTokens(next, isInstanceLayer), (layer) =>
    isInstanceLayer(layer) ? sameOrNext(before.get(layer.id), layer) : layer,
  );

  return settled.pages.every(validTree) && validComponents(settled.pages)
    ? Result.succeed(settled)
    : Result.fail(new ComponentError({ reason: circularReason }));
}

/**
 * Bring every instance up to date after an edit.
 *
 * @param shown - The layers at their size on screen before the edit, when a browser can tell.
 * @returns The settled file, or `previous` when components cannot hold this edit, such as one that
 *   puts a component inside itself.
 */
export function propagateComponents(
  edited: DesignFile,
  previous: DesignFile,
  shown: Shown = unmeasured,
): DesignFile {
  return Result.getOrElse(settleComponents(edited, previous, shown), () => previous);
}

/** Fields that move an instance without changing anything inside it. */
const movedFields = ["x", "y", "rotation", "parent"] as const;

/** The instances whose layers differ between two versions of a file. */
function editedInstances(edited: DesignFile, previous: DesignFile): ReadonlySet<LayerId> {
  const found = new Set<LayerId>();

  for (const { id, layers } of edited.pages) {
    const old = previous.pages.find((page) => page.id === id)?.layers;

    if (old === undefined || old === layers) continue;
    const before = new Map(old.map((layer) => [layer.id, layer]));
    const inside = new Map<LayerId, LayerId>();

    for (const layer of layers) {
      const around = layer.parent === null ? undefined : inside.get(layer.parent);
      const root = layer.instanceOf !== undefined;
      const instance = root ? layer.id : layer.sourceNodeId === undefined ? undefined : around;

      if (instance === undefined) continue;
      inside.set(layer.id, instance);
      const prior = before.get(layer.id);

      if (
        prior !== undefined &&
        prior !== layer &&
        !(root && Equal.equals(Struct.omit(prior, movedFields), Struct.omit(layer, movedFields)))
      )
        found.add(instance);
    }
  }

  return found;
}

/**
 * Show an edit that is still under way as {@link propagateComponents} will store it.
 *
 * Only the instances that the edit touches are brought up to date, which keeps a drag fast.
 */
export function previewComponents(
  edited: DesignFile,
  previous: DesignFile,
  shown: Shown = unmeasured,
): DesignFile {
  const only = editedInstances(edited, previous);

  return only.size === 0
    ? edited
    : Result.getOrElse(settleComponents(edited, previous, shown, { only }), () => previous);
}

/** The override field that holds the value of each linked property. */
const valueOfLink = {
  opacity: "opacity",
  fillOpacity: "fill",
  fontFamily: "typography",
  fontWeight: "typography",
  fontSize: "typography",
  lineHeight: "typography",
  letterSpacing: "typography",
  radius: "radius",
  topLeft: "radius",
  topRight: "radius",
  bottomRight: "radius",
  bottomLeft: "radius",
  padding: "layout",
  gap: "layout",
  lineGap: "layout",
  width: "width",
  height: "height",
  minWidth: "widthSizing",
  maxWidth: "widthSizing",
} as const satisfies Record<SlotLinkProperty, keyof SlotOverrides>;

/** Store what the layer shows for one linked property. */
function withShownValue(
  value: SlotOverrides,
  layer: Layer,
  property: SlotLinkProperty,
): SlotOverrides {
  const { layout } = layer;

  switch (property) {
    case "opacity":
      return { ...value, opacity: layer.opacity };
    case "fillOpacity":
      return { ...value, fill: Struct.pick(layer, paints) };
    case "fontFamily":
    case "fontWeight":
    case "fontSize":
    case "lineHeight":
    case "letterSpacing":
      return { ...value, typography: Struct.pick(layer, typeFields) };
    case "radius":
    case "topLeft":
    case "topRight":
    case "bottomRight":
    case "bottomLeft":
      return { ...value, radius: layer.radius };
    case "width":
      return { ...value, width: layer.width };
    case "height":
      return { ...value, height: layer.height };
    case "minWidth":
    case "maxWidth":
      return { ...value, widthSizing: layer.widthSizing ?? defaultSizing };
    case "gap":
      return layout ? { ...value, layout: { ...value.layout, gap: layout.gap } } : value;
    case "padding":
      return layout
        ? { ...value, layout: { ...value.layout, padding: paddingOfLayout(layout) } }
        : value;
    case "lineGap": {
      if (!layout) return value;

      const lines =
        layout.direction === "grid" ? { grid: layout.grid } : { wrap: layout.wrap ?? null };

      return { ...value, layout: { ...value.layout, ...lines } };
    }
  }

  return property satisfies never;
}

function withoutLostColorLinks(value: SlotOverrides, layer: Layer): SlotOverrides {
  const { fill, border, outline, textStroke, shadows, typography, runs } = value;
  let next = value;

  if (fill !== undefined && layer.group !== true && lostFillColorLinks(fill, layer))
    next = { ...next, fill: Struct.pick(layer, paints) };

  if (border != null && layer.group !== true && lostBorderColorLinks(border, layer.border))
    next = { ...next, border: layer.border ?? null };

  if (
    outline?.colorToken !== undefined &&
    layer.group !== true &&
    layer.outline?.colorToken !== outline.colorToken
  )
    next = { ...next, outline: layer.outline ?? null };

  if (
    textStroke?.colorToken !== undefined &&
    layer.kind === "Text" &&
    layer.textStroke?.colorToken !== textStroke.colorToken
  )
    next = { ...next, textStroke: layer.textStroke ?? null };

  if (
    shadows !== undefined &&
    layer.group !== true &&
    lostShadowColorLinks(shadows.shadows, layer.shadows)
  )
    next = {
      ...next,
      shadows: {
        shadows: layer.shadows ?? [],
        ...(layer.shadowType !== undefined && { shadowType: layer.shadowType }),
      },
    };

  if (
    typography !== undefined &&
    layer.kind === "Text" &&
    lostUnderlineColorLink(typography.typography?.underline, layer.typography?.underline)
  )
    next = { ...next, typography: Struct.pick(layer, typeFields) };

  if (runs !== undefined && layer.kind === "Text" && lostRunColorLinks(runs, layer.runs))
    next = layer.runs === undefined ? Struct.omit(next, ["runs"]) : { ...next, runs: layer.runs };

  return next;
}

/** The layer already shows the last value of a token it lost, so the override takes that value. */
function withoutLostToken(value: SlotOverrides, layer: Layer): SlotOverrides {
  const { typography, numberBindings, tokenBindings } = value;
  let next = withoutLostColorLinks(value, layer);

  if (
    typography?.typographyToken !== undefined &&
    layer.typographyToken === undefined &&
    layer.kind === "Text"
  )
    next = { ...next, typography: Struct.pick(layer, typeFields) };

  // An override that waits for a fitting slot keeps its links.
  const lost: SlotLinkProperty[] = [
    ...slotNumbers.filter(
      (key) =>
        numberBindings?.[key] !== undefined &&
        layer.numberBindings?.[key] === undefined &&
        numberValue(layer, key) !== undefined,
    ),
    ...slotLinks.filter(
      (key) =>
        tokenBindings?.[key] !== undefined &&
        layer.tokenBindings?.[key] === undefined &&
        canBindTokenProperty(layer, key),
    ),
  ];

  if (lost.length === 0) return next;
  // The layer can have another link for the same property, for example after a conversion.
  next = withLinks(next, lost, layer);

  for (const key of lost) next = withShownValue(next, layer, key);

  return next;
}

/**
 * Drop token links from overrides whose layer no longer has them.
 *
 * Deleting a token unlinks the layers that use it, and files from older versions can hold an
 * override that names a token its layer no longer has. A shared room rebuilds instances from
 * overrides and trusts tokens over saved values, so such an override would bring back an old value.
 */
export function dropLostOverrideTokens(file: DesignFile): DesignFile {
  return repairOverrides(
    file,
    (override) =>
      hasOverrideColorLinks(override) ||
      override.typography?.typographyToken !== undefined ||
      override.numberBindings !== undefined ||
      override.tokenBindings !== undefined,
    withoutLostToken,
  );
}

/**
 * Finish deleting tokens without changing how anything looks.
 *
 * An instance in another theme mode shows another value than its main component. Without the token
 * it would follow the main component's value, so it keeps its own as an override.
 */
export function settleDeletedTokens(file: DesignFile, previous: DesignFile): DesignFile {
  return dropLostOverrideTokens(propagateComponents(file, previous));
}

/**
 * Drop only the color links that a layer no longer has from its override.
 *
 * A room keeps the link to a deleted token in what it stores, so that restoring the token brings
 * the link back. The document must not show it.
 */
export function dropLostOverrideShaderLinks(file: DesignFile): DesignFile {
  return repairOverrides(file, hasOverrideColorLinks, withoutLostColorLinks);
}

function repairOverrides(
  file: DesignFile,
  concerns: (value: SlotOverrides) => boolean,
  repair: (value: SlotOverrides, layer: Layer) => SlotOverrides,
): DesignFile {
  const roots = file.pages.flatMap((page) =>
    page.layers.filter((layer) => Object.values(layer.overrides ?? {}).some(concerns)),
  );

  if (roots.length === 0) return file;
  const branchOf = indexBranches(file);

  const mains = new Map(
    file.pages.flatMap((page) => page.layers.map((layer) => [layer.componentId, layer.id])),
  );

  const repaired = new Map<LayerId, Overrides>();

  for (const root of roots) {
    const branch = branchOf(root.id);

    const slots = new Map(
      (branch === undefined ? [] : instanceStructure(branch)).map((layer) => [
        layer.sourceNodeId,
        layer,
      ]),
    );

    // The root's own override is stored under its main component's layer ID.
    slots.set(mains.get(root.instanceOf), root);
    let changed = false;
    const next: Record<LayerId, SlotOverrides> = {};

    for (const [key, value] of Object.entries(root.overrides ?? {})) {
      const slot = LayerId.make(key);
      const layer = slots.get(slot);
      const kept = layer === undefined ? value : repair(value, layer);
      next[slot] = kept;
      changed ||= kept !== value;
    }

    if (changed) repaired.set(root.id, next);
  }

  return withOverrides(file, repaired);
}

/** Mutations address frames by layer ID. New frames are placed on the active page. */
export type ComponentCommand =
  | { kind: "promote" | "detach" | "demote"; id: LayerId }
  | { kind: "rename"; id: LayerId; name: string }
  | {
      kind: "instantiate";
      id: LayerId;
      source: LayerId;
      parent: LayerId | null;
      x: number;
      y: number;
      before?: LayerId | null | undefined;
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
  /** Pins every given value on the instance, also one that the main component has now. */
  | { kind: "override"; id: LayerId; slot: LayerId; value: SlotOverrides }
  | { kind: "reset"; id: LayerId; field?: { slot: LayerId; key: keyof SlotOverrides } }
  | {
      kind: "resetSlots";
      id: LayerId;
      slots?: readonly LayerId[];
      keys?: readonly (keyof SlotOverrides)[];
    }
  | { kind: "setContentSlot"; id: LayerId; name: string | null }
  | { kind: "clearContentSlot"; id: LayerId; slotLayerId: LayerId }
  | { kind: "resetContentSlots"; id: LayerId; slotLayerId?: LayerId }
  | { kind: "link"; id: LayerId; link: ComponentLink | null };

/** The names of all slots that a main component and its variants have. */
function slotsOfComponent(file: DesignFile, component: ComponentId): readonly string[] {
  const branchOf = indexBranches(file);

  return file.pages.flatMap(({ layers }) =>
    layers
      .filter((layer) => layer.componentId === component || layer.variantOf === component)
      .flatMap((layer) => contentSlotFrames(branchOf(layer.id) ?? []))
      .flatMap(({ contentSlot }) => (contentSlot === undefined ? [] : [contentSlot])),
  );
}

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

function append(file: DesignFile, layers: readonly Layer[], before?: LayerId | null): DesignFile {
  return {
    ...file,
    pages: Arr.map(file.pages, (page) => {
      if (page.id !== file.activePageId) return page;

      const at =
        before === undefined || before === null
          ? -1
          : page.layers.findIndex(
              (item) => item.id === before && item.parent === layers[0]?.parent,
            );

      if (at < 0) return { ...page, layers: [...page.layers, ...layers] };

      return {
        ...page,
        layers: [...page.layers.slice(0, at), ...layers, ...page.layers.slice(at)],
      };
    }),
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

/** Each linked property whose value this override sets. */
function valuedLinks(value: SlotOverrides): readonly SlotLinkProperty[] {
  const { layout } = value;

  const layoutValues = {
    padding: layout?.padding,
    gap: layout?.gap,
    lineGap: layout?.wrap === undefined ? layout?.grid : layout.wrap,
  };

  return [
    ...allSlotLinks.filter((key) => {
      const field = valueOfLink[key];

      return field !== "layout" && value[field] !== undefined;
    }),
    ...layoutLinks.filter((key) => layoutValues[key] !== undefined),
  ];
}

/** New values replace the stored ones, together with the token links of the same properties. */
function mergeOverrides(prior: SlotOverrides, value: SlotOverrides): SlotOverrides {
  const { layout } = value;
  const linked = allSlotLinks.filter((key) => hasLink(value, key));
  const links = withLinks(prior, [...valuedLinks(value), ...linked], value);
  const { typography } = links;

  return {
    ...links,
    // A stored type style would win over a new link to one of its properties.
    ...(typography !== undefined &&
      linked.some((key) => valueOfLink[key] === "typography") && {
        typography: Struct.omit(typography, ["typographyToken"]),
      }),
    ...Struct.omit(value, ["numberBindings", "tokenBindings"]),
    ...(layout !== undefined && { layout: { ...prior.layout, ...layout } }),
  };
}

/** A written length makes its side Fixed, and a mode without a length keeps the one on screen. */
function withOwnLengths(stored: SlotOverrides, value: SlotOverrides, shown: Layer): SlotOverrides {
  let result = stored;

  for (const axis of pinAxes) {
    const { length, sizing } = axisFields[axis];
    const rule = result[sizing];

    if (rule === undefined) continue;

    if (value[length] !== undefined && value[sizing] === undefined && rule.mode !== "fixed")
      result = withRule(result, axis, fixedSizing(rule));
    else if (rule.mode === "relative") result = Struct.omit(result, [length]);
    else if (result[length] === undefined && !hasLink(result, length))
      result = withLength(result, axis, shown[length]);
  }

  return result;
}

/** Give a layer the size of an override, so that its content follows as after any other resize. */
function resizeTo(file: DesignFile, target: Layer, sized: Layer, shown: Shown): DesignFile {
  const size = Struct.pick(sized, ["width", "height", "widthSizing", "heightSizing"]);

  if (Equal.equals(size, Struct.pick(target, ["width", "height", "widthSizing", "heightSizing"])))
    return file;

  const pages = Arr.map(file.pages, (page) =>
    page.layers.some((layer) => layer.id === target.id)
      ? {
          ...page,
          layers: updateLayers(
            page.layers,
            (layer) => (layer.id === target.id ? { ...layer, ...size } : layer),
            { written: new Map([[target.id, size]]), shown },
          ),
        }
      : page,
  );

  return { ...file, pages };
}

/** A reset value stops following the token that the override linked it to. */
function withoutFields(
  value: SlotOverrides,
  keys: readonly (keyof SlotOverrides)[],
): SlotOverrides {
  const links = allSlotLinks.filter((key) => keys.includes(valueOfLink[key]));
  const unlinked = links.length === 0 ? value : withLinks(value, links, undefined);
  let next: SlotOverrides = Struct.omit(unlinked, keys.includes("text") ? [...keys, "runs"] : keys);

  // The place belongs to the size, and goes with it.
  if (keys.some((key) => sizeKeys.has(key))) {
    const owned = pinAxes.filter((axis) => ownsAxis(next, axis));

    for (const axis of pinAxes) {
      const { length, sizing, offset } = ownSizeFields[axis];

      if (owned.length === 0 || keys.includes(length) || keys.includes(sizing))
        next = Struct.omit(next, [offset]);
    }
  }

  return next;
}

const sizeKeys: ReadonlySet<keyof SlotOverrides> = new Set([
  "width",
  "height",
  "widthSizing",
  "heightSizing",
]);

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

function refuse(reason: string) {
  return new ComponentError({ reason });
}

function edit(
  file: DesignFile,
  command: ComponentCommand,
  shown: Shown,
): DesignFile | ComponentError | undefined {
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
      const { x, y, parent, before } = command;
      const inherited = Struct.omit(ordinaryLayer(source), ["pins", "gridCell"]);

      const frame =
        parent === null
          ? { ...inherited, ...freezeFill(inherited, shown().get(source.id) ?? source) }
          : inherited;

      return append(
        file,
        [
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
        ],
        before,
      );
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

      if (node.contentSlot !== undefined)
        return refuse("Stop using this frame as a slot before you make it a component.");

      return revise(file, { ...node, componentId: ComponentId.make(node.id) });
    case "rename": {
      const componentId = node.componentId;
      const nextName = command.name.trim();

      if (componentId === undefined || nextName === "") return undefined;

      if (nextName === node.name) return file;

      const priorName = node.name;
      const priorInstanceName = priorName + " instance";
      const nextInstanceName = nextName + " instance";
      const priorVariantPrefix = priorName + " · ";

      const pages = Arr.map(file.pages, (page) => ({
        ...page,
        layers: page.layers.map((layer) => {
          if (layer.id === node.id) return { ...layer, name: nextName };

          if (layer.instanceOf === componentId) {
            if (layer.name === priorName) return { ...layer, name: nextName };

            if (layer.name === priorInstanceName) return { ...layer, name: nextInstanceName };
          }

          if (layer.variantOf === componentId && layer.name.startsWith(priorVariantPrefix))
            return { ...layer, name: nextName + layer.name.slice(priorName.length) };

          return layer;
        }),
      }));

      return { ...file, pages };
    }

    case "demote": {
      if (node.componentId === undefined) return undefined;
      const inVariant = isInsideVariant(file, node.id);

      return revise(file, freezeLayer(node, inVariant));
    }

    case "setContentSlot": {
      const page = file.pages.find((item) => item.layers.some((layer) => layer.id === node.id));

      if (page === undefined) return undefined;
      const byId = new Map(page.layers.map((layer) => [layer.id, layer]));
      const owner = canBeContentSlot(byId, node);

      if (owner === undefined) return undefined;

      if (command.name === null) {
        if (node.contentSlot === undefined) return file;

        return revise(file, Struct.omit(node, ["contentSlot"]));
      }

      const trimmed = command.name.trim();

      if (!Schema.is(ContentSlotName)(trimmed))
        return refuse(
          "Choose another slot name. Code cannot use “" + trimmed + "” as the name of a prop.",
        );

      if (node.contentSlot === trimmed) return file;

      if (lookup(node.id)?.slice(1).some(isOwnContentSlot) === true) return refuse(slotInSlot);
      const ownerBranch = lookup(owner.id) ?? [];
      const lower = trimmed.toLowerCase();

      if (
        contentSlotFrames(ownerBranch).some(
          (item) => item.id !== node.id && item.contentSlot?.toLowerCase() === lower,
        )
      )
        return refuse(slotNameTaken);

      const compId = owner.componentId ?? owner.variantOf;
      const main = compId === undefined ? undefined : componentIndex(file.pages)?.mains.get(compId);

      if (main?.componentProps?.some((prop) => prop.name.toLowerCase() === lower) === true)
        return refuse(slotNameIsProperty);

      return revise(file, { ...node, contentSlot: trimmed });
    }

    case "clearContentSlot": {
      if (!node.instanceOf) return undefined;
      const branch = lookup(node.id);

      if (branch === undefined) return undefined;

      const targetSlot = instanceContentSlots(branch).find(
        (item) => item.id === command.slotLayerId,
      );

      if (targetSlot === undefined) return undefined;
      const removed = new Set<LayerId>();

      for (const item of branch) {
        if (item.parent === targetSlot.id || (item.parent !== null && removed.has(item.parent))) {
          removed.add(item.id);
        }
      }

      if (removed.size === 0 && targetSlot.contentSlotCleared === true) return file;

      const pages = Arr.map(file.pages, (page) => {
        if (!page.layers.some((item) => item.id === targetSlot.id)) return page;

        return {
          ...page,
          layers: page.layers.flatMap((item) => {
            if (removed.has(item.id)) return [];

            if (item.id === targetSlot.id) return [{ ...item, contentSlotCleared: true as const }];

            return [item];
          }),
        };
      });

      return { ...file, pages };
    }

    case "resetContentSlots": {
      if (!node.instanceOf) return undefined;
      const branch = lookup(node.id);

      if (branch === undefined) return undefined;

      const slots = instanceContentSlots(branch).filter(
        (item) => command.slotLayerId === undefined || item.id === command.slotLayerId,
      );

      if (slots.length === 0) return undefined;

      if (!canResetContentSlots(file, node.id, command.slotLayerId)) return file;
      const targetIds = new Set(slots.map((item) => item.id));
      const removed = new Set<LayerId>();

      for (const item of branch) {
        if (
          (item.parent !== null && targetIds.has(item.parent) && item.sourceNodeId === undefined) ||
          (item.parent !== null && removed.has(item.parent))
        ) {
          removed.add(item.id);
        }
      }

      const pages = Arr.map(file.pages, (page) => {
        if (!page.layers.some((item) => item.id === node.id)) return page;

        return {
          ...page,
          layers: page.layers.flatMap((item) => {
            if (removed.has(item.id)) return [];

            if (targetIds.has(item.id) && item.contentSlotCleared !== undefined)
              return [Struct.omit(item, ["contentSlotCleared"])];

            return [item];
          }),
        };
      });

      return { ...file, pages };
    }

    case "property": {
      const prop = command.property;

      if (!node.componentId) return undefined;
      const taken = prop.name.toLowerCase();

      if (slotsOfComponent(file, node.componentId).some((slot) => slot.toLowerCase() === taken))
        return refuse(slotNameTaken);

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
      const { slot, value } = command;
      const main = componentIndex(file.pages)?.mains.get(node.instanceOf);

      const branch = lookup(node.id);

      const target =
        slot === main?.id
          ? node
          : branch === undefined
            ? undefined
            : instanceStructure(branch).find((child) => child.sourceNodeId === slot);

      if (!target || !validSlotOverride(target, value)) return undefined;
      const next = resolve(target, value);
      const variables = new Map(file.numberVariables?.map((variable) => [variable.id, variable]));
      const tokens = new Map(file.themeTokens?.map((token) => [token.id, token.kind]));

      for (const key of slotNumbers) {
        const id = value.numberBindings?.[key];

        if (id === undefined) continue;
        const variable = variables.get(id);

        if (
          variable === undefined ||
          ((key === "width" || key === "height") && !canSize(variable)) ||
          next.numberBindings?.[key] !== id
        )
          return undefined;
      }

      for (const key of slotLinks) {
        const id = value.tokenBindings?.[key];

        if (
          id !== undefined &&
          (tokens.get(id) !== tokenBindingKind[key] || next.tokenBindings?.[key] !== id)
        )
          return undefined;
      }

      const stored = withOwnLengths(
        mergeOverrides(node.overrides?.[slot] ?? {}, value),
        value,
        target,
      );

      const revised = revise(file, {
        ...node,
        overrides: {
          ...node.overrides,
          [slot]:
            value.text === undefined || next.runs === undefined
              ? stored
              : { ...stored, runs: next.runs },
        },
      });

      return resizeTo(revised, target, resolve(target, stored), shown);
    }

    case "reset": {
      if (!node.instanceOf) return undefined;

      if (command.field) {
        const next = reset(node.overrides ?? {}, command.field);

        return revise(
          file,
          Object.keys(next).length === 0
            ? Struct.omit(node, ["overrides"])
            : { ...node, overrides: next },
        );
      }

      return revise(file, Struct.omit(node, ["overrides", "variantProps"]));
    }

    case "resetSlots": {
      if (!node.instanceOf) return undefined;
      const main = componentIndex(file.pages)?.mains.get(node.instanceOf);
      const branch = lookup(node.id);

      if (!main || !branch) return undefined;

      if (command.slots !== undefined) {
        const valid = new Set<LayerId>([main.id]);

        for (const item of instanceStructure(branch)) {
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

/**
 * Validate the entire transition before exposing a revision to history or autosave.
 *
 * @param shown - The layers of the open page at their size on screen, when a browser can tell.
 */
export const changeComponent = Effect.fn("components.change")(function* (
  file: DesignFile,
  command: ComponentCommand,
  shown: Shown = unmeasured,
) {
  const edited = edit(file, command, shown);

  if (!edited)
    return yield* new ComponentError({ reason: "Choose a compatible component and layer." });

  if (Predicate.isTagged(edited, "ComponentError")) return yield* edited;

  if (edited === file) return file;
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

  const resetContentSlotIds =
    command.kind === "resetContentSlots"
      ? new Set(
          command.slotLayerId !== undefined
            ? [command.slotLayerId]
            : instanceContentSlots(indexBranches(file)(command.id) ?? []).map((item) => item.id),
        )
      : undefined;

  return yield* Effect.fromResult(settleComponents(edited, file, shown, { resetContentSlotIds }));
});
