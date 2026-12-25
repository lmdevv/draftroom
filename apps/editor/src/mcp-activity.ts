import { Schema } from "effect";
import { Layer, type DesignFile, type LayerId } from "@draftroom/core";

// A schema round trip can clone every layer on the edited page.
const sameBoard = Schema.toEquivalence(Schema.Array(Layer));

function indexBoards(design: DesignFile) {
  const boards = new Map<LayerId, Layer[]>();
  const ownerByLayer = new Map<LayerId, LayerId>();

  for (const page of design.pages) {
    for (const layer of page.layers) {
      if (layer.parent === null) {
        if (layer.kind === "Frame" && layer.group !== true) {
          ownerByLayer.set(layer.id, layer.id);
          boards.set(layer.id, [layer]);
        }

        continue;
      }

      const owner = ownerByLayer.get(layer.parent);

      if (owner === undefined) continue;
      ownerByLayer.set(layer.id, owner);
      boards.get(owner)?.push(layer);
    }
  }

  return { boards, ownerByLayer };
}

export function workingAfterEdit(
  previous: ReadonlySet<LayerId>,
  before: DesignFile,
  after: DesignFile,
): ReadonlySet<LayerId> {
  const { boards: beforeBoards } = indexBoards(before);
  const { boards: afterBoards } = indexBoards(after);
  const next = previous.intersection(afterBoards);

  for (const [boardId, afterLayers] of afterBoards) {
    if (next.has(boardId)) continue;
    const beforeLayers = beforeBoards.get(boardId);

    if (beforeLayers === undefined || !sameBoard(beforeLayers, afterLayers)) next.add(boardId);
  }

  return next;
}

export function finishWorking(
  current: ReadonlySet<LayerId>,
  design: DesignFile,
  nodeIds?: readonly LayerId[],
): ReadonlySet<LayerId> {
  if (nodeIds === undefined || current.size === 0) return new Set();

  const { boards, ownerByLayer } = indexBoards(design);
  const next = current.intersection(boards);

  for (const id of nodeIds) {
    const owner = ownerByLayer.get(id);

    if (owner !== undefined) next.delete(owner);
  }

  return next;
}
