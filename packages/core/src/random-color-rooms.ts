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
  changePage,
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
  PageId,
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
  type ColorTokenRecord,
  type ComponentCommand,
  type DesignFile,
  type FillPaint,
  type Layer,
  type OpId,
  type RegisterDelta,
  Replica,
  SyncPatch,
} from "./index.ts";
import { layerModes } from "./model.ts";
import { CONTENT_SLOTS_ROOM_VERSION, RoomVersion, svgPanelsVersion } from "./room-version.ts";
import type { Random } from "./random-layers.ts";
import { trackWrites } from "./random-room-writes.ts";
import { setShaderColorSlot, shaderColorSlotValue } from "./shaders.ts";

/**
 * Random edits with color tokens, made by several people in one room that stays open.
 *
 * The same edits run in a plain local file. Whatever a room stores beside a link, everybody has to
 * see what the local file shows. Every copy of the room stores the same, also one that was saved,
 * and an undo leaves alone what someone else wrote last.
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

/** Sends what an app from before version 7 does: every link that it ends or gives back. */
const olderApp: RoomApp = {
  ...app,
  diffReplica: (before: Replica, after: DesignFile, opId: OpId) =>
    deletingColorsLast(explicitPatch(before, diffReplica(before, after, opId))),
  buildUndoPatch: (room, deltas, opId) => {
    const { patch, inverse } = buildUndoPatch(room, deltas, opId);

    return { patch: deletingColorsLast(explicitPatch(room, patch)), inverse };
  },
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

function mapPages(
  file: DesignFile,
  revise: (page: DesignFile["pages"][number]) => DesignFile["pages"][number],
): DesignFile {
  const [first, ...rest] = file.pages;

  return { ...file, pages: [revise(first), ...rest.map(revise)] };
}

function reviseLayer(
  file: DesignFile,
  target: LayerId,
  revise: (layer: Layer) => Layer,
): DesignFile | undefined {
  if (!layersOf(file).some((layer) => layer.id === target)) return undefined;

  const next = mapPages(file, (page) => ({
    ...page,
    layers: page.layers.map((layer) => (layer.id === target ? revise(layer) : layer)),
  }));

  return settled(file, next);
}

const component = (file: DesignFile, command: ComponentCommand): DesignFile | undefined =>
  Option.getOrUndefined(Effect.runSync(Effect.option(changeComponent(file, command))));

const extraPaint = (fill: Color): FillPaint => ({ fill, fillEnabled: true, fillOpacity: 0.5 });

/** The blur names a shadow and the opacity names a stop, so a test can tell which one is which. */
const addedShadow = (blur: number, color: Color): NonNullable<Layer["shadows"]>[number] => ({
  inset: false,
  visible: true,
  x: blur * 3,
  y: blur * 5,
  blur,
  spread: 0,
  opacity: 0.6,
  color,
});

const notes = PageId.make("notes");

/** A second page with an instance, a frame for layers that move, and a token that follows another. */
function withNotes(file: DesignFile): DesignFile {
  const frame = { x: 0, y: 0, width: 300, height: 300 };
  const box = { x: 10, y: 10, width: 80, height: 40 };
  const added = changePage(file, { kind: "add", id: notes, name: "Notes" });

  const drawn = mapPages(added, (page) =>
    page.id === notes
      ? {
          ...page,
          layers: [
            newLayer(id("board"), "Frame", frame),
            { ...newLayer(id("pin"), "Rectangle", box, id("board")), fill: "#112233" },
          ],
        }
      : page,
  );

  const next = component(drawn, {
    kind: "instantiate",
    id: id("far"),
    source: id("card"),
    parent: null,
    x: 400,
    y: 0,
  });

  if (next === undefined) throw new Error("The second page refused an instance");

  const aliased = run(
    Effect.option(
      changeColorToken(
        {
          ...next,
          colorTokens: [
            ...(next.colorTokens ?? []),
            { id: tokenId("tide"), name: "Tide", value: "#008899" },
          ],
        },
        { kind: "alias", id: tokenId("tide"), target: tokenId("sea") },
      ),
    ),
  );

  if (aliased === undefined) throw new Error("The start file refused an alias");

  return changePage(aliased, { kind: "select", id: file.activePageId });
}

/** An SVG with a fill and extra fills of its own. */
function startIcon(parent: LayerId): readonly Layer[] {
  const icon: Layer = {
    ...newLayer(id("icon"), "Frame", { x: 20, y: 200, width: 60, height: 60 }, parent),
    group: true,
    fill: "#112233",
    fillEnabled: true,
    fillStack: { above: [extraPaint("#445566")], below: [extraPaint("#778899")] },
    border: { width: 2, color: "#abcdef" },
    outline: { width: 3, color: "#654321" },
    shadows: [addedShadow(4, "#101010")],
  };

  const glyph: Layer = {
    ...newLayer(id("glyph"), "Path", { x: 5, y: 5, width: 40, height: 40 }, icon.id),
    fill: "#aa0011",
    path: {
      width: 40,
      height: 40,
      closed: true,
      nodes: [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 20, y: 40 },
      ],
    },
  };

  return [icon, glyph];
}

