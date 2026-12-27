import { expect, test } from "vitest";
import { addBorderSide } from "./borders.ts";
import type { Border } from "./model.ts";

const widths = (border: Border) => [
  border.width,
  border.sides?.right.width,
  border.sides?.bottom.width,
  border.sides?.left.width,
];

const edge = (width: number, color: string) => ({ width, color, style: "dashed" as const });

test("a border gains top, bottom, left and right, then switches between one edge and four", () => {
  let border: Border = { color: "#000000", width: 0, placement: "outside" };
  const seen: unknown[] = [];

  for (let press = 0; press < 6; press += 1) {
    const next = addBorderSide(border);
    border = next.border;
    seen.push([next.side, ...widths(border)]);
  }

  expect(seen).toEqual([
    ["top", 1, 0, 0, 0],
    ["bottom", 1, 0, 1, 0],
    ["left", 1, 0, 1, 1],
    ["right", 1, 1, 1, 1],
    ["top", 1, undefined, undefined, undefined],
    ["top", 1, 1, 1, 1],
  ]);
  expect(border.placement).toBe("outside");
});

test("a new side copies the first side that is there, and shows a hidden border", () => {
  const border: Border = {
    ...edge(5, "#112233"),
    enabled: false,
    sides: { right: edge(3, "#445566"), bottom: edge(0, "#000000"), left: edge(4, "#778899") },
  };

  const bottom = addBorderSide(border).border;
  expect(bottom.sides?.bottom).toEqual(edge(5, "#112233"));
  expect(bottom.sides?.left).toEqual(edge(4, "#778899"));
  expect(bottom.enabled).toBe(true);

  const top = addBorderSide({ ...bottom, width: 0 }).border;
  expect([top.width, top.color]).toEqual([5, "#112233"]);
});
