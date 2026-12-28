import type { WebSnapshotNode, WebSnapshotRect, WebSnapshotTextNode } from "@draftroom/core";
import { round } from "./geometry.ts";

/** Words that every field and every line of an editor shows, however much a person typed. */
export const sampleText = "Sample text";

/** Whether a node ends the line in front of it or behind it. */
const endsLine = (node: WebSnapshotNode | undefined) =>
  node === undefined ||
  node.kind === "break" ||
  (node.kind === "element" &&
    (!node.style.display.startsWith("inline") ||
      ["absolute", "fixed"].includes(node.style.position)));

const isBlank = (node: WebSnapshotNode) => node.kind === "text" && node.text.trim() === "";

/**
 * Show the same words in every line of an editor, so that a copy does not tell how much was typed.
 * Only a text that has its lines for itself can change. Words beside it stay where they are, and
 * their places would not fit any more. The number of lines stays, because the box is as high.
 *
 * @param room - Box that holds the lines.
 * @param width - Width of {@link sampleText} in this box.
 */
export function evenLines(
  nodes: readonly WebSnapshotNode[],
  room: WebSnapshotRect,
  width: number,
): WebSnapshotNode[] {
  const taken = Math.min(width, room.width);

  const place = ({ y, height }: WebSnapshotRect, align: string): WebSnapshotRect => {
    const free = room.width - taken;
    const shift = align === "center" ? free / 2 : ["right", "end"].includes(align) ? free : 0;

    return { x: round(room.x + shift), y, width: round(taken), height };
  };

  const evenText = (node: WebSnapshotTextNode): WebSnapshotTextNode => {
    const { textAlign, direction } = node.style;
    const align = textAlign === "start" && direction === "rtl" ? "right" : textAlign;
    const { lines = [], ...rest } = node;
    const rect = place(node.rect, align);

    if (lines.length < 2) return { ...rest, text: sampleText, rect };

    return {
      ...rest,
      text: lines.map(() => sampleText).join("\n"),
      rect,
      style: { ...node.style, whiteSpace: "pre-wrap" },
      lines: lines.map((line, index) => ({
        start: index * (sampleText.length + 1),
        rect: place(line.rect, align),
      })),
    };
  };

  const drawn = nodes.filter((node) => !isBlank(node));

  return nodes.map((node) => {
    if (node.kind !== "text" || isBlank(node)) return node;
    const index = drawn.indexOf(node);

    return endsLine(drawn[index - 1]) && endsLine(drawn[index + 1]) ? evenText(node) : node;
  });
}
