import { Effect, Equal, Predicate, Schema } from "effect";
import {
  ComponentId,
  ComponentPropId,
  Layer,
  LayerId,
  changeComponent,
  commit,
  contentSlotFrames,
  contentSlotProblem,
  indexBranches,
  instanceStructure,
  isDesign,
  propagateComponents,
  variantValue,
  type ComponentCommand,
  type ComponentProp,
  type DesignFile,
  type Shown,
  type SlotOverrides,
} from "@draftroom/core";
import { nextArtboardX } from "./artboard.ts";
import { importMcpHtml } from "./mcp-html.ts";
import { measureSheet } from "./measure-sheet.tsx";
import { editable, indexFile, pageSheet, reject, replaceLayers, type Page } from "./mcp-pages.ts";
import type { EditCall } from "./mcp-protocol.ts";

export type ComponentEditCall = Extract<
  EditCall,
  {
    name: "write_jsx_component" | "update_props" | "reset_overrides" | "set_component_link";
  }
>;

type WriteComponentArgs = Extract<EditCall, { name: "write_jsx_component" }>["arguments"];

type UpdatePropsArgs = Extract<EditCall, { name: "update_props" }>["arguments"];

type ResetOverridesArgs = Extract<EditCall, { name: "reset_overrides" }>["arguments"];

type SetLinkArgs = Extract<EditCall, { name: "set_component_link" }>["arguments"];

const emptyIds: readonly LayerId[] = [];

