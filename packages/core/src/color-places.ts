import { Predicate, Struct } from "effect";
import type { Color } from "./color.ts";
import { sameTokenColor, type ColorLinkFields } from "./color-links.ts";
import type { EndedLink, LinkedValue } from "./collab-schema.ts";
import { isShaderFill, type ColorTokenId, type Fill, type FillPaint } from "./model.ts";
import { isGradient } from "./paint-css.ts";
import type { TextRun } from "./rich-text.ts";
import { showsTokenColor } from "./shader-links.ts";
import {
  shaderColorSlots,
  shaderColorSlotValue,
  withShaderColorToken,
  type ShaderFill,
} from "./shaders.ts";

/**
 * Every place in a layer that has a color and can follow a color token.
 *
 * A border side always has the same name. A shadow, a gradient stop, a text run, a color in the list
 * of a shader and an extra fill in an override have none, so everything but the color describes
 * them: `shadow:blur=4,x=0`. A name with a colon is such a description.
 */
export type ColorPlace = {
  readonly key: string;
  readonly color: Color;
  readonly token: ColorTokenId | undefined;
  readonly inShader: boolean;
};

/** The values of a layer that hold colors, in the shape that a layer stores them. */
export type LinkedValues = Partial<ColorLinkFields>;

/** Tells which token a place gets. Undefined leaves the place as it is. */
type GiveLink = (place: ColorPlace) => ColorTokenId | undefined;

type ColorItem = { readonly color?: Color; readonly colorToken?: ColorTokenId };

/** An item without its color, with the fields in a fixed order. */
const describe = (
  item:
    | ColorItem
    | (Omit<FillPaint, "fill" | "fillToken"> & { readonly side: "above" | "below" })
    | { readonly start: number; readonly length: number },
) =>
  Object.entries(item)
    .filter(([name, value]) => name !== "color" && name !== "colorToken" && value !== undefined)
    .map(([name, value]) => name + "=" + String(value))
    .toSorted()
    .join(",");

function mapSame<Item>(items: readonly Item[], map: (item: Item) => Item): readonly Item[] {
  const next = items.map(map);

  return next.some((item, index) => item !== items[index]) ? next : items;
}

function linkItem<Item extends ColorItem>(item: Item, key: string, give: GiveLink): Item {
  if (item.color === undefined) return item;
  const token = give({ key, color: item.color, token: item.colorToken, inShader: false });

  return token === undefined ? item : { ...item, colorToken: token };
}

function linkShader(fill: ShaderFill, row: string | undefined, give: GiveLink): ShaderFill {
  return shaderColorSlots(fill).reduce((result, slot) => {
    const color = shaderColorSlotValue(fill, slot);

    if (color === undefined) return result;
    // The colors of a list have no name that stays when one of them goes.
    const listed = slot.startsWith("colors.");

    const key =
      row === undefined ? (listed ? "color:" : slot) : rowKey(listed ? "color" : slot, row);

    const token = give({ key, color, token: fill.colorTokens?.[slot], inShader: true });

    return token === undefined ? result : withShaderColorToken(result, slot, token);
  }, fill);
}

type Paint = Pick<FillPaint, "fill" | "fillToken">;

const rowKey = (part: string, row: string) => "row " + part + ":" + row;

/** @param row - Describes an extra fill. The main fill, or a fill with an ID, needs nothing. */
function linkPaint<Item extends Paint>(paint: Item, row: string | undefined, give: GiveLink): Item {
  const { fill, fillToken } = paint;

  if (Predicate.isString(fill)) {
    const key = row === undefined ? "solid" : rowKey("solid", row);
    const token = give({ key, color: fill, token: fillToken, inShader: false });

    return token === undefined ? paint : { ...paint, fillToken: token };
  }

  const next = linkNested(fill, row, give);

  return next === fill ? paint : { ...paint, fill: next };
}

function linkNested(fill: Exclude<Fill, string>, row: string | undefined, give: GiveLink): Fill {
  if (isShaderFill(fill)) return linkShader(fill, row, give);

  if (!isGradient(fill)) return fill;

  const stops = mapSame(fill.stops, (stop) => linkItem(stop, "stop:" + describe(stop), give));

  return stops === fill.stops ? fill : { ...fill, stops };
}

/** Text typed before a run moves it, and text typed inside makes it longer. */
const describeRun = ({ start, end, ...style }: TextRun) =>
  describe({ ...style, start, length: end - start });

const linkRow = (side: "above" | "below", give: GiveLink) => (paint: FillPaint) =>
  linkPaint(paint, describe({ ...Struct.omit(paint, ["fill", "fillToken"]), side }), give);

function linkFills(values: LinkedValues, give: GiveLink): LinkedValues {
  const { fill, fillToken, fillStack } = values;

  if (fill === undefined) return values;
  const own: Paint = fillToken === undefined ? { fill } : { fill, fillToken };
  const paint = linkPaint(own, undefined, give);

  if (fillStack === undefined) return paint === own ? values : { ...values, ...paint };
  const above = mapSame(fillStack.above, linkRow("above", give));
  const below = mapSame(fillStack.below, linkRow("below", give));

  if (paint === own && above === fillStack.above && below === fillStack.below) return values;

  return { ...values, ...paint, fillStack: { above, below } };
}

