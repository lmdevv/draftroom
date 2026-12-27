import { Array as Arr, Predicate, Schema, Struct } from "effect";
import { toSrgbHex } from "./color.ts";
import {
  canBindTokenProperty,
  canSize,
  hasOlderLink,
  isShaderFill,
  layerModes,
  numberProperties,
  numberValue,
  opacityFromPercent,
  textTokenBindingProperties,
  themeTokenValue,
  themeTokenValueSchemas,
  tokenBindingKind,
  tokenBindingProperties,
  tokenValue,
  validFillToken,
  validNumberBinding,
  validTokenBinding,
  validTypographyToken,
  type ColorToken,
  type ColorTokenId,
  type Fill,
  type Layer,
  type LayerId,
  type NumberProperty,
  type ThemeModeId,
  type ThemeToken,
  type ThemeTokenId,
  type TokenBindingProperty,
  type TypographyToken,
  type TypographyTokenId,
} from "./model.ts";
import { setShaderColorSlot, shaderColorSlotValue, withShaderColorToken } from "./shaders.ts";
import type { DesignFile } from "./pages.ts";
import { sizingLimits, updateLayers, type WrittenLayers } from "./resize.ts";
import { typographyOf } from "./typography.ts";

type Page = DesignFile["pages"][number];

/** Revise layers in tree order, giving each one the theme mode it resolves tokens in. */
export function mapPages(
  file: DesignFile,
  update: (layer: Layer, mode: ThemeModeId | null) => Layer,
  skip?: (page: Page, index: number) => boolean,
  edit?: WrittenLayers,
): DesignFile["pages"] {
  const { pages } = file;
  const available = file.themeModes ? new Set(file.themeModes.map(({ id }) => id)) : undefined;

  const revised = Arr.map(pages, (page, index) => {
    if (skip?.(page, index) === true) return page;
    const modes = available ? layerModes(page.layers, file.themeMode, available) : undefined;

    const layers = updateLayers(
      page.layers,
      (layer) => update(layer, modes?.get(layer.id) ?? null),
      edit,
    );

    return layers.every((layer, i) => layer === page.layers[i]) ? page : { ...page, layers };
  });

  return revised.every((page, i) => page === pages[i]) ? pages : revised;
}

/** Unlink one property from its variable and keep its current value. */
export function detachNumber(layer: Layer, property: NumberProperty): Layer {
  if (layer.numberBindings?.[property] === undefined) return layer;
  const numberBindings = { ...layer.numberBindings };
  delete numberBindings[property];

  return Object.keys(numberBindings).length === 0
    ? Struct.omit(layer, ["numberBindings"])
    : { ...layer, numberBindings };
}

/** Unlink one property from its typed token and keep its current value. */
export function detachTokenBinding(layer: Layer, property: TokenBindingProperty): Layer {
  if (layer.tokenBindings?.[property] === undefined) return layer;
  const tokenBindings = { ...layer.tokenBindings };
  delete tokenBindings[property];

  return Object.keys(tokenBindings).length === 0
    ? Struct.omit(layer, ["tokenBindings"])
    : { ...layer, tokenBindings };
}

function detachTextTokenBindings(layer: Layer): Layer {
  if (layer.tokenBindings === undefined) return layer;
  let next = layer;

  for (const property of textTokenBindingProperties) next = detachTokenBinding(next, property);

  return next;
}

/** Link a text layer to a typography token at the given resolved value. */
export function applyType(
  layer: Layer,
  id: TypographyTokenId,
  value: TypographyToken["value"],
): Layer {
  return {
    ...detachTextTokenBindings(layer),
    ...value,
    bold: value.typography.weight >= 700,
    typographyToken: id,
  };
}

/** Write a pixel value to the field that a variable can drive. */
export function assignNumber(layer: Layer, property: NumberProperty, value: number): Layer {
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
    case "padding": {
      if (!layout) return layer;
      const { paddingSides: _sides, ...rest } = layout;

      return { ...layer, layout: { ...rest, padding: value } };
    }

    case "gap":
      return layout ? { ...layer, layout: { ...layout, [property]: value } } : layer;
    case "lineGap":
      if (layout?.direction === "grid")
        return { ...layer, layout: { ...layout, grid: { ...layout.grid, rowGap: value } } };

      return layout?.wrap
        ? { ...layer, layout: { ...layout, wrap: { ...layout.wrap, gap: value } } }
        : layer;
  }

  return property satisfies never;
}

