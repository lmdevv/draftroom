import { Effect, Option } from "effect";
import {
  activePage,
  changeColorToken,
  reconcileTokens,
  type Color,
  type ColorTokenId,
  type DesignFile,
  type LayerId,
  type Patch,
  type ThemeModeId,
} from "@draftroom/core";

/** A color token value that is being edited, in one theme mode or in Base. */
export type EditedColorToken = {
  readonly id: ColorTokenId;
  readonly modeId?: ThemeModeId;
};

/** The fills that the layers of the open page get when a color token takes another value. */
export function tokenColorEdits(
  design: DesignFile,
  { id, modeId }: EditedColorToken,
  value: Color,
): ReadonlyMap<LayerId, Patch> {
  const token = design.colorTokens?.find((item) => item.id === id);
  const page = activePage(design);

  if (token === undefined) return new Map();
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

  const before = new Map(page.layers.map((layer) => [layer.id, layer.fill]));

  return new Map(
    activePage(changed).layers.flatMap(({ id: layer, fill }) =>
      fill === before.get(layer) ? [] : [[layer, { fill }] as const],
    ),
  );
}
