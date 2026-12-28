import { Effect, Option, Predicate, Schema, Struct, Array as Arr } from "effect";
import {
  activePage,
  type Layer,
  copyLayers,
  defaultContentSlot,
  PageId,
  DividerId,
  type DesignFile,
  nextPageName,
  changePage,
  arrangePages,
  updatePages,
  descendants,
  editableRoots,
  findLostEdit,
  freezeFill,
  indexBranches,
  instanceContentSlots,
  isInstanceContentSlot,
  type ImageFill,
  LayerId,
  layerModes,
  lostEditReason,
  parentsFirst,
  settleEdit,
  svgGroupIds,
  newLayer,
  updatedIds,
  type Command,
  type Patch,
  type Sheet,
} from "@draftroom/core";
import { editable, indexFile, pageSheet, reject, replaceLayers, type Page } from "./mcp-pages.ts";
import { connection, liveArtwork, problems } from "./live-artwork.ts";
import { selectionReference } from "./artwork-reference.ts";
import { Ratio, Model, cutout, sharedRatios, supportsFormat } from "./openrouter-protocol.ts";
import { defaults, type Artwork } from "./artwork.ts";
import {
  displacedReason,
  placeArtwork,
  prepareArtwork,
  unchangedImage,
  type ImageTarget,
  type Preview,
} from "./generate-image.ts";
import { primaryIndex } from "./fill-stack.ts";
import { nextArtboardX } from "./artboard.ts";
import { enclosingBox } from "./hierarchy.ts";
import { commitShown, measureSheet, withShown } from "./measure-sheet.tsx";
import { planComponentEdit } from "./mcp-components.ts";
import { planTokens } from "./mcp-tokens.ts";
import { reorder } from "./mcp-move.ts";
import { importMcpHtml } from "./mcp-html.ts";
import { readsSlowly } from "./import-limits.ts";
import { planShaderFill } from "./mcp-shaders.ts";
import { stylePatch } from "./mcp-style.ts";
import type { EditCall } from "./mcp-protocol.ts";

type FileEdit = Exclude<
  EditCall,
  { name: "finish_working_on_nodes" | "set_comment_thread_status" | "switch_page" }
>;

function fresh() {
  return LayerId.make(crypto.randomUUID());
}

type Batch = {
  readonly commands: readonly Command[];
  readonly changed: readonly LayerId[];
  readonly removed: readonly LayerId[];
  /** Tells the agent about something it asked for that the edit left out. */
  readonly note?: string;
};

function changes(edits: ReadonlyMap<LayerId, Patch>): Batch {
  return { commands: [{ kind: "change", edits }], changed: [...edits.keys()], removed: [] };
}

function textContent(html: string) {
  if (readsSlowly(html)) return Effect.fail(reject("Use escaped text and br elements"));
  const template = document.createElement("template");
  template.innerHTML = html;
  let value = "";

  for (const node of template.content.childNodes) {
    if (node instanceof Text) value += node.data;
    else if (node instanceof HTMLBRElement) value += "\n";
    else return Effect.fail(reject("Use escaped text and br elements"));
  }

  return Effect.succeed(value);
}

function removal(sheet: Sheet, ids: readonly LayerId[]) {
  const all = descendants(sheet, new Set(ids));

  if (sheet.layers.some((item) => all.has(item.id) && (item.hidden || item.locked)))
    return Effect.fail(reject("Protected descendant"));

  return Effect.succeed([...all]);
}

function nearestRatio(input: Artwork) {
  const distance = (ratio: string) => {
    const [x, y] = ratio.split(":").map(Number);

    return Math.abs(Math.log(input.width / input.height) - Math.log((x ?? 1) / (y ?? 1)));
  };

  return Ratio.literals.reduce((best, item) => (distance(item) < distance(best) ? item : best));
}

