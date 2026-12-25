import { ImageFill } from "@draftroom/core";
import { assert, describe, expect, it } from "vitest";
import { cropImage, imageBox } from "./image-fill.ts";

const fixturePng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOwqj7yHwAE5QJ5Vx2pCwAAAABJRU5ErkJggg==";

type Rect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type Size = {
  readonly width: number;
  readonly height: number;
};

function makeFill(width: number, height: number, fit: ImageFill["fit"], crop?: Rect): ImageFill {
  if (crop === undefined) {
    return ImageFill.make({ kind: "image", src: fixturePng, width, height, fit });
  }

  return ImageFill.make({ kind: "image", src: fixturePng, width, height, fit, crop });
}

function expectRectCloseTo(actual: Rect, expected: Rect, precision = 6): void {
  expect(actual.x).toBeCloseTo(expected.x, precision);
  expect(actual.y).toBeCloseTo(expected.y, precision);
  expect(actual.width).toBeCloseTo(expected.width, precision);
  expect(actual.height).toBeCloseTo(expected.height, precision);
}

function expectCentered(rect: Rect, box: Size, precision = 6): void {
  expect(rect.x + rect.width / 2).toBeCloseTo(box.width / 2, precision);
  expect(rect.y + rect.height / 2).toBeCloseTo(box.height / 2, precision);
}

describe("imageBox", () => {
  it("covers the viewport while preserving aspect ratio and centering overflow", () => {
    const landscape = makeFill(400, 200, "cover");
    const squareBox = { width: 100, height: 100 };
    const wideInSquare = imageBox(landscape, squareBox);
    expectRectCloseTo(wideInSquare, { x: -50, y: 0, width: 200, height: 100 });
    expect(wideInSquare.width / wideInSquare.height).toBeCloseTo(2, 6);
    expectCentered(wideInSquare, squareBox);

    const portrait = makeFill(200, 400, "cover");
    const wideBox = { width: 200, height: 100 };
    const tallInWide = imageBox(portrait, wideBox);
    expectRectCloseTo(tallInWide, { x: 0, y: -150, width: 200, height: 400 });
    expect(tallInWide.width / tallInWide.height).toBeCloseTo(0.5, 6);
    expectCentered(tallInWide, wideBox);

    const widescreen = makeFill(1600, 900, "cover");
    const largeSquare = { width: 300, height: 300 };
    const fractional = imageBox(widescreen, largeSquare);
    expectRectCloseTo(fractional, {
      x: -350 / 3,
      y: 0,
      width: 1600 / 3,
      height: 300,
    });
    expect(fractional.width / fractional.height).toBeCloseTo(16 / 9, 6);
    expectCentered(fractional, largeSquare);

    const matched = imageBox(makeFill(600, 300, "cover"), wideBox);
    expectRectCloseTo(matched, { x: 0, y: 0, width: 200, height: 100 });
  });

  it("contains the image inside the viewport while preserving aspect ratio and centering", () => {
    const landscape = makeFill(400, 200, "contain");
    const squareBox = { width: 100, height: 100 };
    const letterboxed = imageBox(landscape, squareBox);
    expectRectCloseTo(letterboxed, { x: 0, y: 25, width: 100, height: 50 });
    expect(letterboxed.width / letterboxed.height).toBeCloseTo(2, 6);
    expectCentered(letterboxed, squareBox);

    const portrait = makeFill(200, 400, "contain");
    const wideBox = { width: 200, height: 100 };
    const pillarboxed = imageBox(portrait, wideBox);
    expectRectCloseTo(pillarboxed, { x: 75, y: 0, width: 50, height: 100 });
    expect(pillarboxed.width / pillarboxed.height).toBeCloseTo(0.5, 6);
    expectCentered(pillarboxed, wideBox);

    const oddRatio = makeFill(700, 300, "contain");
    const oddContained = imageBox(oddRatio, squareBox);
    expectRectCloseTo(oddContained, {
      x: 0,
      y: 200 / 7,
      width: 100,
      height: 300 / 7,
    });
    expect(oddContained.width / oddContained.height).toBeCloseTo(7 / 3, 6);
    expectCentered(oddContained, squareBox);
  });

  it("stretches to the full viewport bounds in fill mode", () => {
    expectRectCloseTo(imageBox(makeFill(800, 200, "fill"), { width: 120, height: 360 }), {
      x: 0,
      y: 0,
      width: 120,
      height: 360,
    });
    expectRectCloseTo(imageBox(makeFill(150, 600, "fill"), { width: 320, height: 80 }), {
      x: 0,
      y: 0,
      width: 320,
      height: 80,
    });
  });

  it("uses normalized crop coordinates over fit mode and scales them with the viewport", () => {
    const crop = { x: -0.25, y: 0.1, width: 1.5, height: 1.2 };

    for (const fit of ["cover", "contain", "fill"] as const) {
      const fill = makeFill(800, 200, fit, crop);
      expectRectCloseTo(imageBox(fill, { width: 200, height: 100 }), {
        x: -50,
        y: 10,
        width: 300,
        height: 120,
      });
      expectRectCloseTo(imageBox(fill, { width: 400, height: 250 }), {
        x: -100,
        y: 25,
        width: 600,
        height: 300,
      });
    }
  });
});