function linkBorder(border: NonNullable<LinkedValues["border"]>, give: GiveLink) {
  const top = linkItem(border, "top", give);

  if (top.sides === undefined) return top;
  const { sides } = top;
  const right = linkItem(sides.right, "right", give);
  const bottom = linkItem(sides.bottom, "bottom", give);
  const left = linkItem(sides.left, "left", give);

  return right === sides.right && bottom === sides.bottom && left === sides.left
    ? top
    : { ...top, sides: { right, bottom, left } };
}

function mapPlaces(values: LinkedValues, at: LinkedValue, give: GiveLink): LinkedValues {
  switch (at) {
    case "fill":
      return linkFills(values, give);
    case "border":
      return values.border === undefined
        ? values
        : { ...values, border: linkBorder(values.border, give) };
    case "outline":
      return values.outline === undefined
        ? values
        : { ...values, outline: linkItem(values.outline, "outline", give) };
    case "textStroke":
      return values.textStroke === undefined
        ? values
        : { ...values, textStroke: linkItem(values.textStroke, "textStroke", give) };
    case "shadows":
      return values.shadows === undefined
        ? values
        : {
            ...values,
            shadows: mapSame(values.shadows, (shadow) =>
              linkItem(shadow, "shadow:" + describe(shadow), give),
            ),
          };
    case "typography": {
      const { typography } = values;

      return typography?.underline === undefined
        ? values
        : {
            ...values,
            typography: {
              ...typography,
              underline: linkItem(typography.underline, "underline", give),
            },
          };
    }

    case "runs":
      return values.runs === undefined
        ? values
        : {
            ...values,
            runs: mapSame(values.runs, (run) => linkItem(run, "run:" + describeRun(run), give)),
          };
  }

  return at satisfies never;
}

/** Every color in one value of a layer, in a fixed order. */
export function colorPlaces(values: LinkedValues, at: LinkedValue): readonly ColorPlace[] {
  const places: ColorPlace[] = [];

  mapPlaces(values, at, (place) => {
    places.push(place);

    return undefined;
  });

  return places;
}

const hasColor = (place: Pick<ColorPlace, "color" | "inShader">, color: Color) =>
  place.inShader ? showsTokenColor(place.color, color) : sameTokenColor(place.color, color);

const isDescribed = (key: string) => key.includes(":");

/** Where a link was: the part of an {@link EndedLink} that tells one place from another. */
type Lost = Pick<EndedLink, "token" | "color" | "places" | "unlinked">;

/** The value of a layer that a link is in. */
export type LinkedPlace = Pick<EndedLink, "at" | "fill" | "slot">;

/**
 * The links that ended between two versions of one value, one entry for each token.
 *
 * @param ends - Leaves out a link that ended for another reason.
 */
export function lostPlaces(
  { at, fill, slot }: LinkedPlace,
  before: readonly ColorPlace[],
  after: readonly ColorPlace[],
  ends: (token: ColorTokenId) => boolean,
): readonly EndedLink[] {
  if (before.length !== after.length) return [];
  const tokens = new Map<ColorTokenId, ColorPlace>();

  for (const [index, { token }] of before.entries()) {
    const left = after[index];

    if (token !== undefined && left !== undefined && left.token === undefined && ends(token))
      tokens.set(token, tokens.get(token) ?? left);
  }

  const links: EndedLink[] = [];

  for (const [token, { color }] of tokens) {
    const places: string[] = [];
    const unlinked: number[] = [];

    for (const [index, place] of after.entries()) {
      const linked = before[index]?.token === token;

      // Another place matters only when it could be taken for one that was linked. The color beside
      // a link that is still there says nothing.
      const isAlike = place.token === undefined && isDescribed(place.key) && hasColor(place, color);

      if (!linked && !isAlike) continue;

      if (!linked) unlinked.push(places.length);
      places.push(place.key);
    }

    links.push({
      token,
      at,
      ...(fill !== undefined && { fill }),
      ...(slot !== undefined && { slot }),
      color,
      places,
      ...(unlinked.length > 0 && { unlinked }),
    });
  }

  return links;
}

/** What a described place is. Undefined for a place that has a name. */
const kindOf = (key: string) => (isDescribed(key) ? key.slice(0, key.indexOf(":")) : undefined);

const fieldsOf = (key: string): ReadonlyMap<string, string> =>
  new Map(
    key
      .slice(key.indexOf(":") + 1)
      .split(",")
      .map((field) => {
        const [name = "", value = ""] = field.split("=");

        return [name, value];
      }),
  );

/** How many fields one edit of a place changes at most, such as both offsets of a shadow. */
const editedFields = 2;

