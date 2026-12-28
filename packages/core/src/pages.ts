import {
  dropLostOverrideTokens,
  previewComponents,
  propagateComponents,
  validComponents,
} from "./components.ts";
import { validAliases } from "./aliases.ts";
import { PageFill, samePageFill } from "./page-fill.ts";
import { Array as Arr, Effect, Exit, Predicate, Schema, Struct } from "effect";
import {
  ColorToken,
  ThemeModeId,
  ThemeMode,
  ThemeToken,
  layerModes,
  NumberVariable,
  numberProperties,
  tokenBindingProperties,
  tokenValue,
  validNumberBinding,
  validTokenBinding,
  storedDocumentSchema,
  MigratedLayer,
  validTree,
  validFillToken,
  validShaderColorTokens,
  TypographyToken,
  validTypographyToken,
  Layer,
  PageId,
  type LayerId,
  type Sheet,
} from "./model.ts";
import { CommentThread } from "./comments.ts";
import {
  hasColorLinks,
  validColorLinks,
  validPageColorLink,
  withoutColorLinks,
} from "./color-links.ts";
import { svgGroupIds } from "./svg-group.ts";
import type { Shown } from "./resize.ts";

export { PageId };

export const DividerId = Schema.NonEmptyString.pipe(Schema.brand("DividerId"));

export type DividerId = typeof DividerId.Type;

export const PageIcon = Schema.Literals([
  "arrow",
  "padlock",
  "check",
  "cross",
  "info",
  "question",
  "design",
  "vector",
  "images",
  "table",
  "presentation",
  "blueprint",
  "swatches",
  "bar-chart",
  "line-chart",
  "pie-chart",
  "junk",
  "paper",
]);

export type PageIcon = typeof PageIcon.Type;

export const PageName = Schema.NonEmptyString.check(
  Schema.makeFilter((name) => name.trim().length > 0),
);

