import { Effect, Option, Predicate, Schema, Struct } from "effect";
import type { Color } from "./color.ts";
import {
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  canonicalDesignJson,
  canonicalJson,
  changeColorToken,
  changeComponent,
  changeTheme,
  ClientId,
  ColorTokenId,
  colorLinkVersion,
  commit,
  defaultShaderFill,
  deleteTokens,
  deletingColorsLast,
  designToReplica,
  diffReplica,
  explicitPatch,
  fromSheet,
  isDesign,
  isGradient,
  isShaderFill,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  patchForOlderApp,
  patchFromOlderApp,
  replicaForOlderApp,
  ROOM_VERSION,
  ServerSeq,
  settleEdit,
  shaderLinkVersion,
  ThemeModeId,
  tokenValue,
  typographyOf,
  UNSTATED_ROOM_VERSION,
  withoutColorLinks,
  withShaderColorToken,
  type ComponentCommand,
  type DesignFile,
  type FillPaint,
  type Layer,
  type OpId,
  type RegisterDelta,
  type Replica,
  type SyncPatch,
} from "./index.ts";
import { layerModes } from "./model.ts";
import { RoomVersion } from "./room-version.ts";
import type { Random } from "./random-layers.ts";
import { setShaderColorSlot, shaderColorSlotValue } from "./shaders.ts";

/**
 * Random edits with color tokens, made by several people in one room that stays open.
 *
 * The same edits run in a plain local file. Whatever a room stores beside a link, everybody has to
 * see what the local file shows.
 */

/** The parts of an app that decide what a person in a room sees and sends. */
type RoomApp = {
  readonly applyPatch: typeof applyPatch;
  readonly buildUndoPatch: typeof buildUndoPatch;
  readonly captureUndoEntry: typeof captureUndoEntry;
  readonly diffReplica: typeof diffReplica;
  readonly normalizeReplica: typeof normalizeReplica;
};

/** One person, with the app they use and the version it states. */
export type RoomMember = {
  readonly name: string;
  readonly app: RoomApp;
  readonly version: RoomVersion;
};

const app: RoomApp = {
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  diffReplica,
  normalizeReplica,
};

/** Sends what an app from before version 7 does: the color of every link that it ends. */
const olderApp: RoomApp = {
  ...app,
  diffReplica: (before: Replica, after: DesignFile, opId: OpId) =>
    deletingColorsLast(explicitPatch(before, diffReplica(before, after, opId))),
};

const person = (name: string, version = ROOM_VERSION): RoomMember => ({
  name,
  version,
  app: version < colorLinkVersion ? olderApp : app,
});

/** Two or three people. In every fourth room, one of them has an older app. */
export function roomMembers(seed: number): readonly RoomMember[] {
  const older = seed % 4 === 0 ? RoomVersion.make([6, 5, 3][(seed / 4) % 3] ?? 6) : ROOM_VERSION;
  const people = [person("ana"), person("ben", older)];

  return seed % 2 === 0 ? [...people, person("cy")] : people;
}

type Edit = {
  readonly name: string;
  readonly apply: (file: DesignFile) => DesignFile | undefined;
  /** The layers that look the same afterwards. The parts of an instance follow a detached main one. */
  readonly keepsColors?: "all" | LayerId;
};

type Place = {
  readonly name: string;
  /**
   * The first version that the test gives a link here. Apps before version 4 only get the colors of
   * a linked shader, and an instance in another theme mode shows them the main component's.
   */
  readonly since: RoomVersion;
  readonly read: (
    layer: Layer,
  ) => { readonly color: Color; readonly token?: ColorTokenId } | undefined;
  readonly write: (layer: Layer, color: Color, token: ColorTokenId | undefined) => Layer;
};

type Colored = { readonly color?: Color; readonly colorToken?: ColorTokenId };

const readItem = (item: Colored | undefined) =>
  item?.color === undefined
    ? undefined
    : { color: item.color, ...(item.colorToken !== undefined && { token: item.colorToken }) };

function writeItem<Item extends Colored>(
  item: Item,
  color: Color,
  token: ColorTokenId | undefined,
) {
  return { ...Struct.omit(item, ["colorToken"]), color, ...(token && { colorToken: token }) };
}

const readPaint = ({ fill, fillToken }: Pick<FillPaint, "fill" | "fillToken">) =>
  Predicate.isString(fill)
    ? { color: fill, ...(fillToken !== undefined && { token: fillToken }) }
    : undefined;

function writePaint<Paint extends Pick<FillPaint, "fill" | "fillToken">>(
  paint: Paint,
  color: Color,
  token: ColorTokenId | undefined,
) {
  return { ...Struct.omit(paint, ["fillToken"]), fill: color, ...(token && { fillToken: token }) };
}

