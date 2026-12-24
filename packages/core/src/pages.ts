import { Array as Arr, Effect, Schema } from "effect";
import { documentSchema, Layer, validTree, type LayerId, type Sheet } from "./model.ts";

export const PageId = Schema.NonEmptyString.pipe(Schema.brand("PageId"));

export type PageId = typeof PageId.Type;

const page = Schema.Struct({
  id: PageId,
  name: Schema.NonEmptyString.check(Schema.makeFilter((name) => name.trim().length > 0)),
  layers: Schema.Array(Layer),
}).check(Schema.makeFilter((value) => validTree(value)));

const design = Schema.Struct({
  version: Schema.Literal(2),
  name: Schema.String,
  activePageId: PageId,
  pages: Schema.NonEmptyArray(page),
}).check(
  Schema.makeFilter(({ pages, activePageId }) => {
    const ids = new Set<PageId>();
    const layers = new Set<LayerId>();

    for (const item of pages) {
      if (ids.has(item.id)) return false;
      ids.add(item.id);

      for (const layer of item.layers) {
        if (layers.has(layer.id)) return false;
        layers.add(layer.id);
      }
    }

    return ids.has(activePageId);
  }),
);

export type DesignFile = typeof design.Type;

export type PageCommand =
  | { readonly kind: "add" | "rename"; readonly id: PageId; readonly name: string }
  | { readonly kind: "select" | "delete"; readonly id: PageId }
  | { readonly kind: "move"; readonly id: PageId; readonly index: number };

/** The original one-page format had no page name or identity. */
export function fromSheet(sheet: Sheet): DesignFile {
  const id = PageId.make("canvas");

  return {
    version: 2,
    name: sheet.name,
    activePageId: id,
    pages: [{ id, name: "Canvas", layers: sheet.layers }],
  };
}

const decode = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Union([documentSchema, design])),
  { onExcessProperty: "error" },
);

export const readDesign = Effect.fn("design.read")(function* (encoded: string) {
  const file = yield* decode(encoded);

  return file.version === 1 ? fromSheet(file) : file;
});

export const writeDesign = Schema.encodeEffect(Schema.fromJsonString(design));

/** Validation guarantees that the active page belongs to this file. */
export function activePage(file: DesignFile) {
  return file.pages.find((item) => item.id === file.activePageId) ?? file.pages[0];
}

/** Layer commands operate on a single page, leaving other page trees shared with history. */
export function withSheet(file: DesignFile, sheet: Sheet): DesignFile {
  const pages = Arr.map(file.pages, (item) =>
    item.id === file.activePageId ? { ...item, layers: sheet.layers } : item,
  );

  return { ...file, name: sheet.name, pages };
}

/** Select the newly inserted page or the next surviving neighbor after deletion. */
export function changePage(file: DesignFile, command: PageCommand): DesignFile {
  const { id } = command;
  const index = file.pages.findIndex((item) => item.id === id);

  if (command.kind === "select")
    return index < 0 || file.activePageId === id ? file : { ...file, activePageId: id };
  const pages = [...file.pages];
  let activePageId = file.activePageId;

  if (command.kind === "add") {
    const name = command.name.trim();

    if (index >= 0 || name === "") return file;
    const at = pages.findIndex((item) => item.id === activePageId);
    pages.splice(at + 1, 0, { id, name, layers: [] });
    activePageId = id;
  } else {
    const current = pages[index];

    if (current === undefined) return file;

    switch (command.kind) {
      case "rename": {
        const name = command.name.trim();

        if (name === "" || name === current.name) return file;
        pages[index] = { ...current, name };
        break;
      }

      case "move": {
        if (
          !Number.isInteger(command.index) ||
          command.index === index ||
          command.index < 0 ||
          command.index >= pages.length
        )
          return file;
        pages.splice(index, 1);
        pages.splice(command.index, 0, current);
        break;
      }

      case "delete": {
        if (pages.length === 1) return file;
        pages.splice(index, 1);

        if (id === activePageId) activePageId = (pages[index] ?? pages[index - 1] ?? current).id;
        break;
      }
    }
  }

  if (!Arr.isArrayNonEmpty(pages)) return file;

  return { ...file, activePageId, pages };
}