const divider = Schema.Struct({
  id: DividerId,
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

const pageHeader = Schema.Struct({
  id: PageId,
  name: PageName,
  icon: Schema.optionalKey(PageIcon),
  fill: Schema.optionalKey(PageFill),
});

const page = Schema.Struct({
  ...pageHeader.fields,
  layers: Schema.Array(MigratedLayer),
}).check(Schema.makeFilter((value) => validTree(value)));

function tokenIndex<T extends { id: string; name: string }>(items: readonly T[]) {
  const byId = new Map<T["id"], T>();
  const names = new Set<string>();

  for (const item of items) {
    const name = item.name.toLowerCase();

    if (byId.has(item.id) || names.has(name)) return undefined;
    byId.set(item.id, item);
    names.add(name);
  }

  return byId;
}

function themeTokenIndex(items: readonly ThemeToken[]) {
  const byId = new Map<ThemeToken["id"], ThemeToken>();
  const namesByKind = new Map<string, Set<string>>();

  for (const item of items) {
    const name = item.name.toLowerCase();
    let names = namesByKind.get(item.kind);

    if (names === undefined) {
      names = new Set<string>();
      namesByKind.set(item.kind, names);
    }

    if (byId.has(item.id) || names.has(name)) return undefined;
    byId.set(item.id, item);
    names.add(name);
  }

  for (const item of items) {
    if (item.alias === undefined) continue;
    const target = byId.get(item.alias);

    if (target === undefined || target.kind !== item.kind) return undefined;
  }

  return byId;
}

const designHeader = Schema.Struct({
  version: Schema.Literal(2),
  name: Schema.String,
  activePageId: PageId,
  pages: Schema.NonEmptyArray(pageHeader),
  dividers: Schema.optionalKey(Schema.Array(divider)),
  themeModes: Schema.optionalKey(Schema.Array(ThemeMode)),
  themeMode: Schema.optionalKey(ThemeModeId),
  numberVariables: Schema.optionalKey(Schema.Array(NumberVariable)),
  colorTokens: Schema.optionalKey(Schema.Array(ColorToken)),
  typographyTokens: Schema.optionalKey(Schema.Array(TypographyToken)),
  themeTokens: Schema.optionalKey(Schema.Array(ThemeToken)),
});

const isDesignHeader = Schema.is(designHeader);

const isLayer = Schema.is(Layer);

function validDesignInvariants({
  pages,
  activePageId,
  dividers = [],
  colorTokens = [],
  typographyTokens = [],
  numberVariables = [],
  themeTokens = [],
  themeModes = [],
  themeMode,
}: {
  readonly pages: readonly {
    readonly id: PageId;
    readonly fill?: PageFill;
    readonly layers: readonly Layer[];
  }[];
  readonly activePageId: PageId;
  readonly dividers?: readonly (typeof divider.Type)[];
  readonly colorTokens?: readonly ColorToken[];
  readonly typographyTokens?: readonly TypographyToken[];
  readonly numberVariables?: readonly NumberVariable[];
  readonly themeTokens?: readonly ThemeToken[];
  readonly themeModes?: readonly ThemeMode[];
  readonly themeMode?: ThemeModeId;
}): boolean {
  const ids = new Set<string>();
  const layers = new Set<LayerId>();
  const colors = tokenIndex(colorTokens);
  const types = tokenIndex(typographyTokens);
  const numbers = tokenIndex(numberVariables);
  const typed = themeTokenIndex(themeTokens);
  const themes = tokenIndex(themeModes);

  if (
    !numbers ||
    !colors ||
    !types ||
    !typed ||
    !themes ||
    !validAliases(colorTokens) ||
    !validAliases(numberVariables) ||
    !validAliases(typographyTokens) ||
    !validAliases(themeTokens) ||
    (themeMode !== undefined && !themes.has(themeMode))
  )
    return false;

  for (const token of [...colorTokens, ...typographyTokens, ...numberVariables, ...themeTokens]) {
    if (token.overrides === undefined) continue;
    const seen = new Set<ThemeModeId>();

    for (const { modeId } of token.overrides) {
      if (!themes.has(modeId) || seen.has(modeId)) return false;
      seen.add(modeId);
    }
  }

  for (const token of typographyTokens) {
    if (
      token.value.typography.underline?.colorToken !== undefined ||
      token.overrides?.some(
        (entry) => entry.value.typography.underline?.colorToken !== undefined,
      ) === true
    )
      return false;
  }

  for (const item of pages) {
    if (ids.has(item.id)) return false;
    ids.add(item.id);

    if (!validPageColorLink(item, colors, themeMode ?? null)) return false;

    const modes = layerModes(item.layers, themeMode);
    const svgGroups = svgGroupIds(item.layers);

    for (const layer of item.layers) {
      const mode = modes.get(layer.id) ?? null;

      if (mode !== null && !themes.has(mode)) return false;

      if (layers.has(layer.id)) return false;
      layers.add(layer.id);

      if (
        layer.numberBindings &&
        !numberProperties.every((key) => validNumberBinding(layer, key, numbers, mode, svgGroups))
      )
        return false;

      if (
        layer.tokenBindings &&
        !tokenBindingProperties.every((key) =>
          validTokenBinding(layer, key, typed, mode, svgGroups),
        )
      )
        return false;

      if (
        !validFillToken(layer, colors, mode, svgGroups) ||
        !validShaderColorTokens(layer, colors, mode, svgGroups) ||
        !validColorLinks(layer, colors, mode, svgGroups) ||
        !validTypographyToken(layer, types, mode)
      )
        return false;
    }
  }

  if (!ids.has(activePageId) || !validComponents(pages)) return false;
  let last = -1;

  for (const { id, index } of dividers) {
    if (ids.has(id) || index <= last || index >= pages.length + dividers.length) return false;
    ids.add(id);
    last = index;
  }

  return true;
}

/** Validated multi-page file embedded in local archives and standalone downloads. */
export const design = Schema.Struct({
  version: Schema.Literal(2),
  name: Schema.String,
  activePageId: PageId,
  pages: Schema.NonEmptyArray(page),
  dividers: Schema.optionalKey(Schema.Array(divider)),
  themeModes: Schema.optionalKey(Schema.Array(ThemeMode)),
  themeMode: Schema.optionalKey(ThemeModeId),
  numberVariables: Schema.optionalKey(Schema.Array(NumberVariable)),
  colorTokens: Schema.optionalKey(Schema.Array(ColorToken)),
  typographyTokens: Schema.optionalKey(Schema.Array(TypographyToken)),
  themeTokens: Schema.optionalKey(Schema.Array(ThemeToken)),
}).check(Schema.makeFilter(validDesignInvariants));

export type DesignFile = typeof design.Type;

export const isDesign = Schema.is(design);

/**
 * Validate a `DesignFile` against every `design` invariant while skipping per-layer `Layer`
 * schema re-validation for layer object references already validated in a prior revision.
 */
export function isDesignIncremental(
  candidate: DesignFile,
  trustedLayers: ReadonlySet<Layer>,
): boolean {
  if (!isDesignHeader(candidate)) return false;

  for (const item of candidate.pages) {
    for (const layer of item.layers) {
      if (!trustedLayers.has(layer) && !isLayer(layer)) return false;
    }

    if (!validTree(item)) return false;
  }

  return validDesignInvariants(candidate);
}

export type PageCommand =
  | {
      readonly kind: "add";
      readonly id: PageId;
      readonly name: string;
      readonly icon?: PageIcon;
      readonly focus?: "preserve";
    }
  | { readonly kind: "rename"; readonly id: PageId; readonly name: string }
  | { readonly kind: "icon"; readonly id: PageId; readonly icon: PageIcon | null }
  | { readonly kind: "fill"; readonly id: PageId; readonly fill: PageFill | null }
  | { readonly kind: "insertDivider"; readonly id: DividerId; readonly after: PageId | DividerId }
  | { readonly kind: "removeDivider"; readonly id: DividerId }
  | { readonly kind: "select" | "delete"; readonly id: PageId }
  | { readonly kind: "move"; readonly id: PageId | DividerId; readonly index: number };

function hasBinding(layer: Layer) {
  return (
    layer.themeMode !== undefined ||
    layer.numberBindings !== undefined ||
    layer.tokenBindings !== undefined ||
    layer.fillToken !== undefined ||
    layer.typographyToken !== undefined ||
    hasColorLinks(layer)
  );
}

/** The original one-page format had no page name, identity, or token table. */
export function fromSheet(sheet: Sheet): DesignFile {
  const id = PageId.make("canvas");

  const layers = sheet.layers.some(hasBinding)
    ? sheet.layers.map((layer) =>
        hasBinding(layer)
          ? withoutColorLinks(
              Struct.omit(layer, [
                "fillToken",
                "typographyToken",
                "numberBindings",
                "tokenBindings",
                "themeMode",
              ]),
            )
          : layer,
      )
    : sheet.layers;

  return {
    version: 2,
    name: sheet.name,
    activePageId: id,
    pages: [{ id, name: "Canvas", layers }],
  };
}

const legacyDocument = storedDocumentSchema.check(
  Schema.makeFilter((doc) => !doc.layers.some(hasBinding) && validComponents([doc])),
);

const storedDesign = Schema.Struct({
  ...design.fields,
  comments: Schema.optionalKey(Schema.Array(CommentThread)),
}).check(Schema.makeFilter(validDesignInvariants));

const decodeWithComments = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Union([legacyDocument, storedDesign])),
  { onExcessProperty: "error" },
);

