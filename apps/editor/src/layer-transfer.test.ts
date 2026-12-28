import { LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { assert, it } from "vitest";
import { indexScene, type Scene } from "./geometry.ts";
import { detachBranches, placeBranches, targetedCopies } from "./layer-transfer.ts";

const view = { x: 0, y: 0, width: 1000, height: 800 };

const box = (x: number, y: number, width = 40, height = 40) => ({ x, y, width, height });

const board = newLayer(LayerId.make("board"), "Frame", box(100, 100, 400, 300));

const chip = newLayer(LayerId.make("chip"), "Rectangle", box(20, 30), board.id);

const seal = newLayer(LayerId.make("seal"), "Rectangle", box(200, 90), board.id);

const tray = newLayer(LayerId.make("tray"), "Frame", box(600, 100, 200, 100));

const coin = newLayer(LayerId.make("coin"), "Ellipse", box(10, 10, 20, 20), tray.id);

const flag = newLayer(LayerId.make("flag"), "Rectangle", box(700, 500));

const layers = [board, chip, seal, tray, coin, flag];

function paste(
  copied: readonly Layer[],
  selection: readonly Layer[],
  now: readonly Layer[] = layers,
  visible = view,
) {
  const sheet: Sheet = { version: 1, name: "Desk", layers };
  const source = detachBranches(sheet, indexScene(sheet), copied);
  let count = 0;

  const placed = placeBranches(
    source,
    indexScene({ ...sheet, layers: now }),
    selection,
    visible,
    () => LayerId.make("copy" + String(count++)),
  );

  const [root] = placed.layers;

  return { parent: root?.parent, x: root?.x, y: root?.y, before: placed.before };
}

it("covers the original when the copy stays beside it, wherever the original is now", () => {
  const same = { parent: board.id, x: 20, y: 30, before: seal.id };
  assert.deepEqual(paste([chip], [chip]), same);
  assert.deepEqual(paste([chip], [seal]), { ...same, before: null });
  assert.deepEqual(paste([chip], [board]), { ...same, before: null });
  assert.deepEqual(paste([flag], []), { parent: null, x: 700, y: 500, before: null });

  const moved = layers.map((layer) => (layer === chip ? { ...chip, x: 90, y: 5 } : layer));
  assert.deepEqual(paste([chip], [chip], moved), { ...same, x: 90, y: 5 });
});

it("centers in the frame it moves to, before the layer that follows the selected one", () => {
  assert.deepEqual(paste([chip], [tray]), { parent: tray.id, x: 80, y: 30, before: null });
  assert.deepEqual(paste([flag], [chip]), { parent: board.id, x: 180, y: 130, before: seal.id });
  // A frame that is too large still shares the center of the one that holds it.
  assert.deepEqual(paste([board], [tray]), { parent: tray.id, x: -100, y: -100, before: null });
});

it("centers in the view when the original is nested, gone or out of sight", () => {
  const center = { parent: null, x: 480, y: 380, before: null };
  assert.deepEqual(paste([chip], []), center);
  assert.deepEqual(paste([chip], [board, tray]), { ...center, before: flag.id });
  assert.deepEqual(
    paste(
      [flag],
      [],
      layers.filter((layer) => layer !== flag),
    ),
    center,
  );
  const away = { ...view, x: 2000 };
  assert.deepEqual(paste([flag], [], layers, away), { ...center, x: 2480 });
});

it("puts a copied artboard in the first free place to the right of the original", () => {
  const twin = { ...board, id: LayerId.make("twin"), x: 520 };
  const wall = { ...tray, id: LayerId.make("wall"), x: 1000, y: 380 };
  const now = [board, chip, seal, twin, flag, wall];
  // The twin starts exactly where the copy would, then the wall overlaps the next place.
  assert.deepEqual(paste([board], [board], now), {
    parent: null,
    x: 1220,
    y: 100,
    before: twin.id,
  });
  assert.deepEqual(paste([board], [twin], now), {
    parent: null,
    x: 1220,
    y: 100,
    before: flag.id,
  });
  assert.deepEqual(paste([board], [board], [board, twin]), {
    parent: null,
    x: 940,
    y: 100,
    before: twin.id,
  });
});

it("lines up targeted copies with the top left corner of each target", () => {
  const sheet: Sheet = { version: 1, name: "Desk", layers };
  const scene = indexScene(sheet);
  let count = 0;

  const build = targetedCopies(detachBranches(sheet, scene, [chip, seal]), scene, "replace", () =>
    LayerId.make("copy" + String(count++)),
  );

  assert.deepEqual(
    build(flag).layers.map(({ parent, x, y }) => ({ parent, x, y })),
    [
      { parent: null, x: 700, y: 500 },
      { parent: null, x: 880, y: 560 },
    ],
  );
});

const copyId = () => LayerId.make("copy");

it("starts from the saved size beside the original, where flex sizing works it out again", () => {
  const row: Layer = {
    ...board,
    layout: { direction: "row", gap: 0, padding: 0, align: "start", justify: "start" },
  };

  const growing: Layer = { ...chip, otherStyles: { "flex-grow": "1", "max-height": "50%" } };
  const sheet: Sheet = { version: 1, name: "Desk", layers: [row, growing, tray] };
  const scene = indexScene(sheet);
  const shown = { ...growing, width: 400, height: 38 };
  const drawn: Scene = { ...scene, byId: new Map([...scene.byId, [growing.id, shown]]) };
  const copied = detachBranches(sheet, drawn, [growing]);

  const sizeBeside = (selected: Layer, now = drawn) => {
    const [root] = placeBranches(copied, now, [selected], view, copyId).layers;

    return [root?.width, root?.height, root?.otherStyles];
  };

  assert.deepEqual(sizeBeside(growing), [40, 40, growing.otherStyles]);
  assert.deepEqual(sizeBeside(tray), [400, 38, undefined]);

  // Somebody gave the original another size since then.
  const resized = indexScene({ ...sheet, layers: [row, { ...chip, width: 90 }, tray] });
  assert.deepEqual(sizeBeside(chip, resized), [400, 38, growing.otherStyles]);
});
