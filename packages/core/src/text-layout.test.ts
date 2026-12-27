import { assert, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  automaticLineHeight,
  activePage,
  applyPatch,
  changeComponent,
  ClientId,
  commit,
  decodeLayers,
  designToReplica,
  diffReplica,
  encodeLayers,
  encodeStyles,
  fromSheet,
  indexBranches,
  LayerId,
  lineBreakPatch,
  newLayer,
  OperationSeq,
  pasteStyles,
  readDesign,
  readSheet,
  replicaToDesign,
  savedStyles,
  keepsWords,
  textWrapOf,
  typeCss,
  typographyOf,
  withSheet,
  writeDesign,
  type DesignFile,
  type Layer,
  type OpId,
  type Sheet,
} from "./index.ts";
import { encodeTypography } from "./token-values.ts";

const box = { x: 12, y: 24, width: 180, height: 96 };

const plain = newLayer(LayerId.make("title"), "Text", box);

const styled: Layer = {
  ...plain,
  textWrap: "balance",
  keepWords: true,
  verticalAlign: "middle",
  typography: { ...typographyOf(plain), lineHeight: "auto" },
};

const sheetOf = (layers: readonly Layer[]): Sheet => ({ version: 1, name: "Text", layers });

const opId = (client: string): OpId => ({
  clientId: ClientId.make(client),
  seq: OperationSeq.make(1),
});

const cssOf = (layer: Layer) =>
  savedStyles(layer, undefined, undefined, {
    shader: () => ({
      backgroundImage: "none",
      backgroundSize: "auto",
      backgroundOrigin: "border-box",
    }),
    fontFamily: (family) => family,
  });

function edit(file: DesignFile, patch: Partial<Layer>): DesignFile {
  const layers = activePage(file).layers.map((layer) => Object.assign({}, layer, patch));

  return withSheet(file, sheetOf(layers));
}

it.effect("keeps text settings in documents, copies and copied styles", () =>
  Effect.gen(function* () {
    const design = fromSheet(sheetOf([styled]));
    assert.deepEqual(yield* readDesign(yield* writeDesign(design)), design);
    assert.deepEqual(yield* decodeLayers(yield* encodeLayers([styled])), [styled]);

    const target = sheetOf([newLayer(LayerId.make("other"), "Text", box)]);
    const all = new Set(target.layers.map((layer) => layer.id));
    const pasted = yield* pasteStyles(target, all, yield* encodeStyles(styled));
    const [layer] = pasted.layers;
    assert.strictEqual(layer?.textWrap, "balance");
    assert.strictEqual(layer?.keepWords, true);
    assert.strictEqual(layer?.verticalAlign, "middle");
    assert.strictEqual(layer?.typography?.lineHeight, "auto");

    const cleared = yield* pasteStyles(pasted, all, yield* encodeStyles(plain));
    const [reset] = cleared.layers;
    assert.isDefined(reset);
    assert.isFalse("textWrap" in reset || "keepWords" in reset || "verticalAlign" in reset);
  }),
);

it.effect("leaves older documents without text settings unchanged", () =>
  Effect.gen(function* () {
    const design = fromSheet(sheetOf([plain]));
    const saved = yield* writeDesign(design);
    assert.notInclude(saved, "textWrap");
    assert.deepEqual(yield* readDesign(saved), design);
    const css = cssOf(plain);
    assert.strictEqual(css.get("line-height"), "1.1");

    for (const name of ["text-wrap", "white-space", "word-break", "align-content"])
      assert.isFalse(css.has(name));
  }),
);

it.effect("rejects text settings on other layers and unknown values", () =>
  Effect.gen(function* () {
    const rect = newLayer(LayerId.make("tile"), "Rectangle", box);

    for (const patch of [{ textWrap: "pretty" }, { keepWords: false }, { verticalAlign: "top" }]) {
      const data = JSON.stringify({ ...sheetOf([]), layers: [{ ...rect, ...patch }] });
      assert.isTrue(Schema.isSchemaError(yield* Effect.flip(readSheet(data))));
    }

    for (const patch of [{ textWrap: "stable" }, { keepWords: "on" }, { verticalAlign: "end" }]) {
      const data = JSON.stringify({ ...sheetOf([]), layers: [{ ...plain, ...patch }] });
      assert.isTrue(Schema.isSchemaError(yield* Effect.flip(readSheet(data))));
    }

    const typography = { ...typographyOf(plain), lineHeight: "normal" };
    const change = { kind: "change", edits: new Map([[plain.id, { typography }]]) } as const;
    assert.isTrue(Schema.isSchemaError(yield* Effect.flip(commit(sheetOf([plain]), change))));
  }),
);

