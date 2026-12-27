import { describe, expect, it } from "vitest";
import { ColorTokenId, imageStyle, type ImageFill } from "@draftroom/core";
import { importBackgrounds, maxImportedFills, type BackgroundCss } from "./import-backgrounds.ts";
import { imageUrlLabel } from "./import-remote-images.ts";

const photo: ImageFill = {
  kind: "image",
  src: "data:image/png;base64,iVBORw0KGgo=",
  width: 200,
  height: 200,
  fit: "cover",
};

const red = "linear-gradient(#ff0000, #ff0000)";

const blue = "linear-gradient(#0000ff, #0000ff)";

const fade = "linear-gradient(90deg, #ff0000, #0000ff)";

const picture = 'url("' + photo.src + '")';

const plain: BackgroundCss = {
  image: "none",
  blendMode: "",
  size: "auto",
  position: "0% 0%",
  repeat: "repeat",
  clip: "border-box",
};

function read(css: Partial<BackgroundCss>, overColor = true, padded = false) {
  return importBackgrounds(
    { ...plain, ...css },
    {
      overColor,
      box: { width: 200, height: 100 },
      padded,
      loadImage: (url) => (url === photo.src ? photo : undefined),
    },
  );
}

const fills = (css: Partial<BackgroundCss>) => read(css).paints?.map((row) => row.fill);

