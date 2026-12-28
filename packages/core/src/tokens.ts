import { aliasRoots, type Token } from "./aliases.ts";
import { Array as Arr, Effect, Equal, Option, Predicate, Schema, Struct } from "effect";
import {
  editableRoots,
  ColorToken,
  canBindTokenProperty,
  canDrive,
  layerModes,
  tokenValue,
  type ModeValue,
  type ThemeModeId,
  numberProperties,
  numberValue,
  NumberVariable,
  type NumberVariableId,
  type NumberProperty,
  ThemeToken,
  ThemeTokenId,
  themeTokenValue,
  mapThemeTokenMeta,
  removeThemeTokenOverride,
  tokenBindingKind,
  tokenBindingProperties,
  tokenBindingValue,
  type NumericThemeTokenKind,
  type ThemeTokenKind,
  type ThemeTokenValue,
  type TokenBindingProperty,
  TypographyToken,
  sameTypeStyle,
  typeStyleOf,
  type ColorTokenId,
  type TypographyTokenId,
  type Layer,
  type LayerId,
} from "./model.ts";
import {
  applyType,
  assignNumber,
  assignTokenValues,
  detachNumber,
  detachTokenBinding,
  mapPages,
  themeTokenValueValidators,
} from "./token-links.ts";
import { fixedSizing, unmeasured, type Shown } from "./resize.ts";
import { dropLostOverrideTokens, settleDeletedTokens } from "./components.ts";
import { activePage, type DesignFile } from "./pages.ts";
import { followColorTokens, followPageColorToken } from "./color-links.ts";
import { canStyleLayer, svgGroupIds } from "./svg-group.ts";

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

export class InvalidThemeToken extends Schema.TaggedError<
  InvalidThemeToken,
  { readonly brand: unique symbol }
>()("InvalidThemeToken", { reason: Schema.String }) {}

export type TokenCommand<Id extends string, Value> =
  | { readonly kind: "define"; readonly id: Id; readonly name: string; readonly value: Value }
  | { readonly kind: "create"; readonly id: Id; readonly name: string; readonly layerId: LayerId }
  | { readonly kind: "bind"; readonly id: Id; readonly layerId: LayerId }
  | { readonly kind: "detach"; readonly layerId: LayerId }
  | {
      readonly kind: "edit";
      readonly id: Id;
      /** Left out to keep the name that the token has by now. */
      readonly name?: string;
      readonly value: Value;
      readonly modeId?: ThemeModeId;
    }
  | { readonly kind: "alias"; readonly id: Id; readonly name?: string; readonly target: Id | null }
  | { readonly kind: "rename"; readonly id: Id; readonly name: string }
  | { readonly kind: "reset"; readonly id: Id; readonly modeId: ThemeModeId }
  | { readonly kind: "reorder"; readonly id: Id; readonly index: number }
  | { readonly kind: "delete"; readonly id: Id };

export type ColorTokenCommand = TokenCommand<ColorTokenId, string>;

export type TypographyTokenCommand = TokenCommand<TypographyTokenId, TypographyToken["value"]>;

type NumberAction = TokenCommand<NumberVariableId, number>;

export type NumberVariableCommand =
  | (Extract<NumberAction, { layerId: LayerId }> & { readonly property: NumberProperty })
  | Exclude<NumberAction, { layerId: LayerId }>;

type DefineThemeTokenCommand = {
  [K in ThemeTokenKind]: {
    readonly kind: "define";
    readonly tokenKind: K;
    readonly id: ThemeTokenId;
    readonly name: string;
    readonly value: ThemeTokenValue<K>;
  };
}[ThemeTokenKind];

export type ThemeTokenCommand =
  | DefineThemeTokenCommand
  | {
      readonly kind: "create";
      readonly id: ThemeTokenId;
      readonly name: string;
      readonly layerId: LayerId;
      readonly property: TokenBindingProperty;
    }
  | {
      readonly kind: "bind";
      readonly id: ThemeTokenId;
      readonly layerId: LayerId;
      readonly property: TokenBindingProperty;
    }
  | {
      readonly kind: "detach";
      readonly layerId: LayerId;
      readonly property: TokenBindingProperty;
    }
  | {
      readonly kind: "edit";
      readonly id: ThemeTokenId;
      readonly name?: string;
      readonly value: ThemeToken["value"];
      readonly modeId?: ThemeModeId;
    }
  | {
      readonly kind: "alias";
      readonly id: ThemeTokenId;
      readonly name?: string;
      readonly target: ThemeTokenId | null;
    }
  | { readonly kind: "rename"; readonly id: ThemeTokenId; readonly name: string }
  | { readonly kind: "reset"; readonly id: ThemeTokenId; readonly modeId: ThemeModeId }
  | { readonly kind: "reorder"; readonly id: ThemeTokenId; readonly index: number }
  | { readonly kind: "delete"; readonly id: ThemeTokenId };

