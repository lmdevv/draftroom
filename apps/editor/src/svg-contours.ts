import { Predicate } from "effect";
import type { Anchor, Point } from "@draftroom/core";
import { SVGPathData, type CommandA, type CommandC, type SVGCommand } from "svg-pathdata";
import { splitSegment } from "./path-geometry.ts";
import type { Contour } from "./pen-motion.ts";

const CLOSE_EPSILON = 1e-9;

const ZERO_RADIUS_EPSILON = 1e-10;

// SVGPathDataParser silently retains tokens before the first command or after Z.
const STARTS_WITH_MOVE = /^[ \t\r\n]*[Mm]/;

const INVALID_AFTER_CLOSE = /[Zz][ \t\r\n]*[^MmLlHhVvCcSsQqTtAaZz \t\r\n]/;

function cleanZero(value: number): number {
  return value === 0 ? 0 : value;
}

function isFinitePoint(point: Point): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

function pointsClose(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) <= CLOSE_EPSILON && Math.abs(a.y - b.y) <= CLOSE_EPSILON;
}

function hasControl(handle: Point | undefined): boolean {
  return handle !== undefined && (handle.x !== 0 || handle.y !== 0);
}

function isCurvedSegment(start: Anchor, end: Anchor): boolean {
  return hasControl(start.outgoing) || hasControl(end.incoming);
}

function relativeHandle(anchor: Point, control: Point): Point | undefined | null {
  const x = cleanZero(control.x - anchor.x);
  const y = cleanZero(control.y - anchor.y);

  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  return x === 0 && y === 0 ? undefined : { x, y };
}

function makeAnchor(x: number, y: number, incoming?: Point, outgoing?: Point): Anchor {
  return {
    x: cleanZero(x),
    y: cleanZero(y),
    ...(incoming && { incoming }),
    ...(outgoing && { outgoing }),
  };
}

function isFiniteCommand(command: SVGCommand) {
  return Object.values<number | boolean | undefined>(command).every(
    (value) => !Predicate.isNumber(value) || Number.isFinite(value),
  );
}

function isFiniteNodes(nodes: readonly Anchor[]): boolean {
  for (const node of nodes) {
    if (!isFinitePoint(node)) return false;

    if (node.incoming !== undefined && !isFinitePoint(node.incoming)) return false;

    if (node.outgoing !== undefined && !isFinitePoint(node.outgoing)) return false;
  }

  return true;
}

function arcToCubics(start: Point, arc: CommandA): readonly CommandC[] | undefined {
  let converted: readonly SVGCommand[];

  try {
    converted = new SVGPathData([
      { type: SVGPathData.MOVE_TO, relative: false, x: start.x, y: start.y },
      { ...arc },
    ]).aToC().commands;
  } catch {
    return undefined;
  }

  const cubics: CommandC[] = [];

  for (let index = 1; index < converted.length; index += 1) {
    const command = converted[index];

    if (
      command === undefined ||
      command.type !== SVGPathData.CURVE_TO ||
      !isFiniteCommand(command)
    ) {
      return undefined;
    }

    cubics.push(command);
  }

  const last = cubics[cubics.length - 1];

  if (last !== undefined) {
    // Snap trig drift so closed arcs still match their initial anchor cleanly.
    cubics[cubics.length - 1] = { ...last, x: arc.x, y: arc.y };
  }

  return cubics;
}

function finalizeContour(rawNodes: readonly Anchor[], closed: boolean): Contour | undefined {
  let nodes: readonly Anchor[] = rawNodes;

  if (closed) {
    const first = nodes[0];
    const last = nodes[nodes.length - 1];

    if (
      nodes.length >= 2 &&
      first !== undefined &&
      last !== undefined &&
      pointsClose(last, first)
    ) {
      let incoming = first.incoming;

      if (last.incoming !== undefined) {
        const merged = relativeHandle(first, {
          x: last.x + last.incoming.x,
          y: last.y + last.incoming.y,
        });

        if (merged === null) return undefined;

        incoming = merged;
      }

      nodes = [makeAnchor(first.x, first.y, incoming, first.outgoing), ...nodes.slice(1, -1)];
    }

    if (nodes.length === 2) {
      const firstNode = nodes[0];
      const secondNode = nodes[1];

      if (firstNode === undefined || secondNode === undefined) return undefined;

      if (isCurvedSegment(firstNode, secondNode)) {
        nodes = splitSegment(nodes, 0, 0.5);
      } else if (isCurvedSegment(secondNode, firstNode)) {
        nodes = splitSegment(nodes, 1, 0.5);
      } else {
        return undefined;
      }
    }

    if (nodes.length < 3) return undefined;
  } else if (nodes.length < 2) {
    return undefined;
  }

  if (!isFiniteNodes(nodes)) return undefined;

  return { nodes, closed };
}

/**
 * Parse SVG path `d` syntax into Draftroom local-space contours with relative tangent handles.
 *
 * @param source - Raw SVG path data string (`M`, `L`, `H`, `V`, `C`, `S`, `Q`, `T`, `A`, `Z`).
 * @returns One or more valid contours, or `undefined` when empty, malformed, non-finite, or containing a degenerate subpath.
 */
