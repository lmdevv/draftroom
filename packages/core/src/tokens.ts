import { Array as Arr, Effect, Predicate, Schema, Struct } from "effect";
import {
  editableRoots,
  ColorToken,
  numberProperties,
  numberValue,
  validNumberBinding,
  NumberVariable,
  type NumberVariableId,
  type NumberProperty,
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
import { updateLayers } from "./resize.ts";
import { activePage, type DesignFile } from "./pages.ts";

class InvalidNumberVariable extends Schema.TaggedError<
  InvalidNumberVariable,
  { readonly brand: unique symbol }
>()("InvalidNumberVariable", { reason: Schema.String }) {}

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

type NumberAction = TokenCommand<NumberVariableId, number>;

export type NumberVariableCommand =
  | (Extract<NumberAction, { layerId: LayerId }> & { readonly property: NumberProperty })
  | Exclude<NumberAction, { layerId: LayerId }>;

type Page = DesignFile["pages"][number];

function mapPages(
  pages: DesignFile["pages"],
  update: (layer: Layer) => Layer,
  skip?: (page: Page, index: number) => boolean,
): DesignFile["pages"] {
  const revised = Arr.map(pages, (page, index) => {
    if (skip?.(page, index) === true) return page;
    const layers = updateLayers(page.layers, update);

    return layers.every((layer, i) => layer === page.layers[i]) ? page : { ...page, layers };
  });

  return revised.every((page, i) => page === pages[i]) ? pages : revised;
}

function detachNumber(layer: Layer, property: NumberProperty): Layer {
  const numberBindings = { ...layer.numberBindings };
  delete numberBindings[property];

  return Object.keys(numberBindings).length === 0
    ? Struct.omit(layer, ["numberBindings"])
    : { ...layer, numberBindings };
}

/** Raw overrides and foreign pastes detach only the affected properties. */
export function reconcileTokens(file: DesignFile, previous?: DesignFile): DesignFile {
  const colors = new Map((file.colorTokens ?? []).map((token) => [token.id, token]));
  const numbers = new Map((file.numberVariables ?? []).map((variable) => [variable.id, variable]));
  const types = new Map((file.typographyTokens ?? []).map((token) => [token.id, token]));

  const pages = mapPages(
    file.pages,
    (layer) => {
      const next = validFillToken(layer, colors) ? layer : Struct.omit(layer, ["fillToken"]);

      let result: Layer = validTypographyToken(next, types)
        ? next
        : Struct.omit(next, ["typographyToken"]);

      if (result.numberBindings) {
        for (const key of numberProperties) {
          if (!validNumberBinding(result, key, numbers)) result = detachNumber(result, key);
        }
      }

      return result;
    },
    (page, index) =>
      previous?.numberVariables === file.numberVariables &&
      previous?.colorTokens === file.colorTokens &&
      previous?.typographyTokens === file.typographyTokens &&
      previous?.pages[index]?.layers === page.layers,
  );

  return pages === file.pages ? file : { ...file, pages };
}

type TokenTarget<Id extends string, Value> = {
  readonly accepts: (layer: Layer) => boolean;
  readonly read: (layer: Layer) => Value | undefined;
  readonly bound: (layer: Layer) => Id | undefined;
  readonly apply: (layer: Layer, token: Token<Id, Value>) => Layer;
  readonly detach: (layer: Layer) => Layer;
};

type TokenFamily<Id extends string, Value> = {
  readonly items: readonly Token<Id, Value>[];
  readonly targets: readonly TokenTarget<Id, Value>[];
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
      const [target] = family.targets;

      if (!target || !target.accepts(layer)) return yield* Effect.fail(family.targetError);
      const current = target.bound(layer);

      let result = file;
      let next: Layer;

      if (command.kind === "detach") {
        if (current === undefined) return file;
        next = target.detach(layer);
      } else if (command.kind === "create") {
        if (items.some((item) => item.id === command.id))
          return yield* Effect.fail("Token ID already exists.");

        const value = target.read(layer);

        if (value === undefined) return yield* Effect.fail(family.targetError);
        const token = { id: command.id, name: command.name.trim(), value };
        next = target.apply(layer, token);
        result = family.save([...items, token]);
      } else {
        const token = items.find((item) => item.id === command.id);

        if (!token) return yield* Effect.fail("Token not found.");

        if (current === command.id) return file;
        next = target.apply(layer, token);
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

    function replaceUses(id: Id, next?: Token<Id, Value>) {
      return mapPages(file.pages, (layer) => {
        let updated = layer;

        for (const target of family.targets) {
          if (target.bound(updated) !== id) continue;
          updated = next === undefined ? target.detach(updated) : target.apply(updated, next);
        }

        return updated;
      });
    }

    if (command.kind === "delete") {
      const pages = replaceUses(token.id);

      return { ...family.save(items.filter((item) => item !== token)), pages };
    }

    if (!family.valid(command.value)) return yield* Effect.fail("Invalid token value.");
    const updated = { id: token.id, name: command.name.trim(), value: command.value };
    const same = family.equal(token.value, updated.value);

    if (same && token.name === updated.name) return file;

    const pages = same ? file.pages : replaceUses(token.id, updated);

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
    targets: [
      {
        accepts: (layer) => layer.group !== true,
        read: (layer) => (Predicate.isString(layer.fill) ? layer.fill.toLowerCase() : undefined),
        bound: (layer) => layer.fillToken,
        apply: (layer, token) => ({ ...layer, fill: token.value, fillToken: token.id }),
        detach: (layer) => Struct.omit(layer, ["fillToken"]),
      },
    ],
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
    targets: [
      {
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
      },
    ],
    equal: sameTypeStyle,
    valid: Schema.is(TypographyToken.fields.value),
    save: (typographyTokens) =>
      typographyTokens.length > 0
        ? { ...file, typographyTokens }
        : Struct.omit(file, ["typographyTokens"]),
    targetError: "Select a text layer.",
  }).pipe(Effect.mapError((reason) => new InvalidTypographyToken({ reason })));
});

