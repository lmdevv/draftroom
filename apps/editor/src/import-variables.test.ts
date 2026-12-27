import {
  LayerId,
  NumberVariableId,
  PageId,
  ThemeModeId,
  ThemeTokenId,
  newLayer,
  tokenBindingProperties,
  typographyOf,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { formatCopiedCode } from "./code-export.ts";
import { indexScene } from "./geometry.ts";
import { linkVariables } from "./import-variables.ts";
import { jsxToHtml } from "./import-jsx.ts";

const id = (name: string) => ThemeTokenId.make(name);

const night = ThemeModeId.make("night");

const file: DesignFile = {
  version: 2,
  name: "Tokens",
  activePageId: PageId.make("page"),
  pages: [{ id: PageId.make("page"), name: "Page", layers: [] }],
  themeModes: [{ id: night, name: "Night" }],
  themeTokens: [
    { id: id("half"), name: "Half", kind: "opacity", value: 50 },
    { id: id("dim"), name: "Dim", kind: "opacity", value: 35 },
    { id: id("md"), name: "Medium", kind: "radius", value: 8 },
    { id: id("lg"), name: "Large", kind: "radius", value: 20 },
    {
      id: id("near"),
      name: "Near",
      kind: "spacing",
      value: 6,
      overrides: [{ modeId: night, value: 9 }],
    },
    { id: id("far"), name: "Far", kind: "spacing", value: 14 },
    { id: id("card"), name: "Card", kind: "container", value: 180 },
    { id: id("slim"), name: "Slim", kind: "container", value: 90 },
    { id: id("brand"), name: "Brand", kind: "fontFamily", value: "Inter Variable" },
    { id: id("loud"), name: "Loud", kind: "fontWeight", value: 640 },
    { id: id("body"), name: "Body", kind: "fontSize", value: 15 },
    { id: id("auto"), name: "Automatic", kind: "lineHeight", value: "auto" },
    { id: id("wide"), name: "Wide", kind: "letterSpacing", value: "2%" },
  ],
  numberVariables: [{ id: NumberVariableId.make("tall"), name: "Tall", value: 70 }],
};

const card: Layer = {
  ...newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 180, height: 70 }),
  fill: "#22646f",
  fillOpacity: 0.35,
  opacity: 0.5,
  radius: 8,
  widthSizing: { mode: "fixed", min: 90, max: 180 },
  layout: {
    direction: "column",
    align: "start",
    justify: "start",
    gap: 6,
    padding: 14,
    wrap: { enabled: true, gap: 14, align: "start" },
  },
  numberBindings: { height: NumberVariableId.make("tall") },
  tokenBindings: {
    opacity: id("half"),
    fillOpacity: id("dim"),
    radius: id("md"),
    padding: id("far"),
    gap: id("near"),
    lineGap: id("far"),
    width: id("card"),
    minWidth: id("slim"),
    maxWidth: id("card"),
  },
};

const words: Layer = {
  ...newLayer(LayerId.make("words"), "Text", { x: 0, y: 0, width: 90, height: 40 }),
  text: "Harbor",
  fill: "#112233",
  fontSize: 15,
  typography: {
    ...typographyOf({ bold: false }),
    family: "Inter Variable",
    weight: 640,
    lineHeight: "auto",
    letterSpacing: "2%",
  },
  tokenBindings: {
    fontFamily: id("brand"),
    fontWeight: id("loud"),
    fontSize: id("body"),
    lineHeight: id("auto"),
    letterSpacing: id("wide"),
  },
};

const corners: Layer = {
  ...newLayer(LayerId.make("corners"), "Rectangle", { x: 0, y: 0, width: 90, height: 40 }),
  radius: { topLeft: 8, topRight: 20, bottomRight: 0, bottomLeft: 3 },
  tokenBindings: { topLeft: id("md"), topRight: id("lg") },
};

const code = (layer: Layer, mode: "inline" | "tailwind") =>
  formatCopiedCode(indexScene({ version: 1, name: "One", layers: [layer] }), layer, mode, {
    now: new Date("2026-12-27T12:00:00Z"),
  }).code;

const decodeEntries = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
);

/** The declarations that the reader saves on the first element of pasted code. */
function declared(source: string): ReadonlyMap<string, string> {
  const html = jsxToHtml(source) ?? "";
  const saved = / data-draftroom-variables="([^"]*)"/.exec(html)?.[1] ?? "[]";

  return new Map(decodeEntries(saved.replaceAll("&quot;", '"').replaceAll("&amp;", "&")));
}

const unlinked = ({ tokenBindings: _tokens, numberBindings: _numbers, ...layer }: Layer): Layer =>
  layer;

describe("tokens in copied code", () => {
  it("covers every property that a token can drive", () => {
    const covered = [card, words, corners].flatMap((layer) =>
      Object.keys(layer.tokenBindings ?? {}),
    );

    // The other two corners work the same way.
    expect(new Set([...covered, "bottomRight", "bottomLeft"])).toEqual(
      new Set(tokenBindingProperties),
    );
  });

  it.each([
    ["card", card],
    ["words", words],
    ["corners", corners],
  ] as const)("links a pasted %s to the same tokens again", (_name, layer) => {
    for (const mode of ["inline", "tailwind"] as const) {
      const css = declared(code(layer, mode));
      expect(linkVariables(unlinked(layer), css, file), mode).toEqual(layer);
      const { themeTokens: _themeTokens, numberVariables: _variables, ...plain } = file;
      expect(linkVariables(unlinked(layer), css, plain), mode).toEqual(unlinked(layer));
    }
  });

  it("names the variables with the present value behind each", () => {
    const react = code(card, "inline");
    expect(react).toContain("borderRadius: 'var(--radius-md, 8px)'");
    expect(react).toContain("opacity: 'var(--opacity-half, 50%)'");
    expect(react).toContain("height: 'var(--number-tall, 70px)'");
    expect(react).toContain(
      "backgroundColor: 'color-mix(in srgb, #22646F var(--opacity-dim, 35%), transparent)'",
    );
    const tailwind = code(card, "tailwind");
    expect(tailwind).toContain("rounded-[var(--radius-md,8px)]");
    expect(tailwind).toContain("gap-y-[var(--spacing-near,6px)] gap-x-[var(--spacing-far,14px)]");
    expect(code(words, "tailwind")).toContain("text-[length:var(--text-body,15px)]/[");
  });

  it("links a value of another theme, but never a token that looks different", () => {
    const css = new Map([["gap", "var(--spacing-near, 9px)"]]);

    const flat: Layer = {
      ...unlinked(card),
      layout: { direction: "row", align: "start", justify: "start", gap: 9, padding: 0 },
    };

    expect(linkVariables(flat, css, file).tokenBindings).toEqual({ gap: "near" });
    expect(
      linkVariables(flat, new Map([["gap", "var(--spacing-near, 7px)"]]), file).tokenBindings,
    ).toBeUndefined();
  });
});
