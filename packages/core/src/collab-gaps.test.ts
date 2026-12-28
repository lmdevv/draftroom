import { assert, it } from "@effect/vitest";
import { hasNegativeGap, namesNegativeGap, withoutDeletedNegativeGaps } from "./collab-gaps.ts";
import {
  applyPatch,
  canReadPatch,
  ClientId,
  colorLinkVersion,
  designToReplica,
  diffReplica,
  LayerId,
  negativeGapVersion,
  newLayer,
  NumberVariableId,
  OperationSeq,
  PageId,
  ThemeModeId,
  type DesignFile,
  type Layer,
} from "./index.ts";

const stackId = LayerId.make("stack");

const common = { padding: 0, align: "start", justify: "start" } as const;

const stack = (layout: Layer["layout"], overrides?: Layer["overrides"]): Layer => ({
  ...newLayer(stackId, "Frame", { x: 0, y: 0, width: 200, height: 40 }),
  ...(layout && { layout }),
  ...(overrides && { overrides }),
});

const fileOf = (
  layers: readonly Layer[],
  extra: Partial<Pick<DesignFile, "numberVariables" | "themeModes">> = {},
): DesignFile => ({
  version: 2,
  name: "Room",
  activePageId: PageId.make("canvas"),
  pages: [{ id: PageId.make("canvas"), name: "Canvas", layers }],
  ...extra,
});

const opId = { clientId: ClientId.make("a"), seq: OperationSeq.make(1) };

const grid = { columns: "1fr", rows: "none", autoFlow: "row" } as const;

const dark = ThemeModeId.make("dark");

const variable = (value: number, override?: number) => ({
  themeModes: [{ id: dark, name: "Dark" }],
  numberVariables: [
    {
      id: NumberVariableId.make("space"),
      name: "Space",
      value,
      ...(override !== undefined && { overrides: [{ modeId: dark, value: override }] }),
    },
  ],
});

const calm = fileOf([stack({ ...common, direction: "row", gap: 0 })]);

const cases: readonly (readonly [string, DesignFile])[] = [
  ["a row", fileOf([stack({ ...common, direction: "row", gap: -4 })])],
  [
    "lines that wrap",
    fileOf([
      stack({
        ...common,
        direction: "row",
        gap: 0,
        wrap: { enabled: true, gap: -4, align: "start" },
      }),
    ]),
  ],
  [
    "the rows of a grid",
    fileOf([stack({ ...common, direction: "grid", gap: 0, grid: { ...grid, rowGap: -4 } })]),
  ],
  [
    "a grid that waits in a row",
    fileOf([stack({ ...common, direction: "row", gap: 0, grid: { ...grid, rowGap: -4 } })]),
  ],
  ["an override", fileOf([stack(undefined, { [LayerId.make("slot")]: { layout: { gap: -4 } } })])],
  ["a number variable", fileOf(calm.pages[0].layers, variable(-4))],
  ["a variable in another theme", fileOf(calm.pages[0].layers, variable(4, -4))],
];

for (const [name, file] of cases)
  it("finds a gap below zero in " + name + ", and drops it once deleted", () => {
    const empty = designToReplica(fileOf([]));
    const patch = diffReplica(empty, file, opId);
    const room = applyPatch(empty, patch);

    assert.isTrue(namesNegativeGap(patch));
    assert.isTrue(hasNegativeGap(room));
    assert.isFalse(canReadPatch(colorLinkVersion, patch, () => room));
    assert.isTrue(canReadPatch(negativeGapVersion, patch, () => room));

    const removal = diffReplica(room, fileOf([]), opId);
    const left = applyPatch(room, removal);
    assert.isFalse(namesNegativeGap(removal));
    assert.isFalse(hasNegativeGap(left));
    assert.isTrue(JSON.stringify(left).includes("-4"));
    assert.isFalse(JSON.stringify(withoutDeletedNegativeGaps(left)).includes("-4"));
  });

it("leaves a room without one alone", () => {
  const room = designToReplica(calm);

  assert.isFalse(hasNegativeGap(room));
  assert.isFalse(namesNegativeGap(diffReplica(designToReplica(fileOf([])), calm, opId)));
  assert.strictEqual(withoutDeletedNegativeGaps(room), room);
});