/** Whether a place looks like an edited version of a former one. */
function isLike(key: string, former: string): boolean {
  const [now, was] = [fieldsOf(key), fieldsOf(former)];
  const names = [...new Set([...now.keys(), ...was.keys()])];
  const changed = names.filter((name) => now.get(name) !== was.get(name)).length;

  if (changed <= editedFields && changed < names.length) return true;

  if (kindOf(key) !== "run") return false;
  const [start, from] = [Number(now.get("start")), Number(was.get("start"))];

  // A run that somebody split.
  return start >= from && start + Number(now.get("length")) <= from + Number(was.get("length"));
}

type FormerPlace = { readonly key: string; readonly linked: boolean };

/**
 * Find the places that lost a link, among the ones that still have the color it left behind.
 *
 * Equal descriptions belong together, in their order. A place that changed since is the one that it
 * is most like. It gets a link only when it cannot be a former place that had none.
 */
function findPlaces(link: Lost, now: readonly ColorPlace[]): ReadonlySet<ColorPlace> {
  const same = now.filter((place) => place.token === undefined && hasColor(place, link.color));

  if (!link.places.some(isDescribed))
    return new Set(same.filter(({ key }) => link.places.includes(key)));

  const unlinked = new Set(link.unlinked);
  const former = link.places.map((key, index) => ({ key, linked: !unlinked.has(index) }));
  const lost = new Set<FormerPlace>(former);
  const open = new Set(same);
  const found = new Set<ColorPlace>();

  for (const key of new Set(link.places)) {
    const were = former.filter((place) => place.key === key);
    const are = same.filter((place) => place.key === key);

    // Equal places cannot be told apart once there are more or fewer of them.
    const clear =
      were.length === are.length ||
      (were.length > are.length && were.every(({ linked }) => linked));

    for (const [index, match] of are.entries()) {
      const place = were[index];

      if (place !== undefined && clear) lost.delete(place);

      if (place !== undefined || !clear) open.delete(match);

      if (clear && place?.linked === true) found.add(match);
    }
  }

  for (const kind of new Set([...lost].map(({ key }) => kindOf(key)))) {
    if (kind === undefined) continue;
    const were = [...lost].filter((place) => kindOf(place.key) === kind);
    const are = [...open].filter((place) => kindOf(place.key) === kind);
    const like = (key: string) => were.filter((place) => isLike(key, place.key));
    const edited = are.filter(({ key }) => like(key).length > 0);
    const others = are.filter((place) => !edited.includes(place));
    const taken = new Set(edited.flatMap(({ key }) => like(key)));
    const gone = were.filter((place) => !taken.has(place));

    for (const place of edited) if (like(place.key).every(({ linked }) => linked)) found.add(place);

    // Everything about these changed, but no other place is left that they can be.
    if (others.length <= gone.length && gone.every(({ linked }) => linked))
      for (const place of others) found.add(place);
  }

  return found;
}

const countOf = (places: readonly string[], key: string) =>
  places.filter((place) => place === key).length;

const linkedPlaces = ({ places, unlinked = [] }: Lost) =>
  places.filter((_, index) => !unlinked.includes(index));

/**
 * The link without the places that someone gave to another token later. When that one was deleted
 * as well, only its own return gives them a link again.
 *
 * @param later - Links of the same value that ended after this one, or together with it.
 */
export function withoutRelinked<Link extends Lost>(link: Link, later: readonly Lost[]): Link {
  // A place with another color does not get this link anyway.
  const rivals = later.filter(({ color }) => sameTokenColor(color, link.color));

  const isRelinked = (key: string) =>
    rivals.some((other) => {
      const own = countOf(linkedPlaces(other), key);
      const both = own + countOf(linkedPlaces(link), key);

      // Two places that were there at the same time are both in the longer list.
      return own > 0 && countOf(link.places, key) < both && countOf(other.places, key) < both;
    });

  if (rivals.length === 0 || !link.places.some(isRelinked)) return link;
  const { unlinked = [] } = link;

  const left = link.places.flatMap((key, index) =>
    isRelinked(key) ? [] : [{ key, linked: !unlinked.includes(index) }],
  );

  return {
    ...link,
    places: left.map(({ key }) => key),
    unlinked: left.flatMap(({ linked }, index) => (linked ? [] : [index])),
  };
}

/**
 * Give one value the links back that it lost, and nothing else.
 *
 * @param links - All that return together. Each is looked for among the places of the others.
 * @returns The same object when no place is left for them.
 */
export function returnLinks(
  values: LinkedValues,
  at: LinkedValue,
  links: readonly Lost[],
): LinkedValues {
  const now = colorPlaces(values, at);
  const tokens = new Map<ColorPlace, ColorTokenId>();

  for (const link of links)
    for (const place of findPlaces(link, now))
      if (!tokens.has(place)) tokens.set(place, link.token);

  if (tokens.size === 0) return values;
  const places = now.values();

  return mapPlaces(values, at, () => {
    const place = places.next().value;

    return place && tokens.get(place);
  });
}