/**
 * A component with every kind of color, a variant, a slot and an SVG, used on its own and nested.
 *
 * @param oldest - The oldest app in the room. It leaves out what this one cannot open.
 */
export function startColorRoom(oldest = ROOM_VERSION): DesignFile {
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
        { ...addedShadow(2, "#112233"), y: 1 },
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
    ...(oldest >= svgPanelsVersion ? startIcon(id("card")) : []),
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
    ...(oldest >= CONTENT_SLOTS_ROOM_VERSION
      ? [{ kind: "setContentSlot", id: id("slot"), name: "children" } as const]
      : []),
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

  const file = commands.reduce<DesignFile>(
    (made, command) => {
      const next = component(made, command);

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

  return withNotes(file);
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
      const token = random.pick(["ink", "ink", "rose", "sea", "tide"]) ?? "ink";
      file = setColor(target, place, tokenId(token))(file) ?? file;
    }
  }

  return file;
}

/** Change something other than a color in a value that holds colors. */
function resizeAt(layer: Layer, at: number, amount: number): Layer {
  const { border, shadows, outline, textStroke, typography, fill } = layer;

  if (shadows !== undefined && at === 0)
    return { ...layer, shadows: replaceAt(shadows, 0, (item) => ({ ...item, x: amount })) };

  if (border !== undefined && at === 1) return { ...layer, border: { ...border, width: amount } };

  if (border?.sides !== undefined) {
    const left = { ...border.sides.left, width: amount };

    return { ...layer, border: { ...border, sides: { ...border.sides, left } } };
  }

  if (outline !== undefined) return { ...layer, outline: { ...outline, width: amount } };

  if (textStroke !== undefined && at === 0)
    return { ...layer, textStroke: { ...textStroke, width: amount } };

  if (typography?.underline !== undefined) {
    const underline = { ...typography.underline, thickness: amount };

    return { ...layer, typography: { ...typography, underline } };
  }

  return isShaderFill(fill)
    ? { ...layer, fill: { ...fill, speed: amount / 40 } }
    : { ...layer, fillOpacity: amount / 40 };
}

/** The text that belongs to the same component or instance as another part of it. */
function wordsNear(file: DesignFile, part: LayerId): LayerId {
  const layers = layersOf(file);
  const parent = layers.find((layer) => layer.id === part)?.parent;

  return layers.find((layer) => layer.runs !== undefined && layer.parent === parent)?.id ?? part;
}

