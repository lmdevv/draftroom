import { LayerId, newLayer, typographyOf, type Layer } from "@draftroom/core";
import { assert, it } from "vitest";
import { drawnLayer } from "./drawn-layer.ts";
import { indexScene } from "./geometry.ts";
import { textDefaults } from "./text-defaults.ts";

const id = (name: string) => LayerId.make(name);

const board = newLayer(id("board"), "Frame", { x: 0, y: 0, width: 300, height: 200 });

const scene = indexScene({ version: 1, name: "Text", layers: [board] });

const night = { color: "#282828", opacity: 1 };

const draft = (parent: LayerId | null) =>
  drawnLayer(id("new"), "Text", { x: 10, y: 10 }, parent, (point) => point);

it("starts with black or white, whichever reads better on what is behind the text", () => {
  assert.equal(textDefaults(draft(null), null, scene, undefined).fill, "#000000");
  assert.equal(textDefaults(draft(null), null, scene, night).fill, "#ffffff");
  assert.equal(textDefaults(draft(board.id), null, scene, night).fill, "#000000");
});

it("copies the last text's style without its decoration, and avoids an invisible color", () => {
  const last: Layer = {
    ...draft(null),
    fill: "#ffffff",
    fontSize: 23,
    typography: {
      ...typographyOf(draft(null)),
      weight: 400,
      italic: true,
      lineHeight: "30px",
      letterSpacing: "2%",
      align: "right",
      decoration: "line-through",
    },
  };

  const next = textDefaults(draft(null), last, scene, night);
  assert.equal(next.fill, "#ffffff");
  assert.equal(next.fontSize, 23);
  assert.equal(next.text, "");
  assert.deepEqual(next.typography, { ...typographyOf(last), decoration: "none" });
  assert.equal(textDefaults(draft(board.id), last, scene, night).fill, "#000000");
  assert.equal(
    textDefaults(draft(null), { ...last, fill: "#000000" }, scene, night).fill,
    "#000000",
  );
});
