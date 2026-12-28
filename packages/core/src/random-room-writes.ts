import { Predicate, Schema, Struct } from "effect";
import { readRows } from "./collab-fills.ts";
import type { LayerRecord, Replica } from "./collab-schema.ts";
import type { LayerId } from "./model.ts";
import type { DesignFile } from "./pages.ts";

/**
 * Who wrote each value of a room last, for a test of undo.
 *
 * An undo may take back what the same person wrote. It must not touch a value that someone else
 * wrote last, except that a link to a returned color token comes back where that token left it.
 */

/** Every value that a person can write, by a name that stays when its neighbors change. */
type Values = ReadonlyMap<string, string>;

type JsonObject = { readonly [name: string]: Schema.Json };

/** What the test never changes about an item of a list, so that it names the item. */
const nameOfItem = new Map([
  ["shadows", "blur"],
  ["stops", "opacity"],
]);

const linkPrefix = "follows ";

const isObject = (value: Schema.Json): value is JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value);

const isList = (value: Schema.Json): value is Schema.JsonArray => Array.isArray(value);

const writeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const asJson = Schema.decodeUnknownSync(Schema.Json);

/** A color and the token that it follows are one value. The color beside a link says nothing. */
function addValues(name: string, value: Schema.Json, values: Map<string, string>): void {
  if (isList(value)) {
    const [, list = ""] = /\.(\w+)$/.exec(name) ?? [];
    const key = nameOfItem.get(list);

    for (const [index, item] of value.entries()) {
      if (list === "runs" && isObject(item)) {
        // Someone can split a run, so each character has values of its own.
        const { start, end, ...style } = item;

        for (let at = Number(start); at < Number(end); at += 1)
          addValues(name + "." + String(at), style, values);
      } else {
        const id = key !== undefined && isObject(item) ? item[key] : index;
        addValues(name + "." + writeJson(id ?? index), item, values);
      }
    }

    return;
  }

  if (!isObject(value)) {
    values.set(name, writeJson(value));

    return;
  }

  const { colorTokens } = value;
  const linked = colorTokens !== undefined && isObject(colorTokens) ? colorTokens : {};

  for (const [field, item] of Object.entries(value)) {
    if (field === "colorToken" || field === "fillToken" || field === "colorTokens") continue;

    const token = field === "color" ? value["colorToken"] : value["fillToken"];

    if ((field === "color" || field === "fill") && token !== undefined)
      values.set(name + "." + field, linkPrefix + writeJson(token));
    else addValues(name + "." + field, item, values);
  }

  for (const [slot, token] of Object.entries(linked))
    values.set(name + "." + slot, linkPrefix + writeJson(token));
}

const fillFields = [
  "fill",
  "fillToken",
  "fillStack",
  "fillEnabled",
  "fillOpacity",
  "fillBlendMode",
] as const;

/** These follow from the values of other layers. */
const isDerived = ({ fields }: LayerRecord) =>
  fields.sourceNodeId !== undefined ||
  fields.instanceOf !== undefined ||
  fields.variantOf !== undefined ||
  fields.variantId !== undefined;

/** What the parts of instances show, by the names of the overrides that would hold it. */
function shownInParts({ pages }: DesignFile): Values {
  const values = new Map<string, string>();

  for (const { layers } of pages) {
    const around = new Map<LayerId, readonly LayerId[]>();

    for (const layer of layers) {
      const outer = layer.parent === null ? [] : (around.get(layer.parent) ?? []);
      around.set(layer.id, layer.instanceOf === undefined ? outer : [...outer, layer.id]);
      const { fill, fillToken, fillStack, shadows, typography, runs } = layer;

      const shown = {
        ...Struct.pick(layer, ["border", "outline", "textStroke"]),
        fill: {
          fill,
          ...(fillToken !== undefined && { fillToken }),
          ...(fillStack !== undefined && { fillStack }),
        },
        ...(shadows !== undefined && { shadows: { shadows } }),
        ...(typography !== undefined && { typography: { typography } }),
        ...(runs !== undefined && { runs }),
      };

      // The instance itself is stored under the ID of its main component.
      const names = [
        ...(layer.instanceOf === undefined ? [] : [layer.id + " " + layer.instanceOf]),
        ...(layer.sourceNodeId === undefined
          ? []
          : outer.map((instance) => instance + " " + String(layer.sourceNodeId))),
      ];

      for (const name of names) addValues("part " + name, asJson(shown), values);
    }
  }

  return values;
}