const replaceAt = <Item>(items: readonly Item[], at: number, next: (item: Item) => Item) =>
  items.map((item, index) => (index === at ? next(item) : item));

const stackPlace = (side: "above" | "below"): Place => ({
  name: "extra fill " + side,
  since: colorLinkVersion,
  read: ({ fillStack }) => fillStack?.[side][0] && readPaint(fillStack[side][0]),
  write: (layer, color, token) =>
    layer.fillStack === undefined
      ? layer
      : {
          ...layer,
          fillStack: {
            ...layer.fillStack,
            [side]: replaceAt(layer.fillStack[side], 0, (row) => writePaint(row, color, token)),
          },
        },
});

const places: readonly Place[] = [
  {
    name: "fill",
    since: UNSTATED_ROOM_VERSION,
    read: readPaint,
    write: (layer, color, token) => writePaint(layer, color, token),
  },
  {
    name: "shader",
    since: shaderLinkVersion,
    read: ({ fill }) => {
      if (!isShaderFill(fill)) return undefined;
      const color = shaderColorSlotValue(fill, "colors.0");
      const token = fill.colorTokens?.["colors.0"];

      return color === undefined ? undefined : { color, ...(token !== undefined && { token }) };
    },
    write: (layer, color, token) =>
      isShaderFill(layer.fill)
        ? {
            ...layer,
            fill: withShaderColorToken(
              setShaderColorSlot(layer.fill, "colors.0", color),
              "colors.0",
              token ?? null,
            ),
          }
        : layer,
  },
  {
    name: "gradient stop",
    since: colorLinkVersion,
    read: ({ fill }) => (isGradient(fill) ? readItem(fill.stops[0]) : undefined),
    write: (layer, color, token) =>
      isGradient(layer.fill)
        ? {
            ...layer,
            fill: {
              ...layer.fill,
              stops: replaceAt(layer.fill.stops, 0, (stop) => writeItem(stop, color, token)),
            },
          }
        : layer,
  },
  stackPlace("above"),
  stackPlace("below"),
  {
    name: "border",
    since: colorLinkVersion,
    read: ({ border }) => readItem(border),
    write: (layer, color, token) =>
      layer.border === undefined
        ? layer
        : { ...layer, border: writeItem(layer.border, color, token) },
  },
  {
    name: "border side",
    since: colorLinkVersion,
    read: ({ border }) => readItem(border?.sides?.left),
    write: (layer, color, token) =>
      layer.border?.sides === undefined
        ? layer
        : {
            ...layer,
            border: {
              ...layer.border,
              sides: {
                ...layer.border.sides,
                left: writeItem(layer.border.sides.left, color, token),
              },
            },
          },
  },
  {
    name: "outline",
    since: colorLinkVersion,
    read: ({ outline }) => readItem(outline),
    write: (layer, color, token) =>
      layer.outline === undefined
        ? layer
        : { ...layer, outline: writeItem(layer.outline, color, token) },
  },
  {
    name: "text stroke",
    since: colorLinkVersion,
    read: ({ textStroke }) => readItem(textStroke),
    write: (layer, color, token) =>
      layer.textStroke === undefined
        ? layer
        : { ...layer, textStroke: writeItem(layer.textStroke, color, token) },
  },
  {
    name: "shadow",
    since: colorLinkVersion,
    read: ({ shadows }) => readItem(shadows?.[0]),
    write: (layer, color, token) =>
      layer.shadows === undefined
        ? layer
        : {
            ...layer,
            shadows: replaceAt(layer.shadows, 0, (shadow) => writeItem(shadow, color, token)),
          },
  },
  {
    name: "underline",
    since: colorLinkVersion,
    read: ({ typography }) => readItem(typography?.underline),
    write: (layer, color, token) =>
      layer.typography?.underline === undefined
        ? layer
        : {
            ...layer,
            typography: {
              ...layer.typography,
              underline: writeItem(layer.typography.underline, color, token),
            },
          },
  },
  {
    name: "text run",
    since: colorLinkVersion,
    read: ({ runs }) => readItem(runs?.[0]),
    write: (layer, color, token) =>
      layer.runs === undefined
        ? layer
        : { ...layer, runs: replaceAt(layer.runs, 0, (run) => writeItem(run, color, token)) },
  },
];

const id = (name: string) => LayerId.make(name);

const tokenId = (name: string) => ColorTokenId.make(name);

const dark = ThemeModeId.make("dark");

const dim = ThemeModeId.make("dim");

const palette: readonly Color[] = [
  "#112233",
  "#445566",
  "#778899",
  "#aa0011",
  "#00bb22",
  "#3300cc",
];

const layersOf = (file: DesignFile): readonly Layer[] => file.pages.flatMap(({ layers }) => layers);