describe("cropImage", () => {
  it("keeps a cover image fixed in size and canvas position across single-edge and corner crops", () => {
    const fill = makeFill(400, 200, "cover");
    const before = { width: 100, height: 100 };
    const beforeBox = imageBox(fill, before);

    const cornerAfter = { width: 60, height: 50 };
    const cornerOffset = { x: 15, y: 20 };
    const cornerCropped = cropImage(fill, before, cornerAfter, cornerOffset);

    expect(cornerCropped.kind).toBe("image");
    expect(cornerCropped.src).toBe(fill.src);
    expect(cornerCropped.width).toBe(fill.width);
    expect(cornerCropped.height).toBe(fill.height);
    expect(cornerCropped.fit).toBe(fill.fit);
    assert.isDefined(cornerCropped.crop);
    expectRectCloseTo(cornerCropped.crop, {
      x: -65 / 60,
      y: -0.4,
      width: 200 / 60,
      height: 2,
    });

    const cornerBox = imageBox(cornerCropped, cornerAfter);
    expectRectCloseTo(cornerBox, {
      x: beforeBox.x - cornerOffset.x,
      y: beforeBox.y - cornerOffset.y,
      width: beforeBox.width,
      height: beforeBox.height,
    });
    expect(cornerBox.width / cornerBox.height).toBeCloseTo(2, 6);

    const edgeCases = [
      { after: { width: 70, height: 100 }, offset: { x: 0, y: 0 } },
      { after: { width: 70, height: 100 }, offset: { x: 30, y: 0 } },
      { after: { width: 100, height: 60 }, offset: { x: 0, y: 0 } },
      { after: { width: 100, height: 75 }, offset: { x: 0, y: 25 } },
    ];

    for (const edge of edgeCases) {
      const cropped = cropImage(fill, before, edge.after, edge.offset);
      const afterBox = imageBox(cropped, edge.after);
      expectRectCloseTo(afterBox, {
        x: beforeBox.x - edge.offset.x,
        y: beforeBox.y - edge.offset.y,
        width: beforeBox.width,
        height: beforeBox.height,
      });
    }
  });

  it("preserves the pre-crop painted box for contain and fill images without rescaling", () => {
    const contain = makeFill(400, 200, "contain");
    const containBefore = { width: 100, height: 100 };
    const containBox = imageBox(contain, containBefore);

    const trimmedToImage = cropImage(
      contain,
      containBefore,
      { width: 100, height: 50 },
      { x: 0, y: 25 },
    );

    expectRectCloseTo(imageBox(trimmedToImage, { width: 100, height: 50 }), {
      x: 0,
      y: 0,
      width: 100,
      height: 50,
    });

    const containInterior = cropImage(
      contain,
      containBefore,
      { width: 45, height: 30 },
      { x: 20.5, y: 32.25 },
    );

    expectRectCloseTo(imageBox(containInterior, { width: 45, height: 30 }), {
      x: containBox.x - 20.5,
      y: containBox.y - 32.25,
      width: containBox.width,
      height: containBox.height,
    });

    const stretched = makeFill(400, 200, "fill");
    const fillBefore = { width: 100, height: 200 };
    const fillAfter = { width: 60, height: 120 };
    const fillCropped = cropImage(stretched, fillBefore, fillAfter, { x: 10, y: 35 });
    expectRectCloseTo(imageBox(fillCropped, fillAfter), {
      x: -10,
      y: -35,
      width: 100,
      height: 200,
    });
  });

  it("reveals clipped cover overflow and supports expanding beyond image bounds with negative offsets", () => {
    const fill = makeFill(400, 200, "cover");
    const before = { width: 100, height: 100 };

    const partial = cropImage(fill, before, { width: 150, height: 100 }, { x: -30, y: 0 });
    assert.isDefined(partial.crop);
    expectRectCloseTo(partial.crop, {
      x: -20 / 150,
      y: 0,
      width: 200 / 150,
      height: 1,
    });
    expectRectCloseTo(imageBox(partial, { width: 150, height: 100 }), {
      x: -20,
      y: 0,
      width: 200,
      height: 100,
    });

    const fullReveal = cropImage(fill, before, { width: 200, height: 100 }, { x: -50, y: 0 });
    expectRectCloseTo(imageBox(fullReveal, { width: 200, height: 100 }), {
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    });

    const padded = cropImage(fill, before, { width: 240, height: 140 }, { x: -65, y: -20 });
    expectRectCloseTo(imageBox(padded, { width: 240, height: 140 }), {
      x: 15,
      y: 20,
      width: 200,
      height: 100,
    });
  });

  it("composes repeated crops without scaling or drift and matches an equivalent single crop", () => {
    const initial = makeFill(1600, 900, "cover");
    const startBox = { width: 320, height: 240 };
    const startPainted = imageBox(initial, startBox);

    const steps = [
      { after: { width: 137, height: 83 }, offset: { x: 37.5, y: 29.25 } },
      { after: { width: 91, height: 67 }, offset: { x: 19.75, y: 11.5 } },
      { after: { width: 113, height: 79 }, offset: { x: -12.5, y: -8.25 } },
      { after: { width: 73, height: 49 }, offset: { x: 24.25, y: 17.5 } },
    ];

    let currentFill = initial;
    let currentBox: Size = startBox;
    let totalOffsetX = 0;
    let totalOffsetY = 0;

    for (const step of steps) {
      currentFill = cropImage(currentFill, currentBox, step.after, step.offset);
      currentBox = step.after;
      totalOffsetX += step.offset.x;
      totalOffsetY += step.offset.y;

      const painted = imageBox(currentFill, currentBox);
      expectRectCloseTo(painted, {
        x: startPainted.x - totalOffsetX,
        y: startPainted.y - totalOffsetY,
        width: startPainted.width,
        height: startPainted.height,
      });
      expect(painted.width / painted.height).toBeCloseTo(16 / 9, 6);
    }

    const direct = cropImage(initial, startBox, currentBox, {
      x: totalOffsetX,
      y: totalOffsetY,
    });

    assert.isDefined(currentFill.crop);
    assert.isDefined(direct.crop);
    expectRectCloseTo(currentFill.crop, direct.crop);
    expectRectCloseTo(imageBox(currentFill, currentBox), imageBox(direct, currentBox));
  });

  it("round-trips back to the original painted box after cropping in and expanding back out", () => {
    const startBox = { width: 210, height: 150 };
    const midBox = { width: 95, height: 63 };
    const offset = { x: 42.5, y: 31.25 };

    for (const fit of ["cover", "contain", "fill"] as const) {
      const initial = makeFill(700, 300, fit);
      const beforePainted = imageBox(initial, startBox);
      const narrowed = cropImage(initial, startBox, midBox, offset);
      const restored = cropImage(narrowed, midBox, startBox, { x: -offset.x, y: -offset.y });
      expectRectCloseTo(imageBox(restored, startBox), beforePainted);
    }
  });

  it("preserves the resized painted image when cropping again after a normal layer resize", () => {
    const initial = makeFill(400, 200, "cover");

    const firstCrop = cropImage(
      initial,
      { width: 200, height: 100 },
      { width: 100, height: 80 },
      { x: 20, y: 10 },
    );

    assert.isDefined(firstCrop.crop);
    const snapshot = { ...firstCrop.crop };

    const resizedBox = { width: 250, height: 200 };
    const paintedAfterResize = imageBox(firstCrop, resizedBox);
    expectRectCloseTo(paintedAfterResize, { x: -50, y: -25, width: 500, height: 250 });

    const secondBox = { width: 140, height: 110 };
    const secondOffset = { x: 35, y: 40 };
    const secondCrop = cropImage(firstCrop, resizedBox, secondBox, secondOffset);

    expectRectCloseTo(imageBox(secondCrop, secondBox), {
      x: paintedAfterResize.x - secondOffset.x,
      y: paintedAfterResize.y - secondOffset.y,
      width: paintedAfterResize.width,
      height: paintedAfterResize.height,
    });
    expect(firstCrop.crop).toEqual(snapshot);
  });

  it("keeps the painted box unchanged for a zero-offset crop at the same viewport size", () => {
    const box = { width: 180, height: 120 };
    const uncropped = makeFill(400, 200, "cover");
    const cropped = makeFill(400, 200, "cover", { x: -0.3, y: 0.15, width: 1.6, height: 1.25 });

    for (const fill of [uncropped, cropped]) {
      const unchanged = cropImage(fill, box, box, { x: 0, y: 0 });
      expectRectCloseTo(imageBox(unchanged, box), imageBox(fill, box));
    }
  });
});
