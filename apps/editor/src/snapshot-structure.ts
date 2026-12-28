import {
  initialWebSnapshotStyle,
  type WebSnapshotElementNode,
  type WebSnapshotNode,
} from "@draftroom/core";
import { round } from "@draftroom/page-snapshot";
import { isArranged } from "./snapshot-arrange.ts";
import {
  hasBoxes,
  noteOn,
  roomInside,
  splitLines,
  stackBlocks,
  wordsBlock,
  type LayoutNote,
  type LayoutNotes,
} from "./snapshot-lines.ts";
import { gridOfTable } from "./snapshot-tables.ts";
import { isInline, isInlineBox } from "./snapshot-text.ts";

const tableParts = new Set(["THEAD", "TBODY", "TFOOT", "TR", "TH", "TD"]);

const markerNames = new Set(["Bullet", "List number"]);

const px = (value: number) => String(round(value)) + "px";

const isPositioned = (node: WebSnapshotNode) =>
  node.kind !== "text" &&
  node.kind !== "break" &&
  (node.style.position === "absolute" || node.style.position === "fixed");

const floats = (node: WebSnapshotNode) =>
  node.style.float !== undefined && node.style.float !== "none";

const isVertical = ({ style }: WebSnapshotElementNode) =>
  !["horizontal-tb", undefined].includes(style.writingMode);

/** Neighbors that share lines, and the blocks between them. */
function runsOf(
  nodes: readonly WebSnapshotNode[],
): readonly { readonly inline: boolean; readonly nodes: WebSnapshotNode[] }[] {
  const runs: { inline: boolean; nodes: WebSnapshotNode[] }[] = [];

  for (const node of nodes) {
    const inline = isInline(node);
    const run = runs.at(-1);

    if (inline && run?.inline === true) run.nodes.push(node);
    else runs.push({ inline, nodes: [node] });
  }

  return runs.filter(
    (run) =>
      !run.inline ||
      run.nodes.some(
        (node) => node.kind !== "break" && (node.kind !== "text" || node.text.trim() !== ""),
      ),
  );
}

/** Cut the lines of an element that hold more than text. */
function withLines(node: WebSnapshotElementNode, notes: LayoutNotes): WebSnapshotElementNode {
  const flowing = node.children.filter((child) => !isPositioned(child));

  if (isVertical(node) || flowing.some(floats) || !hasBoxes(flowing.filter(isInline))) return node;
  const room = roomInside(node);
  const runs = runsOf(flowing);
  const lifted = node.children.filter(isPositioned);
  const [only] = runs;

  if (only?.inline === true && runs.length === 1) {
    const { blocks, single } = splitLines(only.nodes, node.style, room, notes);

    if (single !== undefined) {
      const line = { ...node, style: { ...node.style, ...single.style } };
      const tallest = Math.max(...single.items.map(({ rect }) => rect.height));

      // A button holds its line in the middle.
      const centered =
        room.height > tallest + 2 && !single.items.some((item) => notes.get(item)?.pinned === true);

      return {
        ...line,
        ...(centered && { style: { ...line.style, alignItems: "center" } }),
        children: [...single.items, ...lifted],
      };
    }

    if (blocks.length === 0) return node;
    stackBlocks(blocks, room, notes);

    return {
      ...node,
      style: {
        ...node.style,
        display: "flex",
        flexDirection: "column",
        flexWrap: "nowrap",
        alignItems: "normal",
        justifyContent: "normal",
        rowGap: "0px",
      },
      children: [...blocks, ...lifted],
    };
  }

  return { ...node, children: [...cutRuns(runs, node, notes), ...lifted] };
}

type Run = ReturnType<typeof runsOf>[number];