const settled = (before: DesignFile, next: DesignFile) => settleEdit(before, next, false);

function reviseLayer(
  file: DesignFile,
  target: LayerId,
  revise: (layer: Layer) => Layer,
): DesignFile | undefined {
  const [first, ...rest] = file.pages;

  const next: DesignFile = {
    ...file,
    pages: [
      {
        ...first,
        layers: first.layers.map((layer) => (layer.id === target ? revise(layer) : layer)),
      },
      ...rest,
    ],
  };

  return first.layers.some((layer) => layer.id === target) ? settled(file, next) : undefined;
}

const component = (file: DesignFile, command: ComponentCommand): DesignFile | undefined =>
  Option.getOrUndefined(Effect.runSync(Effect.option(changeComponent(file, command))));

const extraPaint = (fill: Color): FillPaint => ({ fill, fillEnabled: true, fillOpacity: 0.5 });

/** A component with every kind of color, a variant and a slot, used on its own and nested. */
export function startColorRoom(withSlot: boolean): DesignFile {
  const box = { x: 10, y: 10, width: 120, height: 60 };
  const frame = { x: 0, y: 0, width: 300, height: 300 };
  const inCard = (name: string, kind: Layer["kind"]) => newLayer(id(name), kind, box, id("card"));

  const parts: readonly Layer[] = [
    {
      ...inCard("solid", "Rectangle"),
      fill: "#112233",
      fillStack: { above: [extraPaint("#445566")], below: [extraPaint("#778899")] },
    },
    { ...inCard("plain", "Rectangle"), fill: "#aa0011" },
    { ...inCard("shader", "Rectangle"), fill: defaultShaderFill("mesh-gradient") },
    {
      ...inCard("styled", "Rectangle"),
      fill: {
        kind: "linear",
        angle: 90,
        stops: [
          { position: 0, color: "#112233", opacity: 0.5 },
          { position: 100, color: "#ffffff", opacity: 1 },
        ],
      },
      border: {
        width: 2,
        color: "#abcdef",
        sides: {
          right: { width: 1, color: "#abcdef" },
          bottom: { width: 1, color: "#abcdef" },
          left: { width: 3, color: "#123456" },
        },
      },
      outline: { width: 3, color: "#654321" },
      shadows: [
        {
          inset: false,
          visible: true,
          x: 0,
          y: 4,
          blur: 8,
          spread: 0,
          opacity: 0.4,
          color: "#101010",
        },
      ],
    },
    {
      ...inCard("words", "Text"),
      text: "Harbor",
      textStroke: { width: 1, color: "#202020" },
      typography: {
        ...typographyOf({ bold: false }),
        decoration: "underline",
        underline: { thickness: 2, color: "#303030" },
      },
      runs: [{ start: 0, end: 4, color: "#404040" }],
    },
    newLayer(id("slot"), "Frame", box, id("card")),
  ];

  const start = fromSheet({
    version: 1,
    name: "Color rooms",
    layers: [
      newLayer(id("card"), "Frame", frame),
      ...parts,
      newLayer(id("shell"), "Frame", { ...frame, x: 400 }),
      newLayer(id("host"), "Frame", { ...frame, x: 800, width: 900 }),
      { ...newLayer(id("loose"), "Rectangle", box, id("host")), fill: "#112233" },
      { ...newLayer(id("free"), "Rectangle", { ...box, y: 900 }), fill: "#445566" },
    ],
  });

  const at = { x: 5, y: 5 };

  const commands: readonly ComponentCommand[] = [
    { kind: "promote", id: id("card") },
    ...(withSlot ? [{ kind: "setContentSlot", id: id("slot"), name: "children" } as const] : []),
    {
      kind: "variant",
      id: id("compact"),
      source: id("card"),
      axis: "Size",
      option: "Compact",
      defaultValue: "Regular",
    },
    { kind: "instantiate", id: id("nested"), source: id("card"), parent: id("shell"), ...at },
    { kind: "promote", id: id("shell") },
    { kind: "instantiate", id: id("one"), source: id("card"), parent: id("host"), ...at },
    { kind: "instantiate", id: id("two"), source: id("card"), parent: null, x: 0, y: 1000 },
    { kind: "instantiate", id: id("whole"), source: id("shell"), parent: id("host"), ...at },
  ];

  return commands.reduce<DesignFile>(
    (file, command) => {
      const next = component(file, command);

      if (next === undefined) throw new Error("The start file refused to " + command.kind);

      return next;
    },
    {
      ...start,
      themeModes: [
        { id: dark, name: "Dark" },
        { id: dim, name: "Dim" },
      ],
      colorTokens: [
        {
          id: tokenId("ink"),
          name: "Ink",
          value: "#112233",
          overrides: [
            { modeId: dark, value: "#eeddcc" },
            { modeId: dim, value: "#667788" },
          ],
        },
        { id: tokenId("sea"), name: "Sea", value: "#008899" },
        {
          id: tokenId("rose"),
          name: "Rose",
          value: "#cc3366",
          overrides: [{ modeId: dark, value: "#ff99bb" }],
        },
      ],
    },
  );
}

