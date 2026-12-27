import { assert, it } from "vitest";
import { LayerId, PageId } from "@draftroom/core";
import { colorPreview } from "./color-preview.ts";

it("publishes and clears transient layer and page previews without touching document history", () => {
  const notifications: number[] = [];

  const unsubscribe = colorPreview.subscribe(() => {
    notifications.push(notifications.length + 1);
  });

  try {
    colorPreview.clear();
    assert.isNull(colorPreview.getSnapshot());

    const layerId = LayerId.make("swatch");
    colorPreview.setLayers(new Map([[layerId, { fill: "#123456" }]]));
    const layerSnap = colorPreview.getSnapshot();
    assert.strictEqual(layerSnap?.kind, "layers");

    if (layerSnap?.kind === "layers")
      assert.strictEqual(layerSnap.edits.get(layerId)?.fill, "#123456");

    const pageId = PageId.make("page-1");
    colorPreview.setPageFill(pageId, { color: "#abcdef", opacity: 0.5 });
    const pageSnap = colorPreview.getSnapshot();
    assert.strictEqual(pageSnap?.kind, "page");

    if (pageSnap?.kind === "page")
      assert.deepEqual(pageSnap.fill, { color: "#abcdef", opacity: 0.5 });

    colorPreview.clear();
    assert.isNull(colorPreview.getSnapshot());
    assert.strictEqual(notifications.length, 3);
  } finally {
    unsubscribe();
    colorPreview.clear();
  }
});