export function removeOverride<Value, Item extends ModeValue<Value>>(
  item: Item,
  modeId: ThemeModeId,
) {
  const overrides = item.overrides?.filter((entry) => entry.modeId !== modeId);

  if (!overrides || overrides.length === item.overrides?.length) return item;

  return overrides.length ? { ...item, overrides } : Struct.omit(item, ["overrides"]);
}

type TokenTarget<Id extends string, Value> = {
  readonly accepts: (layer: Layer, svgGroups: ReadonlySet<LayerId>) => boolean;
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
  /** Bring along links that a layer keeps outside its targets. */
  readonly follow?: (
    layer: Layer,
    tokens: ReadonlyMap<Id, Token<Id, Value>>,
    mode: ThemeModeId | null,
  ) => Layer;
  /** Bring along page-level links (such as a page background fill). */
  readonly followPage?: (
    page: DesignFile["pages"][number],
    tokens: ReadonlyMap<Id, Token<Id, Value>>,
    mode: ThemeModeId | null,
  ) => DesignFile["pages"][number];
  readonly targetError: string;
};

/** Store changed tokens and bring their aliases and every linked layer along in one pass. */
function saveFamily<Id extends string, Value>(
  file: DesignFile,
  family: TokenFamily<Id, Value>,
  next: readonly Token<Id, Value>[],
): Effect.Effect<DesignFile, string> {
  const roots = aliasRoots(next);

  if (!roots) return Effect.fail("Choose an existing token without creating an alias cycle.");

  const resolved = next.map((item) => {
    const root = roots.get(item.id);

    if (!root || root === item) return item;

    return {
      ...Struct.omit(item, ["overrides"]),
      value: root.value,
      ...(root.overrides && { overrides: root.overrides }),
    };
  });

  const before = new Map(family.items.map((item) => [item.id, item]));
  const after = new Map(resolved.map((item) => [item.id, item]));

  const updatedPages = mapPages(file, (layer, mode) => {
    let updated = layer;

    for (const target of family.targets) {
      const id = target.bound(updated);

      if (id === undefined) continue;
      const old = before.get(id);
      const token = after.get(id);

      if (!token) updated = target.detach(updated);
      else if (old && !family.equal(tokenValue(old, mode), tokenValue(token, mode)))
        updated = target.apply(updated, { ...token, value: tokenValue(token, mode) });
    }

    return family.follow?.(updated, after, mode) ?? updated;
  });

  const { followPage } = family;
  const docMode = file.themeMode ?? null;

  const pagesWithFills =
    followPage === undefined
      ? updatedPages
      : Arr.map(updatedPages, (page) => followPage(page, after, docMode));

  const pages =
    pagesWithFills === updatedPages ||
    pagesWithFills.every((page, index) => page === updatedPages[index])
      ? updatedPages
      : pagesWithFills;

  return Effect.succeed({ ...family.save(resolved), pages });
}

/** Set the value of a token in one mode, or its base value. Returns the same token when it fits. */
function withValue<Id extends string, Value>(
  token: Token<Id, Value>,
  value: Value,
  equal: (a: Value, b: Value) => boolean,
  modeId: ThemeModeId | undefined,
): Token<Id, Value> {
  const current =
    modeId === undefined
      ? token.value
      : token.overrides?.find((entry) => entry.modeId === modeId)?.value;

  if (current !== undefined && equal(current, value)) return token;

  return modeId === undefined
    ? { ...token, value }
    : {
        ...token,
        overrides: [
          ...(token.overrides ?? []).filter((entry) => entry.modeId !== modeId),
          { modeId, value },
        ],
      };
}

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
      const pageLayers = activePage(file).layers;
      const svgGroups = svgGroupIds(pageLayers);
      const [layer] = editableRoots(pageLayers, new Set([command.layerId]));

      if (!layer) return yield* Effect.fail("Select a visible, unlocked layer on the active page.");
      const [target] = family.targets;

      if (!target || !target.accepts(layer, svgGroups))
        return yield* Effect.fail(family.targetError);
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

    const save = (next: readonly Token<Id, Value>[]) => saveFamily(file, family, next);

    if (command.kind === "delete")
      return yield* save(
        items
          .filter((item) => item !== token)
          .map((item) => (item.alias === token.id ? Struct.omit(item, ["alias"]) : item)),
      ).pipe(Effect.map((next) => settleDeletedTokens(next, file)));

    if (command.kind === "reorder") {
      const from = items.indexOf(token);
      const to = Math.max(0, Math.min(items.length - 1, Math.trunc(command.index)));

      if (from === to) return file;
      const reordered = items.filter((item) => item !== token);
      reordered.splice(to, 0, token);

      return family.save(reordered);
    }

    const nextName = name ?? token.name;

    if (command.kind === "rename") {
      if (nextName === token.name) return file;

      return family.save(
        items.map((item) => (item === token ? { ...token, name: nextName } : item)),
      );
    }

    if (command.kind === "alias") {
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
      const valued = withValue(token, command.value, family.equal, modeId);

      if (valued === token && token.name === nextName) return file;
      updated = { ...valued, name: nextName };
    }

    return yield* save(items.map((item) => (item === token ? updated : item)));
  });
}

