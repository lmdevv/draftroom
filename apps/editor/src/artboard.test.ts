import { Result } from "effect";
import { assert, it } from "vitest";
import { LayerId, newLayer } from "@draftroom/core";
import { artboardGroups, customArtboard, nextArtboardX, readingOrder } from "./artboard.ts";

it("accepts every preset and only whole custom dimensions within the creation range", () => {
  for (const group of artboardGroups) {
    for (const preset of group.presets) {
      assert.isTrue(Result.isSuccess(customArtboard(preset.width, preset.height)));
    }
  }

  assert.deepEqual(
    customArtboard(1, 10000),
    Result.succeed({ name: "Artboard", width: 1, height: 10000 }),
  );

  for (const bad of [NaN, Infinity, -1, 0, 2.5, 10001]) {
    assert.deepEqual(customArtboard(bad, 200), Result.fail("width"));
    assert.deepEqual(customArtboard(200, bad), Result.fail("height"));
  }
});

it("reserves the right edge of rotated and hidden roots without counting local child offsets", () => {
  const box = { x: 0, y: 0, width: 100, height: 300 };
  const frame = newLayer(LayerId.make("frame"), "Frame", box);
  const child = newLayer(LayerId.make("child"), "Rectangle", { ...box, x: 900 }, frame.id);
  const rotated = { ...frame, rotation: 90, locked: true };
  const hidden = { ...frame, id: LayerId.make("hidden"), hidden: true, x: 155.5 };
  assert.equal(nextArtboardX([]), 0);
  assert.equal(nextArtboardX([rotated, child]), 240);
  assert.equal(nextArtboardX([rotated, child, hidden]), 296);
});

const at = (id: string, x: number, y: number) =>
  newLayer(LayerId.make(id), "Frame", { x, y, width: 100, height: 100 });

it("orders artboards by rows and then from left to right", () => {
  const ordered = readingOrder([
    at("below", 0, 17),
    at("right", 300, 0),
    at("left", 0, 16),
    at("last", 400, 30),
  ]);

  assert.deepEqual(
    ordered.map((item) => item.id),
    ["left", "right", "below", "last"],
  );
});
