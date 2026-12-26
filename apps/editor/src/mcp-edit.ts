import { Effect, Predicate, Schema, Struct, Array as Arr } from "effect";
import {
  type Layer,
  commit,
  PageId,
  DividerId,
  type DesignFile,
  nextPageName,
  changePage,
  arrangePages,
  updatePages,
  descendants,
  LayerId,
  newLayer,
  type Command,
  type Patch,
  type Sheet,
} from "@draftroom/core";
import { editable, indexFile, pageSheet, reject, replaceLayers, type Page } from "./mcp-pages.ts";
import { connection, liveArtwork, problems } from "./live-artwork.ts";
import { selectionReference } from "./artwork-reference.ts";
import { Ratio, Model, cutout, supportsFormat } from "./openrouter-protocol.ts";
import { defaults, type Artwork } from "./artwork.ts";
import { placeArtwork, prepareArtwork, type Preview } from "./generate-image.ts";
import { primaryIndex } from "./fill-stack.ts";
import { nextArtboardX } from "./artboard.ts";
import { measureSheet } from "./measure-sheet.tsx";
import { planComponentEdit } from "./mcp-components.ts";
import { planTokens } from "./mcp-tokens.ts";
import { reorder } from "./mcp-move.ts";
import { importMcpHtml } from "./mcp-html.ts";
import { planShaderFill } from "./mcp-shaders.ts";
import { stylePatch } from "./mcp-style.ts";
import type { EditCall } from "./mcp-protocol.ts";

type FileEdit = Exclude<
  EditCall,
  { name: "finish_working_on_nodes" | "set_comment_thread_status" }
>;

function fresh() {
  return LayerId.make(crypto.randomUUID());
}

type Batch = {
  readonly commands: readonly Command[];
  readonly changed: readonly LayerId[];
  readonly removed: readonly LayerId[];
};

function changes(edits: ReadonlyMap<LayerId, Patch>): Batch {
  return { commands: [{ kind: "change", edits }], changed: [...edits.keys()], removed: [] };
}

function textContent(html: string) {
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

type ImageCall = Extract<FileEdit, { name: "generate_image" }>;

function artworkInput(call: ImageCall): Artwork {
  return { ...defaults, ...Struct.omit(call.arguments, ["targetNodeId", "model"]) };
}

/** Finished paid artwork, with the page that was open when the agent asked for it. */
export type PaidArtwork = { readonly preview: Preview; readonly pageId: PageId };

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
  const { model, targetNodeId } = call.arguments;
  const input = artworkInput(call);

  if (!Schema.is(Model)(model) || model === cutout || !supportsFormat(model, input.format))
    return yield* reject(problems.unavailable);

  const { owners, sources } = indexFile(file);

  const page =
    targetNodeId === undefined ? sources.get(file.activePageId) : owners.get(targetNodeId);

  if (page === undefined) return yield* reject("Missing target");
  const sheet = pageSheet(file, page);
  const target = targetNodeId === undefined ? undefined : yield* editable(sheet)(targetNodeId);
  yield* replacedImage(target, input.format);

  return yield* Effect.gen(function* () {
    const state = yield* connection("status");

    if (state.storage === "none") return yield* reject(problems.missing);

    if (!state.available.includes(model) || (input.format === "gif" && !state.gif))
      return yield* reject(problems.unavailable);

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
          sheet,
          page.id === file.activePageId ? stage : undefined,
          [target],
          fresh,
        )
      : undefined;

    const preview = yield* liveArtwork(
      input,
      { model, ratio: nearestRatio(input), reference },
      fresh,
    );

    return { preview, pageId: page.id } satisfies PaidArtwork;
  }).pipe(Effect.catchTag("ArtworkFailure", ({ reason }) => Effect.fail(reject(reason))));
});

/** The image fill that new artwork replaces, or undefined when it becomes a new layer. */
function replacedImage(target: Layer | undefined, format: Artwork["format"]) {
  if (target === undefined) return Effect.undefined;

  if (!Predicate.isString(target.fill) && target.fill.kind === "image" && format !== "svg")
    return Effect.succeed({ layer: target, index: primaryIndex(target), image: target.fill });

  return target.kind === "Frame"
    ? Effect.undefined
    : Effect.fail(reject("Choose a frame or an image fill for raster replacement."));
}