const run = (change: Effect.Effect<Option.Option<DesignFile>>): DesignFile | undefined =>
  Option.getOrUndefined(Effect.runSync(change));

function setColor(target: LayerId, place: Place, value: Color | ColorTokenId): Edit["apply"] {
  return (file) => {
    const token = file.colorTokens?.find((item) => item.id === value);
    const mode = layerModes(layersOf(file), file.themeMode).get(target) ?? null;

    if (token === undefined && !value.startsWith("#")) return undefined;

    return reviseLayer(file, target, (layer) =>
      place.read(layer) === undefined
        ? layer
        : place.write(layer, token ? tokenValue(token, mode) : value, token?.id),
    );
  };
}

/** Take the own fill away, so that a fill next to it moves up. */
function withoutMainFill(layer: Layer): Layer {
  const { above = [], below = [] } = layer.fillStack ?? {};
  const heir = below[0] ?? above.at(-1);

  if (heir === undefined) return layer;

  const rest =
    below[0] === undefined
      ? { above: above.slice(0, -1), below }
      : { above, below: below.slice(1) };

  return {
    ...Struct.omit(layer, [
      "fillStack",
      "fillToken",
      "fillEnabled",
      "fillOpacity",
      "fillBlendMode",
    ]),
    ...heir,
    ...(rest.above.length + rest.below.length > 0 && { fillStack: rest }),
  };
}

function addFill(paint: FillPaint, side: "above" | "below") {
  return (layer: Layer): Layer => {
    const { above = [], below = [] } = layer.fillStack ?? {};

    return {
      ...layer,
      fillStack:
        side === "above"
          ? { above: [paint, ...above], below }
          : { above, below: [...below, paint] },
    };
  };
}

/** Give most colors of a file a link, so that a token change has something to do. */
function linkSome(start: DesignFile, random: Random, version: RoomVersion): DesignFile {
  let file = start;

  for (const { id: target } of layersOf(start)) {
    for (const place of places) {
      if (version < place.since || !random.chance(0.35)) continue;
      const token = random.pick(["ink", "ink", "rose", "sea"]) ?? "ink";
      file = setColor(target, place, tokenId(token))(file) ?? file;
    }
  }

  return file;
}

