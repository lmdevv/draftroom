import { describe, expect, it } from "vitest";
import { type ImageFill, LayerId, newLayer, type Layer } from "@draftroom/core";
import { changeStack, orderedFills, paintPatch, primaryIndex } from "./fill-stack.ts";
import { nameFromPrompt, unchangedImage } from "./generate-image.ts";

const picture = (src: string): ImageFill => ({
  kind: "image",
  src: "data:image/png;base64," + src,
  width: 10,
  height: 10,
  fit: "cover",
});

const image = picture("AAAA");

const row = (fill: Layer["fill"]) => ({ fill, fillEnabled: true, fillOpacity: 1 });

const single: Layer = {
  ...newLayer(LayerId.make("art"), "Rectangle", { x: 0, y: 0, width: 10, height: 10 }),
  fill: image,
};

const layer: Layer = {
  ...single,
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

    // Pasted styles can bring a hidden copy along with another image.
    const pasted = { ...twice, fill: picture("CCCC") };
    expect(unchangedImage([pasted], { layer: single, index: 0, image })).toBeUndefined();

    // Equal fills that trade places look the same, but the original paint is now the other one.
    const above: Layer = { ...twice, fillStack: { above: [row(image)], below: [] } };
    const below: Layer = { ...twice, fillStack: { above: [], below: [row(image)] } };
    expect(unchangedImage([below], { layer: above, index: 1, image })).toBeUndefined();
  });

  it("finds nothing when the image was replaced", () => {
    const target = { layer, index: primaryIndex(layer), image };
    expect(unchangedImage([{ ...layer, fill: picture("CCCC") }], target)).toBeUndefined();
  });
});

describe("nameFromPrompt", () => {
  it("derives short sentence-case names and strips leading request words", () => {
    expect(nameFromPrompt("A gold star badge", "svg")).toBe("Gold star badge");
    expect(nameFromPrompt("Create an image of harbor sunset over cliffs", "png")).toBe(
      "Harbor sunset over cliffs",
    );
    expect(nameFromPrompt("Violet orbit", "gif")).toBe("Violet orbit");
    expect(nameFromPrompt("  coral waves!\n\nSelected text\nExtra", "png")).toBe("Coral waves");
  });

  it("caps long prompts and falls back cleanly for blank or punctuation-only prompts", () => {
    expect(
      nameFromPrompt("a supercalifragilisticexpialidocious lighthouse", "png").length,
    ).toBeLessThanOrEqual(32);
    expect(nameFromPrompt("   ", "png")).toBe("Generated image");
    expect(nameFromPrompt("!!!", "gif")).toBe("Animated GIF");
    expect(nameFromPrompt("", "svg")).toBe("Generated vector");
  });
});