/** Choose the shape before asking the user to pay, and refuse a size that the model cannot follow. */
function requestedRatio(call: ImageCall, supported: readonly Ratio[]) {
  const ratio = nearestRatio(artworkInput(call));

  if (supported.includes(ratio)) return Effect.succeed(ratio);

  if (call.arguments.width === undefined && call.arguments.height === undefined)
    return Effect.undefined;

  return Effect.fail(
    reject(
      supported.length === 0
        ? "This model chooses its own shape. Omit width and height to accept it."
        : "This model does not support " +
            ratio +
            ". Use a width and height close to " +
            supported.join(", ") +
            ", or choose another model.",
    ),
  );
}

type ImageCall = Extract<FileEdit, { name: "generate_image" }>;

function artworkInput(call: ImageCall): Artwork {
  return { ...defaults, ...Struct.omit(call.arguments, ["targetNodeId", "model"]) };
}

/** Where artwork goes: beside the page's layers, inside a frame, or in place of an image. */
type Destination = {
  readonly page: Page;
  readonly target: Layer | undefined;
  readonly replace: ImageTarget | undefined;
};

/** Finished paid artwork, with the destination that was open when the agent asked for it. */
export type PaidArtwork = { readonly preview: Preview; readonly asked: Destination };

const artworkDestination = Effect.fn("mcp.artworkDestination")(function* (
  call: ImageCall,
  file: DesignFile,
): Effect.fn.Return<Destination, ReturnType<typeof reject>> {
  const { targetNodeId } = call.arguments;
  const { owners, sources } = indexFile(file);

  const page =
    targetNodeId === undefined ? sources.get(file.activePageId) : owners.get(targetNodeId);

  if (page === undefined) return yield* reject("Missing target");

  if (targetNodeId === undefined) return { page, target: undefined, replace: undefined };
  const target = yield* editable(pageSheet(file, page))(targetNodeId);

  if (
    !Predicate.isString(target.fill) &&
    target.fill.kind === "image" &&
    artworkInput(call).format !== "svg"
  )
    return {
      page,
      target,
      replace: { layer: target, index: primaryIndex(target), image: target.fill },
    };

  if (target.kind !== "Frame")
    return yield* reject("Choose a frame or an image fill for raster replacement.");

  return { page, target, replace: undefined };
});

/** Place artwork, or reject it when the target is a component instance that would drop it. */
const insertArtwork = Effect.fn("mcp.insertArtwork")(function* (
  file: DesignFile,
  preview: Preview,
  { page, target, replace }: Destination,
  stage: HTMLElement,
) {
  const origin = { x: target ? 0 : nextArtboardX(page.layers), y: 0 };
  const { command, changed } = placeArtwork(preview, origin, target?.id ?? null, replace);

  const sheet = yield* commitShown(
    pageSheet(file, page),
    [command],
    page.id === file.activePageId ? stage : undefined,
  );

  const design = replaceLayers(file, page.id, sheet.layers);
  const edit = { kind: "layers", design, changed, removed: Arr.empty<LayerId>() } as const;

  if (findLostEdit(file, design, settleEdit(file, design, false), edit) !== undefined)
    return yield* reject(lostEditReason);

  return edit;
});

/** Stands in for artwork that does not exist yet, to try its placement before paying. */
function standIn(): Preview {
  const box = { width: 1, height: 1 };
  const src = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
  const fill: ImageFill = { kind: "image", src, ...box, fit: "cover" };

  return {
    src,
    layers: [{ ...newLayer(fresh(), "Rectangle", { x: 0, y: 0, ...box }), fill }],
    fill,
  };
}

/** The destination as it is now, or undefined when the artwork no longer belongs there. */
function currentDestination(file: DesignFile, { page, target, replace }: Destination) {
  const { owners, sources } = indexFile(file);
  const current = target === undefined ? sources.get(page.id) : owners.get(target.id);

  if (current === undefined) return undefined;

  if (target === undefined) return { page: current, target, replace: undefined };

  if (replace !== undefined) {
    const image = unchangedImage(current.layers, replace);

    return image && { page: current, target: image.layer, replace: image };
  }

  const [frame] = editableRoots(current.layers, new Set([target.id]));

  return frame?.kind === "Frame" ? { page: current, target: frame, replace } : undefined;
}

/**
 * Place artwork that is already charged. It never replaces an image that it was not generated from,
 * and becomes a new layer when its destination changed or is gone.
 */