/** One random edit. It names what it changes, so that it can also run in another copy of the file. */
function randomEdit(
  file: DesignFile,
  random: Random,
  name: string,
  version: RoomVersion,
): Edit | undefined {
  const newLinks = version >= colorLinkVersion;
  const layers = layersOf(file);
  const tokens = file.colorTokens ?? [];

  const spots = layers.flatMap((layer) =>
    places.flatMap((place) => {
      const color = version < place.since ? undefined : place.read(layer);

      return color === undefined ? [] : [{ layer, place, color }];
    }),
  );

  const spot = random.pick(spots);
  const linked = random.pick(spots.filter(({ color }) => color.token !== undefined));

  // Most edits are about the few tokens that something follows.
  const token =
    linked !== undefined && random.chance(0.8)
      ? tokens.find((item) => item.id === linked.color.token)
      : random.pick(tokens);

  const color = random.pick(palette);
  const layer = random.pick(layers);

  if (spot === undefined || color === undefined || layer === undefined) return undefined;

  switch (random.below(22)) {
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
      if (token === undefined) return undefined;

      return {
        name: "link " + spot.place.name + " of " + spot.layer.id + " to " + token.id,
        apply: setColor(spot.layer.id, spot.place, token.id),
      };
    case 5:
    case 6: {
      const target = random.chance(0.6) ? (linked ?? spot) : spot;

      return {
        name: "color " + target.place.name + " of " + target.layer.id,
        apply: setColor(target.layer.id, target.place, color),
      };
    }

    case 7:
    case 8:
      if (linked === undefined) return undefined;

      return {
        name: "detach " + linked.place.name + " of " + linked.layer.id,
        keepsColors: linked.layer.id,
        apply: (from) =>
          reviseLayer(from, linked.layer.id, (item) => {
            const now = linked.place.read(item);

            return now === undefined ? item : linked.place.write(item, now.color, undefined);
          }),
      };
    case 9:
    case 10:
    case 11: {
      if (token === undefined) return undefined;
      const modeId = random.pick([undefined, undefined, dark, dim]);

      return {
        name: "recolor " + token.id + (modeId === undefined ? "" : " in " + modeId),
        apply: (from) =>
          run(
            Effect.option(
              changeColorToken(from, {
                kind: "edit",
                id: token.id,
                value: color,
                ...(modeId !== undefined && { modeId }),
              }),
            ),
          ),
      };
    }

    case 12:
    case 13: {
      if (token === undefined) return undefined;
      const other = random.chance(0.3) ? random.pick(tokens) : undefined;

      return {
        name: "delete " + [...new Set([token.id, other?.id ?? token.id])].join(" and "),
        keepsColors: "all",
        apply: (from) => {
          const ids = new Set([token.id, other?.id ?? token.id]);
          const left = from.colorTokens?.filter((item) => ids.has(item.id)) ?? [];

          return left.length === 0
            ? undefined
            : deleteTokens(
                from,
                left.map((item) => ({ family: "color", id: item.id })),
              );
        },
      };
    }

    case 14:
      if (tokens.length > 3) return undefined;

      return {
        name: "define a token",
        apply: (from) =>
          run(
            Effect.option(
              changeColorToken(from, { kind: "define", id: tokenId(name), name, value: color }),
            ),
          ),
      };
    case 15:
    case 16: {
      const frame = random.pick([null, "host", "card", "shell", "one", "two", "whole", "compact"]);
      const mode = random.pick([dark, dim, null, "inherit" as const]);

      if (frame === undefined || mode === undefined) return undefined;

      return {
        name: "switch " + (frame ?? "the document") + " to " + (mode ?? "base"),
        apply: (from) => {
          const next = run(
            Effect.option(
              changeTheme(
                from,
                frame === null
                  ? { kind: "document", mode: mode === "inherit" ? null : mode }
                  : { kind: "frame", frameId: id(frame), mode },
              ),
            ),
          );

          return next && settled(from, next);
        },
      };
    }

    case 17: {
      const x = random.below(200);

      return {
        name: "nudge " + layer.id,
        apply: (from) => reviseLayer(from, layer.id, (item) => ({ ...item, x })),
      };
    }

    case 18: {
      const side = random.pick(["above", "below"] as const) ?? "above";
      const canLink = newLinks && random.chance(0.5);

      return {
        name: "add a fill to " + spot.layer.id,
        apply: (from) => {
          const mode = layerModes(layersOf(from), from.themeMode).get(spot.layer.id) ?? null;

          const follows = canLink
            ? from.colorTokens?.find((item) => item.id === token?.id)
            : undefined;

          const paint =
            follows === undefined
              ? extraPaint(color)
              : { ...extraPaint(tokenValue(follows, mode)), fillToken: follows.id };

          return reviseLayer(from, spot.layer.id, addFill(paint, side));
        },
      };
    }

    case 19:
      return {
        name: "remove the main fill of " + spot.layer.id,
        apply: (from) => reviseLayer(from, spot.layer.id, withoutMainFill),
      };
    case 20: {
      const instance = random.pick(["one", "two", "nested"]) ?? "one";
      const frame = random.pick(["card", "compact"]) ?? "card";

      return random.chance(0.5)
        ? {
            name: "switch " + instance + " to " + frame,
            apply: (from) =>
              component(from, { kind: "switch", id: id(instance), frame: id(frame) }),
          }
        : {
            name: "reset " + instance,
            apply: (from) => component(from, { kind: "reset", id: id(instance) }),
          };
    }

    default: {
      const slot = random.pick(
        layers.filter((item) => item.contentSlot !== undefined && item.sourceNodeId !== undefined),
      );

      const pageColor = newLinks && random.chance(0.4);

      if (slot !== undefined && !pageColor) {
        const box = { x: 1, y: 1, width: 40, height: 20 };
        const added = { ...newLayer(id(name), "Rectangle", box, slot.id), fill: color };

        return {
          name: "fill the slot " + slot.id,
          apply: (from) => {
            const [first, ...rest] = from.pages;

            if (!first.layers.some((item) => item.id === slot.id)) return undefined;
            const sheet = { version: 1 as const, name: from.name, layers: first.layers };

            return Option.getOrUndefined(
              Effect.runSync(Effect.option(commit(sheet, { kind: "add", layers: [added] }))).pipe(
                Option.map(({ layers: next }) =>
                  settled(from, { ...from, pages: [{ ...first, layers: next }, ...rest] }),
                ),
              ),
            );
          },
        };
      }

      if (!newLinks) return undefined;

      return {
        name: "color the page",
        apply: (from) => {
          const [first, ...rest] = from.pages;
          const follows = from.colorTokens?.find((item) => item.id === token?.id);

          const fill =
            follows === undefined
              ? { color, opacity: 1 }
              : {
                  color: tokenValue(follows, from.themeMode ?? null),
                  colorToken: follows.id,
                  opacity: 1,
                };

          return settled(from, { ...from, pages: [{ ...first, fill }, ...rest] });
        },
      };
    }
  }
}

