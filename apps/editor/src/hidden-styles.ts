import { hasGroupStyles, svgGroupIds, type Sheet } from "@draftroom/core";

/** What to tell the person when an edit makes groups hide styles that they showed until then. */
export function hiddenStyles(before: Sheet, after: Sheet): string | undefined {
  if (before.layers === after.layers) return undefined;
  const shown = svgGroupIds(before.layers);

  if (shown.size === 0) return undefined;
  const still = svgGroupIds(after.layers);

  const hidden = after.layers.filter(
    (layer) => shown.has(layer.id) && !still.has(layer.id) && hasGroupStyles(layer),
  );

  const [first] = hidden;

  if (first === undefined) return undefined;

  return hidden.length === 1
    ? "“" + first.name + "” shows its own styles again once it holds only paths"
    : String(hidden.length) + " groups show their own styles again once they hold only paths";
}