function syncShaderFillTokens(
  fill: Fill,
  colors: ReadonlyMap<ColorTokenId, ColorToken>,
  mode: ThemeModeId | null,
  matches?: (valid: (candidate: ThemeModeId | null) => boolean) => boolean,
): Fill {
  if (!isShaderFill(fill) || fill.colorTokens === undefined) return fill;
  let next = fill;

  for (const [slot, id] of Object.entries(fill.colorTokens)) {
    const token = colors.get(id);
    const current = shaderColorSlotValue(next, slot);

    if (token === undefined || current === undefined) {
      next = withShaderColorToken(next, slot, null);
      continue;
    }

    const slotMatches = (candidate: ThemeModeId | null) =>
      toSrgbHex(tokenValue(token, candidate)).toLowerCase() === current.slice(0, 7).toLowerCase();

    if (matches !== undefined && !matches(slotMatches)) {
      next = withShaderColorToken(next, slot, null);
    } else if (!slotMatches(mode)) {
      next = setShaderColorSlot(next, slot, toSrgbHex(tokenValue(token, mode)));
    }
  }

  return next;
}

function syncLayerShaderTokens(
  layer: Layer,
  colors: ReadonlyMap<ColorTokenId, ColorToken>,
  mode: ThemeModeId | null,
  matches?: (valid: (candidate: ThemeModeId | null) => boolean) => boolean,
): Layer {
  if (layer.group === true) return layer;
  let result = layer;
  const nextFill = syncShaderFillTokens(result.fill, colors, mode, matches);

  if (nextFill !== result.fill) result = { ...result, fill: nextFill };

  if (result.fillStack !== undefined) {
    let stackChanged = false;
    const above: (typeof result.fillStack.above)[number][] = [];
    const below: (typeof result.fillStack.below)[number][] = [];

    for (const row of result.fillStack.above) {
      const updated = syncShaderFillTokens(row.fill, colors, mode, matches);

      if (updated === row.fill) {
        above.push(row);
      } else {
        stackChanged = true;
        above.push({ ...row, fill: updated });
      }
    }

    for (const row of result.fillStack.below) {
      const updated = syncShaderFillTokens(row.fill, colors, mode, matches);

      if (updated === row.fill) {
        below.push(row);
      } else {
        stackChanged = true;
        below.push({ ...row, fill: updated });
      }
    }

    if (stackChanged) result = { ...result, fillStack: { above, below } };
  }

  return result;
}

/** Check a value against the schema of each typed token kind. */
export const themeTokenValueValidators = {
  opacity: Schema.is(themeTokenValueSchemas.opacity),
  radius: Schema.is(themeTokenValueSchemas.radius),
  spacing: Schema.is(themeTokenValueSchemas.spacing),
  container: Schema.is(themeTokenValueSchemas.container),
  breakpoint: Schema.is(themeTokenValueSchemas.breakpoint),
  fontFamily: Schema.is(themeTokenValueSchemas.fontFamily),
  fontWeight: Schema.is(themeTokenValueSchemas.fontWeight),
  fontSize: Schema.is(themeTokenValueSchemas.fontSize),
  lineHeight: Schema.is(themeTokenValueSchemas.lineHeight),
  letterSpacing: Schema.is(themeTokenValueSchemas.letterSpacing),
} as const;

/** Typed token values to write, by the property that each one drives. */
export type TokenValues = ReadonlyMap<TokenBindingProperty, ThemeToken["value"]>;

type WidthLimits = Partial<Record<"minWidth" | "maxWidth", ThemeToken["value"]>>;

/** Compare the limits as they will be, so a pair can move past its own old values. */
function assignWidthLimits(layer: Layer, values: WidthLimits): Layer | undefined {
  const { min = null, max = null } = layer.widthSizing ?? {};
  const { minWidth = min, maxWidth = max } = values;

  if (layer.group === true || Predicate.isString(minWidth) || Predicate.isString(maxWidth))
    return undefined;

  if ([minWidth, maxWidth].some((limit) => limit !== null && limit <= 0)) return undefined;

  if (minWidth !== null && maxWidth !== null && minWidth > maxWidth) return undefined;

  return {
    ...layer,
    widthSizing: sizingLimits(layer.widthSizing, { min: minWidth, max: maxWidth }),
  };
}