const parseFields = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);

const parseJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/** The same text for the same value, whatever the order of its fields. */
const text = (json: string | undefined) =>
  json === undefined ? "nothing" : canonicalJson(parseJson(json));

/** What everything looks like, whatever its colors follow. Each field is written out as text. */
type Looks = ReadonlyMap<string, ReadonlyMap<string, string>>;

const fieldsOf = (json: string): ReadonlyMap<string, string> =>
  new Map(
    Object.entries(parseFields(json))
      .map(([field, value]) => [field, canonicalJson(value)] as const)
      .toSorted(([a], [b]) => (a < b ? -1 : 1)),
  );

function looks(file: DesignFile): Looks {
  return new Map<string, ReadonlyMap<string, string>>([
    ...file.pages.map(
      (page) => ["page", fieldsOf(JSON.stringify({ color: page.fill?.color }))] as const,
    ),
    ...layersOf(file).map(
      (layer) =>
        [
          layer.id,
          fieldsOf(JSON.stringify(Struct.omit(withoutColorLinks(layer), ["overrides"]))),
        ] as const,
    ),
  ]);
}

/** The file as an app shows it that cannot read every link. */
const plain = (file: DesignFile): DesignFile => {
  const [first, ...rest] = file.pages;

  const layers = first.layers.map((layer) => Struct.omit(withoutColorLinks(layer), ["overrides"]));

  return { ...file, pages: [{ ...first, layers }, ...rest] };
};

const sameFile = (a: DesignFile, b: DesignFile) =>
  canonicalDesignJson(a) === canonicalDesignJson(b);

const looksText = (file: DesignFile) =>
  text(JSON.stringify([...looks(file)].map(([key, look]) => [key, [...look]])));

/** The first differences between two documents, to read in a failure. */
function differences(actual: DesignFile, expected: DesignFile): string {
  const lines: string[] = [];
  const wanted = new Map(layersOf(expected).map((layer) => [layer.id, layer]));

  for (const layer of layersOf(actual)) {
    const other = wanted.get(layer.id);
    wanted.delete(layer.id);

    for (const key of new Set([...Struct.keys(layer), ...Struct.keys(other ?? {})])) {
      const [is, was] = [text(JSON.stringify(layer[key])), text(JSON.stringify(other?.[key]))];

      if (is !== was) lines.push(layer.id + "." + key + ": " + is + " instead of " + was);
    }
  }

  for (const missing of wanted.keys()) lines.push(missing + " is missing");

  for (const key of new Set([...Struct.keys(actual), ...Struct.keys(expected)])) {
    if (
      key !== "pages" &&
      text(JSON.stringify(actual[key])) !== text(JSON.stringify(expected[key]))
    )
      lines.push(
        key +
          ": " +
          text(JSON.stringify(actual[key])) +
          " instead of " +
          text(JSON.stringify(expected[key])),
      );
  }

  const [is, was] = [
    text(JSON.stringify(actual.pages[0].fill)),
    text(JSON.stringify(expected.pages[0].fill)),
  ];

  if (is !== was) lines.push("page fill: " + is + " instead of " + was);

  const order = (file: DesignFile) => layersOf(file).map((layer) => layer.id);

  if (lines.length === 0)
    lines.push(
      text(JSON.stringify(order(actual))) + " instead of " + text(JSON.stringify(order(expected))),
    );

  return lines.slice(0, 6).join("\n");
}

type Entry = {
  readonly deltas: readonly RegisterDelta[];
  /** The local file without this edit and with it. */
  readonly without: DesignFile;
  readonly with: DesignFile;
  /** How far the room was when the edit started. */
  readonly since: number;
};

type Lane = RoomMember & {
  room: Replica;
  sequence: number;
  past: Entry[];
  future: Entry[];
  /** When someone else last changed the room. */
  others: number;
};

type Sent = { readonly lane: Lane; readonly patch: SyncPatch; readonly name: string };

const orders = <Item>(items: readonly Item[]): readonly (readonly Item[])[] =>
  items.length < 2
    ? [items]
    : items.flatMap((item, index) =>
        orders(items.toSpliced(index, 1)).map((rest) => [item].concat(rest)),
      );

/** How much a run did, so that a test can tell that it did not skip everything. */
export type ColorRoomReport = {
  readonly edits: ReadonlyMap<string, number>;
  readonly trail: readonly string[];
};

/**
 * Run one room and throw at the first document that is not what the same edits give in a local file.
 *
 * @param members - Two or more people. An older app limits what the others link.
 */
