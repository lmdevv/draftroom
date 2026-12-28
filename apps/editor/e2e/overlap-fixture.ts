import {
  activePage,
  LayerId,
  newLayer,
  readDesign,
  type DesignFile,
  type FrameLayout,
  type Layer,
} from "@draftroom/core";
import type { Page } from "@playwright/test";
import { Effect } from "effect";
import { savedText } from "./menu.ts";

const hug = { mode: "hug", min: null, max: null } as const;

/** What every stack here has besides its direction and its gap. */
export const packed = { padding: 10, align: "start", justify: "start" } as const;

/** A stack on the page that fits its children. */
export const stackLayer = (
  id: string,
  place: Pick<Layer, "x" | "y">,
  layout: FrameLayout,
  extra: Partial<Layer> = {},
): Layer => ({
  ...newLayer(LayerId.make(id), "Frame", { ...place, width: 200, height: 60 }),
  name: id,
  fill: "#eef2ff",
  widthSizing: hug,
  heightSizing: hug,
  layout,
  ...extra,
});

const colors = ["#3366cc", "#228844", "#cc5533", "#8844aa", "#22646f", "#b7791f"] as const;

/** Boxes with a light line around them, so that a person sees where one lies over the other. */
export const stackItems = (
  parent: string,
  count: number,
  size: Pick<Layer, "width" | "height">,
): readonly Layer[] =>
  colors.slice(0, count).map((fill, index) => {
    const id = LayerId.make(`${parent}-${String(index)}`);
    const box = newLayer(id, "Rectangle", { x: 0, y: 0, ...size }, LayerId.make(parent));

    return Object.assign(box, {
      name: `${parent} ${String(index)}`,
      fill,
      border: { width: 2, color: "#ffffff" },
    });
  });

/** The layers of the open page as they are saved. */
export async function savedLayers(page: Page): Promise<readonly Layer[]> {
  const design: DesignFile = await Effect.runPromise(readDesign((await savedText(page)) ?? ""));

  return activePage(design).layers;
}

type Place = { readonly left: number; readonly top: number; right: number; bottom: number };

/** Where the canvas draws each layer, in its own pixels. */
function readPlaces(page: Page): Promise<ReadonlyMap<string, Place>> {
  return page
    .evaluate(() => {
      const [first] = document.querySelectorAll<HTMLElement>(".camera [data-id]");

      const scale =
        first === undefined ? 1 : first.getBoundingClientRect().width / first.offsetWidth;

      return Array.from(document.querySelectorAll(".camera [data-id]"), (element) => {
        const { left, top, right, bottom } = element.getBoundingClientRect();

        return [
          element.getAttribute("data-id") ?? "",
          { left: left / scale, top: top / scale, right: right / scale, bottom: bottom / scale },
        ] as const;
      });
    })
    .then((entries) => new Map(entries));
}

const near = (one: number, two: number) => Math.abs(one - two) < 0.6;

/**
 * Compare the space between the children of every stack with the gap that the file has. All children
 * must be of one height in a row and of one width in a column, and have no margins of their own.
 */
export async function unevenGaps(page: Page): Promise<readonly string[]> {
  const layers = await savedLayers(page);
  const places = await readPlaces(page);

  return layers.flatMap((stack) => {
    const { layout } = stack;

    if (layout === undefined || stack.hidden) return [];
    const down = layout.direction === "column";

    const items = layers
      .filter((layer) => layer.parent === stack.id && !layer.hidden && layer.pins == null)
      .flatMap(({ id, name }) => {
        const place = places.get(id);

        return place === undefined
          ? []
          : [
              {
                name,
                start: down ? place.top : place.left,
                end: down ? place.bottom : place.right,
                line: down ? place.left : place.top,
                lineEnd: down ? place.right : place.bottom,
              },
            ];
      });

    return items.slice(1).flatMap((item, index) => {
      const before = items[index];

      if (before === undefined) return [];
      const same = near(before.line, item.line);
      const drawn = same ? item.start - before.end : item.line - before.lineEnd;
      const want = same ? layout.gap : (layout.wrap?.gap ?? Number.NaN);

      return near(drawn, want)
        ? []
        : [`${before.name} to ${item.name}: want ${String(want)}, got ${drawn.toFixed(2)}`];
    });
  });
}
