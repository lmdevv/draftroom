import { assert, describe, it } from "vitest";
import { LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { resolveSampleTargets, sampleTargetNotice } from "./eyedropper-targets.ts";

const frameId = LayerId.make("frame");

const targetId = LayerId.make("target");

const otherId = LayerId.make("other");

const makeSheet = (layers: readonly Layer[]): Sheet => ({
  version: 1,
  name: "Sample",
  layers,
});

const frame: Layer = {
  ...newLayer(frameId, "Frame", { x: 0, y: 0, width: 300, height: 200 }),
  name: "Frame",
};

const target: Layer = {
  ...newLayer(targetId, "Rectangle", { x: 20, y: 20, width: 100, height: 80 }),
  parent: frameId,
  name: "Target",
  fill: "#112233",
};

const other: Layer = {
  ...newLayer(otherId, "Rectangle", { x: 160, y: 20, width: 100, height: 80 }),
  parent: frameId,
  name: "Other",
  fill: "#445566",
};

describe("resolveSampleTargets", () => {
  it("allows unrelated layer edits and non-fill edits on the target", () => {
    const edited = makeSheet([frame, { ...target, x: 48 }, { ...other, fill: "#ff0000" }]);

    const result = resolveSampleTargets(edited, [target], "fill", 0);
    assert.isTrue(result.ok);
    assert.equal(result.layers.length, 1);
    assert.equal(result.layers[0]?.x, 48);
  });

  it("reports when a target layer is deleted, locked directly or via an ancestor, or its fill changes", () => {
    assert.deepEqual(resolveSampleTargets(makeSheet([frame, other]), [target], "fill", 0), {
      ok: false,
      reason: "deleted",
    });

    assert.deepEqual(
      resolveSampleTargets(
        makeSheet([frame, { ...target, locked: true }, other]),
        [target],
        "fill",
        0,
      ),
      { ok: false, reason: "locked" },
    );

    assert.deepEqual(
      resolveSampleTargets(
        makeSheet([{ ...frame, locked: true }, target, other]),
        [target],
        "fill",
        0,
      ),
      { ok: false, reason: "locked" },
    );

    assert.deepEqual(
      resolveSampleTargets(
        makeSheet([frame, { ...target, fill: "#aa0000" }, other]),
        [target],
        "fill",
        0,
      ),
      { ok: false, reason: "changed" },
    );

    assert.isAbove(sampleTargetNotice("deleted").length, 0);
    assert.isAbove(sampleTargetNotice("locked").length, 0);
    assert.isAbove(sampleTargetNotice("changed").length, 0);
  });
});
