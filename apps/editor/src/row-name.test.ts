import { assert, describe, it } from "vitest";
import { LayerId, newLayer, type Layer } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { nextRenameTarget, visibleEditableRows } from "./row-name.tsx";

const box = { x: 0, y: 0, width: 100, height: 60 };

const id = (name: string) => LayerId.make(name);

function frame(name: string, parent: LayerId | null = null, extra?: Partial<Layer>): Layer {
  return { ...newLayer(id(name), "Frame", box, parent), name, ...extra };
}

function rect(name: string, parent: LayerId | null = null, extra?: Partial<Layer>): Layer {
  return { ...newLayer(id(name), "Rectangle", box, parent), name, ...extra };
}

describe("row-name navigation", () => {
  const outer = frame("outer");
  const child = rect("child", outer.id);
  const locked = frame("locked", null, { locked: true });
  const inLocked = rect("in-locked", locked.id);
  const hidden = frame("hidden", null, { hidden: true });
  const inHidden = rect("in-hidden", hidden.id);
  const tail = rect("tail");

  const scene = indexScene({
    version: 1,
    name: "Tree",
    layers: [outer, child, locked, inLocked, hidden, inHidden, tail],
  });

  it("collects visible editable rows in tree order and skips folded, locked, and hidden branches", () => {
    assert.deepEqual(visibleEditableRows(scene, new Set()), [outer.id, child.id, tail.id]);
    assert.deepEqual(visibleEditableRows(scene, new Set([outer.id])), [outer.id, tail.id]);
  });

  it("skips the parts of a component copy, whose names come from the component", () => {
    const copy = frame("copy");
    const part = frame("part", copy.id, { sourceNodeId: id("main-part") });
    const own = rect("own", part.id);
    const layers = [outer, copy, part, own, tail];
    const copied = indexScene({ version: 1, name: "Copies", layers });
    assert.deepEqual(visibleEditableRows(copied, new Set()), [outer.id, copy.id, own.id, tail.id]);
    assert.equal(nextRenameTarget(copied, new Set(), copy.id, 1), own.id);
  });

  it("steps forward and backward with wrap-around across visible editable rows", () => {
    const open = new Set<LayerId>();
    assert.equal(nextRenameTarget(scene, open, outer.id, 1), child.id);
    assert.equal(nextRenameTarget(scene, open, child.id, 1), tail.id);
    assert.equal(nextRenameTarget(scene, open, tail.id, 1), outer.id);
    assert.equal(nextRenameTarget(scene, open, outer.id, -1), tail.id);
    assert.equal(nextRenameTarget(scene, open, tail.id, -1), child.id);

    const folded = new Set([outer.id]);
    assert.equal(nextRenameTarget(scene, folded, outer.id, 1), tail.id);
    assert.equal(nextRenameTarget(scene, folded, tail.id, -1), outer.id);
  });

  it("returns null when only one editable row is visible", () => {
    const single = indexScene({ version: 1, name: "One", layers: [outer, locked, inLocked] });
    assert.isNull(nextRenameTarget(single, new Set(), outer.id, 1));
    assert.isNull(nextRenameTarget(single, new Set(), outer.id, -1));
  });
});
