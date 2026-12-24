import { Array as Arr, Effect, Predicate, Schema, Struct } from "effect";
import {
  editableRoots,
  ColorToken,
  TypographyToken,
  sameTypeStyle,
  typeStyleOf,
  validFillToken,
  validTypographyToken,
  type ColorTokenId,
  type TypographyTokenId,
  type Layer,
  type LayerId,
} from "./model.ts";
import { activePage, type DesignFile } from "./pages.ts";

class InvalidColorToken extends Schema.TaggedError<
  InvalidColorToken,
  { readonly brand: unique symbol }
>()("InvalidColorToken", { reason: Schema.String }) {}

class InvalidTypographyToken extends Schema.TaggedError<
  InvalidTypographyToken,
  { readonly brand: unique symbol }
>()("InvalidTypographyToken", { reason: Schema.String }) {}

type Token<Id extends string, Value> = {
  readonly id: Id;
  readonly name: string;
  readonly value: Value;
};

export type TokenCommand<Id extends string, Value> =
  | { readonly kind: "create"; readonly id: Id; readonly name: string; readonly layerId: LayerId }
  | { readonly kind: "bind"; readonly id: Id; readonly layerId: LayerId }
  | { readonly kind: "detach"; readonly layerId: LayerId }
  | ({ readonly kind: "edit" } & Token<Id, Value>)
  | { readonly kind: "delete"; readonly id: Id };

export type ColorTokenCommand = TokenCommand<ColorTokenId, string>;

export type TypographyTokenCommand = TokenCommand<TypographyTokenId, TypographyToken["value"]>;

type Page = DesignFile["pages"][number];

function mapPages(
  pages: DesignFile["pages"],
  update: (layer: Layer) => Layer,
  skip?: (page: Page, index: number) => boolean,
): DesignFile["pages"] {
  const revised = Arr.map(pages, (page, index) => {
    if (skip?.(page, index) === true) return page;
    const layers = page.layers.map(update);

    return layers.every((layer, i) => layer === page.layers[i]) ? page : { ...page, layers };
  });

  return revised.every((page, i) => page === pages[i]) ? pages : revised;
}

/** Raw overrides and foreign pastes can detach one style without disturbing the other. */
export function reconcileTokens(file: DesignFile, previous?: DesignFile): DesignFile {
  const colors = new Map((file.colorTokens ?? []).map((token) => [token.id, token]));
  const types = new Map((file.typographyTokens ?? []).map((token) => [token.id, token]));

  const pages = mapPages(
    file.pages,
    (layer) => {
      const next = validFillToken(layer, colors) ? layer : Struct.omit(layer, ["fillToken"]);

      return validTypographyToken(next, types) ? next : Struct.omit(next, ["typographyToken"]);
    },
    (page, index) =>
      previous?.colorTokens === file.colorTokens &&
      previous?.typographyTokens === file.typographyTokens &&
      previous?.pages[index]?.layers === page.layers,
  );

  return pages === file.pages ? file : { ...file, pages };
}

type TokenFamily<Id extends string, Value> = {
  readonly items: readonly Token<Id, Value>[];
  readonly accepts: (layer: Layer) => boolean;
  readonly read: (layer: Layer) => Value | undefined;
  readonly bound: (layer: Layer) => Id | undefined;
  readonly apply: (layer: Layer, token: Token<Id, Value>) => Layer;
  readonly detach: (layer: Layer) => Layer;
  readonly equal: (a: Value, b: Value) => boolean;
  readonly valid: (value: Value) => boolean;
  readonly save: (items: readonly Token<Id, Value>[]) => DesignFile;
  readonly targetError: string;
};