const encodeWithComments = Schema.encodeEffect(Schema.fromJsonString(storedDesign));

/** Decoded document plus any sidecar comment threads saved in a `.draftroom.json` file. */
export type DesignWithComments = {
  readonly design: DesignFile;
  readonly comments: readonly CommentThread[];
};

/** Decode a v1 or v2 Draftroom file along with any validated local comment threads. */
export const readDesignWithComments = Effect.fn("design.readWithComments")(function* (
  encoded: string,
): Effect.fn.Return<DesignWithComments, Schema.SchemaError> {
  const file = yield* decodeWithComments(encoded);

  if (file.version === 1) {
    return { design: fromSheet(file), comments: [] };
  }

  const { comments, ...designOnly } = file;

  // Files saved by older versions can hold overrides that a shared room would revert.
  return { design: dropLostOverrideTokens(designOnly), comments: comments ?? [] };
});

export const readDesign = Effect.fn("design.read")(function* (encoded: string) {
  const { design: file } = yield* readDesignWithComments(encoded);

  return file;
});

export const writeDesign = Schema.encodeEffect(Schema.fromJsonString(design));

const encodeHeader = Schema.encodeExit(designHeader);

const layerText = Schema.encodeExit(Schema.fromJsonString(MigratedLayer));

/**
 * Write one version of a document after another, for example after every edit.
 *
 * Each call gives the same text or the same error as {@link writeDesign}, including every check of
 * the document. Only the layers that are not in the previous version go through the schema, and the
 * others keep their text. That holds one text per layer of one document, however many edits follow.
 */
