import {
  decomposeOrthogonal,
  invertOrthogonal,
  layerMatrix,
  matrixDeterminant,
  mulMatrix,
  normalizeAngle,
  type Layer,
  type LayerId,
  type Matrix2D,
  type Patch,
} from "@draftroom/core";
import { flowAxis, insideParent, worldMatrix, type Scene } from "./geometry.ts";
import { worldPose } from "./hierarchy.ts";
import { selectionBounds } from "./viewport.ts";

const flipHorizontalMatrix: Matrix2D = { a: -1, b: 0, c: 0, d: 1 };

const flipVerticalMatrix: Matrix2D = { a: 1, b: 0, c: 0, d: -1 };

function isAxisAligned(matrix: Matrix2D): boolean {
  return Math.abs(matrix.b) < 1e-6 && Math.abs(matrix.c) < 1e-6;
}

function flipOrientation(
  layer: Layer,
  parentMatrix: Matrix2D,
  axis: "horizontal" | "vertical",
): Pick<Patch, "rotation" | "flipX" | "flipY"> {
  if (isAxisAligned(parentMatrix)) {
    const flipX = axis === "horizontal" ? !(layer.flipX === true) : layer.flipX === true;
    const flipY = axis === "vertical" ? !(layer.flipY === true) : layer.flipY === true;

    return {
      rotation: normalizeAngle(-layer.rotation),
      flipX,
      flipY,
    };
  }

  const flip = axis === "horizontal" ? flipHorizontalMatrix : flipVerticalMatrix;
  const world = mulMatrix(flip, mulMatrix(parentMatrix, layerMatrix(layer)));
  const local = mulMatrix(invertOrthogonal(parentMatrix), world);
  const next = decomposeOrthogonal(local);

  return {
    rotation: normalizeAngle(next.rotation),
    flipX: next.flipX,
    flipY: next.flipY,
  };
}

/** Rotate one or more selected layers clockwise by a quarter turn about their shared center. */
export function rotateSelectionQuarter(
  scene: Scene,
  members: readonly Layer[],
): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();

  if (members.length === 0) return edits;
  const single = members.length === 1;
  const ids = new Set(members.map((layer) => layer.id));
  const box = single ? undefined : selectionBounds(scene, ids);

  const pivot =
    box === undefined ? undefined : { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  for (const item of members) {
    const measured = scene.byId.get(item.id) ?? item;
    const parent = measured.parent === null ? undefined : scene.byId.get(measured.parent);
    const parentDet = matrixDeterminant(worldMatrix(scene, measured.parent));
    const delta = parentDet < 0 ? -90 : 90;
    const rotation = normalizeAngle(measured.rotation + delta);

    if (single || pivot === undefined || flowAxis(parent, measured) !== undefined) {
      edits.set(measured.id, { rotation });
      continue;
    }

    const pos = worldPose(scene, measured.parent, {
      x: measured.x + measured.width / 2,
      y: measured.y + measured.height / 2,
    });

    const nextWorld = {
      x: pivot.x - (pos.y - pivot.y),
      y: pivot.y + (pos.x - pivot.x),
    };

    const local = insideParent(scene, measured.parent, nextWorld);
    edits.set(measured.id, {
      rotation,
      x: local.x - measured.width / 2,
      y: local.y - measured.height / 2,
    });
  }

  return edits;
}

/** Mirror one or more selected layers horizontally or vertically about their shared center. */
export function flipSelection(
  scene: Scene,
  members: readonly Layer[],
  axis: "horizontal" | "vertical",
): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();

  if (members.length === 0) return edits;
  const single = members.length === 1;
  const ids = new Set(members.map((layer) => layer.id));
  const box = single ? undefined : selectionBounds(scene, ids);

  const pivot =
    box === undefined ? undefined : { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  for (const item of members) {
    const measured = scene.byId.get(item.id) ?? item;
    const parent = measured.parent === null ? undefined : scene.byId.get(measured.parent);
    const parentMatrix = worldMatrix(scene, measured.parent);
    const orientation = flipOrientation(measured, parentMatrix, axis);

    if (single || pivot === undefined || flowAxis(parent, measured) !== undefined) {
      edits.set(measured.id, orientation);
      continue;
    }

    const pos = worldPose(scene, measured.parent, {
      x: measured.x + measured.width / 2,
      y: measured.y + measured.height / 2,
    });

    const nextWorld =
      axis === "horizontal"
        ? { x: 2 * pivot.x - pos.x, y: pos.y }
        : { x: pos.x, y: 2 * pivot.y - pos.y };

    const local = insideParent(scene, measured.parent, nextWorld);
    edits.set(measured.id, {
      ...orientation,
      x: local.x - measured.width / 2,
      y: local.y - measured.height / 2,
    });
  }

  return edits;
}
