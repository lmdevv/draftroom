import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  LayerId,
  applyMatrix,
  decomposeOrthogonal,
  fromSheet,
  invertOrthogonal,
  layerFlipCss,
  layerMatrix,
  layerSvgTransform,
  layerTransformCss,
  matrixDeterminant,
  mulMatrix,
  newLayer,
  normalizeAngle,
  parseLayerTransformCss,
  readDesign,
  writeDesign,
  type Layer,
} from "./index.ts";

it.effect(
  "round-trips flipX and flipY through design serialization and defaults legacy files",
  () =>
    Effect.gen(function* () {
      const plain = newLayer(LayerId.make("plain"), "Rectangle", {
        x: 10,
        y: 20,
        width: 80,
        height: 40,
      });

      const flipped: Layer = {
        ...newLayer(LayerId.make("flipped"), "Text", { x: 120, y: 20, width: 100, height: 32 }),
        rotation: 90,
        flipX: true,
        flipY: false,
      };

      const both: Layer = {
        ...newLayer(LayerId.make("both"), "Frame", { x: 240, y: 20, width: 100, height: 100 }),
        flipX: true,
        flipY: true,
      };

      const file = fromSheet({ version: 1, name: "Flips", layers: [plain, flipped, both] });
      const reopened = yield* readDesign(yield* writeDesign(file));
      assert.deepEqual(reopened, file);
      assert.isUndefined(reopened.pages[0].layers[0]?.flipX);
      assert.isUndefined(reopened.pages[0].layers[0]?.flipY);
      assert.equal(reopened.pages[0].layers[1]?.flipX, true);
      assert.equal(reopened.pages[0].layers[1]?.flipY, false);
      assert.equal(reopened.pages[0].layers[2]?.flipX, true);
      assert.equal(reopened.pages[0].layers[2]?.flipY, true);
    }),
);

it("preserves orthogonal algebra and CSS / SVG serialization round trips", () => {
  const samples = [
    { rotation: 0, flipX: false, flipY: false },
    { rotation: 45, flipX: false, flipY: false },
    { rotation: 0, flipX: true, flipY: false },
    { rotation: 0, flipX: false, flipY: true },
    { rotation: 30, flipX: true, flipY: false },
    { rotation: 135, flipX: true, flipY: true },
  ];

  for (const sample of samples) {
    const css = layerTransformCss(sample);
    assert.deepEqual(parseLayerTransformCss(css), sample);

    const m = layerMatrix(sample);
    const inv = invertOrthogonal(m);
    const pt = { x: 17, y: -23 };
    const back = applyMatrix(inv, applyMatrix(m, pt));
    assert.closeTo(back.x, pt.x, 1e-9);
    assert.closeTo(back.y, pt.y, 1e-9);

    const expectedDet = (sample.flipX ? -1 : 1) * (sample.flipY ? -1 : 1);
    assert.closeTo(matrixDeterminant(m), expectedDet, 1e-9);

    const decomposed = decomposeOrthogonal(m);
    const rebuilt = layerMatrix(decomposed);
    assert.closeTo(rebuilt.a, m.a, 1e-9);
    assert.closeTo(rebuilt.b, m.b, 1e-9);
    assert.closeTo(rebuilt.c, m.c, 1e-9);
    assert.closeTo(rebuilt.d, m.d, 1e-9);
  }

  assert.equal(layerTransformCss({ rotation: 0 }), "rotate(0deg)");
  assert.isUndefined(layerFlipCss({ flipX: false, flipY: false }));
  assert.equal(layerFlipCss({ flipX: true }), "scale(-1, 1)");
  assert.equal(layerFlipCss({ flipY: true }), "scale(1, -1)");
  assert.equal(layerFlipCss({ flipX: true, flipY: true }), "scale(-1, -1)");

  assert.deepEqual(parseLayerTransformCss("scaleX(-1)"), {
    rotation: 0,
    flipX: true,
    flipY: false,
  });
  assert.deepEqual(parseLayerTransformCss("scaleY(-1)"), {
    rotation: 0,
    flipX: false,
    flipY: true,
  });
  assert.deepEqual(parseLayerTransformCss("scale(-1, 1) rotate(90deg)"), {
    rotation: -90,
    flipX: true,
    flipY: false,
  });
  assert.deepEqual(parseLayerTransformCss("matrix(-1, 0, 0, 1, 0, 0)"), {
    rotation: 0,
    flipX: true,
    flipY: false,
  });
  assert.isUndefined(parseLayerTransformCss("scale(2, 1)"));
  assert.isUndefined(parseLayerTransformCss("skewX(15deg)"));

  assert.equal(normalizeAngle(360), 0);
  assert.equal(normalizeAngle(-90), 270);
  assert.equal(
    layerSvgTransform({ rotation: 90, flipX: true, width: 100, height: 60 }, 10, 20),
    "translate(10 20) translate(50 30) rotate(90) scale(-1 1) translate(-50 -30)",
  );

  // Flipping twice equals identity for any angle.
  const m = layerMatrix({ rotation: 37, flipX: true, flipY: false });
  const flipXMat = { a: -1, b: 0, c: 0, d: 1 };
  const twice = mulMatrix(flipXMat, mulMatrix(flipXMat, m));
  assert.closeTo(twice.a, m.a, 1e-9);
  assert.closeTo(twice.b, m.b, 1e-9);
  assert.closeTo(twice.c, m.c, 1e-9);
  assert.closeTo(twice.d, m.d, 1e-9);
});