/** Add, remove, reorder or split shadows, gradient stops and text runs. */
function changeParts(layer: Layer, what: number, at: number, color: Color, serial: number): Layer {
  const { shadows = [], fill, runs = [] } = layer;

  if (what === 3) {
    const divided = runs[at % Math.max(runs.length, 1)];

    if (divided === undefined || divided.end - divided.start < 2) return layer;
    const middle = divided.start + 1;

    const halves = [
      { ...divided, end: middle },
      { ...divided, start: middle, bold: divided.bold !== true },
    ];

    return { ...layer, runs: runs.flatMap((item) => (item === divided ? halves : [item])) };
  }

  if (at === 2 && isGradient(fill)) {
    const stops =
      what === 0
        ? [...fill.stops, { position: 100, color, opacity: Math.round(1 + serial * 13) / 1000 }]
        : what === 1 && fill.stops.length > 2
          ? fill.stops.slice(1)
          : replaceAt(fill.stops, 0, (stop) => ({ ...stop, position: serial % 40 }));

    return isSortedStops(stops) ? { ...layer, fill: { ...fill, stops } } : layer;
  }

  if (what === 0) return { ...layer, shadows: [addedShadow(10 + serial / 8, color), ...shadows] };

  return { ...layer, shadows: what === 1 ? shadows.slice(1) : shadows.toReversed() };
}

const isSortedStops = (stops: readonly { readonly position: number }[]) =>
  stops.every((stop, index) => stop.position >= (stops[index - 1]?.position ?? 0));

/** Move one layer without children to the end of a frame, or of a page. */
function moved(
  file: DesignFile,
  target: LayerId,
  parent: LayerId | null,
  page: PageId | undefined,
): DesignFile | undefined {
  const layer = layersOf(file).find((item) => item.id === target);

  const goal = file.pages.find((item) =>
    parent === null ? item.id === page : item.layers.some((other) => other.id === parent),
  );

  if (layer === undefined || goal === undefined || layer.parent === parent) return undefined;

  const next = mapPages(file, (item) => {
    const rest = item.layers.filter((other) => other.id !== target);

    if (item !== goal) return rest.length === item.layers.length ? item : { ...item, layers: rest };

    const inside = new Set(parent === null ? [] : [parent]);

    for (const other of rest)
      if (other.parent !== null && inside.has(other.parent)) inside.add(other.id);

    const last =
      parent === null ? rest.length : rest.findLastIndex(({ id: at }) => inside.has(at)) + 1;

    return { ...item, layers: rest.toSpliced(last, 0, { ...layer, parent }) };
  });

  return settled(file, next);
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

  switch (random.below(30)) {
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

      if (version >= colorLinkVersion && random.chance(0.15))
        return {
          name: "remove " + token.id + " and mode dim",
          apply: (from) => {
            if (from.colorTokens?.some(({ id: known }) => known === token.id) !== true)
              return undefined;

            const left = deleteTokens(from, [{ family: "color", id: token.id }]);

            return run(Effect.option(changeTheme(left, { kind: "delete", id: dim })));
          },
        };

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
      if (tokens.length > 4) return undefined;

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

    case 21:
    case 22:
    case 23: {
      const at = random.below(3);
      const amount = 1 + random.below(40);

      return {
        name: "shape " + spot.layer.id,
        apply: (from) => reviseLayer(from, spot.layer.id, (item) => resizeAt(item, at, amount)),
      };
    }

    case 24:
    case 25: {
      const styled = random.pick(layers.filter(({ shadows }) => shadows !== undefined));
      const [what, at] = [random.below(4), random.below(3)];

      if (styled === undefined) return undefined;

      return {
        name: (["add", "remove", "turn", "split"][what] ?? "") + " a part of " + styled.id,
        apply: (from) =>
          reviseLayer(from, what === 3 ? wordsNear(from, styled.id) : styled.id, (item) =>
            changeParts(item, what, at, color, Number(/\d+/.exec(name)?.[0] ?? 0)),
          ),
      };
    }

    case 26:
    case 27: {
      const target = random.pick(["loose", "free", "pin"]) ?? "loose";
      const parent = random.pick([null, "host", "board"]) ?? null;
      const page = random.pick(file.pages.map((item) => item.id));

      return {
        name: "move " + target + " to " + (parent ?? "a page"),
        apply: (from) => moved(from, id(target), parent === null ? null : id(parent), page),
      };
    }

    case 28: {
      const target = random.chance(0.7) ? random.pick(tokens)?.id : null;

      if (token === undefined || target === undefined) return undefined;

      return {
        name: "alias " + token.id + " to " + (target ?? "nothing"),
        apply: (from) =>
          run(Effect.option(changeColorToken(from, { kind: "alias", id: token.id, target }))),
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
            const page = from.pages.find((item) =>
              item.layers.some(({ id: at }) => at === slot.id),
            );

            if (page === undefined) return undefined;
            const sheet = { version: 1 as const, name: from.name, layers: page.layers };

            return Option.getOrUndefined(
              Effect.runSync(Effect.option(commit(sheet, { kind: "add", layers: [added] }))).pipe(
                Option.map(({ layers: next }) =>
                  settled(
                    from,
                    mapPages(from, (item) => (item === page ? { ...item, layers: next } : item)),
                  ),
                ),
              ),
            );
          },
        };
      }

      if (!newLinks) return undefined;
      const painted = random.pick(file.pages.map((page) => page.id));

      return {
        name: "color the page",
        apply: (from) => {
          const follows = from.colorTokens?.find((item) => item.id === token?.id);

          const fill =
            follows === undefined
              ? { color, opacity: 1 }
              : {
                  color: tokenValue(follows, from.themeMode ?? null),
                  colorToken: follows.id,
                  opacity: 1,
                };

          return settled(
            from,
            mapPages(from, (page) => (page.id === painted ? { ...page, fill } : page)),
          );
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
      (page) => ["page " + page.id, fieldsOf(JSON.stringify({ color: page.fill?.color }))] as const,
    ),
    ...layersOf(file).map(
      (layer) =>
        [
          layer.id,
          // A layer without an opacity looks like one with all of it.
          fieldsOf(
            JSON.stringify({
              fillOpacity: 1,
              ...Struct.omit(withoutColorLinks(layer), ["overrides"]),
            }),
          ),
        ] as const,
    ),
  ]);
}

