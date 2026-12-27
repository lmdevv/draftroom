import { assert, describe, it } from "@effect/vitest";
import { Schema, Struct } from "effect";
import {
  applyPatch,
  buildUndoPatch,
  captureUndoEntry,
  ClientId,
  designToReplica,
  diffReplica,
  fromSheet,
  isDesign,
  LayerId,
  newLayer,
  normalizeReplica,
  OperationSeq,
  SyncPatch,
  type DesignFile,
  type Layer,
  type OpId,
  type OtherStyles,
  type Replica,
} from "./index.ts";

const card = LayerId.make("card");

const codec = Schema.fromJsonString(SyncPatch);

const encode = Schema.encodeSync(codec);

const decode = Schema.decodeSync(codec, { onExcessProperty: "error" });

/** Patches travel as JSON, and the other side refuses keys it does not know. */
const send = (patch: SyncPatch) => decode(encode(patch));

const opId = (client: string, seq: number): OpId => ({
  clientId: ClientId.make(client),
  seq: OperationSeq.make(seq),
});

type Styles = Pick<Layer, "otherStyles" | "otherStylesDisabled">;

function withStyles(design: DesignFile, styles: Styles): DesignFile {
  const [page, ...rest] = design.pages;

  const change = (layer: Layer): Layer =>
    layer.id === card
      ? { ...Struct.omit(layer, ["otherStyles", "otherStylesDisabled"]), ...styles }
      : layer;

  return { ...design, pages: [{ ...page, layers: page.layers.map(change) }, ...rest] };
}

const room = (styles: Styles) =>
  designToReplica(
    withStyles(
      fromSheet({
        version: 1,
        name: "Styles",
        layers: [newLayer(card, "Rectangle", { x: 0, y: 0, width: 80, height: 60 })],
      }),
      styles,
    ),
  );

function stylesOf(replica: Replica): Styles {
  const design = normalizeReplica(replica);
  assert.isTrue(isDesign(design));
  const layer = design.pages[0].layers.find((item) => item.id === card);
  assert.isDefined(layer);

  return Struct.pick(layer, ["otherStyles", "otherStylesDisabled"]);
}

const edit = (replica: Replica, styles: Styles, id: OpId) =>
  send(diffReplica(replica, withStyles(normalizeReplica(replica), styles), id));

const both: OtherStyles = { cursor: "pointer", "word-spacing": "6px" };

const undoOf = (before: Replica, patch: SyncPatch, after: Replica) =>
  buildUndoPatch(after, captureUndoEntry(before, patch), opId("a", 9));

const repeated = (value: string, count: number) =>
  Array.from({ length: count }, () => value).join(", ");