/** Plan the complete edit without publishing intermediate sheets or mutating selection. */
const planLayers = Effect.fn("mcp.planLayers")(function* (
  call: Exclude<
    FileEdit,
    {
      name:
        | "create_page"
        | "update_pages"
        | "arrange_pages"
        | "move_nodes"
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
  paid: PaidArtwork | undefined,
) {
  const lookup = editable(sheet);
  const edits = new Map<LayerId, Patch>();

  switch (call.name) {
    case "generate_image": {
      const { targetNodeId } = call.arguments;
      const input = artworkInput(call);
      const target = targetNodeId === undefined ? undefined : yield* lookup(targetNodeId);
      const replace = yield* replacedImage(target, input.format);

      const preview =
        paid?.preview ??
        (yield* prepareArtwork(input, fresh).pipe(Effect.mapError(({ reason }) => reject(reason))));

      const origin = { x: target ? 0 : nextArtboardX(sheet.layers), y: 0 };
      const { command, changed } = placeArtwork(preview, origin, target?.id ?? null, replace);

      return { commands: [command], changed, removed: [] } satisfies Batch;
    }

    case "create_artboard": {
      const { styles, name } = call.arguments;

      if (styles.width === undefined || styles.height === undefined)
        return yield* reject("Width and height required");

      const frame = newLayer(fresh(), "Frame", { x: 0, y: 0, width: 1, height: 1 });
      const style = yield* stylePatch(frame, styles);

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
      const { targetNodeId, mode, html } = call.arguments;
      const target = yield* lookup(targetNodeId);
      const replace = mode === "replace";

      if (!replace && target.kind !== "Frame") return yield* reject("Expected a frame");
      const branch = yield* importMcpHtml(html, fresh, file);
      const [first, ...children] = branch.layers;

      const root = first.id;

      const layers = [
        {
          ...first,
          parent: replace ? target.parent : target.id,
          pins: replace ? (target.pins ?? null) : null,
          x: replace ? target.x : 0,
          y: replace ? target.y : 0,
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

      return { commands, changed: layers.map((item) => item.id), removed };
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
    case "update_styles":
      for (const { nodeIds, styles } of call.arguments.updates) {
        for (const id of nodeIds) {
          const layer = yield* lookup(id);
          const previous = edits.get(id);
          const patch = yield* stylePatch({ ...layer, ...previous }, styles);
          edits.set(id, { ...previous, ...patch });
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

/** Resolve a file edit against one revision before the session takes ownership of history. */
export const planEdit = Effect.fn("mcp.planEdit")(function* (
  call: FileEdit,
  file: DesignFile,
  stage: HTMLElement,
  paid?: PaidArtwork,
) {
  if (call.name === "create_tokens" || call.name === "set_tokens")
    return yield* planTokens(file, call);

  if (
    call.name === "write_jsx_component" ||
    call.name === "update_props" ||
    call.name === "reset_overrides" ||
    call.name === "set_component_link"
  )
    return yield* planComponentEdit(call, file, stage);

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

  if (call.name === "move_nodes") return yield* reorder(file, stage, call.arguments.moves);

  const { owners, sources } = indexFile(file);
  const involved = new Set<Page>();

  if (call.name === "generate_image") {
    const id = call.arguments.targetNodeId;

    const page = id === undefined ? sources.get(paid?.pageId ?? file.activePageId) : owners.get(id);

    if (!page) return yield* reject("Missing target");
    involved.add(page);
  } else if (call.name === "set_shader_fill") {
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
  let sheet: Sheet =
    involved.size === 1
      ? pageSheet(file, first)
      : {
          version: 1,
          name: file.name,
          layers: Array.from(involved).flatMap((page) => page.layers),
        };

  const batch = yield* planLayers(
    call,
    sheet,
    file,
    first.id === file.activePageId ? stage : undefined,
    paid,
  );

  for (const command of batch.commands) sheet = yield* commit(sheet, command);
  const { changed, removed } = batch;

  if (involved.size === 1)
    return {
      kind: "layers",
      design: replaceLayers(file, first.id, sheet.layers),
      changed,
      removed,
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
