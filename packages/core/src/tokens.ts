import { aliasRoots, type Token } from "./aliases.ts";
import { Effect, Predicate, Schema, Struct } from "effect";
import { toSrgbHex } from "./color.ts";
import {
  editableRoots,
  ColorToken,
  canSize,
  isShaderFill,
  layerModes,
  tokenValue,
  type Fill,
  type ModeValue,
  type ThemeModeId,
  numberProperties,
  numberValue,
  NumberVariable,
  type NumberVariableId,
  type NumberProperty,
  TypographyToken,
  sameTypeStyle,
  typeStyleOf,
  type ColorTokenId,
  type TypographyTokenId,
  type Layer,
  type LayerId,
} from "./model.ts";
import { dropLostOverrideTokens } from "./components.ts";
import { activePage, type DesignFile } from "./pages.ts";
import { applyType, assignNumber, detachNumber, mapPages } from "./token-links.ts";
import { setShaderColorSlot, withShaderColorToken } from "./shaders.ts";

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

export type TokenCommand<Id extends string, Value> =
  | { readonly kind: "define"; readonly id: Id; readonly name: string; readonly value: Value }
  | { readonly kind: "create"; readonly id: Id; readonly name: string; readonly layerId: LayerId }
  | { readonly kind: "bind"; readonly id: Id; readonly layerId: LayerId }
  | { readonly kind: "detach"; readonly layerId: LayerId }
  | {
      readonly kind: "edit";
      readonly id: Id;
      readonly name: string;
      readonly value: Value;
      readonly modeId?: ThemeModeId;
    }
  | { readonly kind: "alias"; readonly id: Id; readonly name: string; readonly target: Id | null }
  | { readonly kind: "reset"; readonly id: Id; readonly modeId: ThemeModeId }
  | { readonly kind: "delete"; readonly id: Id };

export type ColorTokenCommand = TokenCommand<ColorTokenId, string>;

export type TypographyTokenCommand = TokenCommand<TypographyTokenId, TypographyToken["value"]>;

type NumberAction = TokenCommand<NumberVariableId, number>;

export type NumberVariableCommand =
  | (Extract<NumberAction, { layerId: LayerId }> & { readonly property: NumberProperty })
  | Exclude<NumberAction, { layerId: LayerId }>;

export function removeOverride<Value, Item extends ModeValue<Value>>(
  item: Item,
  modeId: ThemeModeId,
) {
  const overrides = item.overrides?.filter((entry) => entry.modeId !== modeId);

  if (!overrides || overrides.length === item.overrides?.length) return item;

  return overrides.length ? { ...item, overrides } : Struct.omit(item, ["overrides"]);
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

    if (command.kind === "define") {
      if (items.some((item) => item.id === command.id))
        return yield* Effect.fail("Token ID already exists.");

      if (!family.valid(command.value)) return yield* Effect.fail("Invalid token value.");

      return family.save([
        ...items,
        { id: command.id, name: command.name.trim(), value: command.value },
      ]);
    }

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
        const mode = layerModes(activePage(file).layers, file.themeMode).get(layer.id);
        next = target.apply(layer, { ...token, value: tokenValue(token, mode) });
      }

      const pages = mapPages(
        file,
        (item) => (item === layer ? next : item),
        (page) => page.id !== file.activePageId,
      );

      return { ...result, pages };
    }

    const token = items.find((item) => item.id === command.id);

    if (!token) return yield* Effect.fail("Token not found.");

    function save(itemsToResolve: readonly Token<Id, Value>[]) {
      const roots = aliasRoots(itemsToResolve);

      if (!roots) return Effect.fail("Choose an existing token without creating an alias cycle.");

      const resolved = itemsToResolve.map((item) => {
        const root = roots.get(item.id);

        if (!root || root === item) return item;

        return {
          ...Struct.omit(item, ["overrides"]),
          value: root.value,
          ...(root.overrides && { overrides: root.overrides }),
        };
      });

      const before = new Map(items.map((item) => [item.id, item]));
      const after = new Map(resolved.map((item) => [item.id, item]));

      const pages = mapPages(file, (layer, mode) => {
        let updated = layer;

        for (const target of family.targets) {
          const id = target.bound(updated);

          if (id === undefined) continue;
          const old = before.get(id);
          const next = after.get(id);

          if (!next) updated = target.detach(updated);
          else if (old && !family.equal(tokenValue(old, mode), tokenValue(next, mode)))
            updated = target.apply(updated, { ...next, value: tokenValue(next, mode) });
        }

        return updated;
      });

      return Effect.succeed({ ...family.save(resolved), pages });
    }

    if (command.kind === "delete")
      return yield* save(
        items
          .filter((item) => item !== token)
          .map((item) => (item.alias === token.id ? Struct.omit(item, ["alias"]) : item)),
      ).pipe(Effect.map(dropLostOverrideTokens));

    if (command.kind === "alias") {
      const nextName = command.name.trim();

      if (nextName === token.name && command.target === (token.alias ?? null)) return file;

      const linked = {
        ...Struct.omit(token, ["alias"]),
        name: nextName,
        ...(command.target !== null && { alias: command.target }),
      };

      return yield* save(items.map((item) => (item === token ? linked : item)));
    }

    if (token.alias !== undefined)
      return yield* Effect.fail("Unlink this alias before editing its value.");

    const { modeId } = command;

    if (modeId !== undefined && file.themeModes?.some((mode) => mode.id === modeId) !== true)
      return yield* Effect.fail("Theme mode not found.");

    let updated: Token<Id, Value>;

    if (command.kind === "reset") {
      updated = removeOverride(token, command.modeId);

      if (updated === token) return file;
    } else {
      if (!family.valid(command.value)) return yield* Effect.fail("Invalid token value.");
      const nextName = command.name.trim();

      const current =
        modeId === undefined
          ? token.value
          : token.overrides?.find((entry) => entry.modeId === modeId)?.value;

      if (current !== undefined && family.equal(current, command.value) && token.name === nextName)
        return file;
      updated =
        modeId === undefined
          ? { ...token, name: nextName, value: command.value }
          : {
              ...token,
              name: nextName,
              overrides: [
                ...(token.overrides ?? []).filter((entry) => entry.modeId !== modeId),
                { modeId, value: command.value },
              ],
            };
    }

    return yield* save(items.map((item) => (item === token ? updated : item)));
  });
}

