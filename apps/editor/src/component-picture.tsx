import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Hexagon } from "lucide-react";
import { Struct } from "effect";
import { freezeFill, LayerId, type Box, type Layer } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { measureOffscreen } from "./measure-sheet.tsx";
import { drawnBounds } from "./picture-bounds.ts";
import { renderTree } from "./render-tree.tsx";
import { StillPixelRatio } from "./still-pictures.ts";

/** Size of the picture inside the padding and the border of its 40 px box. */
const pictureSize = 32;

function sameLayers(a: readonly Layer[] | undefined, b: readonly Layer[] | undefined): boolean {
  if (a === b) return true;

  if (a === undefined || b === undefined || a.length !== b.length) return false;

  return a.every((layer, index) => layer === b[index]);
}

function sameBox(a: Box, b: Box): boolean {
  return (
    Math.abs(a.x - b.x) < 0.5 &&
    Math.abs(a.y - b.y) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

/** The size that a main gets from its parent. Only a layout of everything around it can tell. */
function useFilledSize(main: Layer | undefined, surroundings: readonly Layer[] | undefined) {
  const [size, setSize] = useState<Pick<Layer, "width" | "height">>();

  useEffect(() => {
    if (main === undefined || surroundings === undefined) return undefined;

    // Measuring renders on its own, which React does not allow inside an effect.
    const timer = setTimeout(() => {
      const scene = measureOffscreen({ version: 1, name: main.name, layers: surroundings });
      const measured = scene.byId.get(main.id);

      if (measured !== undefined) setSize({ width: measured.width, height: measured.height });
    }, 0);

    return () => clearTimeout(timer);
  }, [main, surroundings]);

  return surroundings === undefined ? undefined : size;
}

/** The branch on its own, at the origin and with IDs that differ from those on the canvas. */
function pictureLayers(
  main: Layer,
  branch: readonly Layer[],
  size: Pick<Layer, "width" | "height"> | undefined,
): readonly Layer[] {
  const rename = (id: LayerId) => LayerId.make("preview/" + main.id + "/" + id);

  return branch.map((layer) =>
    layer.id === main.id
      ? {
          ...Struct.omit(main, ["pins", "gridCell"]),
          ...(size !== undefined && freezeFill({ ...main, ...size })),
          id: rename(main.id),
          parent: null,
          x: 0,
          y: 0,
          hidden: false,
        }
      : {
          ...layer,
          id: rename(layer.id),
          parent: layer.parent === null ? null : rename(layer.parent),
        },
  );
}

/** A small still picture of a main component, scaled so that everything it draws is visible. */
export const ComponentPicture = memo(
  function ComponentPicture({
    branch,
    surroundings,
  }: {
    readonly branch: readonly Layer[];
    /** The top-level branch around a main that takes its size from its parent. */
    readonly surroundings: readonly Layer[] | undefined;
  }) {
    const main = branch[0];
    const size = useFilledSize(main, surroundings);
    const origin = useRef<HTMLDivElement>(null);
    const [bounds, setBounds] = useState<Box>();

    const root = useMemo(() => {
      if (main === undefined) return undefined;
      const layers = pictureLayers(main, branch, size);

      return {
        width: Math.max(1, layers[0]?.width ?? main.width),
        height: Math.max(1, layers[0]?.height ?? main.height),
        drawing: renderTree(indexScene({ version: 1, name: main.name, layers }), null, null, null),
      };
    }, [branch, main, size]);

    useLayoutEffect(() => {
      const element = origin.current;

      if (element === null || root === undefined) return undefined;
      const box = element;
      const { width } = root;

      function measure() {
        const next = drawnBounds(box, width);

        if (next !== undefined)
          setBounds((current) =>
            current !== undefined && sameBox(current, next) ? current : next,
          );
      }

      measure();
      // Text can change its size when its font arrives.
      const observer = new ResizeObserver(measure);

      for (const layer of box.children) observer.observe(layer);

      return () => observer.disconnect();
    }, [root]);

    if (root === undefined)
      return <Hexagon aria-hidden="true" className="component-thumb-fallback" />;

    const { width, height, drawing } = root;
    const view = bounds ?? { x: 0, y: 0, width, height };
    const scale = Math.min(1, pictureSize / Math.max(view.width, view.height));

    return (
      <svg
        aria-hidden="true"
        className="component-thumb-svg"
        width="100%"
        height="100%"
        viewBox={[view.x, view.y, view.width, view.height].join(" ")}
        preserveAspectRatio="xMidYMid meet"
      >
        <foreignObject width={width} height={height}>
          <div ref={origin} style={{ position: "relative", width, height }}>
            <StillPixelRatio value={scale * window.devicePixelRatio}>{drawing}</StillPixelRatio>
          </div>
        </foreignObject>
      </svg>
    );
  },
  (before, after) =>
    sameLayers(before.branch, after.branch) && sameLayers(before.surroundings, after.surroundings),
);
