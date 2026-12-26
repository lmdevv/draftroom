import { newLayer, typographyOf, type Layer, type LayerId, type Point } from "@draftroom/core";

const hug = { mode: "hug", min: null, max: null } as const;

const drawnSize = 100;

/** Starting style for a layer made with a drawing tool. Imports and agents set their own. */
export function drawnLayer(
  id: LayerId,
  kind: Layer["kind"],
  at: Point,
  parent: LayerId | null,
  snap: (point: Point) => Point,
): Layer {
  if (kind === "Text") {
    const layer = newLayer(id, kind, { ...snap(at), width: 1, height: 20 }, parent);

    return {
      ...layer,
      text: "",
      fill: "#000000",
      fontSize: 16,
      typography: {
        ...typographyOf(layer),
        weight: 600,
        lineHeight: "auto",
        letterSpacing: "0%",
      },
      widthSizing: hug,
      heightSizing: hug,
    };
  }

  const corner = snap({ x: at.x - drawnSize / 2, y: at.y - drawnSize / 2 });
  const layer = newLayer(id, kind, { ...corner, width: drawnSize, height: drawnSize }, parent);

  return kind === "Frame" ? layer : { ...layer, fill: "#dddddd" };
}
