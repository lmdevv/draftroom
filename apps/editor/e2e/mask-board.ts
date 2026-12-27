import { LayerId, newLayer, type Layer, type OtherStyles } from "@draftroom/core";

const leftHalf = "linear-gradient(to right, black 50%, transparent 50%)";

const topHalf = "linear-gradient(to bottom, black 50%, transparent 50%)";

/** Two by two pixels: the top left and the bottom right one are opaque. */
const checker =
  "url(data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGNgYGD4z4AE/gMADwMB/5OV1yAAAAAASUVORK5CYII=)";

const masks: readonly (readonly [name: string, styles: OtherStyles])[] = [
  ["Intersect", { "mask-image": leftHalf + ", " + topHalf, "mask-composite": "intersect" }],
  ["Exclude", { "mask-image": leftHalf + ", " + topHalf, "mask-composite": "exclude" }],
  ["Subtract", { "mask-image": leftHalf + ", " + topHalf, "mask-composite": "subtract" }],
  [
    "Image and gradient",
    {
      "mask-image": checker + ", " + leftHalf,
      "mask-composite": "intersect",
      "mask-size": "100% 100%",
    },
  ],
  ["Tiny image", { "mask-image": checker, "mask-size": "100% 100%" }],
  ["Added", { "mask-image": leftHalf + ", " + topHalf }],
];

const board: Layer = {
  ...newLayer(LayerId.make("masks"), "Frame", {
    x: 20,
    y: 20,
    width: 24 + masks.length * 96,
    height: 120,
  }),
  name: "Masks",
  fill: "#ffffff",
};

/** One artboard with a masked frame for every way to combine masks, each with a word in it. */
export const maskBoard: readonly Layer[] = [
  board,
  ...masks.flatMap(([name, otherStyles], index): readonly Layer[] => {
    const cell: Layer = {
      ...newLayer(
        LayerId.make("mask-" + String(index)),
        "Frame",
        { x: 24 + index * 96, y: 20, width: 80, height: 80 },
        board.id,
      ),
      name,
      fill: "#dc2626",
      otherStyles,
    };

    const word: Layer = {
      ...newLayer(
        LayerId.make("word-" + String(index)),
        "Text",
        { x: 4, y: 8, width: 72, height: 20 },
        cell.id,
      ),
      name: "Word " + String(index),
      text: "Word" + String(index),
      fontSize: 12,
      fill: "#ffffff",
    };

    return [cell, word];
  }),
];

/** The word inside each mask. */
export const maskWords: readonly string[] = masks.map((_mask, index) => "Word" + String(index));

/** Names of the masks that a PDF can only show as an image. */
export const drawnMasks: readonly string[] = masks.flatMap(([name]) =>
  name === "Added" ? [] : [name],
);
