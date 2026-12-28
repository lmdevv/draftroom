import { describe, expect, it } from "vitest";
import { LayerId, newLayer, type Layer } from "@draftroom/core";
import { mergeBlockMargins, type BlockParent } from "./block-margins.ts";

const block = (id: string, parent: string | null, otherStyles: Layer["otherStyles"]): Layer => ({
  ...newLayer(
    LayerId.make(id),
    "Frame",
    { x: 0, y: 0, width: 200, height: 50 },
    parent === null ? null : LayerId.make(parent),
  ),
  heightSizing: { mode: "hug", min: null, max: null },
  layout: { direction: "column", align: "start", justify: "start", gap: 0, padding: 0 },
  ...(otherStyles !== undefined && { otherStyles }),
});

const parentOf = (contained: boolean, ...blocks: readonly string[]): BlockParent => ({
  contained,
  blocks: new Set(blocks.map((id) => LayerId.make(id))),
});

const margins = (layers: readonly Layer[]) =>
  Object.fromEntries(layers.map((layer) => [layer.id, layer.otherStyles ?? {}]));

const nestedParents = (contained: boolean) =>
  new Map([
    [LayerId.make("root"), parentOf(true, "outer")],
    [LayerId.make("outer"), parentOf(contained, "inner")],
    [LayerId.make("inner"), parentOf(false, "leaf")],
  ]);

describe("merging the margins of CSS blocks", () => {
  it("adds the largest and the most negative margin that meet between siblings", () => {
    const layers = [
      block("root", null, undefined),
      block("a", "root", { "margin-bottom": "30px" }),
      block("b", "root", { "margin-top": "-10px", "margin-bottom": "8px" }),
      block("c", "root", { "margin-top": "12px" }),
    ];

    const parents = new Map([[LayerId.make("root"), parentOf(true, "a", "b", "c")]]);

    expect(margins(mergeBlockMargins(layers, parents))).toEqual({
      root: {},
      a: {},
      b: { "margin-top": "20px" },
      c: { "margin-top": "12px" },
    });
  });

  it("moves the margins of nested first and last children out, unless the parent contains them", () => {
    const layers = [
      block("root", null, undefined),
      block("outer", "root", { "margin-top": "5px" }),
      block("inner", "outer", undefined),
      block("leaf", "inner", { "margin-top": "20px", "margin-bottom": "9px" }),
    ];

    expect(margins(mergeBlockMargins(layers, nestedParents(false)))).toEqual({
      root: {},
      outer: { "margin-top": "20px", "margin-bottom": "9px" },
      inner: {},
      leaf: {},
    });
    expect(margins(mergeBlockMargins(layers, nestedParents(true)))).toEqual({
      root: {},
      outer: { "margin-top": "5px" },
      inner: { "margin-top": "20px", "margin-bottom": "9px" },
      leaf: {},
    });
  });

  it("keeps a last margin in a block with a least height, unless the content is higher", () => {
    const outer = block("outer", "root", undefined);

    const layers = [
      block("root", null, undefined),
      { ...outer, heightSizing: { mode: "hug", min: 40, max: null } } as const,
      block("inner", "outer", { "margin-bottom": "9px" }),
    ];

    const merged = (outgrown: boolean) =>
      margins(
        mergeBlockMargins(
          layers,
          new Map([
            [LayerId.make("root"), parentOf(true, "outer")],
            [LayerId.make("outer"), { ...parentOf(false, "inner"), outgrown }],
          ]),
        ),
      );

    expect(merged(false)["inner"]).toEqual({ "margin-bottom": "9px" });
    expect(merged(true)["outer"]).toEqual({ "margin-bottom": "9px" });
  });
});