/** The file as an app shows it that cannot read every link. */
const plain = (file: DesignFile): DesignFile =>
  mapPages(file, (page) => ({
    ...page,
    layers: page.layers.map((layer) => Struct.omit(withoutColorLinks(layer), ["overrides"])),
  }));

const isList = (value: Schema.Json): value is Schema.JsonArray => Array.isArray(value);

const isObject = (value: Schema.Json): value is Schema.JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value);

/** Nothing reads the color beside a link, and an override can keep an old one there. */
function withoutLinkedColors(value: Schema.Json): Schema.Json {
  if (isList(value)) return value.map(withoutLinkedColors);

  if (!isObject(value)) return value;
  const { colorTokens } = value;
  const slots = colorTokens !== undefined && isObject(colorTokens) ? colorTokens : {};

  return Object.fromEntries(
    Object.entries(value).map(([field, item]) => {
      if (field === "color" && value["colorToken"] !== undefined) return [field, null];

      if (field === "fill" && value["fillToken"] !== undefined) return [field, null];

      if (slots[field] !== undefined) return [field, null];

      if (field === "colors" && isList(item))
        return [
          field,
          item.map((color, at) => (slots["colors." + String(at)] === undefined ? color : null)),
        ];

      return [field, withoutLinkedColors(item)];
    }),
  );
}

/** The document as far as anyone can tell. */
const readableText = (file: DesignFile) =>
  canonicalJson(withoutLinkedColors(parseJson(canonicalDesignJson(file))));

const sameFile = (a: DesignFile, b: DesignFile) => readableText(a) === readableText(b);

