import { Array as Arr, Effect, Schema, Struct } from "effect";
import {
  editableRoots,
  removeThemeTokenOverride,
  ThemeMode,
  type ThemeModeId,
  type LayerId,
} from "./model.ts";
import { activePage, type DesignFile } from "./pages.ts";
import { reconcileTokens } from "./token-links.ts";
import { removeOverride } from "./tokens.ts";

class InvalidTheme extends Schema.TaggedError<InvalidTheme, { readonly brand: unique symbol }>()(
  "InvalidTheme",
  { reason: Schema.String },
) {}

export type ThemeCommand =
  | ({ readonly kind: "create"; readonly frameId?: LayerId } & ThemeMode)
  | ({ readonly kind: "rename" } & ThemeMode)
  | { readonly kind: "delete"; readonly id: ThemeModeId }
  | { readonly kind: "document"; readonly mode: ThemeModeId | null }
  | {
      readonly kind: "frame";
      readonly frameId: LayerId;
      readonly mode: ThemeModeId | null | "inherit";
    };

function documentMode(file: DesignFile, mode: ThemeModeId | null): DesignFile {
  if ((file.themeMode ?? null) === mode) return file;

  return mode === null ? Struct.omit(file, ["themeMode"]) : { ...file, themeMode: mode };
}

function frameMode(file: DesignFile, frameId: LayerId, mode: ThemeModeId | null | "inherit") {
  const page = activePage(file);
  const [frame] = editableRoots(page.layers, new Set([frameId]));

  if (frame?.kind !== "Frame" || frame.group === true)
    return Effect.fail(new InvalidTheme({ reason: "Select a visible, unlocked frame." }));
  const selected = mode === "inherit" ? undefined : mode;

  if (selected === frame.themeMode) return Effect.succeed(file);

  const next =
    selected === undefined ? Struct.omit(frame, ["themeMode"]) : { ...frame, themeMode: selected };

  const layers = page.layers.map((layer) => (layer === frame ? next : layer));

  return Effect.succeed({
    ...file,
    pages: Arr.map(file.pages, (item) => (item === page ? { ...item, layers } : item)),
  });
}

/** Resolve the fallback before discarding overrides so the old snapshot can still be validated. */
function deleteMode(file: DesignFile, id: ThemeModeId): DesignFile {
  const remaining = file.themeModes?.filter((entry) => entry.id !== id) ?? [];

  const pages = Arr.map(file.pages, (page) => {
    const removed = (layer: (typeof page.layers)[number]) =>
      layer.themeMode === id || (remaining.length === 0 && layer.themeMode === null);

    if (!page.layers.some(removed)) return page;

    return {
      ...page,
      layers: page.layers.map((layer) =>
        removed(layer) ? Struct.omit(layer, ["themeMode"]) : layer,
      ),
    };
  });

  const next = reconcileTokens(
    { ...documentMode(file, file.themeMode === id ? null : (file.themeMode ?? null)), pages },
    file,
  );

  const result = {
    ...next,
    ...(next.colorTokens && {
      colorTokens: next.colorTokens.map((token) => removeOverride(token, id)),
    }),
    ...(next.numberVariables && {
      numberVariables: next.numberVariables.map((token) => removeOverride(token, id)),
    }),
    ...(next.typographyTokens && {
      typographyTokens: next.typographyTokens.map((token) => removeOverride(token, id)),
    }),
    ...(next.themeTokens && {
      themeTokens: next.themeTokens.map((token) => removeThemeTokenOverride(token, id)),
    }),
  };

  return remaining.length
    ? { ...result, themeModes: remaining }
    : Struct.omit(result, ["themeModes"]);
}

export const changeTheme = Effect.fn("theme.change")(function* (
  file: DesignFile,
  command: ThemeCommand,
) {
  const modes = file.themeModes ?? [];
  const id = "id" in command ? command.id : command.mode;
  const existing = modes.find((mode) => mode.id === id);

  if (command.kind !== "create" && id !== "inherit" && id !== null && !existing)
    return yield* new InvalidTheme({ reason: "Theme mode not found." });

  switch (command.kind) {
    case "document":
      return reconcileTokens(documentMode(file, command.mode), file);
    case "frame":
      return reconcileTokens(yield* frameMode(file, command.frameId, command.mode), file);
    case "delete":
      return deleteMode(file, command.id);
    case "create":
    case "rename": {
      const name = command.name.trim();
      const mode = { id: command.id, name };

      if (!Schema.is(ThemeMode)(mode))
        return yield* new InvalidTheme({ reason: "Enter a mode name other than Base or Inherit." });

      if (
        modes.some(
          (entry) => entry.id !== mode.id && entry.name.toLowerCase() === name.toLowerCase(),
        )
      )
        return yield* new InvalidTheme({ reason: "A mode with that name already exists." });

      if (command.kind === "rename")
        return existing?.name === name
          ? file
          : { ...file, themeModes: modes.map((entry) => (entry === existing ? mode : entry)) };

      if (existing) return yield* new InvalidTheme({ reason: "Mode ID already exists." });
      const next = { ...file, themeModes: [...modes, mode] };

      const assigned =
        command.frameId === undefined
          ? documentMode(next, mode.id)
          : yield* frameMode(next, command.frameId, mode.id);

      return reconcileTokens(assigned, file);
    }
  }

  return command satisfies never;
});
