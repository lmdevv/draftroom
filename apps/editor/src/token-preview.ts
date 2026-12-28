import { Effect, Option } from "effect";
import {
  activePage,
  changeColorToken,
  reconcileTokens,
  type Color,
  type ColorTokenId,
  type DesignFile,
  type Layer,
  type LayerId,
  type PageFill,
  type Patch,
  type ThemeModeId,
} from "@draftroom/core";

/** A color token value that is being edited, in one theme mode or in Base. */
export type EditedColorToken = {
  readonly id: ColorTokenId;
  readonly modeId?: ThemeModeId;
};

/** Layer patches and optional page fill change produced when previewing a color token edit. */
export type TokenColorPreview = {
  readonly layers: ReadonlyMap<LayerId, Patch>;
  readonly pageFill: PageFill | undefined;
};

function layerColorDiff(before: Layer, after: Layer): Patch | undefined {
  let patch: Patch = {};

  if (after.fill !== before.fill) patch = { ...patch, fill: after.fill };

  if (after.fillStack !== before.fillStack && after.fillStack !== undefined)
    patch = { ...patch, fillStack: after.fillStack };

  if (after.border !== before.border && after.border !== undefined)
    patch = { ...patch, border: after.border };

  if (after.outline !== before.outline && after.outline !== undefined)
    patch = { ...patch, outline: after.outline };

  if (after.textStroke !== before.textStroke && after.textStroke !== undefined)
    patch = { ...patch, textStroke: after.textStroke };

  if (after.shadows !== before.shadows && after.shadows !== undefined)
    patch = { ...patch, shadows: after.shadows };

  if (after.typography !== before.typography && after.typography !== undefined)
    patch = { ...patch, typography: after.typography };

  if (after.runs !== before.runs && after.runs !== undefined)
    patch = { ...patch, runs: after.runs };

  return Object.keys(patch).length > 0 ? patch : undefined;
}

/** The layer patches and page fill that the open page gets when a color token takes another value. */
export function tokenColorPreview(
  design: DesignFile,
  { id, modeId }: EditedColorToken,
  value: Color,
): TokenColorPreview {
  const token = design.colorTokens?.find((item) => item.id === id);
  const page = activePage(design);

  if (token === undefined) return { layers: new Map(), pageFill: undefined };
  // Only the open page is on screen.
  const open: DesignFile = { ...design, pages: [page] };

  const changed = changeColorToken(open, {
    kind: "edit",
    id,
    name: token.name,
    value,
    ...(modeId !== undefined && { modeId }),
  }).pipe(
    Effect.map((next) => reconcileTokens(next, open)),
    Effect.option,
    Effect.runSync,
    Option.getOrElse(() => open),
  );

  const afterPage = activePage(changed);
  const before = new Map(page.layers.map((layer) => [layer.id, layer]));
  const layers = new Map<LayerId, Patch>();

  for (const layer of afterPage.layers) {
    const prev = before.get(layer.id);

    if (prev === undefined || prev === layer) continue;
    const diff = layerColorDiff(prev, layer);

    if (diff !== undefined) layers.set(layer.id, diff);
  }

  const pageFill =
    afterPage.fill !== page.fill && afterPage.fill !== undefined ? afterPage.fill : undefined;

  return { layers, pageFill };
}

/** The color patches that the layers of the open page get when a color token takes another value. */
export function tokenColorEdits(
  design: DesignFile,
  token: EditedColorToken,
  value: Color,
): ReadonlyMap<LayerId, Patch> {
  return tokenColorPreview(design, token, value).layers;
}