export function designWriter(): typeof writeDesign {
  let previous: ReadonlyMap<Layer, string> = new Map();

  /** The text, or undefined for what the whole schema has to judge. */
  function write(file: DesignFile): string | undefined {
    const header = encodeHeader(file);

    if (Exit.isFailure(header)) return undefined;
    const written = new Map<Layer, string>();
    const pages: string[] = [];

    for (const [index, item] of file.pages.entries()) {
      const texts: string[] = [];

      for (const layer of item.layers) {
        let text = previous.get(layer);

        if (text === undefined) {
          const encoded = layerText(layer);

          if (Exit.isFailure(encoded)) return undefined;
          text = encoded.value;
        }

        written.set(layer, text);
        texts.push(text);
      }

      if (!validTree(item)) return undefined;
      // The layers come last in a page.
      pages.push(
        JSON.stringify(header.value.pages[index]).slice(0, -1) +
          ',"layers":[' +
          texts.join(",") +
          "]}",
      );
    }

    if (!validDesignInvariants(file)) return undefined;
    previous = written;

    const fields = Object.entries(header.value).map(
      ([key, value]) =>
        JSON.stringify(key) +
        ":" +
        (key === "pages" ? "[" + pages.join(",") + "]" : JSON.stringify(value)),
    );

    return "{" + fields.join(",") + "}";
  }

  return (file, parseOptions) =>
    Effect.suspend(() => {
      const text = parseOptions === undefined ? write(file) : undefined;

      return text === undefined ? writeDesign(file, parseOptions) : Effect.succeed(text);
    });
}

/**
 * Serialize a design file together with optional local comment threads.
 * Omits `comments` when empty so files without comments stay byte-identical to `writeDesign`.
 */
export const writeDesignWithComments = Effect.fn("design.writeWithComments")(function* (
  file: DesignFile,
  comments: readonly CommentThread[],
) {
  if (comments.length === 0) return yield* writeDesign(file);

  return yield* encodeWithComments({ ...file, comments });
});

/** Validation guarantees that the active page belongs to this file. */
export function activePage(file: DesignFile) {
  return file.pages.find((item) => item.id === file.activePageId) ?? file.pages[0];
}

/** Publish one page edit and its dependent instances together in the same revision. */
export function withSheet(file: DesignFile, sheet: Sheet, shown?: Shown): DesignFile {
  const pages = Arr.map(file.pages, (item) =>
    item.id === file.activePageId ? { ...item, layers: sheet.layers } : item,
  );

  return propagateComponents({ ...file, name: sheet.name, pages }, file, shown);
}

/** The open page during an edit, with its instances as {@link withSheet} will store them. */
export function previewSheet(file: DesignFile, sheet: Sheet, shown?: Shown): Sheet {
  const pages = Arr.map(file.pages, (item) =>
    item.id === file.activePageId ? { ...item, layers: sheet.layers } : item,
  );

  const { layers } = activePage(previewComponents({ ...file, pages }, file, shown));

  return layers === sheet.layers ? sheet : { ...sheet, layers };
}

type Page = typeof page.Type;

type Separator = { readonly type: "divider"; readonly id: DividerId };

type Entry = (Page & { readonly type: "page" }) | Separator;

