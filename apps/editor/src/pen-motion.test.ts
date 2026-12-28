import { describe, expect, it } from "vitest";
import { LayerId, type Anchor, type Sheet } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { visibleContainerAt } from "./drawings.ts";
import { penDrag, svgWrapper } from "./pen-motion.ts";

describe("pen-motion editing and SVG wrapping", () => {
  const openLine: readonly Anchor[] = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ];

  it("extends an open path from either endpoint with optional curve handles", () => {
    const append = penDrag(openLine, 2, "add", { x: 150, y: 40 }, 1);
    const straightEnd = append({ x: 150, y: 40 }, false);
    expect(straightEnd.selected).toBe(2);
    expect(straightEnd.nodes).toHaveLength(3);
    expect(straightEnd.nodes[2]).toEqual({ x: 150, y: 40 });

    const curvedEnd = append({ x: 170, y: 40 }, false);
    expect(curvedEnd.nodes[2]).toEqual({
      x: 150,
      y: 40,
      incoming: { x: -20, y: 0 },
      outgoing: { x: 20, y: 0 },
    });

    const prepend = penDrag(openLine, 0, "prepend", { x: -40, y: 20 }, 1);
    const curvedStart = prepend({ x: -60, y: 20 }, false);
    expect(curvedStart.selected).toBe(0);
    expect(curvedStart.nodes).toHaveLength(3);
    expect(curvedStart.nodes[0]).toEqual({
      x: -40,
      y: 20,
      incoming: { x: -20, y: 0 },
      outgoing: { x: 20, y: 0 },
    });
  });

  it("pulls smooth or independent handles when dragging an anchor in curve mode without moving it", () => {
    const motion = penDrag(openLine, 1, "curve", { x: 100, y: 0 }, 1);
    expect(motion({ x: 100, y: 0 }, false).nodes).toBe(openLine);

    const symmetric = motion({ x: 120, y: 10 }, false);
    expect(symmetric.nodes[1]).toEqual({
      x: 100,
      y: 0,
      incoming: { x: -20, y: -10 },
      outgoing: { x: 20, y: 10 },
    });

    const broken = motion({ x: 120, y: 10 }, true);
    expect(broken.nodes[1]).toEqual({
      x: 100,
      y: 0,
      outgoing: { x: 20, y: 10 },
    });
  });

  it("wraps a drawn path in a transparent SVG group frame and locates it for subsequent paths", () => {
    const [svg, child] = svgWrapper(
      LayerId.make("svg1"),
      LayerId.make("p1"),
      null,
      {
        nodes: [
          { x: 40, y: 60 },
          { x: 140, y: 120 },
        ],
        closed: false,
      },
      "#000000",
    );

    expect(svg.kind).toBe("Frame");
    expect(svg.group).toBe(true);
    expect(svg.fillEnabled).toBe(false);
    expect(svg.overflow).toBe("visible");
    expect(svg.name).toBe("SVG");
    expect(svg.x).toBe(40);
    expect(svg.y).toBe(60);
    expect(child.parent).toBe(svg.id);
    expect(child.x).toBe(0);
    expect(child.y).toBe(0);

    const sheet: Sheet = { version: 1, name: "SvgWrap", layers: [svg, child] };
    const scene = indexScene(sheet);
    expect(visibleContainerAt(scene, { x: 90, y: 90 }, undefined)).toBe(svg.id);
    expect(visibleContainerAt(scene, { x: 10, y: 10 }, undefined)).toBeUndefined();
  });
});
