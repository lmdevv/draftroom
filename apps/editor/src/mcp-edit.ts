import { Effect, Predicate, Schema } from "effect";
import {
  apply,
  commit,
  withSheet,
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
import { ancestry, indexScene } from "./geometry.ts";
import { relocate } from "./hierarchy.ts";
import { importHtml } from "./import-html.ts";
import { stylePatch } from "./mcp-style.ts";
import type { EditCall } from "./mcp-protocol.ts";

class InvalidEdit extends Schema.TaggedError<InvalidEdit, { readonly brand: unique symbol }>()(
  "InvalidEdit",
  { reason: Schema.String },
) {}

function reject(reason: string) {
  return new InvalidEdit({ reason });
}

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

function editable(sheet: Sheet) {
  const scene = indexScene(sheet);

  return (id: LayerId) => {
    const node = scene.byId.get(id);

    if (node === undefined) return Effect.fail(reject("Missing layer"));

    if (ancestry(scene, id).some((item) => item.hidden || item.locked))
      return Effect.fail(reject("Protected layer"));

    return Effect.succeed(node);
  };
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

type Move = Extract<EditCall, { name: "move_nodes" }>["arguments"]["moves"][number];

/** Resolve each destination against the result of the preceding moves, before publishing any. */
const reorder = Effect.fn("mcp.reorder")(function* (
  sheet: Sheet,
  stage: HTMLElement,
  moves: readonly Move[],
) {
  let draft = sheet;
  const commands: Command[] = [];
  const changed = new Set<LayerId>();

  function append(command: Command) {
    commands.push(command);
    draft = apply(draft, command);
  }

  for (const move of moves) {
    const lookup = editable(draft);
    const id = move.nodeId;
    const layer = yield* lookup(id);

    const target =
      "parentId" in move ? null : yield* lookup("before" in move ? move.before : move.after);

    if (target?.id === id) return yield* reject("Cannot position relative to self");
    const parent = "parentId" in move ? move.parentId : (target?.parent ?? null);
    const siblings = draft.layers.filter((item) => item.parent === parent && item.id !== id);

    const index =
      "parentId" in move
        ? (move.index ?? siblings.length)
        : siblings.findIndex((item) => item.id === target?.id) + ("after" in move ? 1 : 0);

    if (index > siblings.length) return yield* reject("Invalid sibling index");

    if (layer.parent !== parent) {
      const command = relocate(indexScene(draft, stage), id, parent, { x: 0, y: 0 });

      if (command === null) return yield* reject("Invalid parent");
      append(command);
    }

    append({ kind: "insert", id, before: siblings[index]?.id ?? null });
    changed.add(id);
  }

  return { commands, changed: [...changed], removed: [] };
});

function removal(sheet: Sheet, ids: readonly LayerId[]) {
  const all = descendants(sheet, new Set(ids));

  if (sheet.layers.some((item) => all.has(item.id) && (item.hidden || item.locked)))
    return Effect.fail(reject("Protected descendant"));

  return Effect.succeed([...all]);
}

/** Plan the complete edit without publishing intermediate sheets or mutating selection. */
const planLayers = Effect.fn("mcp.planLayers")(function* (
  call: Exclude<EditCall, { name: "create_page" | "update_pages" | "arrange_pages" }>,
  sheet: Sheet,
  stage: HTMLElement,
) {
  const lookup = editable(sheet);
  const edits = new Map<LayerId, Patch>();

  switch (call.name) {
    case "create_artboard": {
      const { styles, name } = call.arguments;

      if (styles.width === undefined || styles.height === undefined)
        return yield* reject("Width and height required");

      const x = sheet.layers.reduce(
        (right, item) => (item.parent === null ? Math.max(right, item.x + item.width + 40) : right),
        0,
      );

      const frame = newLayer(fresh(), "Frame", { x, y: 0, width: 1, height: 1 });
      const style = yield* stylePatch(frame, styles);
      const layer = { ...frame, ...style, name };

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
      const branch = yield* importHtml(html, { x: 0, y: 0 }, fresh);

      if (branch.skipped) return yield* reject("Unsupported markup");
      const [first, ...children] = branch.layers;

      if (first === undefined) return yield* reject("Empty branch");
      const root = first.id;

      const layers = [
        {
          ...first,
          parent: replace ? target.parent : target.id,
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
    case "move_nodes":
      return yield* reorder(sheet, stage, call.arguments.moves);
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
  call: EditCall,
  file: DesignFile,
  before: Sheet,
  stage: HTMLElement,
) {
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

  const batch = yield* planLayers(call, before, stage);
  let sheet = before;

  for (const command of batch.commands) sheet = yield* commit(sheet, command);

  return {
    kind: "layers",
    design: withSheet(file, sheet),
    changed: batch.changed,
    removed: batch.removed,
  } as const;
});