function assignThemeTokenProperty(
  layer: Layer,
  property: TokenBindingProperty,
  value: ThemeToken["value"],
): Layer | undefined {
  switch (property) {
    case "opacity":
      return Predicate.isNumber(value)
        ? { ...layer, opacity: opacityFromPercent(value) }
        : undefined;
    case "fillOpacity":
      return layer.group !== true && Predicate.isNumber(value)
        ? { ...layer, fillOpacity: opacityFromPercent(value) }
        : undefined;
    case "radius":
    case "topLeft":
    case "topRight":
    case "bottomRight":
    case "bottomLeft":
    case "padding":
    case "gap":
    case "lineGap":
    case "width":
      return Predicate.isNumber(value)
        ? assignNumber(detachNumber(layer, property), property, value)
        : undefined;
    case "minWidth":
    case "maxWidth":
      return assignWidthLimits(layer, { [property]: value });
    case "fontFamily": {
      if (layer.kind !== "Text" || !themeTokenValueValidators.fontFamily(value)) return undefined;
      const base = Struct.omit(layer, ["typographyToken"]);

      return { ...base, typography: { ...typographyOf(base), family: value } };
    }

    case "fontWeight": {
      if (layer.kind !== "Text" || !themeTokenValueValidators.fontWeight(value)) return undefined;
      const base = Struct.omit(layer, ["typographyToken"]);

      return {
        ...base,
        bold: value >= 700,
        typography: { ...typographyOf(base), weight: value },
      };
    }

    case "fontSize": {
      if (layer.kind !== "Text" || !themeTokenValueValidators.fontSize(value)) return undefined;
      const base = Struct.omit(layer, ["typographyToken"]);

      return { ...base, fontSize: value };
    }

    case "lineHeight": {
      if (layer.kind !== "Text" || !themeTokenValueValidators.lineHeight(value)) return undefined;
      const base = Struct.omit(layer, ["typographyToken"]);

      return { ...base, typography: { ...typographyOf(base), lineHeight: value } };
    }

    case "letterSpacing": {
      if (layer.kind !== "Text" || !themeTokenValueValidators.letterSpacing(value))
        return undefined;
      const base = Struct.omit(layer, ["typographyToken"]);

      return { ...base, typography: { ...typographyOf(base), letterSpacing: value } };
    }
  }

  return property satisfies never;
}

/** Write every value in one step, or return undefined when one of them does not fit the layer. */
export function assignTokenValues(layer: Layer, values: TokenValues): Layer | undefined {
  const minWidth = values.get("minWidth");
  const maxWidth = values.get("maxWidth");

  let next: Layer | undefined =
    minWidth === undefined && maxWidth === undefined
      ? layer
      : assignWidthLimits(layer, {
          ...(minWidth !== undefined && { minWidth }),
          ...(maxWidth !== undefined && { maxWidth }),
        });

  for (const [property, value] of values) {
    if (next === undefined) return undefined;

    if (property !== "minWidth" && property !== "maxWidth")
      next = assignThemeTokenProperty(next, property, value);
  }

  return next;
}

/**
 * Give every property with a typed token the value its token has in this mode.
 *
 * A link that cannot hold is dropped before its value is written, so the property keeps what it
 * shows. A minimum width above the maximum drops the minimum's link first.
 */
export function followThemeTokens(
  layer: Layer,
  tokens: ReadonlyMap<ThemeTokenId, ThemeToken>,
  mode: ThemeModeId | null,
): Layer {
  let next = layer;
  const limits = new Map<TokenBindingProperty, ThemeToken["value"]>();

  for (const property of tokenBindingProperties) {
    const id = layer.tokenBindings?.[property];

    if (id === undefined) continue;
    const token = tokens.get(id);

    if (
      token?.kind !== tokenBindingKind[property] ||
      hasOlderLink(layer, property) ||
      !canBindTokenProperty(layer, property)
    ) {
      next = detachTokenBinding(next, property);
      continue;
    }

    if (validTokenBinding(layer, property, tokens, mode)) continue;
    const value = themeTokenValue(token, mode);

    if (property === "minWidth" || property === "maxWidth") limits.set(property, value);
    else
      next =
        assignTokenValues(next, new Map([[property, value]])) ?? detachTokenBinding(next, property);
  }

  while (limits.size > 0) {
    const applied = assignTokenValues(next, limits);

    if (applied !== undefined) return applied;
    const property = limits.has("minWidth") ? "minWidth" : "maxWidth";
    limits.delete(property);
    next = detachTokenBinding(next, property);
  }

  return next;
}

/**
 * Match an edit against the old scope before resolving the new parent or document mode.
 *
 * A value that already fits the new scope keeps its token, so reconciling twice changes nothing.
 */