/** Content between blocks, with every line that holds more than text in a row of its own. */
function cutRuns(
  runs: readonly Run[],
  node: WebSnapshotElementNode,
  notes: LayoutNotes,
): readonly WebSnapshotNode[] {
  const whole = roomInside(node);

  return runs.flatMap((run, index): readonly WebSnapshotNode[] => {
    if (!run.inline || !hasBoxes(run.nodes)) return run.nodes;
    const shown = run.nodes.filter((child) => child.kind !== "text" || child.text.trim() !== "");
    const [alone] = shown;

    // One control or picture beside blocks needs no line around it.
    if (
      runs.length > 1 &&
      shown.length === 1 &&
      (alone?.kind === "svg" || (alone?.kind === "element" && !isInlineBox(alone)))
    )
      return shown;
    const before = runs[index - 1]?.nodes.at(-1)?.rect;
    const after = runs[index + 1]?.nodes[0]?.rect;
    const top = before === undefined ? whole.y : before.y + before.height;
    const bottom = after === undefined ? whole.y + whole.height : after.y;
    const room = { ...whole, y: top, height: Math.max(0, bottom - top) };

    return splitLines(run.nodes, node.style, room, notes, "rows").blocks;
  });
}

/** Place the content of a list item or a table cell in a column, or leave it as it is. */
function withColumn(
  node: WebSnapshotElementNode,
  notes: LayoutNotes,
  place: "measured" | "aligned",
): WebSnapshotElementNode {
  const flowing = node.children.filter((child) => !isPositioned(child));

  if (isVertical(node) || flowing.some(floats)) return node;
  const room = roomInside(node);

  const runs = runsOf(flowing).map((run): Run => {
    if (!run.inline || hasBoxes(run.nodes)) return run;
    const words = wordsBlock(run.nodes, node.style, room);

    return { inline: false, nodes: words === undefined ? [] : [words] };
  });

  const blocks = cutRuns(runs, node, notes);

  const ordered = blocks.every((block, index) => {
    const before = blocks[index - 1]?.rect;

    return before === undefined || block.rect.y >= before.y + before.height - 1;
  });

  if (blocks.length === 0 || !ordered) return node;
  stackBlocks(blocks, room, notes, place);

  return {
    ...node,
    style: {
      ...node.style,
      display: "flex",
      flexDirection: "column",
      flexWrap: "nowrap",
      alignItems: "normal",
      rowGap: "0px",
      ...(place === "measured" && { justifyContent: "normal" }),
    },
    children: [...blocks, ...node.children.filter(isPositioned)],
  };
}

/** Put the marker of each list item in front of it, in a row that both share. */
function columnOfList(
  list: WebSnapshotElementNode,
  notes: LayoutNotes,
): WebSnapshotElementNode | undefined {
  const items = list.children.filter((child) => child.kind !== "text" || child.text.trim() !== "");

  const pairs = items.map((item) => {
    const marker =
      item.kind === "element"
        ? item.children.find(
            (child) => child.kind === "element" && markerNames.has(child.name ?? ""),
          )
        : undefined;

    const outside =
      marker !== undefined &&
      (marker.rect.x + marker.rect.width <= item.rect.x + 0.5 ||
        marker.rect.x >= item.rect.x + item.rect.width - 0.5);

    return { item, marker: outside && marker.kind === "element" ? marker : undefined };
  });

  const markers = pairs.flatMap(({ marker }) => (marker === undefined ? [] : [marker]));

  const ordered = pairs.every(({ item }, index) => {
    const before = pairs[index - 1]?.item.rect;

    return (
      item.kind === "element" &&
      !isPositioned(item) &&
      !floats(item) &&
      !isInline(item) &&
      (before === undefined || item.rect.y >= before.y + before.height - 1)
    );
  });

  if (list.style.display !== "block" || markers.length === 0 || !ordered || isVertical(list))
    return undefined;
  const room = roomInside(list);
  const left = round(Math.min(room.x, ...markers.map(({ rect }) => rect.x)));

  const right = round(
    Math.max(room.x + room.width, ...markers.map(({ rect }) => rect.x + rect.width)),
  );

  const rows = pairs.map(({ item, marker }): WebSnapshotNode => {
    if (item.kind !== "element" || marker === undefined) return item;
    const before = marker.rect.x < item.rect.x;
    const { x, y, width, height } = item.rect;
    const start = before ? left : x;
    const end = before ? x + width : right;

    const content: WebSnapshotElementNode = {
      ...item,
      tagName: "DIV",
      style: {
        ...item.style,
        display: isArranged(item.style) ? item.style.display : "block",
        flexGrow: "1",
      },
      children: item.children.filter((child) => child !== marker),
    };

    const [letters] = marker.children;

    const own =
      letters === undefined
        ? marker
        : { ...marker, ...wordsBlock(marker.children, letters.style, marker.rect) };

    const mark: WebSnapshotElementNode = {
      ...own,
      style: { ...own.style, position: "static", alignSelf: "flex-start" },
    };

    noteOn(notes, mark, {
      pinned: true,
      margins: {
        top: Math.abs(mark.rect.y - y) <= 1 ? 0 : round(mark.rect.y - y),
        left: round(before ? mark.rect.x - start : mark.rect.x - x - width),
        right: round(
          before ? x - mark.rect.x - mark.rect.width : end - mark.rect.x - mark.rect.width,
        ),
      },
    });

    return {
      kind: "element",
      tagName: "DIV",
      name: "List item",
      rect: { x: start, y, width: round(end - start), height },
      style: { ...initialWebSnapshotStyle, display: "flex" },
      children: before ? [mark, content] : [content, mark],
    };
  });

  const padding = nonNegative(list.style.paddingLeft);
  const inset = Math.max(0, round(padding - (room.x - left)));

  // A marker can reach out of a list without a padding.
  stackBlocks(rows, { ...room, x: round(room.x - padding + inset) }, notes);

  return {
    ...list,
    style: {
      ...list.style,
      display: "flex",
      flexDirection: "column",
      paddingLeft: px(inset),
      paddingRight: px(
        Math.max(0, nonNegative(list.style.paddingRight) - (right - room.x - room.width)),
      ),
    },
    children: rows,
  };
}