export function runColorRoom(
  random: Random,
  members: readonly RoomMember[],
  steps: number,
): ColorRoomReport {
  const oldest = members.reduce(
    (least, { version }) => (version < least ? version : least),
    colorLinkVersion,
  );

  const edits = new Map<string, number>();
  let server = designToReplica(linkSome(startColorRoom(oldest >= 6), random, oldest));
  let local = normalizeReplica(server);
  let revision = 0;
  const trail: string[] = [];

  const lanes = members.map((member): Lane => {
    const room = member.version < shaderLinkVersion ? replicaForOlderApp(server) : server;

    return { ...member, room, sequence: 0, past: [], future: [], others: 0 };
  });

  const fail = (reason: string): never => {
    throw new Error(reason + "\nafter\n" + trail.slice(-12).join("\n"));
  };

  const note = (name: string) => {
    const [kind = name] = name.split(" ");
    edits.set(kind, (edits.get(kind) ?? 0) + 1);
  };

  const opId = (lane: Lane): OpId => {
    lane.sequence += 1;

    return { clientId: ClientId.make(lane.name), seq: OperationSeq.make(lane.sequence) };
  };

  /** What the server does with a patch, and what everybody gets. */
  function deliver({ lane, patch: sent, name }: Sent, receivers: readonly Lane[]): void {
    const known = lane.version < shaderLinkVersion ? patchFromOlderApp(sent, server) : sent;
    const patch = lane.version < colorLinkVersion ? deletingColorsLast(known) : known;
    const before = server;
    revision += 1;
    const seq = ServerSeq.make(revision);
    server = applyPatch(before, patch, seq);
    trail.push(lane.name + ": " + name);
    const design = normalizeReplica(server);

    if (!isDesign(design)) fail("The room is not a valid document");

    const alive = (token: string) => server.colorTokens[tokenId(token)]?.alive === true;

    const stored = text(JSON.stringify([server.layers, server.pages])).matchAll(
      /"(?:colorToken|fillToken)":"([^"]+)"/g,
    );

    for (const [, token = ""] of stored)
      if (!alive(token)) fail("The room still stores a link to " + token);

    // An app that only does what a patch says has to end up in the same place.
    const explicit = explicitPatch(before, patch);
    const spelledOut = deletingColorsLast(explicit);

    if (explicitPatch(before, spelledOut) !== spelledOut)
      fail("The explicit patch does not say everything");

    const told = normalizeReplica(applyPatch(before, spelledOut, seq));

    if (canonicalDesignJson(told) !== canonicalDesignJson(design))
      fail("The explicit patch does something else:\n" + differences(told, design));

    for (const receiver of receivers) {
      if (receiver !== lane) receiver.others = revision;

      const readable =
        receiver.version >= colorLinkVersion
          ? patch
          : receiver.version >= shaderLinkVersion
            ? explicit
            : patchForOlderApp(explicit, { before, after: server });

      receiver.room = receiver.app.applyPatch(receiver.room, readable, seq);
    }
  }

  function compare(expected: DesignFile | undefined): DesignFile {
    const shown = normalizeReplica(server);

    if (expected !== undefined && canonicalDesignJson(shown) !== canonicalDesignJson(expected))
      fail("The room differs from the local file:\n" + differences(shown, expected));

    for (const lane of lanes) {
      const own = lane.app.normalizeReplica(lane.room);

      const same =
        lane.version >= colorLinkVersion
          ? canonicalDesignJson(own) === canonicalDesignJson(shown)
          : looksText(own) === looksText(shown);

      if (!same)
        fail(lane.name + " sees something else:\n" + differences(plain(own), plain(shown)));
    }

    return shown;
  }

  /** Make an edit in somebody's copy of the room, without sending it yet. */
  function draft(lane: Lane, edit: Edit, own: DesignFile, next: DesignFile): Sent {
    const patch = lane.app.diffReplica(lane.room, next, opId(lane));
    const deltas = lane.app.captureUndoEntry(lane.room, patch);
    lane.past.push({ deltas, without: own, with: next, since: revision });
    lane.future = [];
    note(edit.name);

    return { lane, patch, name: edit.name };
  }

  function stepBack(
    lane: Lane,
    forward: boolean,
  ): { readonly sent: Sent; readonly entry: Entry } | undefined {
    const entry = (forward ? lane.future : lane.past).pop();

    if (entry === undefined) return undefined;
    const { patch, inverse } = lane.app.buildUndoPatch(lane.room, entry.deltas, opId(lane));
    (forward ? lane.past : lane.future).push({ ...entry, deltas: inverse });
    const name = forward ? "redo" : "undo";
    note(name);

    return { entry, sent: { lane, patch, name } };
  }

  const drafted = (lane: Lane, name: string) => {
    const own = lane.app.normalizeReplica(lane.room);
    const edit = randomEdit(own, random, name, lane.version < oldest ? lane.version : oldest);
    const next = edit?.apply(own);

    return edit === undefined || next === undefined || next === own
      ? undefined
      : { edit, own, next };
  };

  /** Several people edit at once, and their edits arrive in any order. */
  function together(step: number): void {
    const pair = random.chance(0.6);
    const active = pair ? lanes.slice(0, 2) : lanes;
    const start = server;
    const applied: { readonly lane: Lane; readonly edit: Edit }[] = [];

    const queues = active.map((lane) => {
      const queue: Sent[] = [];

      for (let count = 0; count < (pair ? 1 : 3); count += 1) {
        const back = !pair && random.chance(0.3) ? stepBack(lane, random.chance(0.3)) : undefined;
        let sent = back?.sent;

        if (sent === undefined) {
          const made = drafted(lane, ["new", lane.name, step, count].join("-"));

          if (made === undefined) continue;
          sent = draft(lane, made.edit, made.own, made.next);
          applied.push({ lane, edit: made.edit });
        }

        lane.room = lane.app.applyPatch(lane.room, sent.patch);
        queue.push(sent);
      }

      return queue;
    });

    trail.push("at once:");

    // Everybody goes back to what the room confirmed, as a rebase does.
    const confirmed = new Map(
      lanes.map((lane) => [
        lane,
        lane.version < shaderLinkVersion ? replicaForOlderApp(start) : start,
      ]),
    );

    for (const lane of lanes) lane.room = confirmed.get(lane) ?? start;

    while (queues.some((queue) => queue.length > 0)) {
      const sent = random.pick(queues.filter((queue) => queue.length > 0))?.shift();

      if (sent !== undefined) deliver(sent, lanes);
    }

    const shown = compare(undefined);

    if (pair) checkOrders(shown, applied);
    local = shown;
  }

  /** Each value comes from the same edits in some order. */
  function checkOrders(shown: DesignFile, applied: readonly { readonly edit: Edit }[]): void {
    const results = [
      ...orders(applied),
      // One person can end the change of the other, for example with a reset of the same instance.
      ...applied.map((single) => [single]),
    ].map((order) => looks(order.reduce((file, { edit }) => edit.apply(file) ?? file, local)));

    for (const [key, look] of looks(shown)) {
      const options = results.flatMap((result) => result.get(key) ?? []);

      if (options.length < results.length) continue;

      for (const [field, value] of look) {
        const known = options.map((option) => option.get(field));

        if (!known.includes(value))
          fail(key + "." + field + " is " + value + ", but local files have " + known.join(" or "));
      }
    }
  }

  let last: Lane | undefined;

  for (let step = 0; step < steps; step += 1) {
    // People often make a few edits in a row.
    const lane: Lane | undefined = random.chance(0.6) ? (last ?? lanes[0]) : random.pick(lanes);
    last = lane;

    if (lane === undefined) break;

    if (random.chance(0.05)) {
      // A new connection starts with a full copy, which went through the saved format.
      lane.room = lane.version < shaderLinkVersion ? replicaForOlderApp(server) : server;
      trail.push(lane.name + " reconnects");
      compare(undefined);
    }

    if (random.chance(0.2)) {
      together(step);
      continue;
    }

    if (random.chance(0.25)) {
      const forward = random.chance(0.4);
      const back = stepBack(lane, forward);

      if (back === undefined) continue;
      const { entry, sent } = back;
      // Otherwise the undo has to keep what someone else changed since, also in a deleted token.
      const alone = entry.since >= lane.others;
      deliver(sent, lanes);
      const shown = compare(undefined);
      const wanted = forward ? entry.with : entry.without;

      if (alone && lane.version >= colorLinkVersion && !sameFile(shown, wanted))
        fail("The " + sent.name + " differs from a local file:\n" + differences(shown, wanted));
      local = shown;
      continue;
    }

    const made = drafted(lane, ["new", lane.name, step].join("-"));

    if (made === undefined) continue;
    const colors = looks(local);
    deliver(draft(lane, made.edit, made.own, made.next), lanes);
    const expected = made.edit.apply(local);
    local = compare(lane.version >= colorLinkVersion ? expected : undefined);

    if (expected !== undefined && looksText(local) !== looksText(expected))
      fail("The room looks different from the local file:\n" + differences(local, expected));

    const { keepsColors } = made.edit;

    if (keepsColors === undefined) continue;
    const now = looks(local);

    for (const [key, look] of colors)
      if (
        (keepsColors === "all" || keepsColors === key) &&
        text(JSON.stringify([...look])) !== text(JSON.stringify([...(now.get(key) ?? [])]))
      )
        fail("Another color on " + key);
  }

  return { edits, trail };
}