/** The values of a room that people write themselves. */
function writtenValues(room: Replica): Values {
  const values = new Map<string, string>();

  // Nothing reads the colors beside an alias. The memory of an ended one is not a value.
  for (const { id, order: _order, ended: _ended, ...token } of Object.values(room.colorTokens))
    addValues(
      "token " + id,
      asJson(token.alias === undefined ? token : Struct.omit(token, ["value", "overrides"])),
      values,
    );

  for (const page of Object.values(room.pages))
    addValues("page " + page.id, asJson({ fill: page.fill ?? null }), values);

  const derived = new Set<LayerId>();

  for (const record of Object.values(room.layers)) {
    let above: LayerRecord | undefined = record;

    for (const seen = new Set<LayerId>(); above !== undefined && !seen.has(above.id);) {
      seen.add(above.id);

      if (isDerived(above)) derived.add(record.id);
      above = above.parent === null ? undefined : room.layers[above.parent];
    }
  }

  for (const record of Object.values(room.layers)) {
    if (!record.alive) continue;
    const { id, fields } = record;
    const { overrides = {} } = fields;

    for (const [slot, override] of Object.entries(overrides))
      addValues("part " + id + " " + slot, asJson(override), values);

    if (derived.has(id)) continue;

    addValues(
      "layer " + id,
      asJson({
        ...Struct.omit(fields, [...fillFields, "overrides"]),
        parent: record.parent,
        page: record.pageId,
      }),
      values,
    );

    for (const { id: fill, paint } of readRows(record).rows)
      addValues("layer " + id + " fill " + fill, asJson(paint), values);
  }

  return values;
}

const colorTokenOf = (value: string | undefined) =>
  value?.startsWith(linkPrefix) === true
    ? value.slice(linkPrefix.length).replaceAll('"', "")
    : undefined;

/** The value belongs to a list whose items a test can add, remove, move or split. */
const isListed = (name: string) =>
  /\.(?:shadows|stops|runs)\./.test(name) || /^part .*\.fillStack\./.test(name);

type Ended = {
  readonly token: string;
  readonly left: string | undefined;
  /** Who made the link. */
  readonly by: string | undefined;
};

/** What an undo or a redo does. An undo that crosses other edits on its way overwrites them. */
type Step = {
  readonly by: string;
  readonly undoes: boolean;
  /** The undo saw every edit before it. */
  readonly current: boolean;
  /** The tokens that the undone edit deleted. Someone else can have deleted the same one. */
  readonly deleted: readonly string[];
  /** The tokens that this change deletes, also ones that are gone already. */
  readonly deletes: readonly string[];
  /** A change that writes links itself, as apps from before version 7 do. */
  readonly spellsLinks: boolean;
  /**
   * The person's own room without and with the change, if others changed the room at the same time.
   * Two people can write the same value, and then the room shows only the first one.
   */
  readonly own?: { readonly before: Replica; readonly after: Replica };
  /** The document that the room shows. */
  readonly shown: (room: Replica) => DesignFile;
};

/** The values that one change writes, without the links that the room ends for a deleted token. */
function ownWrites(
  { before, after }: NonNullable<Step["own"]>,
  { spellsLinks }: Pick<Step, "spellsLinks">,
): Values {
  const was = writtenValues(before);

  return new Map(
    [...writtenValues(after)].filter(([name, value]) => {
      const former = was.get(name);
      const token = colorTokenOf(former);

      const endedByRoom =
        !spellsLinks &&
        token !== undefined &&
        Object.values(after.colorTokens).some(({ id, alive }) => id === token && !alive);

      return former !== value && !endedByRoom;
    }),
  );
}

export type RoomWrites = {
  /**
   * @param wanted - The room after the same change if every color token were still there.
   * @returns What is wrong with this change of the room, if anything.
   */
  readonly change: (
    before: Replica,
    after: Replica,
    wanted: Replica,
    step: Step,
  ) => readonly string[];
  /** How many links came back, and how many stayed away because it was not clear where they were. */
  readonly links: { returned: number; unclear: number };
};