/** Individual changes respect editability. Shared definitions update every use in one revision. */
function updateToken<Id extends string, Value>(
  file: DesignFile,
  command: TokenCommand<Id, Value>,
  family: TokenFamily<Id, Value>,
) {
  return Effect.gen(function* () {
    const { items } = family;
    const name = "name" in command ? command.name.trim() : undefined;

    if (name === "") return yield* Effect.fail("Enter a token name.");

    if (
      name !== undefined &&
      "id" in command &&
      items.some((item) => item.id !== command.id && item.name.toLowerCase() === name.toLowerCase())
    )
      return yield* Effect.fail("A token with that name already exists.");

    if ("layerId" in command) {
      const [layer] = editableRoots(activePage(file).layers, new Set([command.layerId]));

      if (!layer) return yield* Effect.fail("Select a visible, unlocked layer on the active page.");
      const current = family.bound(layer);

      if (!family.accepts(layer)) return yield* Effect.fail(family.targetError);
      let result = file;
      let next: Layer;

      if (command.kind === "detach") {
        if (current === undefined) return file;
        next = family.detach(layer);
      } else if (command.kind === "create") {
        if (items.some((item) => item.id === command.id))
          return yield* Effect.fail("Token ID already exists.");

        const value = family.read(layer);

        if (value === undefined) return yield* Effect.fail(family.targetError);
        const token = { id: command.id, name: command.name.trim(), value };
        next = family.apply(layer, token);
        result = family.save([...items, token]);
      } else {
        const token = items.find((item) => item.id === command.id);

        if (!token) return yield* Effect.fail("Token not found.");

        if (current === command.id) return file;
        next = family.apply(layer, token);
      }

      const pages = mapPages(
        file.pages,
        (item) => (item === layer ? next : item),
        (page) => page.id !== file.activePageId,
      );

      return { ...result, pages };
    }

    const token = items.find((item) => item.id === command.id);

    if (!token) return yield* Effect.fail("Token not found.");

    if (command.kind === "delete") {
      const pages = mapPages(file.pages, (layer) =>
        family.bound(layer) === token.id ? family.detach(layer) : layer,
      );

      return { ...family.save(items.filter((item) => item !== token)), pages };
    }

    if (!family.valid(command.value)) return yield* Effect.fail("Invalid token value.");
    const updated = { id: token.id, name: command.name.trim(), value: command.value };
    const same = family.equal(token.value, updated.value);

    if (same && token.name === updated.name) return file;

    const pages = same
      ? file.pages
      : mapPages(file.pages, (layer) =>
          family.bound(layer) === token.id ? family.apply(layer, updated) : layer,
        );

    return { ...family.save(items.map((item) => (item === token ? updated : item))), pages };
  });
}

export const changeColorToken = Effect.fn("colorTokens.change")(function* (
  file: DesignFile,
  command: ColorTokenCommand,
) {
  const edit =
    command.kind === "edit" ? { ...command, value: command.value.trim().toLowerCase() } : command;

  return yield* updateToken<ColorTokenId, string>(file, edit, {
    items: file.colorTokens ?? [],
    accepts: (layer) => layer.group !== true,
    read: (layer) => (Predicate.isString(layer.fill) ? layer.fill.toLowerCase() : undefined),
    bound: (layer) => layer.fillToken,
    apply: (layer, token) => ({ ...layer, fill: token.value, fillToken: token.id }),
    detach: (layer) => Struct.omit(layer, ["fillToken"]),
    equal: (a, b) => a.toLowerCase() === b.toLowerCase(),
    valid: Schema.is(ColorToken.fields.value),
    save: (colorTokens) =>
      colorTokens.length > 0 ? { ...file, colorTokens } : Struct.omit(file, ["colorTokens"]),
    targetError: "Select a layer with a solid fill.",
  }).pipe(Effect.mapError((reason) => new InvalidColorToken({ reason })));
});

export const changeTypographyToken = Effect.fn("typographyTokens.change")(function* (
  file: DesignFile,
  command: TypographyTokenCommand,
) {
  return yield* updateToken<TypographyTokenId, TypographyToken["value"]>(file, command, {
    items: file.typographyTokens ?? [],
    accepts: (layer) => layer.kind === "Text",
    read: typeStyleOf,
    bound: (layer) => layer.typographyToken,
    apply: (layer, token) => ({
      ...layer,
      ...token.value,
      bold: token.value.typography.weight >= 700,
      typographyToken: token.id,
    }),
    detach: (layer) => Struct.omit(layer, ["typographyToken"]),
    equal: sameTypeStyle,
    valid: Schema.is(TypographyToken.fields.value),
    save: (typographyTokens) =>
      typographyTokens.length > 0
        ? { ...file, typographyTokens }
        : Struct.omit(file, ["typographyTokens"]),
    targetError: "Select a text layer.",
  }).pipe(Effect.mapError((reason) => new InvalidTypographyToken({ reason })));
});
