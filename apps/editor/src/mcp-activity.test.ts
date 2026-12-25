import { Effect } from "effect";
import { expect, it } from "vitest";
import {
  changeColorToken,
  ColorTokenId,
  commit,
  LayerId,
  newLayer,
  PageId,
  readDesign,
  withSheet,
  writeDesign,
  type Command,
  type DesignFile,
  type Layer,
} from "@draftroom/core";
import { finishWorking, workingAfterEdit } from "./mcp-activity.ts";

const box = { x: 0, y: 0, width: 320, height: 160 };

const amber = newLayer(LayerId.make("amber"), "Frame", box);

const moss = newLayer(LayerId.make("moss"), "Frame", { ...box, x: 400 });

const dusk = newLayer(LayerId.make("dusk"), "Frame", box);

const inset = newLayer(LayerId.make("inset"), "Frame", box, amber.id);

const label = newLayer(LayerId.make("label"), "Text", box, inset.id);

const light = newLayer(LayerId.make("light"), "Ellipse", box, inset.id);

const day = PageId.make("day");

const night = PageId.make("night");

const idle = new Set<LayerId>();

function deck(layers: readonly Layer[], other: readonly Layer[] = [dusk]): DesignFile {
  return {
    version: 2,
    name: "Beacon",
    activePageId: day,
    pages: [
      { id: day, name: "Day", layers },
      { id: night, name: "Night", layers: other },
    ],
  };
}

const layers = [amber, inset, label, light, moss];

const before = deck(layers);

function edit(command: Command) {
  const sheet = Effect.runSync(commit({ version: 1, name: before.name, layers }, command));

  return withSheet(before, sheet);
}

it("compares ordered contents even when validation clones every layer", () => {
  const cloned = Effect.runSync(writeDesign(before).pipe(Effect.flatMap(readDesign)));
  expect(workingAfterEdit(idle, before, cloned)).toEqual(idle);

  const changes: Command[] = [
    { kind: "change", edits: new Map([[amber.id, { width: 480 }]]) },
    { kind: "change", edits: new Map([[light.id, { fill: "#112233" }]]) },
    { kind: "add", layers: [newLayer(LayerId.make("sun"), "Ellipse", box, inset.id)] },
    { kind: "remove", ids: new Set([label.id]) },
    { kind: "order", ids: new Set([label.id]), direction: "front" },
  ];

  for (const change of changes)
    expect(workingAfterEdit(idle, before, edit(change))).toEqual(new Set([amber.id]));
});

const move = (layer: Layer, parent: LayerId | null) =>
  edit({
    kind: "reparent",
    parent,
    placements: new Map([[layer.id, { x: 10, y: 10, rotation: 0 }]]),
  });

it("marks both ends of moves and follows promoted or nested artboards", () => {
  const across = deck([amber, inset, light, moss], [dusk, { ...label, parent: dusk.id }]);
  expect(workingAfterEdit(idle, before, across)).toEqual(new Set([amber.id, dusk.id]));
  expect(workingAfterEdit(idle, before, move(label, moss.id))).toEqual(
    new Set([amber.id, moss.id]),
  );
  expect(workingAfterEdit(idle, before, move(inset, null))).toEqual(new Set([amber.id, inset.id]));
  expect(workingAfterEdit(idle, before, move(light, null))).toEqual(new Set([amber.id]));
  expect(workingAfterEdit(new Set([amber.id]), before, move(amber, moss.id))).toEqual(
    new Set([moss.id]),
  );
});

it("marks only artboards whose bound layers change through token updates", () => {
  const brand = ColorTokenId.make("brand");
  const unused = ColorTokenId.make("unused");

  const file: DesignFile = {
    ...deck([amber, inset, { ...light, fill: "#112233", fillToken: brand }, moss]),
    colorTokens: [
      { id: brand, name: "Brand", value: "#112233" },
      { id: unused, name: "Unused", value: "#abcdef" },
    ],
  };

  const recolor = (id: ColorTokenId) =>
    Effect.runSync(changeColorToken(file, { kind: "edit", id, name: "New", value: "#445566" }));

  expect(workingAfterEdit(idle, file, recolor(brand))).toEqual(new Set([amber.id]));
  expect(workingAfterEdit(idle, file, recolor(unused))).toEqual(idle);
});

it("retains existing work across metadata changes and drops absent boards", () => {
  const group: Layer = { ...inset, parent: null, group: true };
  const other = deck([moss, group, label, { ...light, parent: null }]);
  const current = new Set([amber.id, dusk.id]);
  expect(
    workingAfterEdit(current, before, { ...before, name: "Signals", activePageId: night }),
  ).toEqual(current);
  expect(workingAfterEdit(current, before, other)).toEqual(new Set([dusk.id]));
  expect(current).toEqual(new Set([amber.id, dusk.id]));
});

it("finishes whole artboards through a descendant, root or all at once", () => {
  const current = new Set([amber.id, moss.id, dusk.id]);
  const remaining = finishWorking(current, before, [label.id, dusk.id]);
  expect(remaining).toEqual(new Set([moss.id]));
  expect(finishWorking(remaining, before, [label.id, LayerId.make("missing")])).toEqual(remaining);
  expect(finishWorking(current, before)).toEqual(idle);
  expect(current).toEqual(new Set([amber.id, moss.id, dusk.id]));
});