export function reconcileTokens(file: DesignFile, previous?: DesignFile): DesignFile {
  const colors = new Map((file.colorTokens ?? []).map((token) => [token.id, token]));
  const numbers = new Map((file.numberVariables ?? []).map((token) => [token.id, token]));
  const types = new Map((file.typographyTokens ?? []).map((token) => [token.id, token]));
  const typed = new Map((file.themeTokens ?? []).map((token) => [token.id, token]));
  const themes = new Set(file.themeModes?.map((mode) => mode.id));
  const prior = new Map<LayerId, ThemeModeId | null>();

  const unchanged = (page: Page, index: number) =>
    previous?.themeMode === file.themeMode &&
    previous?.themeModes === file.themeModes &&
    previous?.numberVariables === file.numberVariables &&
    previous?.colorTokens === file.colorTokens &&
    previous?.typographyTokens === file.typographyTokens &&
    previous?.themeTokens === file.themeTokens &&
    previous?.pages[index]?.layers === page.layers;

  if (previous && ((previous.themeModes?.length ?? 0) > 0 || themes.size > 0)) {
    for (const [index, page] of previous.pages.entries()) {
      const current = file.pages[index];

      if (current && unchanged(current, index)) continue;

      for (const [id, mode] of layerModes(page.layers, previous.themeMode)) prior.set(id, mode);
    }
  }

  const pages = mapPages(
    file,
    (layer, mode) => {
      const old = prior.get(layer.id);
      const source = old === undefined ? mode : old;

      const matches = (valid: (candidate: ThemeModeId | null) => boolean) =>
        valid(source) ||
        valid(mode) ||
        (old === undefined &&
          previous !== undefined &&
          themes.size > 0 &&
          (valid(null) || previous.themeModes?.some((entry) => valid(entry.id)) === true));

      let result = layer;

      if (layer.themeMode != null && !themes.has(layer.themeMode))
        result = Struct.omit(result, ["themeMode"]);

      if (layer.fillToken !== undefined) {
        const token = colors.get(layer.fillToken);

        if (!token || !matches((candidate) => validFillToken(layer, colors, candidate)))
          result = Struct.omit(result, ["fillToken"]);
        else if (!validFillToken(layer, colors, mode))
          result = { ...result, fill: tokenValue(token, mode) };
      }

      result = syncLayerShaderTokens(result, colors, mode, matches);

      if (layer.typographyToken !== undefined) {
        const token = types.get(layer.typographyToken);

        if (!token || !matches((candidate) => validTypographyToken(layer, types, candidate)))
          result = Struct.omit(result, ["typographyToken"]);
        else if (!validTypographyToken(layer, types, mode))
          result = applyType(result, token.id, tokenValue(token, mode));
      }

      if (layer.numberBindings) {
        for (const key of numberProperties) {
          const id = layer.numberBindings[key];

          if (id === undefined) continue;
          const token = numbers.get(id);

          if (!token || !matches((candidate) => validNumberBinding(layer, key, numbers, candidate)))
            result = detachNumber(result, key);
          else if (!validNumberBinding(layer, key, numbers, mode))
            result = assignNumber(result, key, tokenValue(token, mode));
        }
      }

      if (layer.tokenBindings) {
        for (const key of tokenBindingProperties) {
          if (!matches((candidate) => validTokenBinding(layer, key, typed, candidate)))
            result = detachTokenBinding(result, key);
        }

        result = followThemeTokens(result, typed, mode);
      }

      return result;
    },
    unchanged,
  );

  return pages === file.pages ? file : { ...file, pages };
}

/** Give every selected layer the value its tokens have in the theme mode around it. */
export function followTokens(file: DesignFile, selects: (layer: Layer) => boolean): DesignFile {
  const colors = new Map((file.colorTokens ?? []).map((token) => [token.id, token]));
  const types = new Map((file.typographyTokens ?? []).map((token) => [token.id, token]));
  const numbers = new Map((file.numberVariables ?? []).map((token) => [token.id, token]));
  const typed = new Map((file.themeTokens ?? []).map((token) => [token.id, token]));

  const pages = mapPages(file, (layer, mode) => {
    if (!selects(layer)) return layer;
    let result = layer;
    const color = layer.fillToken === undefined ? undefined : colors.get(layer.fillToken);

    if (
      color !== undefined &&
      layer.group !== true &&
      Predicate.isString(layer.fill) &&
      !validFillToken(layer, colors, mode)
    )
      result = { ...result, fill: tokenValue(color, mode) };

    result = syncLayerShaderTokens(result, colors, mode);

    const type = layer.typographyToken === undefined ? undefined : types.get(layer.typographyToken);

    if (type !== undefined && layer.kind === "Text" && !validTypographyToken(layer, types, mode))
      result = applyType(result, type.id, tokenValue(type, mode));

    for (const key of layer.numberBindings === undefined ? [] : numberProperties) {
      const id = layer.numberBindings?.[key];
      const variable = id === undefined ? undefined : numbers.get(id);

      if (
        variable !== undefined &&
        numberValue(result, key) !== undefined &&
        (canSize(variable) || (key !== "width" && key !== "height")) &&
        !validNumberBinding(result, key, numbers, mode)
      )
        result = assignNumber(result, key, tokenValue(variable, mode));
    }

    return result.tokenBindings === undefined ? result : followThemeTokens(result, typed, mode);
  });

  return pages === file.pages ? file : { ...file, pages };
}