const nonNegative = (value: string) => Math.max(0, Number.parseFloat(value) || 0);

/** A measured page whose tables, lists and mixed lines have become plain rows, columns and grids. */
export type StructuredPage = {
  readonly body: WebSnapshotElementNode;
  readonly notes: ReadonlyMap<WebSnapshotNode, LayoutNote>;
};

/**
 * Rewrite tables, lists and lines with boxes in them the way pasted markup is rewritten, so both
 * give the same layers. The converter still checks every layout against the measured places, and
 * keeps those places where a layout would draw something else.
 */
export function structurePage(body: WebSnapshotElementNode): StructuredPage {
  const notes: LayoutNotes = new Map();

  /** A table that is no grid keeps its rows, and its cells are like other elements. */
  const loose = (node: WebSnapshotElementNode): WebSnapshotElementNode =>
    node.tagName === "TD" || node.tagName === "TH"
      ? withFlow(node, notes)
      : {
          ...node,
          children: node.children.map((child) =>
            child.kind === "element" && tableParts.has(child.tagName) ? loose(child) : child,
          ),
        };

  const build = (node: WebSnapshotNode): WebSnapshotNode => {
    if (node.kind !== "element" || node.children.length === 0) return node;
    const children = node.children.map(build);

    const same = children.every((child, index) => child === node.children[index]);
    const built = same ? node : { ...node, children };

    switch (node.tagName) {
      case "TABLE":
        return (
          gridOfTable(built, notes, (cell) => withColumn(cell, notes, "aligned")) ?? loose(built)
        );
      case "TD":
      case "TH":
        return built;
      case "UL":
      case "OL":
        return columnOfList(built, notes) ?? withFlow(built, notes);
      default:
        return withFlow(built, notes);
    }
  };

  const built = build(body);

  return { body: built.kind === "element" ? built : body, notes };
}

function withFlow(node: WebSnapshotElementNode, notes: LayoutNotes): WebSnapshotElementNode {
  if (isArranged(node.style)) return node;

  if (node.style.display !== "list-item") return withLines(node, notes);

  const words = node.children.every((child) => isInline(child) || isPositioned(child));

  return words && !hasBoxes(node.children.filter(isInline))
    ? node
    : withColumn(node, notes, "measured");
}