function fresh() {
  return LayerId.make(crypto.randomUUID());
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

function collectInstanceIds(file: DesignFile, componentId: ComponentId): LayerId[] {
  const result: LayerId[] = [];

  for (const page of file.pages) {
    for (const layer of page.layers) {
      if (layer.instanceOf === componentId) result.push(layer.id);
    }
  }

  return result;
}

function resolveComponentProps(
  branch: readonly Layer[],
  specs: NonNullable<WriteComponentArgs["props"]>,
  existing: readonly ComponentProp[],
) {
  return Effect.gen(function* () {
    const byId = new Map<LayerId, Layer>(branch.map((layer) => [layer.id, layer]));
    const seenIds = new Set<ComponentPropId>();
    const seenNames = new Set<string>();
    const seenSlots = new Set<string>();
    const resolved: ComponentProp[] = [];
    const contentSlots = new Map<LayerId, string>();

    for (const spec of specs) {
      const lower = spec.name.toLowerCase();

      if (seenNames.has(lower)) return yield* reject("Duplicate component property name");
      seenNames.add(lower);

      if (spec.kind === "slot") {
        let target: Layer | undefined;

        if (spec.slot !== undefined) {
          target = byId.get(spec.slot);
        } else if (spec.slotName !== undefined) {
          const expected = spec.slotName;
          target =
            branch.find((layer) => layer.name === expected) ??
            branch.find((layer) => layer.name.toLowerCase() === expected.toLowerCase());
        }

        if (target === undefined || target.id === branch[0]?.id)
          return yield* reject("Content slot frame not found");

        if (target.kind !== "Frame" || target.group === true)
          return yield* reject("Content slot must target a frame layer");

        contentSlots.set(target.id, spec.name);
        continue;
      }

      const matchedExisting = existing.find(
        (item) => item.kind === spec.kind && item.name.toLowerCase() === lower,
      );

      const id = spec.id ?? matchedExisting?.id ?? ComponentPropId.make(crypto.randomUUID());

      if (seenIds.has(id)) return yield* reject("Duplicate component property ID");
      seenIds.add(id);

      if (spec.kind === "variant") {
        resolved.push({
          kind: "variant",
          id,
          name: spec.name,
          defaultValue: spec.defaultValue,
        });
        continue;
      }

      let target: Layer | undefined;

      if (spec.slot !== undefined) {
        target = byId.get(spec.slot);
      } else if (spec.slotName !== undefined) {
        const expected = spec.slotName;
        target =
          branch.find((layer) => layer.name === expected) ??
          branch.find((layer) => layer.name.toLowerCase() === expected.toLowerCase());
      }

      if (target === undefined) return yield* reject("Component property slot not found");

      if (spec.kind === "text" && target.kind !== "Text")
        return yield* reject("Text property must target a text layer");

      const slotKey = spec.kind + ":" + target.id;

      if (seenSlots.has(slotKey)) return yield* reject("Duplicate property bound to the same slot");
      seenSlots.add(slotKey);

      resolved.push({ kind: spec.kind, id, name: spec.name, slot: target.id });
    }

    return { resolved, contentSlots };
  });
}

function normalizeRootFrame(root: Layer) {
  if (root.kind === "Frame" && root.group !== true) return Effect.succeed(root);

  if (root.kind === "Rectangle") {
    const frame: Layer = {
      ...root,
      kind: "Frame",
      layout: { direction: "free", gap: 0, padding: 0, align: "start", justify: "start" },
      overflow: "visible",
    };

    return Effect.succeed(frame);
  }

  return Effect.fail(reject("Component root must be a frame"));
}

const planWriteJsxComponent = Effect.fn("mcp.writeJsxComponent")(function* (
  file: DesignFile,
  stage: HTMLElement | undefined,
  args: WriteComponentArgs,
  shown?: Shown,
) {
  if (args.html === undefined || args.jsx !== undefined || args.format === "jsx")
    return yield* reject("JSX markup requires the local MCP server");

  const imported = yield* importMcpHtml(args.html, fresh, file, undefined, true);

  const [rawRoot, ...importedChildren] = imported.layers;
  const rootFrame = yield* normalizeRootFrame(rawRoot);
  const { sources } = indexFile(file);

  if (args.componentId === undefined) {
    const page = sources.get(args.targetPageId ?? file.activePageId);

    if (page === undefined) return yield* reject("Missing page");
    const sheet = pageSheet(file, page);

    const responsive = sheet.layers.some(
      (root) =>
        root.parent === null && (root.widthSizing !== undefined || root.heightSizing !== undefined),
    );

    const x = nextArtboardX(
      responsive
        ? (yield* Effect.scoped(
            measureSheet(sheet, page.id === file.activePageId ? stage : undefined),
          )).scene.byId.values()
        : sheet.layers,
    );

    const componentId = ComponentId.make(rootFrame.id);

    const baseRoot: Layer = {
      ...rootFrame,
      name: args.name,
      componentId,
      parent: null,
      pins: null,
      x,
      y: 0,
    };

    const emptyProps: readonly ComponentProp[] = [];

    const { resolved: resolvedProps, contentSlots } =
      args.props !== undefined
        ? yield* resolveComponentProps([baseRoot, ...importedChildren], args.props, [])
        : { resolved: emptyProps, contentSlots: new Map<LayerId, string>() };

    const childrenWithSlots =
      contentSlots.size === 0
        ? importedChildren
        : importedChildren.map((child) => {
            const slotName = contentSlots.get(child.id);

            return slotName === undefined ? child : { ...child, contentSlot: slotName };
          });

    const rootLayer: Layer =
      resolvedProps.length > 0 ? { ...baseRoot, componentProps: resolvedProps } : baseRoot;

    const layers: readonly Layer[] = [rootLayer, ...childrenWithSlots];
    const problem = contentSlotProblem(layers);

    if (problem !== undefined) return yield* reject(problem);
    const nextSheet = yield* commit(sheet, { kind: "add", layers }, shown);
    const edited = replaceLayers(file, page.id, nextSheet.layers);
    const design = propagateComponents(edited, file, shown);

    if (!isDesign(design) || (design === file && !Equal.equals(edited, file)))
      return yield* reject("Invalid component definition");

    return {
      kind: "component" as const,
      propagated: true as const,
      design,
      componentId,
      nodeId: rootLayer.id,
      pageId: page.id,
      name: rootLayer.name,
      props: resolvedProps,
      slots: contentSlotFrames(layers).map((item) => ({
        name: item.contentSlot ?? "",
        nodeId: item.id,
        layerName: item.name,
      })),
      changed: layers.map((item) => item.id),
      updatedInstances: emptyIds,
      removed: emptyIds,
    };
  }

  const found = findMainComponent(file, args.componentId);
  const componentId = found?.main.componentId;

  if (found === undefined || componentId === undefined) return yield* reject("Component not found");

  const { page: mainPage, main } = found;

  if (args.targetPageId !== undefined && args.targetPageId !== mainPage.id)
    return yield* reject("Cannot move an existing component across pages");

  yield* editable(pageSheet(file, mainPage))(main.id);

  const oldBranch = indexBranches(file)(main.id) ?? [main];
  const oldChildren = oldBranch.slice(1);
  const consumed = new Set<LayerId>();
  const idMap = new Map<LayerId, LayerId>([[rootFrame.id, main.id]]);
  const remappedChildren: Layer[] = [];

  for (const child of importedChildren) {
    const mappedParent = child.parent === null ? null : (idMap.get(child.parent) ?? child.parent);

    const matched =
      (child.contentSlot !== undefined
        ? oldChildren.find(
            (candidate) =>
              !consumed.has(candidate.id) &&
              candidate.kind === child.kind &&
              candidate.contentSlot?.toLowerCase() === child.contentSlot?.toLowerCase(),
          )
        : undefined) ??
      oldChildren.find(
        (candidate) =>
          !consumed.has(candidate.id) &&
          candidate.parent === mappedParent &&
          candidate.kind === child.kind &&
          candidate.name === child.name,
      );

    const nextId = matched?.id ?? child.id;

    if (matched !== undefined) consumed.add(matched.id);
    idMap.set(child.id, nextId);
    remappedChildren.push({ ...child, id: nextId, parent: mappedParent });
  }

  let baseRoot: Layer = {
    ...rootFrame,
    id: main.id,
    componentId,
    name: args.name,
    parent: main.parent,
    x: main.x,
    y: main.y,
  };

  if (main.pins !== undefined) baseRoot = { ...baseRoot, pins: main.pins };

  if (main.componentLink !== undefined)
    baseRoot = { ...baseRoot, componentLink: main.componentLink };

  let resolvedProps: readonly ComponentProp[];
  let finalChildren: readonly Layer[] = remappedChildren;

  if (args.props !== undefined) {
    const resolved = yield* resolveComponentProps(
      [baseRoot, ...remappedChildren],
      args.props,
      main.componentProps ?? [],
    );

    resolvedProps = resolved.resolved;

    if (resolved.contentSlots.size > 0) {
      finalChildren = remappedChildren.map((child) => {
        const slotName = resolved.contentSlots.get(child.id);

        return slotName === undefined ? child : { ...child, contentSlot: slotName };
      });
    }
  } else {
    const newById = new Map<LayerId, Layer>(
      [baseRoot, ...remappedChildren].map((item) => [item.id, item]),
    );

    resolvedProps = (main.componentProps ?? []).filter((prop) => {
      if (prop.kind === "variant") return true;
      const slot = newById.get(prop.slot);

      return slot !== undefined && (prop.kind !== "text" || slot.kind === "Text");
    });
  }

  const updatedRoot: Layer =
    resolvedProps.length > 0 ? { ...baseRoot, componentProps: resolvedProps } : baseRoot;

  const updatedBranch: readonly Layer[] = [updatedRoot, ...finalChildren];
  const problem = contentSlotProblem(updatedBranch);

  if (problem !== undefined) return yield* reject(problem);
  const isLayer = Schema.is(Layer);

  for (const item of updatedBranch) {
    if (!isLayer(item)) return yield* reject("Invalid component layer");
  }

  const oldIds = new Set(oldBranch.map((item) => item.id));
  const nextPageLayers: Layer[] = [];

  for (const item of mainPage.layers) {
    if (item.id === main.id) {
      for (const next of updatedBranch) nextPageLayers.push(next);
    } else if (!oldIds.has(item.id)) {
      nextPageLayers.push(item);
    }
  }

  const edited = replaceLayers(file, mainPage.id, nextPageLayers);
  const design = propagateComponents(edited, file, shown);

  if (!isDesign(design) || (design === file && !Equal.equals(edited, file)))
    return yield* reject("Invalid component update");

  const updatedIds = updatedBranch.map((item) => item.id);
  const updatedIdSet = new Set(updatedIds);
  const removed = oldBranch.flatMap((item) => (updatedIdSet.has(item.id) ? [] : [item.id]));
  const updatedInstances = collectInstanceIds(design, componentId);

  return {
    kind: "component" as const,
    propagated: true as const,
    design,
    componentId,
    nodeId: main.id,
    pageId: mainPage.id,
    name: updatedRoot.name,
    props: resolvedProps,
    slots: contentSlotFrames(updatedBranch).map((item) => ({
      name: item.contentSlot ?? "",
      nodeId: item.id,
      layerName: item.name,
    })),
    changed: [...updatedIds, ...updatedInstances],
    updatedInstances,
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

const planUpdateProps = Effect.fn("mcp.updateProps")(function* (
  file: DesignFile,
  args: UpdatePropsArgs,
  shown?: Shown,
) {
  let current = file;
  const changed: LayerId[] = [];

  for (const update of args.updates) {
    const owned = findLayerOwner(current, update.nodeId);

    if (owned === null) return yield* reject("Missing layer");
    yield* editable(pageSheet(current, owned.page))(owned.layer.id);

    const componentId = owned.layer.instanceOf;

    if (componentId === undefined) return yield* reject("Expected a component instance");

    const found = findMainComponent(current, componentId);

    if (found === undefined) return yield* reject("Component not found");
    const { main } = found;
    const definitions = main.componentProps ?? [];
    const seenPropIds = new Set<ComponentPropId>();
    const variantChanges = new Map<ComponentPropId, string>();
    const slotOverrides: { readonly slot: LayerId; readonly value: SlotOverrides }[] = [];

    for (const [key, value] of Object.entries(update.props ?? {})) {
      const prop =
        definitions.find((item) => item.id === key) ??
        definitions.find((item) => item.name === key) ??
        definitions.find((item) => item.name.toLowerCase() === key.toLowerCase());

      if (prop === undefined) return yield* reject("Unknown component property: " + key);

      if (seenPropIds.has(prop.id)) return yield* reject("Duplicate property update: " + prop.name);
      seenPropIds.add(prop.id);

      if (prop.kind === "variant") {
        if (!Predicate.isString(value))
          return yield* reject("Variant property requires a string value");
        variantChanges.set(prop.id, value);
        continue;
      }

      if (prop.kind === "text") {
        if (!Predicate.isString(value))
          return yield* reject("Text property requires a string value");
        slotOverrides.push({ slot: prop.slot, value: { text: value } });
        continue;
      }

      if (!Predicate.isBoolean(value))
        return yield* reject("Boolean property requires a boolean value");
      slotOverrides.push({ slot: prop.slot, value: { hidden: !value } });
    }

    if (variantChanges.size > 0) {
      const targetValues = new Map<string, string>(Object.entries(owned.layer.variantProps ?? {}));

      for (const [propId, value] of variantChanges) targetValues.set(propId, value);

      const frames = [main, ...collectVariants(current, componentId)];

      const matching = frames.filter((frame) =>
        definitions.every(
          (prop) =>
            prop.kind !== "variant" ||
            variantValue(frame, prop) === (targetValues.get(prop.id) ?? prop.defaultValue),
        ),
      );

      const [match] = matching;

      if (match === undefined || matching.length !== 1)
        return yield* reject("No matching variant for requested properties");

      current = yield* changeComponent(
        current,
        {
          kind: "switch",
          id: update.nodeId,
          frame: match.id,
        },
        shown,
      );
    }

    if (update.overrides !== undefined) {
      const branch = indexBranches(current)(update.nodeId);

      if (branch === undefined) return yield* reject("Component not found");

      const structural = instanceStructure(branch);

      for (const [rawSlot, value] of Object.entries(update.overrides)) {
        const requested = LayerId.make(rawSlot);
        let resolvedSlot: LayerId | undefined;

        if (requested === main.id || requested === update.nodeId) {
          resolvedSlot = main.id;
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
      current = yield* changeComponent(
        current,
        {
          kind: "override",
          id: update.nodeId,
          slot: entry.slot,
          value: entry.value,
        },
        shown,
      );
    }

    if (!changed.includes(update.nodeId)) changed.push(update.nodeId);
  }

  return {
    kind: "layers" as const,
    propagated: true as const,
    design: current,
    changed,
    removed: emptyIds,
  };
});

const planResetOverrides = Effect.fn("mcp.resetOverrides")(function* (
  file: DesignFile,
  args: ResetOverridesArgs,
  shown?: Shown,
) {
  let current = file;
  const changed: LayerId[] = [];

  for (const nodeId of args.nodeIds) {
    const owned = findLayerOwner(current, nodeId);

    if (owned === null) return yield* reject("Missing layer");
    yield* editable(pageSheet(current, owned.page))(owned.layer.id);

    const componentId = owned.layer.instanceOf;

    if (componentId === undefined) return yield* reject("Expected a component instance");

    if (args.slots === undefined && args.keys === undefined) {
      current = yield* changeComponent(current, { kind: "reset", id: nodeId }, shown);
    } else {
      const found = findMainComponent(current, componentId);
      const branch = indexBranches(current)(nodeId);

      if (found === undefined || branch === undefined) return yield* reject("Component not found");
      let resolvedSlots: readonly LayerId[] | undefined;

      if (args.slots !== undefined) {
        const structural = instanceStructure(branch);
        const list: LayerId[] = [];

        for (const requested of args.slots) {
          if (requested === found.main.id || requested === nodeId) {
            list.push(found.main.id);
            continue;
          }

          const bySource = structural.find((item) => item.sourceNodeId === requested);

          if (bySource !== undefined) {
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

      if (args.keys !== undefined) {
        const expanded = args.keys.flatMap((key): readonly (keyof SlotOverrides)[] =>
          key === "size" ? ["width", "height", "widthSizing", "heightSizing"] : [key],
        );

        command = { ...command, keys: expanded };
      }

      current = yield* changeComponent(current, command, shown);
    }

    if (!changed.includes(nodeId)) changed.push(nodeId);
  }

  return {
    kind: "layers" as const,
    propagated: true as const,
    design: current,
    changed,
    removed: emptyIds,
  };
});

const planSetComponentLink = Effect.fn("mcp.setComponentLink")(function* (
  file: DesignFile,
  args: SetLinkArgs,
) {
  const owned = findLayerOwner(file, args.nodeId);

  if (owned === null) return yield* reject("Missing layer");
  yield* editable(pageSheet(file, owned.page))(owned.layer.id);

  if (owned.layer.componentId === undefined) return yield* reject("Expected a main component");

  const unchanged =
    (args.link === null && owned.layer.componentLink === undefined) ||
    (args.link !== null &&
      owned.layer.componentLink !== undefined &&
      Equal.equals(owned.layer.componentLink, args.link));

  const design = unchanged
    ? file
    : yield* changeComponent(file, { kind: "link", id: owned.layer.id, link: args.link });

  return {
    kind: "componentLink" as const,
    propagated: true as const,
    design,
    nodeId: owned.layer.id,
    componentId: owned.layer.componentId,
    link: args.link,
    changed: [owned.layer.id],
    removed: emptyIds,
  };
});

/** Plan component creation, updates, prop overrides, override resets and code links. */
export const planComponentEdit = Effect.fn("mcp.planComponentEdit")(function* (
  call: ComponentEditCall,
  file: DesignFile,
  stage?: HTMLElement,
  shown?: Shown,
) {
  switch (call.name) {
    case "write_jsx_component":
      return yield* planWriteJsxComponent(file, stage, call.arguments, shown);
    case "update_props":
      return yield* planUpdateProps(file, call.arguments, shown);
    case "reset_overrides":
      return yield* planResetOverrides(file, call.arguments, shown);
    case "set_component_link":
      return yield* planSetComponentLink(file, call.arguments);
  }

  return call satisfies never;
});