function updateShaderFillColors(
  fill: Fill,
  tokens: ReadonlyMap<ColorTokenId, ColorToken>,
  mode: ThemeModeId | null,
): Fill {
  if (!isShaderFill(fill) || fill.colorTokens === undefined) return fill;
  let next = fill;

  for (const [slot, id] of Object.entries(fill.colorTokens)) {
    const token = tokens.get(id);

    if (token === undefined) next = withShaderColorToken(next, slot, null);
    else next = setShaderColorSlot(next, slot, toSrgbHex(tokenValue(token, mode)));
  }

  return next;
}

export const changeColorToken = Effect.fn("colorTokens.change")(function* (
  file: DesignFile,
  command: ColorTokenCommand,
) {
  const normalized =
    command.kind === "edit" || command.kind === "define"
      ? { ...command, value: command.value.trim().toLowerCase() }
      : command;

  const updated = yield* updateToken<ColorTokenId, string>(file, normalized, {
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

  if (updated === file || "layerId" in command || command.kind === "define") return updated;

  const tokens = new Map((updated.colorTokens ?? []).map((token) => [token.id, token]));

  const pages = mapPages(updated, (layer, mode) => {
    if (layer.group === true) return layer;
    let next = layer;
    const nextFill = updateShaderFillColors(next.fill, tokens, mode);

    if (nextFill !== next.fill) next = { ...next, fill: nextFill };

    if (next.fillStack !== undefined) {
      let stackChanged = false;
      const above: (typeof next.fillStack.above)[number][] = [];
      const below: (typeof next.fillStack.below)[number][] = [];

      for (const row of next.fillStack.above) {
        const revised = updateShaderFillColors(row.fill, tokens, mode);

        if (revised === row.fill) {
          above.push(row);
        } else {
          stackChanged = true;
          above.push({ ...row, fill: revised });
        }
      }

      for (const row of next.fillStack.below) {
        const revised = updateShaderFillColors(row.fill, tokens, mode);

        if (revised === row.fill) {
          below.push(row);
        } else {
          stackChanged = true;
          below.push({ ...row, fill: revised });
        }
      }

      if (stackChanged) next = { ...next, fillStack: { above, below } };
    }

    return next;
  });

  return pages === updated.pages ? updated : { ...updated, pages };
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
        apply: (layer, token) => applyType(layer, token.id, token.value),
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

  const next = yield* updateToken<NumberVariableId, number>(file, command, {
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

  const zero = new Set(
    next.numberVariables?.filter((item) => !canSize(item)).map((item) => item.id),
  );

  if (
    zero.size &&
    next.pages.some((page) =>
      page.layers.some(
        ({ numberBindings }) =>
          (numberBindings?.width !== undefined && zero.has(numberBindings.width)) ||
          (numberBindings?.height !== undefined && zero.has(numberBindings.height)),
      ),
    )
  )
    return yield* new InvalidNumberVariable({
      reason: "Width and height must be greater than zero.",
    });

  return next;
});