const placePaidArtwork = Effect.fn("mcp.placePaidArtwork")(function* (
  file: DesignFile,
  { preview, asked }: PaidArtwork,
  stage: HTMLElement,
) {
  const destination = currentDestination(file, asked);

  const placed = destination
    ? yield* Effect.option(insertArtwork(file, preview, destination, stage))
    : Option.none();

  if (Option.isSome(placed)) return placed.value;
  const { sources } = indexFile(file);
  const page = sources.get(asked.page.id) ?? sources.get(file.activePageId);

  if (page === undefined) return yield* reject("Missing page");

  const edit = yield* insertArtwork(
    file,
    preview,
    { page, target: undefined, replace: undefined },
    stage,
  );

  return { ...edit, note: displacedReason };
});

/**
 * Generate paid artwork before planning the edit. It can take minutes, so the edit is then planned
 * on the file as it is by that time. A teammate's change must not discard artwork already charged.
 */
export const requestPaidArtwork = Effect.fn("mcp.requestPaidArtwork")(function* (
  call: FileEdit,
  file: DesignFile,
  stage: HTMLElement,
) {
  if (call.name !== "generate_image" || call.arguments.model === undefined) return undefined;
  const { model } = call.arguments;
  const input = artworkInput(call);

  if (!Schema.is(Model)(model) || model === cutout || !supportsFormat(model, input.format))
    return yield* reject(problems.unavailable);

  const asked = yield* artworkDestination(call, file);
  const { page, target } = asked;
  yield* insertArtwork(file, standIn(), asked, stage);

  return yield* Effect.gen(function* () {
    const state = yield* connection("status");

    if (state.storage === "none") return yield* reject(problems.missing);

    if (!state.available.includes(model) || (input.format === "gif" && !state.gif))
      return yield* reject(problems.unavailable);

    const ratio = yield* requestedRatio(call, sharedRatios(state, [model]));

    if (
      !window.confirm(
        "Allow this MCP request? OpenRouter and " +
          model +
          " will receive the prompt" +
          (target ? " and target artwork, including text" : "") +
          ". Your OpenRouter account will be charged.\n\n" +
          input.prompt,
      )
    )
      return yield* reject("Generation cancelled.");

    const reference = target
      ? yield* selectionReference(
          pageSheet(file, page),
          page.id === file.activePageId ? stage : undefined,
          [target],
          fresh,
        )
      : undefined;

    const preview = yield* liveArtwork(input, { model, ratio, reference }, fresh);

    return { preview, asked } satisfies PaidArtwork;
  }).pipe(Effect.catchTag("ArtworkFailure", ({ reason }) => Effect.fail(reject(reason))));
});

/** An ID always names one layer. A name must too, or the markup could land in the wrong place. */
const resolveSlotTarget = Effect.fn("mcp.resolveSlotTarget")(function* (
  sheet: Sheet,
  file: DesignFile,
  container: Layer,
  slot: string,
) {
  if (container.instanceOf !== undefined) {
    const branch = indexBranches(file)(container.id) ?? [];
    const contentSlots = instanceContentSlots(branch);
    const exactSlot = contentSlots.find((item) => item.contentSlot === slot);

    if (exactSlot !== undefined) return exactSlot;
    const lowerSlot = slot.toLowerCase();
    const ciSlot = contentSlots.find((item) => item.contentSlot?.toLowerCase() === lowerSlot);

    if (ciSlot !== undefined) return ciSlot;
  }

  const inside = descendants(sheet, new Set([container.id]));
  inside.delete(container.id);
  const candidates = sheet.layers.filter((item) => inside.has(item.id));

  const byId =
    candidates.find((item) => item.id === slot) ?? candidates.find((item) => item.slotId === slot);

  if (byId !== undefined) return byId;
  const exact = candidates.filter((item) => item.name === slot);
  const lower = slot.toLowerCase();

  const [match, ...others] =
    exact.length > 0 ? exact : candidates.filter((item) => item.name.toLowerCase() === lower);

  if (match === undefined) return yield* reject("Slot not found: " + slot);

  if (others.length > 0)
    return yield* reject(
      "Several layers are named " +
        slot +
        ". Pass one of these layer IDs as slot instead: " +
        [match, ...others].map((item) => item.id).join(", "),
    );

  return match;
});

