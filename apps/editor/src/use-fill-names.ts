import { useState } from "react";
import {
  fillIds,
  type Layer,
  type LayerId,
  type LayerRecord,
  type NamedFills,
} from "@draftroom/core";
import { reconcileFillIds } from "./fill-ids.ts";

type LocalFillsState = {
  readonly file: symbol;
  readonly layerId: LayerId;
  readonly layer: Layer;
  readonly fills: NamedFills;
  readonly seq: number;
};

type PendingMove = {
  readonly layer: Layer;
  readonly from: number;
  readonly to: number;
};

function nextLocalFills(
  previous: LocalFillsState | null,
  file: symbol,
  layer: Layer,
  moved?: { readonly from: number; readonly to: number },
): LocalFillsState {
  const sameLayer = previous !== null && previous.file === file && previous.layerId === layer.id;

  let seq = previous?.seq ?? 0;

  const nextId = () => {
    seq += 1;

    return "fill-" + String(seq);
  };

  const fills = reconcileFillIds(
    sameLayer ? previous.fills : undefined,
    layer,
    nextId,
    sameLayer ? moved : undefined,
  );

  return { file, layerId: layer.id, layer, fills, seq };
}

type FillNamesHandle = {
  readonly fillNames: readonly string[];
  readonly noteFillMove: (from: number, to: number) => void;
};

/**
 * Stable fill names for the focused layer, front to back.
 *
 * Uses the room replica's fill IDs when collaborative, and pure state adjusted on layer change
 * outside a room so an open color picker follows its fill across reorders without ref writes
 * during rendering.
 */
export function useFillNames(
  activeFile: symbol,
  layer: Layer | undefined,
  roomRecord: LayerRecord | undefined,
): FillNamesHandle {
  const [local, setLocal] = useState<LocalFillsState | null>(null);
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);

  let fillNames: readonly string[] = [];

  if (roomRecord !== undefined) {
    fillNames = fillIds(roomRecord);
  } else if (layer !== undefined) {
    const stale =
      local === null ||
      local.file !== activeFile ||
      local.layerId !== layer.id ||
      local.layer !== layer;

    const current = stale
      ? nextLocalFills(
          local,
          activeFile,
          layer,
          pendingMove !== null && pendingMove.layer === local?.layer ? pendingMove : undefined,
        )
      : local;

    if (stale) {
      setLocal(current);

      if (pendingMove !== null) setPendingMove(null);
    }

    fillNames = current.fills.rows.map((row) => row.id);
  }

  function noteFillMove(from: number, to: number) {
    if (roomRecord === undefined && layer !== undefined) {
      setPendingMove({ layer, from, to });
    }
  }

  return { fillNames, noteFillMove };
}
