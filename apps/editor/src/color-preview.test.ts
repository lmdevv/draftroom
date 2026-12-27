import { afterEach, assert, it } from "vitest";
import { LayerId } from "@draftroom/core";
import { colorPreview } from "./color-preview.ts";

const first = LayerId.make("first");

const second = LayerId.make("second");

afterEach(colorPreview.clear);

function countCalls(subscribe: (listener: () => void) => () => void) {
  const calls = { count: 0 };

  const stop = subscribe(() => {
    calls.count += 1;
  });

  return { calls, stop };
}

it("tells only the layers whose preview changed", () => {
  const one = countCalls((listener) => colorPreview.subscribeLayer(first, listener));
  const two = countCalls((listener) => colorPreview.subscribeLayer(second, listener));
  const page = countCalls(colorPreview.subscribePage);
  const kept = { fill: "#123456" };

  colorPreview.setLayers(new Map([[first, kept]]));
  assert.deepEqual(colorPreview.layer(first), kept);
  colorPreview.setLayers(
    new Map([
      [first, kept],
      [second, { fill: "#654321" }],
    ]),
  );
  assert.deepEqual([one.calls.count, two.calls.count, page.calls.count], [1, 1, 0]);

  colorPreview.clear();
  assert.isUndefined(colorPreview.layer(first));
  colorPreview.clear();
  assert.deepEqual([one.calls.count, two.calls.count], [2, 2]);

  one.stop();
  two.stop();
  page.stop();
  colorPreview.setLayers(new Map([[first, kept]]));
  assert.strictEqual(one.calls.count, 2);
});

it("shows either layers or the page", () => {
  colorPreview.setLayers(new Map([[first, { fill: "#123456" }]]));
  colorPreview.setPageFill({ color: "#abcdef", opacity: 0.5 });
  assert.isUndefined(colorPreview.layer(first));
  assert.deepEqual(colorPreview.pageFill(), { color: "#abcdef", opacity: 0.5 });
  colorPreview.setLayers(new Map([[second, { fill: "#123456" }]]));
  assert.isUndefined(colorPreview.pageFill());
});