const looksText = (file: DesignFile) =>
  text(JSON.stringify([...looks(file)].map(([key, look]) => [key, [...look]])));

/** Two values where they start to differ. Overrides are long. */
function aroundDifference(is: string, was: string): string {
  const at = Array.from(is).findIndex((letter, index) => letter !== was[index]);
  const from = Math.max(0, (at === -1 ? is.length : at) - 80);

  return is.slice(from, from + 200) + " instead of " + was.slice(from, from + 200);
}

/** The first differences between two documents, to read in a failure. */
function differences(actual: DesignFile, expected: DesignFile): string {
  const lines: string[] = [];
  const wanted = new Map(layersOf(expected).map((layer) => [layer.id, layer]));

  for (const layer of layersOf(actual)) {
    const other = wanted.get(layer.id);
    wanted.delete(layer.id);

    for (const key of new Set([...Struct.keys(layer), ...Struct.keys(other ?? {})])) {
      const [is, was] = [text(JSON.stringify(layer[key])), text(JSON.stringify(other?.[key]))];

      if (is !== was) lines.push(layer.id + "." + key + ": " + aroundDifference(is, was));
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

  const fills = (file: DesignFile) =>
    text(JSON.stringify(file.pages.map(({ fill }) => fill ?? null)));

  if (fills(actual) !== fills(expected))
    lines.push("page fills: " + fills(actual) + " instead of " + fills(expected));

  const order = (file: DesignFile) => layersOf(file).map((layer) => layer.id);

  if (lines.length === 0)
    lines.push(
      text(JSON.stringify(order(actual))) + " instead of " + text(JSON.stringify(order(expected))),
    );

  return lines.slice(0, 6).join("\n");
}

type Entry = {
  readonly deltas: readonly RegisterDelta[];
  readonly deletes: boolean;
  /** The local file without this edit and with it. */
  readonly without: DesignFile;
  readonly with: DesignFile;
  /** How far the room was when the edit started. */
  readonly since: number;
};

const deletedTokens = ({ without, with: after }: Entry): readonly ColorTokenId[] =>
  (without.colorTokens ?? [])
    .filter((token) => !(after.colorTokens ?? []).some((left) => left.id === token.id))
    .map((token) => token.id);

type Lane = RoomMember & {
  room: Replica;
  sequence: number;
  past: Entry[];
  future: Entry[];
  /** When someone else last changed the room. */
  others: number;
};

type Sent = {
  readonly lane: Lane;
  readonly patch: SyncPatch;
  readonly name: string;
  readonly undoes?: Entry;
  /** The person's own room around the edit, if others edit at the same time. */
  readonly own?: { readonly before: Replica; readonly after: Replica };
};

const encodeRoom = Schema.encodeSync(Schema.fromJsonString(Replica));

const decodeRoom = Schema.decodeUnknownSync(Schema.fromJsonString(Replica));

const encodePatch = Schema.encodeSync(Schema.fromJsonString(SyncPatch));

const decodePatch = Schema.decodeUnknownSync(Schema.fromJsonString(SyncPatch));

/** The room as it comes back from the disk of a server or a browser. */
const reloaded = (room: Replica): Replica => decodeRoom(encodeRoom(room));

const withTokens = (room: Replica, tokens: readonly ColorTokenRecord[]): Replica => ({
  ...room,
  colorTokens: {
    ...room.colorTokens,
    ...Object.fromEntries(tokens.map((token) => [token.id, { ...token, alive: true }])),
  },
});

/** What the room stores beside its layers is not a link, so it is not in the way here. */
const storedLinks = ({ layers, pages }: Replica) =>
  JSON.stringify([
    Object.values(layers).map((layer) => Struct.omit(layer, ["ended", "kept"])),
    Object.values(pages).map((page) => page.fill ?? null),
  ]).matchAll(/"(?:colorToken|fillToken)":"([^"]+)"/g);

const orders = <Item>(items: readonly Item[]): readonly (readonly Item[])[] =>
  items.length < 2
    ? [items]
    : items.flatMap((item, index) =>
        orders(items.toSpliced(index, 1)).map((rest) => [item].concat(rest)),
      );

/** How much a run did, so that a test can tell that it did not skip everything. */
export type ColorRoomReport = {
  readonly edits: ReadonlyMap<string, number>;
  /** Links that an undo of a deletion gave back, and ones it was not sure about. */
  readonly links: { readonly returned: number; readonly unclear: number };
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
    ROOM_VERSION,
  );

  const edits = new Map<string, number>();
  let server = designToReplica(linkSome(startColorRoom(oldest), random, oldest));
  let local = normalizeReplica(server);
  // The room as a server has it that starts again from a saved copy and the patches since.
  let onDisk = reloaded(server);
  let revision = 0;
  const writes = trackWrites();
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
  function deliver(edit: Sent, receivers: readonly Lane[], current = true): void {
    const { lane, patch: sent, name, undoes, own } = edit;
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

    for (const [, token = ""] of storedLinks(server))
      if (!alive(token)) fail("The room still stores a link to " + token);

    for (const token of Object.values(server.colorTokens))
      if (token.alive && token.alias !== undefined && !alive(token.alias))
        fail(token.id + " still follows " + token.alias);

    onDisk = applyPatch(onDisk, decodePatch(encodePatch(patch)), seq);

    if (text(encodeRoom(onDisk)) !== text(encodeRoom(server)))
      fail("A saved copy of the room stores something else");

    if (random.chance(0.1)) onDisk = reloaded(server);

    const lostTokens = Object.values(before.colorTokens).filter((token) => !token.alive);
    const patchText = encodePatch(patch);

    const wanted = lostTokens.some(({ id: lost }) => patchText.includes(lost))
      ? applyPatch(withTokens(before, lostTokens), patch, seq)
      : server;

    const problems = writes.change(before, server, wanted, {
      by: lane.name,
      undoes: undoes !== undefined,
      current: current || (undoes?.deletes === true && lane.version >= colorLinkVersion),
      deleted: undoes === undefined ? [] : deletedTokens(undoes),
      deletes: patch.ops.flatMap((op) =>
        op.op === "colorToken.alive" && !op.value ? [op.id] : [],
      ),
      spellsLinks: lane.version < colorLinkVersion,
      ...(own !== undefined && { own }),
      shown: (room) => (room === server ? design : normalizeReplica(room)),
    });

    if (problems.length > 0)
      fail("The " + name + " went too far:\n" + problems.slice(0, 6).join("\n"));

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

    if (expected !== undefined && !sameFile(shown, expected))
      fail("The room differs from the local file:\n" + differences(shown, expected));

    for (const lane of lanes) {
      const own = lane.app.normalizeReplica(lane.room);

      if (
        lane.version >= colorLinkVersion &&
        text(encodeRoom(lane.room)) !== text(encodeRoom(server))
      )
        fail(lane.name + " stores something else");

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
    const deletes = edit.name.startsWith("delete ");
    lane.past.push({ deltas, deletes, without: own, with: next, since: revision });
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

    return { entry, sent: { lane, patch, name, undoes: entry } };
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

        const before = lane.room;
        lane.room = lane.app.applyPatch(before, sent.patch);
        queue.push({ ...sent, own: { before, after: lane.room } });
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

      if (sent !== undefined) deliver(sent, lanes, false);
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
      lane.room = reloaded(lane.version < shaderLinkVersion ? replicaForOlderApp(server) : server);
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
      const looked = looksText(local);
      deliver(sent, lanes);
      const shown = compare(undefined);

      if (
        forward &&
        entry.deletes &&
        lane.version >= colorLinkVersion &&
        looksText(shown) !== looked
      )
        fail("The redo of a deletion changed a color:\n" + differences(plain(shown), plain(local)));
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

  return { edits, trail, links: writes.links };
}