it("renders each setting as CSS and leaves an ellipsis on one line", () => {
  const css = cssOf(styled);
  assert.strictEqual(css.get("text-wrap"), "balance");
  assert.strictEqual(css.get("word-break"), "keep-all");
  assert.strictEqual(css.get("overflow-wrap"), "normal");
  assert.strictEqual(css.get("align-content"), "safe center");
  assert.strictEqual(css.get("line-height"), "round(up, 1.2em, 2px)");
  assert.strictEqual(cssOf({ ...plain, textWrap: "none" }).get("white-space"), "pre");
  assert.strictEqual(cssOf({ ...plain, verticalAlign: "bottom" }).get("align-content"), "safe end");
  const typography = { ...typographyOf(plain), overflow: "ellipsis" as const };
  assert.isFalse(cssOf({ ...styled, typography }).has("text-wrap"));
});

it("rounds an automatic line height up to an even pixel, and writes a number in token files", () => {
  const typography = { ...typographyOf(plain), lineHeight: "auto" };
  assert.strictEqual(encodeTypography({ fontSize: 32, typography }).lineHeight, 40 / 32);
  assert.strictEqual(typeCss(typography, (family) => family).lineHeight, "round(up, 1.2em, 2px)");

  // Read from Paper on 2026-12-27.
  const heights = [16, 17, 18, 19, 20, 21, 22].map(automaticLineHeight);
  assert.deepEqual(heights, [20, 22, 22, 24, 24, 26, 28]);
});

it("replaces wrapping that an import kept in the extra CSS", () => {
  const imported: Layer = {
    ...plain,
    otherStyles: { "text-wrap": "balance", "word-spacing": "6px" },
  };

  assert.strictEqual(textWrapOf(imported), "balance");
  assert.deepEqual(lineBreakPatch(imported, { textWrap: "pretty" }), {
    textWrap: "pretty",
    otherStyles: { "word-spacing": "6px" },
  });
  assert.deepEqual(lineBreakPatch(imported, { keepWords: true }), { keepWords: true });
});

it("ignores extra CSS that is switched off", () => {
  const styles = { "text-wrap": "balance", "word-break": "keep-all" };
  const on: Layer = { ...plain, otherStyles: styles };
  const off: Layer = { ...on, otherStylesDisabled: ["text-wrap", "word-break"] };

  assert.strictEqual(textWrapOf(on), "balance");
  assert.isTrue(keepsWords(on));
  assert.strictEqual(textWrapOf(off), "normal");
  assert.isFalse(keepsWords(off));
});

it("merges text settings that several people change at once", () => {
  const file = fromSheet(sheetOf([plain]));
  const base = designToReplica(file);
  const wrap = diffReplica(base, edit(file, { textWrap: "none" }), opId("ada"));
  const align = diffReplica(base, edit(file, { verticalAlign: "bottom" }), opId("ben"));
  const words = diffReplica(base, edit(file, { keepWords: true }), opId("cal"));
  const merged = [wrap, align, words].reduce((replica, patch) => applyPatch(replica, patch), base);

  const reversed = [words, align, wrap].reduce(
    (replica, patch) => applyPatch(replica, patch),
    base,
  );

  const [layer] = activePage(replicaToDesign(merged)).layers;
  assert.strictEqual(layer?.textWrap, "none");
  assert.strictEqual(layer?.verticalAlign, "bottom");
  assert.strictEqual(layer?.keepWords, true);
  assert.deepEqual(replicaToDesign(reversed), replicaToDesign(merged));
});

it.effect("keeps an instance's own text settings when its main component changes", () =>
  Effect.gen(function* () {
    const card = newLayer(LayerId.make("card"), "Frame", box);
    const title = newLayer(LayerId.make("title"), "Text", box, card.id);
    const copy = LayerId.make("copy");
    let file = fromSheet(sheetOf([card, title]));
    file = yield* changeComponent(file, { kind: "promote", id: card.id });

    file = yield* changeComponent(file, {
      kind: "instantiate",
      id: copy,
      source: card.id,
      parent: null,
      x: 200,
      y: 40,
    });

    const slot = (design: DesignFile) =>
      indexBranches(design)(copy)?.find((layer) => layer.sourceNodeId === title.id);

    const target = slot(file);
    assert.isDefined(target);

    const change = (design: DesignFile, id: LayerId, patch: Partial<Layer>) =>
      withSheet(
        design,
        sheetOf(
          activePage(design).layers.map((layer) =>
            layer.id === id ? Object.assign({}, layer, patch) : layer,
          ),
        ),
      );

    file = change(file, title.id, { textWrap: "pretty" });
    assert.strictEqual(slot(file)?.textWrap, "pretty");
    file = change(file, target.id, { verticalAlign: "bottom" });
    file = change(file, title.id, { text: "Renamed" });
    assert.strictEqual(slot(file)?.verticalAlign, "bottom");
    assert.strictEqual(slot(file)?.text, "Renamed");
  }),
);
