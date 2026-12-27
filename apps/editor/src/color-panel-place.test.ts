import { assert, it } from "vitest";
import { placePanel, type Box } from "./color-panel-place.ts";

const size = { width: 530, height: 290 };

const view = { width: 1440, height: 900 };

const hides = (at: { left: number; top: number }, box: Box) =>
  at.left < box.left + box.width &&
  at.left + size.width > box.left &&
  at.top < box.top + box.height &&
  at.top + size.height > box.top;

it("sits beside the side panel that holds the swatch", () => {
  const anchor = { left: 1220, top: 400, width: 20, height: 20 };
  const right = { side: "right", box: { left: 1200, top: 48, width: 240, height: 852 } } as const;
  const left = { side: "left", box: { left: 0, top: 48, width: 240, height: 852 } } as const;
  assert.deepEqual(placePanel(size, { view, anchor, panel: right, avoid: [] }), {
    left: 660,
    top: 388,
  });
  assert.deepEqual(
    placePanel(size, { view, anchor: { ...anchor, left: 20 }, panel: left, avoid: [] }),
    { left: 250, top: 388 },
  );
});

it("leaves the edited text and its toolbar visible wherever there is room", () => {
  for (const left of [260, 500, 800, 1000])
    for (const top of [60, 300, 500, 780]) {
      const text = { left, top, width: 180, height: 60 };
      const toolbar = { left: left - 60, top: Math.max(8, top - 50), width: 300, height: 40 };
      const anchor = { left: left + 100, top: toolbar.top + 10, width: 20, height: 20 };
      const at = placePanel(size, { view, anchor, avoid: [text, toolbar] });
      assert.isFalse(hides(at, text), "text at " + String([left, top]));
      assert.isFalse(hides(at, toolbar), "toolbar at " + String([left, top]));
    }
});

it("stays inside the window, also when it is small", () => {
  const small = { width: 374, height: 380 };

  const at = placePanel(small, {
    view: { width: 390, height: 700 },
    anchor: { left: 300, top: 690, width: 20, height: 20 },
    avoid: [{ left: 0, top: 600, width: 390, height: 100 }],
  });

  assert.strictEqual(at.left, 8);
  assert.isAtMost(at.top + small.height, 692);
  assert.isAtLeast(at.top, 8);
});