describe("extra CSS that two people edit at once", () => {
  it("keeps both switches when they switch off different styles", () => {
    const start = room({ otherStyles: both });
    const a = edit(start, { otherStyles: both, otherStylesDisabled: ["cursor"] }, opId("a", 1));

    const b = edit(
      start,
      { otherStyles: both, otherStylesDisabled: ["word-spacing"] },
      opId("b", 1),
    );

    for (const patches of [
      [a, b],
      [b, a],
    ])
      assert.deepEqual(
        stylesOf(patches.reduce((replica, patch) => applyPatch(replica, patch), start)),
        {
          otherStyles: both,
          otherStylesDisabled: ["cursor", "word-spacing"],
        },
      );
  });

  it("keeps both styles when they add different ones", () => {
    const start = room({});
    const a = edit(start, { otherStyles: { cursor: "pointer" } }, opId("a", 1));
    const b = edit(start, { otherStyles: { "word-spacing": "6px" } }, opId("b", 1));
    assert.deepEqual(stylesOf(applyPatch(applyPatch(start, a), b)).otherStyles, both);
  });

  it("switches a style on when it is added back after one person removed it and another switched it off", () => {
    const start = room({ otherStyles: both });
    const remove = edit(start, { otherStyles: { "word-spacing": "6px" } }, opId("a", 1));
    const off = edit(start, { otherStyles: both, otherStylesDisabled: ["cursor"] }, opId("b", 1));

    for (const patches of [
      [remove, off],
      [off, remove],
    ]) {
      const gone = patches.reduce((replica, patch) => applyPatch(replica, patch), start);
      assert.deepEqual(stylesOf(gone), { otherStyles: { "word-spacing": "6px" } });
      const back = applyPatch(gone, edit(gone, { otherStyles: both }, opId("a", 2)));
      assert.deepEqual(stylesOf(back), { otherStyles: both });
    }
  });

  it("switches a style on in a room where an older app left its switch behind", () => {
    const start = room({ otherStyles: both });

    // Older apps write both fields as a whole.
    const gone = [
      {
        op: "layer.set" as const,
        set: { field: "otherStyles" as const, value: { "word-spacing": "6px" } },
      },
      {
        op: "layer.set" as const,
        set: { field: "otherStylesDisabled" as const, value: ["cursor"] },
      },
    ].reduce(
      (replica, op, index) =>
        applyPatch(replica, send({ opId: opId("old", index + 1), ops: [{ ...op, id: card }] })),
      start,
    );

    assert.deepEqual(gone.layers[card]?.fields.otherStylesDisabled, ["cursor"]);
    assert.isUndefined(stylesOf(gone).otherStylesDisabled);

    const back = applyPatch(gone, edit(gone, { otherStyles: both }, opId("a", 1)));
    assert.deepEqual(stylesOf(back), { otherStyles: both });

    const oldBack = applyPatch(
      gone,
      send({
        opId: opId("old", 3),
        ops: [{ op: "layer.set", id: card, set: { field: "otherStyles", value: both } }],
      }),
    );

    assert.deepEqual(stylesOf(oldBack), { otherStyles: both });
  });

  it("ignores a style that no longer fits the layer", () => {
    const long: OtherStyles = {
      "clip-path": "polygon(" + repeated("10.0000% 10.0000%", 53) + ")",
      "mask-size": repeated("10.0000000000% 10.0000000000%", 8),
      "mask-position": repeated("10.0000000000% 10.0000000000%", 8),
      "mask-repeat": repeated("no-repeat no-repeat", 8),
    };

    // Each addition fits alone, but both exceed the length that one layer may hold.
    const start = room({ otherStyles: long });
    const first = { "shape-outside": "polygon(" + repeated("10.0000% 10.0000%", 11) + ")" };
    const second = { "text-shadow": repeated("0.000px 2.000px 4.000px #000000", 4) };
    const a = edit(start, { otherStyles: { ...long, ...first } }, opId("a", 1));
    const b = edit(start, { otherStyles: { ...long, ...second } }, opId("b", 1));
    const merged = stylesOf(applyPatch(applyPatch(start, a), b));
    assert.deepEqual(merged, { otherStyles: { ...long, ...first } });
  });
});

describe("undo of extra CSS in a room", () => {
  it("brings a removed style back switched off, and redo removes it again", () => {
    const start = room({ otherStyles: both, otherStylesDisabled: ["cursor"] });
    const remove = edit(start, { otherStyles: { "word-spacing": "6px" } }, opId("a", 1));
    const gone = applyPatch(start, remove);
    const undo = undoOf(start, remove, gone);
    const back = applyPatch(gone, send(undo.patch));
    assert.deepEqual(stylesOf(back), stylesOf(start));
    const redo = buildUndoPatch(back, undo.inverse, opId("a", 10));
    assert.deepEqual(stylesOf(applyPatch(back, send(redo.patch))), stylesOf(gone));
  });

  it("undoes and redoes a style that arrived switched off", () => {
    const start = room({});
    const next: Styles = { otherStyles: { cursor: "pointer" }, otherStylesDisabled: ["cursor"] };
    const paste = edit(start, next, opId("a", 1));
    const pasted = applyPatch(start, paste);
    assert.deepEqual(stylesOf(pasted), next);
    const undo = undoOf(start, paste, pasted);
    const undone = applyPatch(pasted, send(undo.patch));
    assert.deepEqual(stylesOf(undone), {});
    const redo = buildUndoPatch(undone, undo.inverse, opId("a", 10));
    assert.deepEqual(stylesOf(applyPatch(undone, send(redo.patch))), next);
  });

  it("leaves another person's switch and value alone", () => {
    const start = room({ otherStyles: both });
    const a = edit(start, { otherStyles: both, otherStylesDisabled: ["cursor"] }, opId("a", 1));

    const b = edit(
      start,
      { otherStyles: { ...both, "word-spacing": "9px" }, otherStylesDisabled: ["word-spacing"] },
      opId("b", 1),
    );

    const merged = applyPatch(applyPatch(start, a), b);
    assert.deepEqual(stylesOf(applyPatch(merged, send(undoOf(start, a, merged).patch))), {
      otherStyles: { cursor: "pointer", "word-spacing": "9px" },
      otherStylesDisabled: ["word-spacing"],
    });
  });
});