/** Dividers occupy positions in the displayed list but never own layers or a viewport. */
export function pageList(file: DesignFile): Entry[] {
  const list: Entry[] = [];
  const dividers = file.dividers ?? [];
  let cursor = 0;

  for (const item of file.pages) {
    let line = dividers[cursor];

    while (line !== undefined && line.index === list.length) {
      list.push({ type: "divider", id: line.id });
      cursor++;
      line = dividers[cursor];
    }

    list.push({ type: "page", ...item });
  }

  for (const line of dividers.slice(cursor)) list.push({ type: "divider", id: line.id });

  return list;
}

function rebuild(file: DesignFile, list: readonly Entry[], activePageId = file.activePageId) {
  const pages: Page[] = [];
  const dividers: (typeof divider.Type)[] = [];

  for (const [index, item] of list.entries()) {
    if (item.type === "divider") dividers.push({ id: item.id, index });
    else {
      const { type: _type, ...fields } = item;
      pages.push(fields);
    }
  }

  if (!Arr.isArrayNonEmpty(pages)) return file;
  const { dividers: _previous, ...rest } = file;

  const revised = { ...rest, activePageId, pages };

  return dividers.length === 0 ? revised : { ...revised, dividers };
}

/** Name new pages consistently across sidebar and remote edits. */
export function nextPageName(pages: DesignFile["pages"]) {
  const taken = new Set(pages.map((item) => item.name.trim()));
  let number = pages.length + 1;

  while (taken.has("Page " + String(number))) number += 1;

  return "Page " + String(number);
}

export const PageUpdate = Schema.Struct({
  pageId: PageId,
  name: Schema.optionalKey(PageName),
  icon: Schema.optionalKey(Schema.NullOr(PageIcon)),
  fill: Schema.optionalKey(Schema.NullOr(PageFill)),
}).check(
  Schema.makeFilter(
    (value) => value.name !== undefined || value.icon !== undefined || value.fill !== undefined,
  ),
);

function sameOptionalFill(left: PageFill | undefined, right: PageFill | undefined): boolean {
  if (left === right) return true;

  if (left === undefined || right === undefined) return false;

  return samePageFill(left, right);
}

function revise(item: Page, update: Pick<typeof PageUpdate.Type, "name" | "icon" | "fill">): Page {
  const name = update.name?.trim() ?? item.name;
  const icon = update.icon === undefined ? item.icon : (update.icon ?? undefined);
  const fill = update.fill === undefined ? item.fill : (update.fill ?? undefined);

  if (
    name === "" ||
    (name === item.name && icon === item.icon && sameOptionalFill(fill, item.fill))
  )
    return item;
  const { icon: _previousIcon, fill: _previousFill, ...rest } = item;

  let next: Page = { ...rest, name };

  if (icon !== undefined) next = { ...next, icon };

  if (fill !== undefined) next = { ...next, fill };

  return next;
}

export class InvalidPageEdit extends Schema.TaggedError<
  InvalidPageEdit,
  { readonly brand: unique symbol }
>()("InvalidPageEdit", { reason: Schema.String }) {}

/** Validate every target before publishing a single metadata change. */
export const updatePages = Effect.fn("pages.update")(function* (
  file: DesignFile,
  updates: readonly (typeof PageUpdate.Type)[],
) {
  const colorTokens = new Map((file.colorTokens ?? []).map((token) => [token.id, token]));
  const docMode = file.themeMode ?? null;
  const changes = new Map<PageId, typeof PageUpdate.Type>();

  for (const update of updates) {
    if (changes.has(update.pageId))
      return yield* new InvalidPageEdit({ reason: "Duplicate page update" });

    if (update.fill?.colorToken !== undefined) {
      const token = colorTokens.get(update.fill.colorToken);

      if (token === undefined)
        return yield* new InvalidPageEdit({
          reason: "Unknown color token: " + update.fill.colorToken,
        });

      changes.set(update.pageId, {
        ...update,
        fill: { ...update.fill, color: tokenValue(token, docMode) },
      });
    } else {
      changes.set(update.pageId, update);
    }
  }

  const pages = Arr.map(file.pages, (item) => {
    const update = changes.get(item.id);

    if (update === undefined) return item;
    changes.delete(item.id);

    return revise(item, update);
  });

  if (changes.size > 0) return yield* new InvalidPageEdit({ reason: "Unknown page" });

  return pages.every((item, index) => item === file.pages[index]) ? file : { ...file, pages };
});

