import { Array as Arr, Effect, Predicate, Schema, Struct } from "effect";
import {
  editableRoots,
  ColorToken,
  validFillToken,
  type ColorTokenId,
  type Layer,
  type LayerId,
} from "./model.ts";
import { activePage, type DesignFile } from "./pages.ts";

const isHexColor = Schema.is(ColorToken.fields.value);

class InvalidColorToken extends Schema.TaggedError<
  InvalidColorToken,
  { readonly brand: unique symbol }
>()("InvalidColorToken", { reason: Schema.String }) {}

/** Atomic mutation for file-scoped solid fill color tokens and layer bindings. */
export type ColorTokenCommand =
  | {
      readonly kind: "create";
      readonly id: ColorTokenId;
      readonly name: string;
      readonly layerId: LayerId;
    }
  | { readonly kind: "bind"; readonly id: ColorTokenId; readonly layerId: LayerId }
  | { readonly kind: "detach"; readonly layerId: LayerId }
  | {
      readonly kind: "edit";
      readonly id: ColorTokenId;
      readonly name: string;
      readonly value: string;
    }
  | { readonly kind: "delete"; readonly id: ColorTokenId };

function invalid(reason: string) {
  return new InvalidColorToken({ reason });
}

function detachLayer(layer: Layer): Layer {
  return Struct.omit(layer, ["fillToken"]);
}

type Page = DesignFile["pages"][number];

function mapPages(
  pages: DesignFile["pages"],
  update: (layer: Layer) => Layer,
  skip?: (page: Page, index: number) => boolean,
): DesignFile["pages"] {
  const revised = Arr.map(pages, (page, index) => {
    if (skip?.(page, index) === true) return page;
    const layers = page.layers.map(update);

    return layers.every((layer, i) => layer === page.layers[i]) ? page : { ...page, layers };
  });

  return revised.every((page, i) => page === pages[i]) ? pages : revised;
}

/** Ordinary edits or foreign pastes may override a bound paint. Only inspect changed pages. */
export function reconcileColorTokens(file: DesignFile, previous?: DesignFile): DesignFile {
  const tokens = new Map((file.colorTokens ?? []).map((token) => [token.id, token]));

  const pages = mapPages(
    file.pages,
    (layer) => (validFillToken(layer, tokens) ? layer : detachLayer(layer)),
    (page, index) =>
      previous?.colorTokens === file.colorTokens && previous?.pages[index]?.layers === page.layers,
  );

  return pages === file.pages ? file : { ...file, pages };
}

function replaceLayer(file: DesignFile, target: Layer, next: Layer): DesignFile {
  const pages = mapPages(
    file.pages,
    (layer) => (layer === target ? next : layer),
    (page) => page.id !== file.activePageId,
  );

  return { ...file, pages };
}

const tokenName = Effect.fn("colorTokens.name")(function* (
  tokens: readonly ColorToken[],
  command: Extract<ColorTokenCommand, { name: string }>,
) {
  const name = command.name.trim();

  if (name === "") return yield* invalid("Enter a color token name.");
  const normalized = name.toLowerCase();

  if (tokens.some((item) => item.id !== command.id && item.name.toLowerCase() === normalized))
    return yield* invalid("A color token with that name already exists.");

  return name;
});

/** A definition edit spans all pages. Direct binding changes require an editable selection. */
export const changeColorToken = Effect.fn("colorTokens.change")(function* (
  file: DesignFile,
  command: ColorTokenCommand,
) {
  const tokens = file.colorTokens ?? [];

  if ("layerId" in command) {
    const layers = activePage(file).layers;
    const [target] = editableRoots(layers, new Set([command.layerId]));

    if (!target) return yield* invalid("Select a visible, unlocked layer on the active page.");

    if (target.group === true) return yield* invalid("Groups cannot use fill color tokens.");

    switch (command.kind) {
      case "detach":
        return target.fillToken === undefined
          ? file
          : replaceLayer(file, target, detachLayer(target));

      case "bind": {
        const token = tokens.find((item) => item.id === command.id);

        if (!token) return yield* invalid("Color token not found.");

        if (target.fillToken === token.id) return file;

        return replaceLayer(file, target, { ...target, fill: token.value, fillToken: token.id });
      }

      case "create": {
        if (!Predicate.isString(target.fill))
          return yield* invalid("Color tokens require a solid fill color.");

        if (tokens.some((item) => item.id === command.id))
          return yield* invalid("Color token ID already exists.");
        const name = yield* tokenName(tokens, command);
        const token = { id: command.id, name, value: target.fill.toLowerCase() };

        const bound = replaceLayer(file, target, {
          ...target,
          fill: token.value,
          fillToken: token.id,
        });

        return { ...bound, colorTokens: [...tokens, token] };
      }
    }

    return command satisfies never;
  }

  const token = tokens.find((item) => item.id === command.id);

  if (!token) return yield* invalid("Color token not found.");

  if (command.kind === "delete") {
    const remaining = tokens.filter((item) => item !== token);

    const pages = mapPages(file.pages, (layer) =>
      layer.fillToken === token.id ? detachLayer(layer) : layer,
    );

    return remaining.length === 0
      ? { ...Struct.omit(file, ["colorTokens"]), pages }
      : { ...file, colorTokens: remaining, pages };
  }

  const name = yield* tokenName(tokens, command);
  const value = command.value.trim().toLowerCase();

  if (!isHexColor(value)) return yield* invalid("Enter a valid six-digit hex color like #3b82f6.");

  const sameColor = token.value.toLowerCase() === value;

  if (sameColor && token.name === name) return file;

  const pages = sameColor
    ? file.pages
    : mapPages(file.pages, (layer) =>
        layer.fillToken === token.id ? { ...layer, fill: value } : layer,
      );

  const colorTokens = tokens.map((item) => (item === token ? { id: item.id, name, value } : item));

  return { ...file, colorTokens, pages };
});