/** Plan the complete edit without publishing intermediate sheets or mutating selection. */
const planLayers = Effect.fn("mcp.planLayers")(function* (
  call: Exclude<
    FileEdit,
    {
      name:
        | "generate_image"
        | "create_page"
        | "update_pages"
        | "arrange_pages"
        | "move_nodes"
        | "duplicate_nodes"
        | "write_jsx"
        | "create_tokens"
        | "set_tokens"
        | "write_jsx_component"
        | "update_props"
        | "reset_overrides"
        | "set_component_link";
    }
  >,
  sheet: Sheet,
  file: DesignFile,
  stage: HTMLElement | undefined,
) {
  const lookup = editable(sheet);
  const edits = new Map<LayerId, Patch>();

  switch (call.name) {
    case "create_artboard": {
      const { styles, name } = call.arguments;

      if (styles.width === undefined || styles.height === undefined)
        return yield* reject("Width and height required");

      const frame = newLayer(fresh(), "Frame", { x: 0, y: 0, width: 1, height: 1 });
      const style = yield* stylePatch(frame, styles, undefined, file, file.themeMode ?? null);

      const responsive = sheet.layers.some(
        (root) =>
          root.parent === null &&
          (root.widthSizing !== undefined || root.heightSizing !== undefined),
      );

      const x =
        style.x ??
        nextArtboardX(
          responsive
            ? (yield* Effect.scoped(measureSheet(sheet, stage))).scene.byId.values()
            : sheet.layers,
        );

      const layer = { ...frame, ...style, x, name };

      return {
        commands: [{ kind: "add", layers: [layer] }],
        changed: [layer.id],
        removed: [],
      } satisfies Batch;
    }

    case "write_html": {
      const { targetNodeId, mode, html, slot } = call.arguments;
      const container = yield* lookup(targetNodeId);

      const defaultInstanceSlot =
        slot === undefined && container.instanceOf !== undefined && mode === "insert-children"
          ? instanceContentSlots(indexBranches(file)(container.id) ?? []).find(
              (item) => item.contentSlot?.toLowerCase() === defaultContentSlot,
            )
          : undefined;

      const target =
        slot !== undefined
          ? yield* lookup((yield* resolveSlotTarget(sheet, file, container, slot)).id)
          : defaultInstanceSlot !== undefined
            ? yield* lookup(defaultInstanceSlot.id)
            : container;

      const replace = mode === "replace";
      const replacingSlotContent = replace && isInstanceContentSlot(target);

      if (!replace && target.kind !== "Frame") return yield* reject("Expected a frame");

      const host =
        replace && !replacingSlotContent
          ? target.parent === null
            ? undefined
            : sheet.layers.find((item) => item.id === target.parent)
          : target;

      const branch = yield* importMcpHtml(html, fresh, file, host);

      if (replacingSlotContent) {
        const layers = branch.layers.map((item) => {
          if (item.parent !== null) return item;
          const explicitPin = item.pins != null;

          return {
            ...item,
            parent: target.id,
            pins: explicitPin ? item.pins : null,
            x: explicitPin ? item.x : 0,
            y: explicitPin ? item.y : 0,
          };
        });

        const existingChildren = sheet.layers
          .filter((item) => item.parent === target.id)
          .map((item) => item.id);

        const removed = existingChildren.length > 0 ? yield* removal(sheet, existingChildren) : [];

        const commands: Command[] = [
          ...(removed.length > 0 ? [{ kind: "remove" as const, ids: new Set(removed) }] : []),
          { kind: "add" as const, layers },
        ];

        return {
          commands,
          changed: layers.map((item) => item.id),
          removed,
          ...(branch.notes.length > 0 && { note: Array.from(new Set(branch.notes)).join(" ") }),
        };
      }

      if (!replace && isInstanceContentSlot(target)) {
        const layers = branch.layers.map((item) => {
          if (item.parent !== null) return item;
          const explicitPin = item.pins != null;

          return {
            ...item,
            parent: target.id,
            pins: explicitPin ? item.pins : null,
            x: explicitPin ? item.x : 0,
            y: explicitPin ? item.y : 0,
          };
        });

        return {
          commands: [{ kind: "add" as const, layers }],
          changed: layers.map((item) => item.id),
          removed: [],
          ...(branch.notes.length > 0 && { note: Array.from(new Set(branch.notes)).join(" ") }),
        };
      }

      const [first, ...children] = branch.layers;

      const root = first.id;

      const nextParent = replace ? target.parent : target.id;
      const explicitPin = nextParent !== null && first.pins != null;

      const layers = [
        {
          ...first,
          parent: nextParent,
          pins: explicitPin ? first.pins : replace ? (target.pins ?? null) : null,
          x: explicitPin ? first.x : replace ? target.x : 0,
          y: explicitPin ? first.y : replace ? target.y : 0,
        },
        ...children,
      ];

      const commands: Command[] = [{ kind: "add", layers }];
      const removed = replace ? yield* removal(sheet, [target.id]) : [];

      if (replace) {
        commands.push(
          { kind: "insert", id: root, before: target.id },
          { kind: "remove", ids: new Set(removed) },
        );
      }

      return {
        commands,
        changed: layers.map((item) => item.id),
        removed,
        ...(branch.notes.length > 0 && { note: Array.from(new Set(branch.notes)).join(" ") }),
      };
    }

    case "rename_nodes":
      for (const { nodeId, name } of call.arguments.updates) {
        yield* lookup(nodeId);
        edits.set(nodeId, { name });
      }

      return changes(edits);
    case "set_text_content":
      for (const { nodeId, html } of call.arguments.updates) {
        const layer = yield* lookup(nodeId);

        if (layer.kind !== "Text") return yield* reject("Expected a text layer");
        edits.set(nodeId, { text: yield* textContent(html) });
      }

      return changes(edits);
    case "update_styles": {
      const { updates } = call.arguments;
      const byId = new Map(sheet.layers.map((item) => [item.id, item]));
      const modes = layerModes(sheet.layers, file.themeMode);
      const svgGroups = svgGroupIds(sheet.layers);

      for (const { id, styles } of parentsFirst(sheet.layers, updates)) {
        const layer = yield* lookup(id);
        const parent = layer.parent === null ? undefined : byId.get(layer.parent);
        const outer = parent && { ...parent, ...edits.get(parent.id) };

        const patch = yield* stylePatch(
          { ...layer, ...edits.get(id) },
          styles,
          outer,
          file,
          modes.get(id) ?? file.themeMode ?? null,
          svgGroups.has(id),
        );

        edits.set(id, { ...edits.get(id), ...patch });
      }

      return { ...changes(edits), changed: updatedIds(updates) };
    }

    case "set_exports":
      for (const { nodeIds, exports } of call.arguments.updates) {
        for (const id of nodeIds) {
          yield* lookup(id);
          edits.set(id, { exports });
        }
      }

      return changes(edits);
    case "set_shader_fill":
      return yield* planShaderFill(call.arguments, sheet, fresh);
    case "delete_nodes": {
      for (const id of call.arguments.nodeIds) yield* lookup(id);
      const removed = yield* removal(sheet, call.arguments.nodeIds);

      return {
        commands: [{ kind: "remove", ids: new Set(removed) }],
        changed: [],
        removed,
      } satisfies Batch;
    }
  }

  return call satisfies never;
});

