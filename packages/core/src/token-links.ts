import { Array as Arr, Equal, Predicate, Schema, Struct } from "effect";
import { orderedFills } from "./fill-css.ts";
import {
  canBindTokenProperty,
  canSize,
  hasOlderLink,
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
  validNumberBinding,
  validTokenBinding,
  validTypographyToken,
  type FillPaint,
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
import {
  followColorTokens,
  followPageColorToken,
  keepColorLinks,
  keepPageColorLink,
  sameTokenColor,
} from "./color-links.ts";
import { showsTokenColor } from "./shader-links.ts";
import type { DesignFile } from "./pages.ts";
import { sizingLimits, updateLayers, type WrittenLayers } from "./resize.ts";
import { canStyleLayer, svgGroupIds } from "./svg-group.ts";
import { typographyOf } from "./typography.ts";

type Page = DesignFile["pages"][number];

/** Revise layers in tree order, giving each one the theme mode it resolves tokens in. */
export function mapPages(
  file: DesignFile,
  update: (layer: Layer, mode: ThemeModeId | null, svgGroups: ReadonlySet<LayerId>) => Layer,
  skip?: (page: Page, index: number) => boolean,
  edit?: WrittenLayers,
): DesignFile["pages"] {
  const { pages } = file;
  const available = file.themeModes ? new Set(file.themeModes.map(({ id }) => id)) : undefined;

  const revised = Arr.map(pages, (page, index) => {
    if (skip?.(page, index) === true) return page;
    const modes = available ? layerModes(page.layers, file.themeMode, available) : undefined;
    const svgGroups = svgGroupIds(page.layers);

    const layers = updateLayers(
      page.layers,
      (layer) => update(layer, modes?.get(layer.id) ?? null, svgGroups),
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

const comparablePaint = ({
  fill,
  fillEnabled,
  fillOpacity,
  fillBlendMode = "normal",
}: FillPaint) => ({ fill, fillEnabled, fillOpacity, fillBlendMode });

/**
 * Unlink the layer's own fill when an edit removes that fill, so another one takes its place. The
 * links belong to the removed fill, even if the other one has the same color or opacity.
 */
export function detachRemovedFill(layer: Layer, edit: Partial<Layer>): Layer {
  if (edit.fill === undefined || edit.fillStack === undefined || layer.fillStack === undefined)
    return layer;
  const { above, below } = layer.fillStack;
  const left = orderedFills({ ...layer, ...edit });

  return Equal.equals(left.map(comparablePaint), [...above, ...below].map(comparablePaint))
    ? detachTokenBinding(Struct.omit(layer, ["fillToken"]), "fillOpacity")
    : layer;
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
  svgGroups?: ReadonlySet<LayerId>,
): Layer | undefined {
  switch (property) {
    case "opacity":
      return Predicate.isNumber(value)
        ? { ...layer, opacity: opacityFromPercent(value) }
        : undefined;
    case "fillOpacity":
      return canStyleLayer(layer, svgGroups) && Predicate.isNumber(value)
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
export function assignTokenValues(
  layer: Layer,
  values: TokenValues,
  svgGroups?: ReadonlySet<LayerId>,
): Layer | undefined {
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
      next = assignThemeTokenProperty(next, property, value, svgGroups);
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
  keepMissing = false,
  svgGroups?: ReadonlySet<LayerId>,
): Layer {
  let next = layer;
  const limits = new Map<TokenBindingProperty, ThemeToken["value"]>();

  for (const property of tokenBindingProperties) {
    const id = layer.tokenBindings?.[property];

    if (id === undefined) continue;
    const token = tokens.get(id);

    if (keepMissing && token === undefined) continue;

    if (
      token?.kind !== tokenBindingKind[property] ||
      hasOlderLink(layer, property) ||
      !canBindTokenProperty(layer, property, svgGroups)
    ) {
      next = detachTokenBinding(next, property);
      continue;
    }

    if (validTokenBinding(layer, property, tokens, mode, svgGroups)) continue;
    const value = themeTokenValue(token, mode);

    if (property === "minWidth" || property === "maxWidth") limits.set(property, value);
    else
      next =
        assignTokenValues(next, new Map([[property, value]]), svgGroups) ??
        detachTokenBinding(next, property);
  }

  while (limits.size > 0) {
    const applied = assignTokenValues(next, limits, svgGroups);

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
    previous?.pages[index]?.fill === page.fill &&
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
    (layer, mode, svgGroups) => {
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

      result = keepColorLinks(
        result,
        (color, id, isShader) => {
          const token = colors.get(id);

          if (token === undefined) return false;

          return matches((candidate) => {
            const resolved = tokenValue(token, candidate);

            return isShader ? showsTokenColor(color, resolved) : sameTokenColor(color, resolved);
          });
        },
        svgGroups,
      );
      result = followColorTokens(result, colors, mode, undefined, svgGroups);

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

          if (
            !token ||
            !matches((candidate) => validNumberBinding(layer, key, numbers, candidate, svgGroups))
          )
            result = detachNumber(result, key);
          else if (!validNumberBinding(layer, key, numbers, mode, svgGroups))
            result = assignNumber(result, key, tokenValue(token, mode));
        }
      }

      if (layer.tokenBindings) {
        for (const key of tokenBindingProperties) {
          if (!matches((candidate) => validTokenBinding(layer, key, typed, candidate, svgGroups)))
            result = detachTokenBinding(result, key);
        }

        result = followThemeTokens(result, typed, mode, false, svgGroups);
      }

      return result;
    },
    unchanged,
  );

  const docMode = file.themeMode ?? null;
  const prevDocMode = previous === undefined ? docMode : (previous.themeMode ?? null);

  const pagesWithFills = Arr.map(pages, (page, index) => {
    if (unchanged(page, index) || page.fill?.colorToken === undefined) return page;

    const kept = keepPageColorLink(page, (color, id) => {
      const token = colors.get(id);

      if (token === undefined) return false;

      return (
        sameTokenColor(color, tokenValue(token, prevDocMode)) ||
        sameTokenColor(color, tokenValue(token, docMode))
      );
    });

    return followPageColorToken(kept, colors, docMode);
  });

  const finalPages = pagesWithFills.every((page, i) => page === pages[i]) ? pages : pagesWithFills;

  return finalPages === file.pages ? file : { ...file, pages: finalPages };
}

/** Give every selected layer the value its tokens have in the theme mode around it. */
export function followTokens(file: DesignFile, selects: (layer: Layer) => boolean): DesignFile {
  const colors = new Map((file.colorTokens ?? []).map((token) => [token.id, token]));
  const types = new Map((file.typographyTokens ?? []).map((token) => [token.id, token]));
  const numbers = new Map((file.numberVariables ?? []).map((token) => [token.id, token]));
  const typed = new Map((file.themeTokens ?? []).map((token) => [token.id, token]));

  const pages = mapPages(file, (layer, mode, svgGroups) => {
    if (!selects(layer)) return layer;
    let result = followColorTokens(layer, colors, mode, undefined, svgGroups);

    const type = layer.typographyToken === undefined ? undefined : types.get(layer.typographyToken);

    if (type !== undefined && layer.kind === "Text" && !validTypographyToken(layer, types, mode))
      result = applyType(result, type.id, tokenValue(type, mode));

    for (const key of layer.numberBindings === undefined ? [] : numberProperties) {
      const id = layer.numberBindings?.[key];
      const variable = id === undefined ? undefined : numbers.get(id);

      if (
        variable !== undefined &&
        numberValue(result, key, svgGroups) !== undefined &&
        (canSize(variable) || (key !== "width" && key !== "height")) &&
        !validNumberBinding(result, key, numbers, mode, svgGroups)
      )
        result = assignNumber(result, key, tokenValue(variable, mode));
    }

    return result.tokenBindings === undefined
      ? result
      : followThemeTokens(result, typed, mode, true, svgGroups);
  });

  return pages === file.pages ? file : { ...file, pages };
}