function assignNumber(layer: Layer, property: NumberProperty, value: number): Layer {
  const layout = layer.layout;

  switch (property) {
    case "width":
    case "height":
    case "radius":
      return { ...layer, [property]: value };
    case "topLeft":
    case "topRight":
    case "bottomLeft":
    case "bottomRight":
      return Predicate.isNumber(layer.radius)
        ? layer
        : { ...layer, radius: { ...layer.radius, [property]: value } };
    case "padding":
    case "gap":
      return layout ? { ...layer, layout: { ...layout, [property]: value } } : layer;
    case "lineGap":
      return layout?.wrap
        ? { ...layer, layout: { ...layout, wrap: { ...layout.wrap, gap: value } } }
        : layer;
  }

  return property satisfies never;
}

function numberTarget(property: NumberProperty): TokenTarget<NumberVariableId, number> {
  return {
    accepts: (layer) => numberValue(layer, property) !== undefined,
    read: (layer) => numberValue(layer, property),
    bound: (layer) => layer.numberBindings?.[property],
    apply: (layer, variable) => ({
      ...assignNumber(layer, property, variable.value),
      numberBindings: { ...layer.numberBindings, [property]: variable.id },
    }),
    detach: (layer) => detachNumber(layer, property),
  };
}

/** One variable can drive several independent properties on the same layer. */
export const changeNumberVariable = Effect.fn("numberVariables.change")(function* (
  file: DesignFile,
  command: NumberVariableCommand,
) {
  const items = file.numberVariables ?? [];

  const zeroDimension =
    command.kind === "bind"
      ? (command.property === "width" || command.property === "height") &&
        items.some((entry) => entry.id === command.id && entry.value === 0)
      : command.kind === "edit" &&
        command.value === 0 &&
        file.pages.some((page) =>
          page.layers.some(
            ({ numberBindings }) =>
              numberBindings?.width === command.id || numberBindings?.height === command.id,
          ),
        );

  if (zeroDimension)
    return yield* new InvalidNumberVariable({
      reason: "Width and height must be greater than zero.",
    });

  return yield* updateToken<NumberVariableId, number>(file, command, {
    items,
    targets:
      "property" in command ? [numberTarget(command.property)] : numberProperties.map(numberTarget),
    equal: (a, b) => a === b,
    valid: Schema.is(NumberVariable.fields.value),
    save: (numberVariables) =>
      numberVariables.length > 0
        ? { ...file, numberVariables }
        : Struct.omit(file, ["numberVariables"]),
    targetError: "Select a property with a fixed pixel value.",
  }).pipe(Effect.mapError((reason) => new InvalidNumberVariable({ reason })));
});