function fromParent(sizing: Layer["widthSizing"]) {
  return sizing?.mode === "fill" || sizing?.mode === "relative";
}

const planDuplicateNodes = Effect.fn("mcp.duplicateNodes")(function* (
  file: DesignFile,
  stage: HTMLElement,
  args: Extract<FileEdit, { name: "duplicate_nodes" }>["arguments"],
) {
  const { owners, roots, sources } = indexFile(file);
  const requestedUnique: LayerId[] = [];
  const seen = new Set<LayerId>();

  for (const id of args.nodeIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    requestedUnique.push(id);
  }

  // Validate every requested node exists and is editable before planning copies.
  const entries: { readonly page: Page; readonly layer: Layer }[] = [];

  for (const id of requestedUnique) {
    const page = owners.get(id);

    if (page === undefined) return yield* reject("Missing layer");
    const layer = yield* editable(pageSheet(file, page))(id);
    entries.push({ page, layer });
  }

  // Skip descendants whose ancestor is also in the same duplicate request.
  const topEntries = entries.filter(({ page, layer }) => {
    const byId = new Map(page.layers.map((item) => [item.id, item]));
    let cursor = layer.parent;

    while (cursor !== null) {
      if (seen.has(cursor)) return false;
      cursor = byId.get(cursor)?.parent ?? null;
    }

    return true;
  });

  const pageMeasurements = new Map<PageId, ReadonlyMap<LayerId, Layer>>();

  const measuredLayersFor = Effect.fn("mcp.duplicate.measure")(function* (page: Page) {
    const cached = pageMeasurements.get(page.id);

    if (cached !== undefined) return cached;
    const sheet = pageSheet(file, page);

    // The saved size of these layers can differ from the size on the canvas.
    const responsive = sheet.layers.some(
      ({ parent, widthSizing, heightSizing, pins }) =>
        (parent === null && (widthSizing !== undefined || heightSizing !== undefined)) ||
        fromParent(widthSizing) ||
        fromParent(heightSizing) ||
        pins?.horizontal === "scale" ||
        pins?.vertical === "scale",
    );

    if (!responsive) {
      const byId = new Map(sheet.layers.map((item) => [item.id, item]));
      pageMeasurements.set(page.id, byId);

      return byId;
    }

    const measured = yield* Effect.scoped(
      measureSheet(sheet, page.id === file.activePageId ? stage : undefined),
    );

    pageMeasurements.set(page.id, measured.scene.byId);

    return measured.scene.byId;
  });

  const hasExplicitParent = args.parentId !== undefined;
  let explicitPage: Page | undefined;
  let explicitParentId: LayerId | null = null;

  if (hasExplicitParent) {
    const targetParent = args.parentId;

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

  for (const { page: destPage, items } of perDestPage.values()) {
    const destSheet = pageSheet(nextDesign, destPage);
    const needsBlankSpace = items.some((entry) => entry.destParent === null);
    let cursorX = 0;

    if (needsBlankSpace) {
      const measured = yield* measuredLayersFor(destPage);
      cursorX = nextArtboardX(measured.values());
    }

    const copiedLayers: Layer[] = [];
    const copySources = new Map<LayerId, LayerId>();

    for (const { sourcePage, source, destParent } of items) {
      const sourceSheet = pageSheet(file, sourcePage);
      const included = descendants(sourceSheet, new Set([source.id]));
      const branch = sourceSheet.layers.filter((item) => included.has(item.id));

      const sameParent = destPage.id === sourcePage.id && source.parent === destParent;

      const shown =
        sameParent && destParent !== null
          ? source
          : ((yield* measuredLayersFor(sourcePage)).get(source.id) ?? source);

      // Filling another container would resolve to a different size.
      const size = sameParent ? {} : freezeFill(shown);

      const copy = copyLayers(branch, fresh, (item) => {
        if (destParent === null) {
          const box = enclosingBox([shown]);
          const x = cursorX;
          cursorX += Math.ceil(box.width + 40);

          return { ...size, parent: null, x, y: item.y, pins: null };
        }

        return {
          ...size,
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

    const settled = yield* commitShown(
      destSheet,
      [{ kind: "duplicate", layers: copiedLayers, sources: copySources }],
      destPage.id === file.activePageId ? stage : undefined,
    );

    nextDesign = replaceLayers(nextDesign, destPage.id, settled.layers);
  }

  return {
    kind: "duplicate" as const,
    design: nextDesign,
    changed,
    removed: Arr.empty<LayerId>(),
    duplicates,
  };
});

/** Resolve a file edit against one revision before the session takes ownership of history. */
export const planEdit = Effect.fn("mcp.planEdit")(function* (
  call: FileEdit,
  file: DesignFile,
  stage: HTMLElement,
  paid?: PaidArtwork,
) {
  if (call.name === "write_jsx") return yield* reject("JSX markup requires the local MCP server");

  if (call.name === "duplicate_nodes")
    return yield* planDuplicateNodes(file, stage, call.arguments);

  if (call.name === "create_tokens" || call.name === "set_tokens")
    return yield* planTokens(file, call);

  if (
    call.name === "write_jsx_component" ||
    call.name === "update_props" ||
    call.name === "reset_overrides" ||
    call.name === "set_component_link"
  )
    return yield* withShown(pageSheet(file, activePage(file)), stage, (shown) =>
      planComponentEdit(call, file, stage, shown),
    );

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

    return { kind: "pages", design, pageId } as const;
  }

  if (call.name === "update_pages") {
    const design = yield* updatePages(file, call.arguments.updates);

    return { kind: "pages", design } as const;
  }

  if (call.name === "arrange_pages") {
    const order = call.arguments.order.map((entry) =>
      Predicate.isString(entry) ? entry : { ...entry, id: DividerId.make(crypto.randomUUID()) },
    );

    const design = yield* arrangePages(file, order, call.arguments.removeDividerIds ?? []);

    return { kind: "pages", design } as const;
  }

  if (call.name === "generate_image") {
    if (paid !== undefined) return yield* placePaidArtwork(file, paid, stage);
    const destination = yield* artworkDestination(call, file);

    const preview = yield* prepareArtwork(artworkInput(call), fresh).pipe(
      Effect.mapError(({ reason }) => reject(reason)),
    );

    return yield* insertArtwork(file, preview, destination, stage);
  }

  if (call.name === "move_nodes") return yield* reorder(file, stage, call.arguments.moves);

  const { owners, sources } = indexFile(file);
  const involved = new Set<Page>();

  if (call.name === "set_shader_fill") {
    const targetId = call.arguments.nodeId ?? call.arguments.targetNodeId;

    const page =
      targetId !== undefined
        ? owners.get(targetId)
        : sources.get(call.arguments.pageId ?? file.activePageId);

    if (page === undefined)
      return yield* reject(targetId !== undefined ? "Missing layer" : "Missing page");
    involved.add(page);
  } else if (call.name === "create_artboard") {
    const page = sources.get(call.arguments.pageId ?? file.activePageId);

    if (page === undefined) return yield* reject("Missing page");
    involved.add(page);
  } else {
    const ids =
      "targetNodeId" in call.arguments
        ? [call.arguments.targetNodeId]
        : "nodeIds" in call.arguments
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

  const [first] = involved;

  if (first === undefined) return yield* reject("No targets");

  // Only property changes and deletions span multiple pages. Both preserve layer ownership.
  const source: Sheet =
    involved.size === 1
      ? pageSheet(file, first)
      : {
          version: 1,
          name: file.name,
          layers: Array.from(involved).flatMap((page) => page.layers),
        };

  const visible = involved.size === 1 && first.id === file.activePageId ? stage : undefined;

  const batch: Batch = yield* planLayers(
    call,
    source,
    file,
    first.id === file.activePageId ? stage : undefined,
  );

  const sheet = yield* commitShown(source, batch.commands, visible);
  const { changed, removed, note } = batch;

  if (involved.size === 1)
    return {
      kind: "layers",
      design: replaceLayers(file, first.id, sheet.layers),
      changed,
      removed,
      ...(note !== undefined && { note }),
    } as const;
  const groups = new Map<Page, Layer[]>();

  for (const page of involved) groups.set(page, []);

  for (const layer of sheet.layers) {
    const owner = owners.get(layer.id);
    const group = owner === undefined ? undefined : groups.get(owner);

    if (group === undefined) return yield* reject("Missing page");
    group.push(layer);
  }

  const pages = Arr.map(file.pages, (page) => {
    const layers = groups.get(page);

    return layers === undefined ? page : { ...page, layers };
  });

  return { kind: "layers", design: { ...file, pages }, changed, removed } as const;
});