/** Follow a room from the start and check every undo in it. */
export function trackWrites(): RoomWrites {
  const writers = new Map<string, string>();
  const ended = new Map<string, Ended>();
  // Ended links of values that are gone. Someone who did not see that can write the value again.
  const removed = new Map<string, Ended>();
  // Links that a value had at some time. An undo can go back to one whose token is deleted.
  const followed = new Set<string>();
  const undone = new Set<string>();
  // The value that each person left. Others can change it and bring it back.
  const left = new Map<string, string>();
  // Tokens that an app from before version 7 deleted. It writes every color itself, so the room does
  // not know which links ended, and a color that someone chose meanwhile is gone.
  const spelled = new Set<string>();
  const links = { returned: 0, unclear: 0 };

  function change(before: Replica, after: Replica, wanted: Replica, step: Step): readonly string[] {
    const [was, is] = [writtenValues(before), writtenValues(after)];
    const asked = wanted === after ? is : writtenValues(wanted);

    for (const [name, value] of was) {
      const token = colorTokenOf(value);

      if (token !== undefined) followed.add(name + " " + token);
    }

    const wrote = step.own === undefined ? new Map<string, string>() : ownWrites(step.own, step);

    const problems: string[] = [];

    const returned = new Set<string>(
      Object.values(after.colorTokens).flatMap(({ id, alive }) =>
        alive && before.colorTokens[id]?.alive === false ? [id] : [],
      ),
    );

    const alive = new Set<string>(
      Object.values(after.colorTokens).flatMap((token) => (token.alive ? [token.id] : [])),
    );

    // Without its token, an instance can need an override for a color that it only showed before.
    const [parts, leftInParts] = Object.values(before.colorTokens).some(
      (token) => token.alive && !alive.has(token.id),
    )
      ? [shownInParts(step.shown(before)), shownInParts(step.shown(after))]
      : [new Map<string, string>(), new Map<string, string>()];

    const checksLinks = step.undoes && !step.spellsLinks;

    for (const [name, link] of checksLinks ? ended : []) {
      if (!returned.has(link.token) || was.get(name) !== link.left || !is.has(name)) continue;

      if (colorTokenOf(is.get(name)) === link.token) links.returned += 1;
      else if (isListed(name) || spelled.has(link.token)) links.unclear += 1;
      else problems.push(name + " did not get its link to " + link.token + " back");
    }

    for (const [name, value] of is) {
      const former = was.get(name);
      const late = colorTokenOf(asked.get(name));

      // A link can arrive after its token went.
      if (late !== undefined && !alive.has(late))
        ended.set(name, { token: late, left: value, by: step.by });

      if (former === value) {
        if (wrote.get(name) === value) {
          writers.set(name, step.by);
          left.set(name + " " + step.by, value);
        }

        continue;
      }

      const token = colorTokenOf(value);
      const writer = writers.get(name);
      const earlier = former === undefined ? removed.get(name) : undefined;

      if (earlier?.left === value && step.own && writtenValues(step.own.before).get(name) === value)
        ended.set(name, earlier);

      removed.delete(name);
      const [lost, link] = [colorTokenOf(former), ended.get(name)];
      const comesBack = token !== undefined && returned.has(token) && link?.token === token;

      if (checksLinks && token !== undefined && returned.has(token) && former !== undefined) {
        const wentBack = undone.has(name) && followed.has(name + " " + token);

        if (link?.token !== token && writer !== step.by && !wentBack && !spelled.has(token))
          problems.push(name + " got a link to " + token + " that it did not have");
      } else if (
        step.undoes &&
        step.current &&
        !comesBack &&
        former !== undefined &&
        writer !== undefined &&
        writer !== step.by &&
        (lost === undefined || alive.has(lost)) &&
        left.get(name + " " + step.by) !== former &&
        !step.deleted.some((id) => name === "token " + id + ".alive")
      )
        problems.push(name + " by " + writer + " went from " + former + " to " + value);

      const author = link?.token === token && token !== undefined ? link?.by : step.by;

      if (author === undefined) writers.delete(name);
      else writers.set(name, author);
      left.set(name + " " + step.by, value);

      if (step.undoes) undone.add(name);
      else undone.delete(name);

      const gone =
        late ?? lost ?? (former === undefined ? colorTokenOf(parts.get(name)) : undefined);

      if (gone !== undefined && token === undefined && !alive.has(gone))
        ended.set(name, {
          token: gone,
          left: value,
          by: late === undefined ? writer : step.by,
        });
      else if (former !== undefined || link?.left !== value) ended.delete(name);
    }

    for (const [name, value] of was)
      if (!is.has(name)) {
        const token = colorTokenOf(value);
        const shown = leftInParts.get(name);

        // An instance drops an override that only had the link. Someone can add one there again.
        if (token !== undefined && !alive.has(token) && shown !== undefined)
          ended.set(name, { token, left: shown, by: writers.get(name) });
        else {
          const link = ended.get(name);

          if (link !== undefined) removed.set(name, link);

          ended.delete(name);
        }

        writers.delete(name);
      }

    for (const former of [ended, removed])
      for (const [name, { token }] of former) if (alive.has(token)) former.delete(name);

    for (const token of alive) spelled.delete(token);

    if (step.spellsLinks) for (const token of step.deletes) spelled.add(token);

    return problems;
  }

  return { change, links };
}
