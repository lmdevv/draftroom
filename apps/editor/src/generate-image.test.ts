import { describe, expect, it } from "vitest";
import { type ImageFill, LayerId, newLayer, type Layer } from "@draftroom/core";
import { changeStack, orderedFills, paintPatch, primaryIndex } from "./fill-stack.ts";
import { unchangedImage } from "./generate-image.ts";

const picture = (src: string): ImageFill => ({
  kind: "image",
  src: "data:image/png;base64," + src,
  width: 10,
  height: 10,
  fit: "cover",
});

const image = picture("AAAA");

const row = (fill: Layer["fill"]) => ({ fill, fillEnabled: true, fillOpacity: 1 });

const layer: Layer = {
  ...newLayer(LayerId.make("art"), "Rectangle", { x: 0, y: 0, width: 10, height: 10 }),
  fill: image,
  fillStack: { above: [row("#ff0000"), row("#00ff00")], below: [] },
};

describe("unchangedImage", () => {
  it("follows the image when a fill above it is removed", () => {
    const target = { layer, index: primaryIndex(layer), image };
    const removed = changeStack(layer, { kind: "remove", index: 0 });
    const current: Layer = { ...layer, ...removed?.patch };
    const found = unchangedImage([current], target);
    expect(found?.index).toBe(1);

    const fill = picture("BBBB");
    const patch = paintPatch(current, found?.index, { fill });
    expect(orderedFills({ ...current, ...patch }).map((item) => item.fill)).toEqual([
      "#00ff00",
      fill,
    ]);
  });

  it("never takes a copy of the image for the replaced one", () => {
    const twice: Layer = {
      ...layer,
      fill: image,
      fillStack: { above: [{ ...row(image), fillEnabled: false }], below: [] },
    };

    const target = { layer: twice, index: primaryIndex(twice), image };
    expect(unchangedImage([{ ...twice, name: "Renamed" }], target)?.index).toBe(1);
    expect(unchangedImage([{ ...twice, fill: picture("CCCC") }], target)).toBeUndefined();
  });

  it("finds nothing when the image was replaced", () => {
    const target = { layer, index: primaryIndex(layer), image };
    expect(unchangedImage([{ ...layer, fill: picture("CCCC") }], target)).toBeUndefined();
  });
});