describe("CSS backgrounds as fills", () => {
  it("leaves out placed boxes instead of stretching them over the layer", () => {
    const squares = read({
      image: red + ", " + blue,
      size: "50px 50px",
      position: "0px 0px, 100% 100%",
      repeat: "no-repeat",
    });

    expect(squares).toMatchObject({ paints: [], skipped: true });
    expect(read({ image: fade, size: "50px" })).toMatchObject({ paints: [], skipped: true });

    // One entry is out of place, the others stay.
    const mixed = read({ image: red + ", " + blue, size: "50px, auto", repeat: "no-repeat" });
    expect(mixed.paints?.map((row) => row.fill)).toEqual(["#0000ff"]);
    expect(mixed.skipped).toBe(true);
    expect(read({ image: fade, position: "10px 0px", repeat: "no-repeat" }).skipped).toBe(true);
  });

  it.each([
    { size: "auto" },
    { size: "100% 100%" },
    { size: "200px 100px" },
    { size: "100%", position: "center" },
    { size: "cover", position: "right bottom" },
    { size: "initial", position: "initial", repeat: "initial" },
  ])("keeps a gradient that covers the box with %o", (css) => {
    expect(read({ image: fade, ...css })).toMatchObject({ skipped: false });
    expect(fills({ image: fade, ...css })).toHaveLength(1);
  });

  it("leaves out backgrounds past the limit without splitting the lists again for each one", () => {
    const count = 20_000;
    const repeated = (value: string) => Array.from({ length: count }, () => value).join(", ");
    const started = performance.now();

    const long = read({
      image: "none, " + repeated(fade),
      size: repeated("auto"),
      position: repeated("0% 0%"),
      repeat: repeated("repeat"),
    });

    // Splitting per entry takes over a minute here.
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(long.paints).toHaveLength(maxImportedFills);
    expect(long.skipped).toBe(true);

    const full = Array.from({ length: maxImportedFills }, () => fade).join(", ");
    expect(read({ image: full + ", none" })).toMatchObject({ skipped: false });
  });

  it("says when padding cuts a background off", () => {
    const list = { image: red + ", " + blue, clip: "content-box, border-box" };
    expect(read(list, true, true)).toMatchObject({ paints: [{ fill: "#0000ff" }], skipped: true });
    expect(read(list, true, false)).toMatchObject({ skipped: false });
    expect(read({ ...list, clip: "border-box, padding-box" }, true, true).skipped).toBe(false);
    expect(read({ image: picture, clip: "content-box" }, false, true).skipped).toBe(true);
    expect(read({ image: fade, clip: "content-box" }, false, true).skipped).toBe(true);

    // The color behind the images follows the last entry.
    expect(read({ clip: "content-box" }, true, true).skipped).toBe(true);
    expect(read({ clip: "content-box" }, false, true).skipped).toBe(false);
    expect(read({ image: "none, none", clip: "border-box, content-box" }, true, true).skipped).toBe(
      true,
    );
  });

  it("keeps one flat color whose tiles join, but not a striped one", () => {
    expect(read({ image: red, size: "20px 20px" })).toMatchObject({ skipped: false });
    expect(fills({ image: red, size: "20px 20px" })).toEqual(["#ff0000"]);
    expect(fills({ image: red, size: "20px 100%", repeat: "repeat-x" })).toEqual(["#ff0000"]);
    expect(fills({ image: red, size: "20px 20px", repeat: "repeat-x" })).toEqual([]);
    expect(fills({ image: red, size: "20px 20px", repeat: "space" })).toEqual([]);
    expect(fills({ image: red, size: "0px 0px" })).toEqual([]);
  });

  it("repeats a short list of blend modes and matches it to the original entries", () => {
    const modes = (css: Partial<BackgroundCss>) =>
      read(css).paints?.map((row) => row.fillBlendMode);

    const image = [red, blue, red].join(", ");
    expect(modes({ image, blendMode: "multiply, screen" })).toEqual([
      "multiply",
      "screen",
      "multiply",
    ]);

    // The first entry is left out, so the second keeps the second mode.
    expect(
      modes({
        image,
        blendMode: "multiply, screen, darken",
        size: "5px, auto",
        repeat: "no-repeat",
      }),
    ).toEqual(["screen"]);
    expect(read({ image, blendMode: "plus-lighter" })).toMatchObject({ invalidBlend: true });
  });

  it("darkens a photo with a color above it", () => {
    const image = "linear-gradient(rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0.5)), " + picture;
    const shaded = read({ image, size: "cover", position: "center" }, false);
    expect(shaded).toMatchObject({ skipped: false, failedImage: undefined });
    expect(shaded.paints).toEqual([
      { fill: "#000000", fillEnabled: true, fillOpacity: 0.5 },
      { fill: photo, fillEnabled: true, fillOpacity: 1 },
    ]);
  });

  it("notices a picture that is placed, repeated or sized in another way", () => {
    const image = red + ", " + picture;
    expect(read({ image, size: "auto, cover", position: "center" }).skipped).toBe(false);
    expect(read({ image, size: "auto, cover", position: "left top" }).skipped).toBe(true);
    expect(read({ image, size: "auto, 100% 100%" }).skipped).toBe(false);
    expect(read({ image, size: "contain", position: "center" }).skipped).toBe(true);
    expect(read({ image, size: "contain", position: "center", repeat: "no-repeat" }).skipped).toBe(
      false,
    );
    expect(read({ image })).toMatchObject({ skipped: true, paints: [{}, { fill: photo }] });
    expect(fills({ image, size: "auto, 40px 40px" })).toEqual(["#ff0000"]);
  });

  it("fills the layer with a picture that is sized to the box in pixels", () => {
    const image = red + ", " + picture;
    const exact = read({ image, size: "auto, 200px 100px", position: "0px 0px" });
    expect(exact).toMatchObject({ skipped: false, paints: [{}, { fill: { fit: "fill" } }] });
    expect(read({ image, size: "auto, 200px 60px" }).skipped).toBe(true);

    expect(read({ image: picture, size: "200px 100px" }, false)).toMatchObject({
      skipped: false,
      imageFit: "fill",
    });
    expect(read({ image: picture, size: "50px 50px" }, false).skipped).toBe(true);
  });

  it.each(["200px 100px", "100% 100px", "200.3px 99.8px"])(
    "keeps a picture that %s stretches over its whole box",
    (size) => {
      const css = { image: red + ", " + picture, size: "auto, " + size, position: "0px 0px" };
      expect(read(css)).toMatchObject({ skipped: false });
      expect(fills(css)).toEqual(["#ff0000", { ...photo, fit: "fill" }]);
      expect(read({ image: picture, size }, false)).toMatchObject({ skipped: false });

      // The same size is not the whole box once the picture is moved.
      expect(read({ ...css, position: "0px 0px, 10px 0px" }).skipped).toBe(true);
    },
  );

  it("leaves a single background without a color to the caller", () => {
    expect(read({ image: fade }, false)).toMatchObject({ paints: undefined, skipped: false });
    expect(read({ image: picture }, false)).toMatchObject({ paints: undefined, skipped: false });
    expect(read({ image: fade, size: "50px" }, false)).toMatchObject({
      paints: undefined,
      skipped: true,
    });
  });

  it("reports an unavailable picture once and never by its data", () => {
    const missing = read({ image: red + ', url("https://example.test/a%2Cb.png")' });
    expect(missing.paints).toBeUndefined();
    expect(imageUrlLabel(missing.failedImage ?? "")).toBe("a,b.png");
    expect(imageUrlLabel(photo.src)).toBe("embedded image");
  });

  it("keeps every fill when a picture address holds a lone parenthesis", () => {
    const src = "https://example.com/beach%20(1.png";

    const stacked = importBackgrounds(
      { ...plain, image: 'url("' + src + '"), ' + fade, size: "cover, auto", position: "center" },
      {
        overColor: false,
        box: { width: 200, height: 200 },
        padded: false,
        loadImage: (url) => (url === src ? photo : undefined),
      },
    );

    expect(stacked.paints).toMatchObject([
      { fill: { kind: "image" } },
      { fill: { kind: "linear" } },
    ]);
  });

  it("reads the color token and the faded picture that copied code writes", () => {
    const sea = ColorTokenId.make("sea");
    const ink = "color-mix(in srgb, var(--color-sea, #22646F) 40%, transparent)";
    const faded = imageStyle({ ...photo, crop: { x: 0.1, y: 0, width: 0.8, height: 1 } }, 0.5);

    const copied = importBackgrounds(
      {
        image: [faded.backgroundImage, "linear-gradient(" + ink + ", " + ink + ")"].join(", "),
        blendMode: "multiply, normal",
        size: "cover, auto",
        position: "center",
        repeat: "no-repeat",
        clip: "border-box",
      },
      {
        overColor: false,
        box: undefined,
        padded: false,
        loadImage: () => undefined,
        token: (css) => (css.includes("--color-sea,") ? sea : undefined),
      },
    );

    expect(copied).toMatchObject({
      linked: { index: 1, token: sea },
      skipped: false,
      failedImage: undefined,
      paints: [
        { fill: { kind: "image", crop: { x: 0.1 } }, fillOpacity: 0.5, fillBlendMode: "multiply" },
        { fill: "#22646f", fillOpacity: 0.4 },
      ],
    });
  });
});