export function parseContours(source: string): readonly Contour[] | undefined {
  if (!STARTS_WITH_MOVE.test(source) || INVALID_AFTER_CLOSE.test(source)) {
    return undefined;
  }

  let commands: readonly SVGCommand[];

  try {
    const parsed = new SVGPathData(source);

    if (parsed.commands.length === 0 || !parsed.commands.every(isFiniteCommand)) {
      return undefined;
    }

    // Normalize shorthand curves before quadratic elevation so S never reflects a preceding Q.
    parsed.toAbs().normalizeST().qtToC();
    commands = parsed.commands;
  } catch {
    return undefined;
  }

  if (!commands.every(isFiniteCommand)) return undefined;

  const contours: Contour[] = [];
  let subpath: Anchor[] | undefined;
  let subpathStart: Point | undefined;
  let current: Point | undefined;

  const ensureSubpath = (): Anchor[] | undefined => {
    if (subpath !== undefined) return subpath;

    if (subpathStart === undefined) return undefined;

    const anchor = makeAnchor(subpathStart.x, subpathStart.y);

    subpath = [anchor];
    current = { x: anchor.x, y: anchor.y };

    return subpath;
  };

  const appendLine = (x: number, y: number): boolean => {
    const nodes = ensureSubpath();

    if (nodes === undefined || current === undefined) return false;

    const target = makeAnchor(x, y);

    if (target.x === current.x && target.y === current.y) return true;

    nodes.push(target);
    current = { x: target.x, y: target.y };

    return true;
  };

  const appendCubic = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x: number,
    y: number,
  ): boolean => {
    const nodes = ensureSubpath();
    const prev = nodes?.[nodes.length - 1];

    if (nodes === undefined || prev === undefined) return false;

    const target = makeAnchor(x, y);
    const outgoing = relativeHandle(prev, { x: x1, y: y1 });
    const incoming = relativeHandle(target, { x: x2, y: y2 });

    if (outgoing === null || incoming === null) return false;

    if (
      outgoing === undefined &&
      incoming === undefined &&
      target.x === prev.x &&
      target.y === prev.y
    ) {
      return true;
    }

    nodes[nodes.length - 1] = makeAnchor(prev.x, prev.y, prev.incoming, outgoing);
    nodes.push(makeAnchor(target.x, target.y, incoming));
    current = { x: target.x, y: target.y };

    return true;
  };

  for (const command of commands) {
    switch (command.type) {
      case SVGPathData.MOVE_TO: {
        if (subpath !== undefined) {
          const contour = finalizeContour(subpath, false);

          if (contour === undefined) return undefined;

          contours.push(contour);
        }

        const anchor = makeAnchor(command.x, command.y);

        subpath = [anchor];
        subpathStart = { x: anchor.x, y: anchor.y };
        current = subpathStart;
        break;
      }

      case SVGPathData.LINE_TO:
        if (!appendLine(command.x, command.y)) return undefined;
        break;

      case SVGPathData.HORIZ_LINE_TO:
        if (current === undefined || !appendLine(command.x, current.y)) return undefined;
        break;

      case SVGPathData.VERT_LINE_TO:
        if (current === undefined || !appendLine(current.x, command.y)) return undefined;
        break;

      case SVGPathData.CURVE_TO:
        if (!appendCubic(command.x1, command.y1, command.x2, command.y2, command.x, command.y)) {
          return undefined;
        }

        break;

      case SVGPathData.ARC: {
        if (current === undefined) return undefined;

        if (command.x === current.x && command.y === current.y) break;

        if (
          Math.abs(command.rX) < ZERO_RADIUS_EPSILON ||
          Math.abs(command.rY) < ZERO_RADIUS_EPSILON
        ) {
          if (!appendLine(command.x, command.y)) return undefined;
          break;
        }

        const cubics = arcToCubics(current, command);

        if (cubics === undefined) return undefined;

        if (cubics.length === 0) {
          if (!appendLine(command.x, command.y)) return undefined;
          break;
        }

        for (const cubic of cubics) {
          if (!appendCubic(cubic.x1, cubic.y1, cubic.x2, cubic.y2, cubic.x, cubic.y)) {
            return undefined;
          }
        }

        break;
      }

      case SVGPathData.CLOSE_PATH: {
        if (subpath === undefined || subpathStart === undefined) return undefined;

        const contour = finalizeContour(subpath, true);

        if (contour === undefined) return undefined;

        contours.push(contour);
        subpath = undefined;
        current = subpathStart;
        break;
      }

      case SVGPathData.SMOOTH_CURVE_TO:
      case SVGPathData.QUAD_TO:
      case SVGPathData.SMOOTH_QUAD_TO:
        return undefined;
    }
  }

  if (subpath !== undefined) {
    const contour = finalizeContour(subpath, false);

    if (contour === undefined) return undefined;

    contours.push(contour);
  }

  return contours.length > 0 ? contours : undefined;
}