/** Consume each existing entry exactly once. Only dividers can be removed. */
export const arrangePages = Effect.fn("pages.arrange")(function* (
  file: DesignFile,
  order: readonly (string | Separator)[],
  remove: readonly DividerId[],
) {
  const before = pageList(file);
  const unused = new Map<string, Entry>(before.map((item) => [item.id, item]));
  const ids = new Set(unused.keys());

  for (const id of remove) {
    if (unused.get(id)?.type !== "divider")
      return yield* new InvalidPageEdit({ reason: "Unknown or repeated divider" });
    unused.delete(id);
  }

  const next: Entry[] = [];

  for (const slot of order) {
    if (!Predicate.isString(slot)) {
      if (ids.has(slot.id)) return yield* new InvalidPageEdit({ reason: "Duplicate divider ID" });
      ids.add(slot.id);
      next.push(slot);
      continue;
    }

    const item = unused.get(slot);

    if (item === undefined)
      return yield* new InvalidPageEdit({ reason: "Unknown or repeated entry" });
    unused.delete(slot);
    next.push(item);
  }

  if (unused.size > 0) return yield* new InvalidPageEdit({ reason: "Incomplete page order" });

  return next.length === before.length && next.every((item, index) => item === before[index])
    ? file
    : rebuild(file, next);
});

/** Sidebar moves address the displayed list, including separators. */
export function changePage(file: DesignFile, command: PageCommand): DesignFile {
  const { id } = command;
  const list = pageList(file);
  const index = list.findIndex((item) => item.id === id);
  const current = list[index];

  if (command.kind === "insertDivider" || command.kind === "add") {
    if (current !== undefined) return file;
    const after = command.kind === "add" ? file.activePageId : command.after;
    const at = list.findIndex((entry) => entry.id === after);

    if (at < 0) return file;

    if (command.kind === "insertDivider") {
      list.splice(at + 1, 0, { type: "divider", id: command.id });

      return rebuild(file, list);
    }

    const name = command.name.trim();

    if (name === "") return file;
    const added: Entry = { type: "page", id: command.id, name, layers: [] };
    list.splice(at + 1, 0, command.icon === undefined ? added : { ...added, icon: command.icon });

    return rebuild(file, list, command.focus === "preserve" ? file.activePageId : command.id);
  }

  if (command.kind === "removeDivider") {
    if (current?.type !== "divider") return file;
    list.splice(index, 1);

    return rebuild(file, list);
  }

  if (command.kind === "move") {
    if (
      current === undefined ||
      !Number.isInteger(command.index) ||
      command.index === index ||
      command.index < 0 ||
      command.index >= list.length
    )
      return file;
    list.splice(index, 1);
    list.splice(command.index, 0, current);

    return rebuild(file, list);
  }

  if (current?.type !== "page") return file;

  switch (command.kind) {
    case "select":
      return file.activePageId === current.id ? file : { ...file, activePageId: current.id };
    case "rename": {
      const changed = revise(current, { name: command.name });

      if (changed === current) return file;
      list[index] = { type: "page", ...changed };
      break;
    }

    case "icon": {
      const changed = revise(current, { icon: command.icon });

      if (changed === current) return file;
      list[index] = { type: "page", ...changed };
      break;
    }

    case "fill": {
      const changed = revise(current, { fill: command.fill });

      if (changed === current) return file;
      list[index] = { type: "page", ...changed };
      break;
    }

    case "delete": {
      if (file.pages.length === 1) return file;
      list.splice(index, 1);

      if (file.activePageId === id) {
        const neighbor =
          list.slice(index).find((entry) => entry.type === "page") ??
          list.findLast((entry) => entry.type === "page");

        if (neighbor !== undefined)
          return propagateComponents(rebuild(file, list, neighbor.id), file);
      }

      break;
    }
  }

  const next = rebuild(file, list);

  return command.kind === "delete" ? propagateComponents(next, file) : next;
}