function colorFamily(file: DesignFile): TokenFamily<ColorTokenId, string> {
  return {
    items: file.colorTokens ?? [],
    targets: [
      {
        accepts: canStyleLayer,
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
    follow: followColorTokens,
    followPage: followPageColorToken,
    targetError: "Select a layer with a solid fill.",
  };
}

export const changeColorToken = Effect.fn("colorTokens.change")(function* (
  file: DesignFile,
  command: ColorTokenCommand,
) {
  const normalized =
    command.kind === "edit" || command.kind === "define"
      ? { ...command, value: command.value.trim().toLowerCase() }
      : command;

  return yield* updateToken(file, normalized, colorFamily(file)).pipe(
    Effect.mapError((reason) => new InvalidColorToken({ reason })),
  );
});

function typographyFamily(
  file: DesignFile,
): TokenFamily<TypographyTokenId, TypographyToken["value"]> {
  return {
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
  };
}

export const changeTypographyToken = Effect.fn("typographyTokens.change")(function* (
  file: DesignFile,
  command: TypographyTokenCommand,
) {
  return yield* updateToken(file, command, typographyFamily(file)).pipe(
    Effect.mapError((reason) => new InvalidTypographyToken({ reason })),
  );
});

function numberTarget(property: NumberProperty): TokenTarget<NumberVariableId, number> {
  return {
    accepts: (layer, svgGroups) =>
      canStyleLayer(layer, svgGroups) && numberValue(layer, property) !== undefined,
    read: (layer) => numberValue(layer, property),
    bound: (layer) => layer.numberBindings?.[property],
    apply: (layer, variable) => {
      const cleaned = property === "height" ? layer : detachTokenBinding(layer, property);

      return {
        ...assignNumber(cleaned, property, variable.value),
        numberBindings: { ...cleaned.numberBindings, [property]: variable.id },
      };
    },
    detach: (layer) => detachNumber(layer, property),
  };
}

function numberFamily(
  file: DesignFile,
  properties: readonly NumberProperty[] = numberProperties,
): TokenFamily<NumberVariableId, number> {
  return {
    items: file.numberVariables ?? [],
    targets: properties.map(numberTarget),
    equal: (a, b) => a === b,
    valid: Schema.is(NumberVariable.fields.value),
    save: (numberVariables) =>
      numberVariables.length > 0
        ? { ...file, numberVariables }
        : Struct.omit(file, ["numberVariables"]),
    targetError: "Select a property with a fixed pixel value.",
  };
}

/** Why a value cannot stay on a layer that follows it, or undefined when every layer can. */
function unfitValue(file: DesignFile): string | undefined {
  const low = new Map(
    (file.numberVariables ?? []).flatMap((item) =>
      canDrive(item, "width") ? [] : [[item.id, item] as const],
    ),
  );

  if (low.size === 0) return undefined;

  for (const { numberBindings } of file.pages.flatMap((page) => page.layers))
    for (const property of numberBindings === undefined ? [] : numberProperties) {
      const id = numberBindings?.[property];
      const variable = id === undefined ? undefined : low.get(id);

      if (variable !== undefined && !canDrive(variable, property))
        return property === "width" || property === "height"
          ? "Width and height must be greater than zero."
          : "Only a gap can be negative. Padding and corners must be zero or more.";
    }

  return undefined;
}

/** One variable can drive several independent properties on the same layer. */
export const changeNumberVariable = Effect.fn("numberVariables.change")(function* (
  file: DesignFile,
  command: NumberVariableCommand,
) {
  const family = numberFamily(file, "property" in command ? [command.property] : undefined);

  const next = yield* updateToken(file, command, family).pipe(
    Effect.mapError((reason) => new InvalidNumberVariable({ reason })),
  );

  const reason = unfitValue(next);

  if (reason !== undefined) return yield* new InvalidNumberVariable({ reason });

  return next;
});

function invalidValueMessage(kind: ThemeTokenKind): string {
  switch (kind) {
    case "opacity":
      return "Opacity must be between 0% and 100%.";
    case "radius":
    case "spacing":
      return "Value must be zero or greater.";
    case "container":
    case "breakpoint":
    case "fontSize":
      return "Value must be greater than zero.";
    case "fontFamily":
      return "Choose a valid font family.";
    case "fontWeight":
      return "Font weight must be an integer between 1 and 1000.";
    case "lineHeight":
      return "Enter auto or a positive line height (number, px, or %).";
    case "letterSpacing":
      return "Enter a valid letter spacing (px or %).";
  }

  return kind satisfies never;
}

/** Validate a candidate value against its typed `ThemeTokenKind` schema. */
export function isValidThemeTokenValue(kind: ThemeTokenKind, value: ThemeToken["value"]): boolean {
  return themeTokenValueValidators[kind](value);
}

const decodeThemeTokenUnknown = Schema.decodeUnknownOption(ThemeToken);

/** Change a typed token. Returns the same token when it fits, and nothing when it is invalid. */
function themeTokenWith(
  token: ThemeToken,
  name: string,
  value: ThemeToken["value"],
  modeId: ThemeModeId | undefined,
): ThemeToken | undefined {
  const current: ModeValue<ThemeToken["value"]> = token;

  const saved =
    modeId === undefined
      ? current.value
      : current.overrides?.find((entry) => entry.modeId === modeId)?.value;

  if (saved === value && token.name === name) return token;

  if (modeId === undefined) {
    return Option.getOrUndefined(decodeThemeTokenUnknown({ ...token, name, value }));
  }

  const overrides = [
    ...(current.overrides ?? []).filter((entry) => entry.modeId !== modeId),
    { modeId, value },
  ];

  return Option.getOrUndefined(decodeThemeTokenUnknown({ ...token, name, overrides }));
}

function resolveThemeTokenAlias(token: ThemeToken, root: ThemeToken): ThemeToken | undefined {
  if (root === token) return token;

  if (root.kind !== token.kind) return undefined;

  const candidate = {
    ...Struct.omit(token, ["overrides"]),
    value: root.value,
    ...(root.overrides !== undefined && { overrides: root.overrides }),
  };

  return Option.getOrUndefined(decodeThemeTokenUnknown(candidate));
}

function saveThemeTokens(file: DesignFile, items: readonly ThemeToken[]): DesignFile {
  return items.length > 0 ? { ...file, themeTokens: items } : Struct.omit(file, ["themeTokens"]);
}

/** Store changed typed tokens and bring their aliases and every linked layer along in one pass. */
const commitThemeTokens = Effect.fn("themeTokens.commit")(function* (
  file: DesignFile,
  itemsToResolve: readonly ThemeToken[],
): Effect.fn.Return<DesignFile, InvalidThemeToken> {
  const fail = (reason: string) => Effect.fail(new InvalidThemeToken({ reason }));
  const items = file.themeTokens ?? [];
  const byId = new Map(itemsToResolve.map((item) => [item.id, item]));

  for (const item of itemsToResolve) {
    if (item.alias !== undefined && byId.get(item.alias)?.kind !== item.kind)
      return yield* fail("Choose an existing token of the same kind.");
  }

  const roots = aliasRoots(itemsToResolve);

  if (!roots) return yield* fail("Choose an existing token without creating an alias cycle.");

  const resolved: ThemeToken[] = [];

  for (const item of itemsToResolve) {
    const root = roots.get(item.id);
    const synced = root === undefined ? item : resolveThemeTokenAlias(item, root);

    if (synced === undefined) return yield* fail("Could not resolve token alias.");
    resolved.push(synced);
  }

  const before = new Map(items.map((item) => [item.id, item]));
  const after = new Map(resolved.map((item) => [item.id, item]));
  const failures: LayerId[] = [];

  const pages = mapPages(file, (layer, mode) => {
    if (!layer.tokenBindings) return layer;
    let updated = layer;
    const values = new Map<TokenBindingProperty, ThemeToken["value"]>();

    for (const property of tokenBindingProperties) {
      const id = updated.tokenBindings?.[property];

      if (id === undefined) continue;
      const old = before.get(id);
      const nextToken = after.get(id);

      if (!nextToken) {
        updated = detachTokenBinding(updated, property);
        continue;
      }

      const nextVal = themeTokenValue(nextToken, mode);

      if (old && themeTokenValue(old, mode) !== nextVal) values.set(property, nextVal);
    }

    const applied = assignTokenValues(updated, values);

    if (applied !== undefined) return applied;
    failures.push(layer.id);

    return updated;
  });

  if (failures.length > 0) return yield* fail("Min width cannot exceed max width.");

  return { ...saveThemeTokens(file, resolved), pages };
});

/** Create, bind, edit, alias, reorder, or delete any of the 10 typed Tailwind v4 theme tokens. */
/** A token sets the width in pixels, so binding one ends a width that is a part of the parent. */
function endRelativeWidth(layer: Layer): Layer {
  let next = layer;

  if (layer.widthSizing?.mode === "relative")
    next = { ...next, widthSizing: fixedSizing(layer.widthSizing) };

  if (layer.pins?.horizontal === "scale")
    next = { ...next, pins: { ...layer.pins, horizontal: "start" } };

  return next;
}

export const changeThemeToken = Effect.fn("themeTokens.change")(function* (
  file: DesignFile,
  command: ThemeTokenCommand,
  shown: Shown = unmeasured,
): Effect.fn.Return<DesignFile, InvalidThemeToken> {
  const fail = (reason: string) => Effect.fail(new InvalidThemeToken({ reason }));
  const items = file.themeTokens ?? [];

  if (command.kind === "define") {
    const name = command.name.trim();

    if (name === "") return yield* fail("Enter a token name.");

    if (items.some((item) => item.id === command.id))
      return yield* fail("Token ID already exists.");

    if (
      items.some(
        (item) => item.kind === command.tokenKind && item.name.toLowerCase() === name.toLowerCase(),
      )
    )
      return yield* fail("A token with that name already exists.");

    if (!isValidThemeTokenValue(command.tokenKind, command.value))
      return yield* fail(invalidValueMessage(command.tokenKind));

    const created = Option.getOrUndefined(
      decodeThemeTokenUnknown({
        id: command.id,
        kind: command.tokenKind,
        name,
        value: command.value,
      }),
    );

    if (created === undefined) return yield* fail(invalidValueMessage(command.tokenKind));

    return saveThemeTokens(file, [...items, created]);
  }

  if ("layerId" in command) {
    const pageLayers = activePage(file).layers;
    const svgGroups = svgGroupIds(pageLayers);
    const [layer] = editableRoots(pageLayers, new Set([command.layerId]));

    if (!layer) return yield* fail("Select a visible, unlocked layer on the active page.");
    const { property } = command;

    const target =
      command.kind === "bind" && property === "width" ? endRelativeWidth(layer) : layer;

    if (
      !canBindTokenProperty(target, property) ||
      (property !== "opacity" && !canStyleLayer(target, svgGroups))
    )
      return yield* fail("This layer does not support that token binding.");

    const current = layer.tokenBindings?.[property];
    let result = file;
    let next: Layer;

    if (command.kind === "detach") {
      if (current === undefined) return file;
      next = detachTokenBinding(layer, property);
    } else if (command.kind === "create") {
      const name = command.name.trim();

      if (name === "") return yield* fail("Enter a token name.");
      const kind = tokenBindingKind[property];

      if (items.some((item) => item.id === command.id))
        return yield* fail("Token ID already exists.");

      if (
        items.some((item) => item.kind === kind && item.name.toLowerCase() === name.toLowerCase())
      )
        return yield* fail("A token with that name already exists.");

      const raw = tokenBindingValue(layer, property);

      if (raw === undefined) return yield* fail("This property has no concrete value to save.");

      const created = Option.getOrUndefined(
        decodeThemeTokenUnknown({
          id: command.id,
          kind,
          name,
          value: raw,
        }),
      );

      if (created === undefined) return yield* fail(invalidValueMessage(kind));
      const applied = assignTokenValues(layer, new Map([[property, created.value]]));

      if (applied === undefined) return yield* fail("Could not bind token to this layer.");
      next = {
        ...applied,
        tokenBindings: { ...applied.tokenBindings, [property]: created.id },
      };
      result = saveThemeTokens(file, [...items, created]);
    } else {
      const token = items.find((item) => item.id === command.id);

      if (!token) return yield* fail("Token not found.");

      if (token.kind !== tokenBindingKind[property])
        return yield* fail("Token kind does not match this property.");

      if (current === command.id) return file;
      const mode = layerModes(activePage(file).layers, file.themeMode).get(layer.id);

      const applied = assignTokenValues(
        target,
        new Map([[property, themeTokenValue(token, mode)]]),
      );

      if (applied === undefined) {
        return yield* fail(
          property === "minWidth" || property === "maxWidth"
            ? "Min width cannot exceed max width."
            : "Could not bind token to this layer.",
        );
      }

      next = {
        ...applied,
        tokenBindings: { ...applied.tokenBindings, [property]: token.id },
      };
    }

    const pages = mapPages(
      file,
      (item) => (item === layer ? next : item),
      (page) => page.id !== file.activePageId,
      { written: new Map(target === layer ? [] : [[layer.id, { width: next.width }]]), shown },
    );

    return { ...result, pages };
  }

  const token = items.find((item) => item.id === command.id);

  if (!token) return yield* fail("Token not found.");

  if (command.kind === "reorder") {
    const sameKind = items.filter((item) => item.kind === token.kind);
    const from = sameKind.indexOf(token);
    const to = Math.max(0, Math.min(sameKind.length - 1, Math.trunc(command.index)));

    if (from === to) return file;
    const reorderedGroup = sameKind.filter((item) => item !== token);
    reorderedGroup.splice(to, 0, token);
    let cursor = 0;

    const reordered = items.map((item) =>
      item.kind === token.kind ? (reorderedGroup[cursor++] ?? item) : item,
    );

    return saveThemeTokens(file, reordered);
  }

  const commitTokens = (next: readonly ThemeToken[]) => commitThemeTokens(file, next);

  if (command.kind === "delete") {
    return yield* commitTokens(
      items
        .filter((item) => item !== token)
        .map((item) =>
          item.alias === token.id
            ? mapThemeTokenMeta(item, (base) => Struct.omit(base, ["alias"]))
            : item,
        ),
    ).pipe(Effect.map((next) => settleDeletedTokens(next, file)));
  }

  const name = "name" in command ? command.name.trim() : undefined;

  if (name === "") return yield* fail("Enter a token name.");

  if (
    name !== undefined &&
    items.some(
      (item) =>
        item.id !== token.id &&
        item.kind === token.kind &&
        item.name.toLowerCase() === name.toLowerCase(),
    )
  )
    return yield* fail("A token with that name already exists.");

  const nextName = name ?? token.name;

  if (command.kind === "rename") {
    if (nextName === token.name) return file;

    return saveThemeTokens(
      file,
      items.map((item) =>
        item === token ? mapThemeTokenMeta(item, (base) => ({ ...base, name: nextName })) : item,
      ),
    );
  }

  if (command.kind === "alias") {
    if (nextName === token.name && command.target === (token.alias ?? null)) return file;

    const linked = mapThemeTokenMeta(token, (base) => ({
      ...Struct.omit(base, ["alias"]),
      name: nextName,
      ...(command.target !== null && { alias: command.target }),
    }));

    return yield* commitTokens(items.map((item) => (item === token ? linked : item)));
  }

  if (token.alias !== undefined) return yield* fail("Unlink this alias before editing its value.");

  const { modeId } = command;

  if (modeId !== undefined && file.themeModes?.some((mode) => mode.id === modeId) !== true)
    return yield* fail("Theme mode not found.");

  let updated: ThemeToken;

  if (command.kind === "reset") {
    updated = removeThemeTokenOverride(token, command.modeId);

    if (updated === token) return file;
  } else {
    if (!isValidThemeTokenValue(token.kind, command.value))
      return yield* fail(invalidValueMessage(token.kind));
    const candidate = themeTokenWith(token, nextName, command.value, modeId);

    if (candidate === undefined) return yield* fail(invalidValueMessage(token.kind));

    if (candidate === token) return file;
    updated = candidate;
  }

  return yield* commitTokens(items.map((item) => (item === token ? updated : item)));
});

function compatibleBindingForKind(
  property: NumberProperty,
  kind: NumericThemeTokenKind,
): TokenBindingProperty | undefined {
  switch (kind) {
    case "radius":
      return property === "radius" ||
        property === "topLeft" ||
        property === "topRight" ||
        property === "bottomRight" ||
        property === "bottomLeft"
        ? property
        : undefined;
    case "spacing":
      return property === "padding" || property === "gap" || property === "lineGap"
        ? property
        : undefined;
    case "container":
      return property === "width" ? "width" : undefined;
    case "opacity":
    case "breakpoint":
    case "fontWeight":
    case "fontSize":
      return undefined;
  }

  return kind satisfies never;
}

/** Changes made in the same step as a conversion. A value goes to Base unless it names a mode. */
export type NumberConversionEdit = {
  readonly name?: string | undefined;
  readonly edit?: { readonly value: number; readonly modeId?: ThemeModeId } | undefined;
};

/**
 * Convert a legacy untyped `NumberVariable` to a typed numeric `ThemeTokenKind` in one step.
 * Compatible layer bindings migrate to `tokenBindings`; incompatible ones detach while keeping
 * their current visible pixel value. A number variable cannot follow a typed token, so variables
 * that alias this one keep their values and become independent.
 */
export const convertNumberVariableKind = Effect.fn("numberVariables.convertKind")(function* (
  original: DesignFile,
  id: NumberVariableId,
  targetKind: NumericThemeTokenKind,
  changes: NumberConversionEdit = {},
): Effect.fn.Return<DesignFile, InvalidThemeToken> {
  const fail = (reason: string) => Effect.fail(new InvalidThemeToken({ reason }));
  const before = original.numberVariables?.find((item) => item.id === id);

  if (!before) return yield* fail("Variable not found.");
  const name = (changes.name ?? before.name).trim();

  if (name === "") return yield* fail("Enter a token name.");

  const file =
    changes.edit === undefined
      ? original
      : yield* changeNumberVariable(original, {
          kind: "edit",
          id,
          name: before.name,
          ...changes.edit,
        }).pipe(Effect.catch((error) => fail(error.reason)));

  const variables = file.numberVariables ?? [];
  const variable = variables.find((item) => item.id === id);

  if (!variable) return yield* fail("Variable not found.");

  if (
    !isValidThemeTokenValue(targetKind, variable.value) ||
    variable.overrides?.some((entry) => !isValidThemeTokenValue(targetKind, entry.value)) === true
  )
    return yield* fail(invalidValueMessage(targetKind));

  const existing = file.themeTokens ?? [];

  if (
    existing.some(
      (item) => item.kind === targetKind && item.name.toLowerCase() === name.toLowerCase(),
    )
  )
    return yield* fail("A token with that name already exists in this kind.");

  const usedIds = new Set<string>(existing.map((item) => item.id));
  let rawId: string = variable.id;
  let suffix = 2;

  while (usedIds.has(rawId)) {
    rawId = variable.id + "-" + String(suffix);
    suffix += 1;
  }

  const nextId = ThemeTokenId.make(rawId);

  const decoded = Option.getOrUndefined(
    Schema.decodeOption(ThemeToken)({
      id: nextId,
      kind: targetKind,
      name,
      value: variable.value,
      ...(variable.overrides !== undefined && { overrides: variable.overrides }),
    }),
  );

  if (decoded === undefined) return yield* fail(invalidValueMessage(targetKind));

  const remainingVariables = variables
    .filter((item) => item.id !== id)
    .map((item) => (item.alias === id ? Struct.omit(item, ["alias"]) : item));

  const pages = mapPages(file, (layer) => {
    if (!layer.numberBindings) return layer;
    let updated = layer;

    for (const property of numberProperties) {
      if (updated.numberBindings?.[property] !== id) continue;
      updated = detachNumber(updated, property);
      const migrated = compatibleBindingForKind(property, targetKind);

      if (migrated !== undefined) {
        updated = {
          ...updated,
          tokenBindings: { ...updated.tokenBindings, [migrated]: nextId },
        };
      }
    }

    return updated;
  });

  const base =
    remainingVariables.length > 0
      ? { ...file, numberVariables: remainingVariables }
      : Struct.omit(file, ["numberVariables"]);

  return dropLostOverrideTokens({ ...saveThemeTokens(base, [...existing, decoded]), pages });
});

/** A new value for each listed token. All values go to one theme mode, or to Base. */
export type NewTokenValues = {
  readonly colors: ReadonlyMap<ColorTokenId, string>;
  readonly types: ReadonlyMap<TypographyTokenId, TypographyToken["value"]>;
  readonly numbers: ReadonlyMap<NumberVariableId, number>;
  readonly typed: ReadonlyMap<ThemeTokenId, ThemeToken["value"]>;
};

export class InvalidTokenValues extends Schema.TaggedError<
  InvalidTokenValues,
  { readonly brand: unique symbol }
>()("InvalidTokenValues", { reason: Schema.String }) {}

/** Change several values of one family together, so its layers are visited only once. */
const setFamilyValues = Effect.fn("tokens.setFamilyValues")(function* <Id extends string, Value>(
  file: DesignFile,
  family: TokenFamily<Id, Value>,
  values: ReadonlyMap<Id, Value>,
  modeId: ThemeModeId | undefined,
) {
  let updated = 0;
  const next: Token<Id, Value>[] = [];

  for (const token of family.items) {
    const value = values.get(token.id);

    if (value === undefined) {
      next.push(token);
      continue;
    }

    if (!family.valid(value)) return yield* Effect.fail("Invalid token value.");
    const changed = withValue(token, value, family.equal, modeId);

    if (changed !== token) updated += 1;
    next.push(changed);
  }

  return { design: updated === 0 ? file : yield* saveFamily(file, family, next), updated };
});

/**
 * Give many tokens a new value in one step. Aliases keep following their token, so the caller leaves
 * them out. Returns the same file when every token has its value already.
 */
export const setTokenValues = Effect.fn("tokens.setValues")(function* (
  file: DesignFile,
  values: NewTokenValues,
  modeId?: ThemeModeId,
): Effect.fn.Return<{ readonly design: DesignFile; readonly updated: number }, InvalidTokenValues> {
  const invalid = (reason: string) => new InvalidTokenValues({ reason });

  if (modeId !== undefined && file.themeModes?.some((mode) => mode.id === modeId) !== true)
    return yield* invalid("Theme mode not found.");

  const colors = yield* setFamilyValues(file, colorFamily(file), values.colors, modeId).pipe(
    Effect.mapError(invalid),
  );

  const types = yield* setFamilyValues(
    colors.design,
    typographyFamily(colors.design),
    values.types,
    modeId,
  ).pipe(Effect.mapError(invalid));

  const numbers = yield* setFamilyValues(
    types.design,
    numberFamily(types.design),
    values.numbers,
    modeId,
  ).pipe(Effect.mapError(invalid));

  const unfit = numbers.updated > 0 ? unfitValue(numbers.design) : undefined;

  if (unfit !== undefined) return yield* invalid(unfit);

  const typed: ThemeToken[] = [];
  let updated = 0;

  for (const token of file.themeTokens ?? []) {
    const value = values.typed.get(token.id);
    const next = value === undefined ? token : themeTokenWith(token, token.name, value, modeId);

    if (next === undefined) return yield* invalid(invalidValueMessage(token.kind));

    if (next !== token) updated += 1;
    typed.push(next);
  }

  return {
    design:
      updated === 0
        ? numbers.design
        : yield* commitThemeTokens(numbers.design, typed).pipe(
            Effect.mapError(({ reason }) => invalid(reason)),
          ),
    updated: colors.updated + types.updated + numbers.updated + updated,
  };
});

/** The parts of a token that a form can change. */
export type TokenFields<Id extends string, Value> = {
  readonly name: string;
  readonly value: Value;
  readonly alias: Id | null;
};

/**
 * Turn a saved form into the command for what the person changed, compared with what the form showed
 * when it opened. Everything else keeps what other people made of it meanwhile. Returns undefined
 * when nothing changed.
 */
export function tokenChange<Id extends string, Value>(
  id: Id,
  opened: TokenFields<Id, Value>,
  left: TokenFields<Id, Value>,
  modeId?: ThemeModeId,
): Extract<TokenCommand<Id, Value>, { readonly kind: "alias" | "edit" | "rename" }> | undefined {
  const name = left.name.trim();
  const renamed = name === opened.name ? {} : { name };

  if (left.alias !== opened.alias) return { kind: "alias", id, target: left.alias, ...renamed };

  if (left.alias === null && !Equal.equals(left.value, opened.value))
    return {
      kind: "edit",
      id,
      value: left.value,
      ...renamed,
      ...(modeId !== undefined && { modeId }),
    };

  return name === opened.name ? undefined : { kind: "rename", id, name };
}

const decodeTypeStyle = Schema.decodeUnknownOption(TypographyToken.fields.value);

/** Put the fields of a type style that the person changed on top of what the style is by now. */
export function mergeTypeStyle(
  opened: TypographyToken["value"],
  left: TypographyToken["value"],
  current: TypographyToken["value"],
): TypographyToken["value"] {
  const shown = new Map(Object.entries(opened.typography));
  const kept = new Map(Object.entries(left.typography));
  const typography = new Map(Object.entries(current.typography));

  for (const key of new Set([...shown.keys(), ...kept.keys()])) {
    const value = kept.get(key);

    if (Equal.equals(value, shown.get(key))) continue;

    if (value === undefined) typography.delete(key);
    else typography.set(key, value);
  }

  return Option.getOrElse(
    decodeTypeStyle({
      fontSize: left.fontSize === opened.fontSize ? current.fontSize : left.fontSize,
      typography: Object.fromEntries(typography),
    }),
    () => left,
  );
}
