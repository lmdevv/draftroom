import type { DragEvent } from "react";

/** The side of a row on which a dragged row lands. */
export type DropEdge = "above" | "below";

/** Near the middle of a row, the dragged row takes that row's place. */
export function dropEdgeOf(from: number, to: number, ratio: number): DropEdge {
  if (ratio < 0.35) return "above";

  if (ratio > 0.65) return "below";

  return from < to ? "below" : "above";
}

/** The position of a moved row once it has left its old place. */
export function dropIndex(from: number, to: number, edge: DropEdge): number {
  const slot = edge === "above" ? to : to + 1;

  return from < slot ? slot - 1 : slot;
}

/** How far down a row the pointer is, from 0 to 1. */
export function dragRatio(event: DragEvent<HTMLElement>): number {
  const box = event.currentTarget.getBoundingClientRect();

  return box.height > 0 ? (event.clientY - box.top) / box.height : 0.5;
}
