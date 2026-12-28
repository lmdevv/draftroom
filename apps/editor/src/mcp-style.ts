import type { Effect } from "effect";
import {
  parseTokenColor,
  stylePatch as patchStyles,
  tokenValue,
  type ColorToken,
  type DesignFile,
  type InvalidStyle,
  type Layer,
  type ParsedCssColor,
  type Patch,
  type ThemeModeId,
} from "@draftroom/core";
import { importColor } from "./import-paint.ts";

export { InvalidStyle } from "@draftroom/core";

const colorVarRef = /--color-[a-z0-9-]+/i;

function makeColorParser(
  file: DesignFile | undefined,
  mode: ThemeModeId | null,
): (value: string) => ParsedCssColor | undefined {
  if (file === undefined) return importColor;

  const byId = new Map<string, ColorToken>(
    (file.colorTokens ?? []).map((token) => [token.id, token]),
  );

  return (value) => {
    const tokenColor = parseTokenColor(value, (id) => {
      const token = byId.get(id);

      return token === undefined ? undefined : { id: token.id, color: tokenValue(token, mode) };
    });

    if (tokenColor !== undefined) return tokenColor;

    if (colorVarRef.test(value)) return undefined;

    return importColor(value);
  };
}

/** Translate an MCP style update, resolving color tokens and browser CSS colors. */
export function stylePatch(
  layer: Layer,
  styles: Parameters<typeof patchStyles>[1],
  parent?: Layer,
  file?: DesignFile,
  mode: ThemeModeId | null = file?.themeMode ?? null,
  svgGroup = false,
): Effect.Effect<Patch, InvalidStyle> {
  return patchStyles(layer, styles, makeColorParser(file, mode), parent, svgGroup);
}
