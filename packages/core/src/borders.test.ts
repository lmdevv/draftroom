import { Effect } from "effect";
import { expect, test } from "vitest";
import {
  addBorderSide,
  borderInsets,
  borderOutsets,
  borderSpace,
  paintedBorder,
} from "./borders.ts";
import {
  collectSelectionColors,
  encodeStyles,
  fromSheet,
  LayerId,
  newLayer,
  paintEdits,
  pasteStyles,
  readDesign,
  replaceSelectionColor,
  savedStyles,
  visibleStroke,
  writeDesign,
  type Border,
  type ShaderSurface,
} from "./index.ts";

const widths = (border: Border) => [
  border.width,
  border.sides?.right.width,
  border.sides?.bottom.width,
  border.sides?.left.width,
];

const edge = (width: number, color: string) => ({ width, color, style: "dashed" as const });

test("a border gains top, bottom, left and right, then switches between one edge and four", () => {
  let border: Border = { color: "#000000", width: 0, placement: "outside" };
  const seen: unknown[] = [];

  for (let press = 0; press < 6; press += 1) {
    const next = addBorderSide(border);
    border = next.border;
    seen.push([next.side, ...widths(border)]);
  }

  expect(seen).toEqual([
    ["top", 1, 0, 0, 0],
    ["bottom", 1, 0, 1, 0],
    ["left", 1, 0, 1, 1],
    ["right", 1, 1, 1, 1],
    ["top", 1, undefined, undefined, undefined],
    ["top", 1, 1, 1, 1],
  ]);
  expect(border.placement).toBe("outside");
});

test("a new side copies the first side that is there, and shows a hidden border", () => {
  const border: Border = {
    ...edge(5, "#112233"),
    enabled: false,
    sides: { right: edge(3, "#445566"), bottom: edge(0, "#000000"), left: edge(4, "#778899") },
  };

  const bottom = addBorderSide(border).border;
  expect(bottom.sides?.bottom).toEqual(edge(5, "#112233"));
  expect(bottom.sides?.left).toEqual(edge(4, "#778899"));
  expect(bottom.enabled).toBe(true);

  const top = addBorderSide({ ...bottom, width: 0 }).border;
  expect([top.width, top.color]).toEqual([5, "#112233"]);
});

const stubShader: ShaderSurface = () => ({
  backgroundImage: "none",
  backgroundSize: "auto",
  backgroundOrigin: "border-box",
});

test("hiding one border side omits its CSS, zeroes its inset/outset, skips selection colors, and round-trips", () => {
  const border: Border = {
    width: 10,
    color: "#112233",
    style: "solid",
    visible: false,
    sides: {
      right: { width: 0, color: "#000000" },
      bottom: { width: 6, color: "#445566", style: "double" },
      left: { width: 8, color: "#778899", style: "dotted" },
    },
  };

  expect(paintedBorder(border)).toEqual({
    borderBottom: "6px double #445566",
    borderLeft: "8px dotted #778899",
  });
  expect(borderInsets(border)).toEqual({ top: 0, right: 0, bottom: 6, left: 8 });
  expect(borderOutsets({ ...border, placement: "outside" })).toEqual({
    top: 0,
    right: 0,
    bottom: 6,
    left: 8,
  });
  expect(borderInsets({ ...border, placement: "center" })).toEqual({
    top: 0,
    right: 0,
    bottom: 3,
    left: 4,
  });
  expect(borderSpace(border).borderWidth).toBe("0px 0px 6px 8px");

  // Hiding every side turns visibleStroke off while keeping stored dimensions.
  const allHidden: Border = {
    ...border,
    sides: {
      right: { width: 0, color: "#000000" },
      bottom: { width: 6, color: "#445566", style: "double", visible: false },
      left: { width: 8, color: "#778899", style: "dotted", visible: false },
    },
  };

  expect(visibleStroke(allHidden)).toBeUndefined();
  expect(borderInsets(allHidden)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });

  // Adding a missing side keeps top hidden, makes the added side visible, and rejoining clears visible.
  const withRight = addBorderSide(border).border;
  expect(withRight.visible).toBe(false);
  expect(withRight.sides?.right).toEqual({ width: 10, color: "#112233", style: "solid" });
  const rejoined = addBorderSide(withRight).border;
  expect(rejoined.sides).toBeUndefined();
  expect("visible" in rejoined).toBe(false);

  const box = { x: 0, y: 0, width: 200, height: 100 };
  const rect = { ...newLayer(LayerId.make("card"), "Rectangle", box), border };

  // Old files without visible read unchanged and round-trip cleanly.
  const legacyBorder: Border = {
    width: 4,
    color: "#112233",
    sides: {
      right: { width: 4, color: "#445566" },
      bottom: { width: 4, color: "#445566" },
      left: { width: 4, color: "#445566" },
    },
  };

  const legacyDoc = fromSheet({
    version: 1,
    name: "Legacy",
    layers: [{ ...newLayer(LayerId.make("old"), "Rectangle", box), border: legacyBorder }],
  });

  const legacyRoundTrip = Effect.runSync(readDesign(Effect.runSync(writeDesign(legacyDoc))));
  expect(legacyRoundTrip).toEqual(legacyDoc);
  expect("visible" in (legacyRoundTrip.pages[0].layers[0]?.border ?? {})).toBe(false);

  // Round-trip hidden side through document persistence and style transfer.
  const doc = fromSheet({ version: 1, name: "HiddenSide", layers: [rect] });
  expect(Effect.runSync(readDesign(Effect.runSync(writeDesign(doc))))).toEqual(doc);

  const other = newLayer(LayerId.make("other"), "Rectangle", box);

  const pasted = Effect.runSync(
    pasteStyles(
      { version: 1, name: "Paste", layers: [other] },
      new Set([other.id]),
      Effect.runSync(encodeStyles(rect)),
    ),
  );

  expect(pasted.layers[0]?.border).toEqual(border);

  // savedStyles, selection colors, and color replacement ignore hidden top side.
  const styles = savedStyles(rect, undefined, undefined, {
    shader: stubShader,
    fontFamily: () => "sans-serif",
  });

  expect(styles.has("border-top")).toBe(false);
  expect(styles.has("border-top-color")).toBe(false);
  expect(styles.get("border-bottom-color")).toBe("#445566");
  expect(styles.get("border-left-color")).toBe("#778899");

  const colors = collectSelectionColors([rect]).map((entry) => entry.color);
  expect(colors).not.toContain("#112233");
  expect(colors).toContain("#445566");
  expect(colors).toContain("#778899");

  const replacedTop = replaceSelectionColor([rect], "#112233", "#ff0000");
  expect(replacedTop.size).toBe(0);

  // Sampling directly onto a hidden top side restores its visibility.
  const sampled = paintEdits([rect], "stroke", "#00aa55");
  const nextBorder = sampled.get(rect.id)?.border;
  expect(nextBorder?.color).toBe("#00aa55");
  expect(nextBorder?.visible).toBeUndefined();
});
