import { Effect, Equal, Option, Schema, Struct } from "effect";
import { aliasRoots, type Token } from "./aliases.ts";
import {
  ColorToken,
  ColorTokenId,
  NumberVariable,
  NumberVariableId,
  ThemeMode,
  ThemeModeId,
  ThemeToken,
  ThemeTokenId,
  TypographyToken,
  TypographyTokenId,
} from "./model.ts";
import { isDesign, type DesignFile } from "./pages.ts";
import { prefixedClipboard } from "./transfer.ts";

/** Identifies portable Draftroom theme clipboard payloads. */
export const themeClipboardMarker = "Draftroom theme v";

const themeClipboardPrefix = themeClipboardMarker + "1\n";

const maxThemeModes = 256;

const maxTokensPerFamily = 4096;

/** Typed error returned when encoding or pasting an invalid or empty theme clipboard payload. */
export class ThemeTransferError extends Schema.TaggedError<
  ThemeTransferError,
  { readonly brand: unique symbol }
>()("ThemeTransferError", { reason: Schema.String }) {}

const themePayload = Schema.Struct({
  themeModes: Schema.optionalKey(Schema.Array(ThemeMode)),
  themeMode: Schema.optionalKey(ThemeModeId),
  colorTokens: Schema.optionalKey(Schema.Array(ColorToken)),
  numberVariables: Schema.optionalKey(Schema.Array(NumberVariable)),
  typographyTokens: Schema.optionalKey(Schema.Array(TypographyToken)),
  themeTokens: Schema.optionalKey(Schema.Array(ThemeToken)),
});

type ThemePayload = typeof themePayload.Type;

function validFamily<Id extends string, Value>(
  items: readonly Token<Id, Value>[] | undefined,
  modeIds: ReadonlySet<ThemeModeId>,
): boolean {
  if (items === undefined) return true;

  if (items.length > maxTokensPerFamily) return false;
  const ids = new Set<string>();
  const names = new Set<string>();

  for (const item of items) {
    const key = item.name.toLowerCase();

    if (ids.has(item.id) || names.has(key)) return false;
    ids.add(item.id);
    names.add(key);

    if (item.overrides !== undefined) {
      const seenModes = new Set<ThemeModeId>();

      for (const entry of item.overrides) {
        if (!modeIds.has(entry.modeId) || seenModes.has(entry.modeId)) return false;
        seenModes.add(entry.modeId);
      }
    }
  }

  const roots = aliasRoots(items);

  if (roots === undefined) return false;

  for (const item of items) {
    if (item.alias === undefined) continue;
    const root = roots.get(item.id);

    if (
      root === undefined ||
      !Equal.equals(item.value, root.value) ||
      !Equal.equals(item.overrides, root.overrides)
    )
      return false;
  }

  return true;
}

function validThemeTokens(
  items: readonly ThemeToken[] | undefined,
  modeIds: ReadonlySet<ThemeModeId>,
): boolean {
  if (items === undefined) return true;

  if (items.length > maxTokensPerFamily) return false;
  const byId = new Map<ThemeTokenId, ThemeToken>();
  const namesByKind = new Map<string, Set<string>>();

  for (const item of items) {
    const key = item.name.toLowerCase();
    let names = namesByKind.get(item.kind);

    if (names === undefined) {
      names = new Set<string>();
      namesByKind.set(item.kind, names);
    }

    if (byId.has(item.id) || names.has(key)) return false;
    byId.set(item.id, item);
    names.add(key);

    if (item.overrides !== undefined) {
      const seenModes = new Set<ThemeModeId>();

      for (const entry of item.overrides) {
        if (!modeIds.has(entry.modeId) || seenModes.has(entry.modeId)) return false;
        seenModes.add(entry.modeId);
      }
    }
  }

  for (const item of items) {
    if (item.alias !== undefined && byId.get(item.alias)?.kind !== item.kind) return false;
  }

  const roots = aliasRoots(items);

  if (roots === undefined) return false;

  for (const item of items) {
    if (item.alias === undefined) continue;
    const root = roots.get(item.id);

    if (
      root === undefined ||
      !Equal.equals(item.value, root.value) ||
      !Equal.equals(item.overrides, root.overrides)
    )
      return false;
  }

  return true;
}

function validThemePayload(payload: ThemePayload): boolean {
  const modeCount = payload.themeModes?.length ?? 0;
  const colorCount = payload.colorTokens?.length ?? 0;
  const numberCount = payload.numberVariables?.length ?? 0;
  const typeCount = payload.typographyTokens?.length ?? 0;
  const themeTokenCount = payload.themeTokens?.length ?? 0;

  if (modeCount + colorCount + numberCount + typeCount + themeTokenCount === 0) return false;

  if (modeCount > maxThemeModes) return false;

  const modeIds = new Set<ThemeModeId>();
  const modeNames = new Set<string>();

  for (const mode of payload.themeModes ?? []) {
    const key = mode.name.toLowerCase();

    if (modeIds.has(mode.id) || modeNames.has(key)) return false;
    modeIds.add(mode.id);
    modeNames.add(key);
  }

  if (payload.themeMode !== undefined && !modeIds.has(payload.themeMode)) return false;

  return (
    validFamily(payload.colorTokens, modeIds) &&
    validFamily(payload.numberVariables, modeIds) &&
    validFamily(payload.typographyTokens, modeIds) &&
    validThemeTokens(payload.themeTokens, modeIds)
  );
}

const validatedThemePayload = themePayload.check(Schema.makeFilter(validThemePayload));

const themeClipboard = prefixedClipboard(themeClipboardPrefix, validatedThemePayload);

const encodeThemePayload = Schema.encodeEffect(themeClipboard);

const decodeThemePayload = Schema.decodeEffect(themeClipboard, { onExcessProperty: "error" });

function allocateId<Id extends string>(
  preferred: Id,
  used: Set<string>,
  make: (raw: string) => Id,
): Id {
  if (!used.has(preferred)) {
    used.add(preferred);

    return preferred;
  }

  let suffix = 2;

  while (used.has(preferred + "-" + String(suffix))) suffix += 1;
  const next = make(preferred + "-" + String(suffix));
  used.add(next);

  return next;
}

function allocateName(preferred: string, usedLower: Set<string>) {
  const key = preferred.toLowerCase();

  if (!usedLower.has(key)) {
    usedLower.add(key);

    return { name: preferred, renamed: false };
  }

  let suffix = 2;

  while (usedLower.has(key + " " + String(suffix))) suffix += 1;
  const next = preferred + " " + String(suffix);
  usedLower.add(next.toLowerCase());

  return { name: next, renamed: true };
}

function mergeTokenFamily<Id extends string, Value>(
  existing: readonly Token<Id, Value>[] | undefined,
  incoming: readonly Token<Id, Value>[] | undefined,
  modeMap: ReadonlyMap<ThemeModeId, ThemeModeId>,
  makeId: (raw: string) => Id,
) {
  const base = existing ?? [];

  if (incoming === undefined || incoming.length === 0) return { items: base, added: 0, renamed: 0 };

  const usedIds = new Set<string>(base.map((item) => item.id));
  const usedNames = new Set<string>(base.map((item) => item.name.toLowerCase()));
  const idMap = new Map<Id, Id>();
  const allocatedNames = new Map<Id, string>();
  let renamed = 0;

  for (const item of incoming) {
    const nextId = allocateId(item.id, usedIds, makeId);
    idMap.set(item.id, nextId);
    const placed = allocateName(item.name, usedNames);
    allocatedNames.set(item.id, placed.name);

    if (placed.renamed) renamed += 1;
  }

  const additions: Token<Id, Value>[] = [];

  for (const item of incoming) {
    const id = idMap.get(item.id) ?? item.id;
    const name = allocatedNames.get(item.id) ?? item.name;
    const alias = item.alias === undefined ? undefined : idMap.get(item.alias);

    const overrides = item.overrides?.map((entry) => ({
      modeId: modeMap.get(entry.modeId) ?? entry.modeId,
      value: entry.value,
    }));

    const next: Token<Id, Value> = {
      id,
      name,
      value: item.value,
      ...(alias !== undefined && { alias }),
      ...(overrides !== undefined && overrides.length > 0 && { overrides }),
    };

    additions.push(next);
  }

  const combined = [...base, ...additions];
  const roots = aliasRoots(combined);

  if (roots === undefined) return { items: combined, added: additions.length, renamed };

  const resolved: Token<Id, Value>[] = [];

  for (const item of combined) {
    const root = roots.get(item.id);

    if (root === undefined || root === item) {
      resolved.push(item);
      continue;
    }

    const baseItem = Struct.omit(item, ["overrides"]);

    resolved.push(
      root.overrides === undefined
        ? { ...baseItem, value: root.value }
        : { ...baseItem, value: root.value, overrides: root.overrides },
    );
  }

  return { items: resolved, added: additions.length, renamed };
}

function mergeThemeTokens(
  existing: readonly ThemeToken[] | undefined,
  incoming: readonly ThemeToken[] | undefined,
  modeMap: ReadonlyMap<ThemeModeId, ThemeModeId>,
) {
  const base = existing ?? [];

  if (incoming === undefined || incoming.length === 0) return { items: base, added: 0, renamed: 0 };

  const usedIds = new Set<string>(base.map((item) => item.id));
  const usedNamesByKind = new Map<string, Set<string>>();

  for (const item of base) {
    let names = usedNamesByKind.get(item.kind);

    if (names === undefined) {
      names = new Set<string>();
      usedNamesByKind.set(item.kind, names);
    }

    names.add(item.name.toLowerCase());
  }

  const idMap = new Map<ThemeTokenId, ThemeTokenId>();
  const allocatedNames = new Map<ThemeTokenId, string>();
  let renamed = 0;

  for (const item of incoming) {
    const nextId = allocateId(item.id, usedIds, (raw) => ThemeTokenId.make(raw));
    idMap.set(item.id, nextId);
    let names = usedNamesByKind.get(item.kind);

    if (names === undefined) {
      names = new Set<string>();
      usedNamesByKind.set(item.kind, names);
    }

    const placed = allocateName(item.name, names);
    allocatedNames.set(item.id, placed.name);

    if (placed.renamed) renamed += 1;
  }

  const additions: ThemeToken[] = [];

  for (const item of incoming) {
    const id = idMap.get(item.id) ?? item.id;
    const name = allocatedNames.get(item.id) ?? item.name;
    const alias = item.alias === undefined ? undefined : idMap.get(item.alias);

    const overrides = item.overrides?.map((entry) => ({
      modeId: modeMap.get(entry.modeId) ?? entry.modeId,
      value: entry.value,
    }));

    const decoded = Option.getOrUndefined(
      Schema.decodeUnknownOption(ThemeToken)({
        id,
        kind: item.kind,
        name,
        value: item.value,
        ...(alias !== undefined && { alias }),
        ...(overrides !== undefined && overrides.length > 0 && { overrides }),
      }),
    );

    if (decoded !== undefined) additions.push(decoded);
  }

  const combined = [...base, ...additions];
  const roots = aliasRoots(combined);

  if (roots === undefined) return { items: combined, added: additions.length, renamed };

  const resolved: ThemeToken[] = [];

  for (const item of combined) {
    const root = roots.get(item.id);

    if (root === undefined || root === item) {
      resolved.push(item);
      continue;
    }

    const baseItem = Struct.omit(item, ["overrides"]);

    const decoded = Option.getOrUndefined(
      Schema.decodeUnknownOption(ThemeToken)(
        root.overrides === undefined
          ? { ...baseItem, value: root.value }
          : { ...baseItem, value: root.value, overrides: root.overrides },
      ),
    );

    resolved.push(decoded ?? item);
  }

  return { items: resolved, added: additions.length, renamed };
}

/** Summary of tokens and modes merged by {@link pasteTheme}. */
export type ThemePasteSummary = {
  readonly modesAdded: number;
  readonly modesMatched: number;
  readonly colorTokens: number;
  readonly numberVariables: number;
  readonly typographyTokens: number;
  readonly themeTokens: number;
  readonly renamed: number;
};

/** Result of pasting a validated theme into a target document. */
export type ThemePasteResult = {
  readonly design: DesignFile;
  readonly summary: ThemePasteSummary;
};

/** Encode all theme modes, tokens, aliases, and per-mode overrides into a clipboard string. */
export const encodeTheme = Effect.fn("theme.encodeClipboard")(function* (file: DesignFile) {
  const payload: ThemePayload = {
    ...(file.themeModes !== undefined &&
      file.themeModes.length > 0 && {
        themeModes: file.themeModes,
      }),
    ...(file.themeMode !== undefined && { themeMode: file.themeMode }),
    ...(file.colorTokens !== undefined &&
      file.colorTokens.length > 0 && {
        colorTokens: file.colorTokens,
      }),
    ...(file.numberVariables !== undefined &&
      file.numberVariables.length > 0 && {
        numberVariables: file.numberVariables,
      }),
    ...(file.typographyTokens !== undefined &&
      file.typographyTokens.length > 0 && {
        typographyTokens: file.typographyTokens,
      }),
    ...(file.themeTokens !== undefined &&
      file.themeTokens.length > 0 && {
        themeTokens: file.themeTokens,
      }),
  };

  if (
    payload.themeModes === undefined &&
    payload.colorTokens === undefined &&
    payload.numberVariables === undefined &&
    payload.typographyTokens === undefined &&
    payload.themeTokens === undefined
  )
    return yield* new ThemeTransferError({ reason: "No theme modes or tokens to copy." });

  return yield* encodeThemePayload(payload).pipe(
    Effect.mapError(() => new ThemeTransferError({ reason: "Could not encode theme." })),
  );
});

/**
 * Decode an untrusted theme clipboard payload and merge it into `file`.
 *
 * Conflict resolution rules:
 * - **Theme modes**: case-insensitive name matches reuse the existing target mode so incoming
 *   per-mode token overrides land on that mode; new mode names are appended with conflict-free IDs.
 * - **Tokens (color, number, typography)**: existing target tokens are never modified. Incoming
 *   tokens whose names collide case-insensitively with existing or earlier incoming names receive
 *   the lowest available numeric suffix (`" 2"`, `" 3"`, …). Colliding IDs are remapped, and
 *   pasted aliases keep pointing to their pasted source tokens.
 * - **Active document mode**: preserved if the target already has modes; adopted from the copied
 *   theme only when the target had no modes.
 */
export const pasteTheme = Effect.fn("theme.pasteClipboard")(function* (
  file: DesignFile,
  text: string,
) {
  const payload = yield* decodeThemePayload(text).pipe(
    Effect.mapError(
      () => new ThemeTransferError({ reason: "Copy a valid Draftroom theme before pasting." }),
    ),
  );

  const existingModes = file.themeModes ?? [];
  const usedModeIds = new Set<string>(existingModes.map((mode) => mode.id));

  const existingModesByName = new Map(
    existingModes.map((mode) => [mode.name.toLowerCase(), mode.id]),
  );

  const modeMap = new Map<ThemeModeId, ThemeModeId>();
  const addedModes: ThemeMode[] = [];
  let modesMatched = 0;

  for (const mode of payload.themeModes ?? []) {
    const matched = existingModesByName.get(mode.name.toLowerCase());

    if (matched !== undefined) {
      modeMap.set(mode.id, matched);
      modesMatched += 1;
    } else {
      const nextId = allocateId(mode.id, usedModeIds, (raw) => ThemeModeId.make(raw));
      modeMap.set(mode.id, nextId);
      existingModesByName.set(mode.name.toLowerCase(), nextId);
      addedModes.push({ id: nextId, name: mode.name });
    }
  }

  const nextModes = [...existingModes, ...addedModes];

  const colors = mergeTokenFamily(file.colorTokens, payload.colorTokens, modeMap, (raw) =>
    ColorTokenId.make(raw),
  );

  const numbers = mergeTokenFamily(file.numberVariables, payload.numberVariables, modeMap, (raw) =>
    NumberVariableId.make(raw),
  );

  const typography = mergeTokenFamily(
    file.typographyTokens,
    payload.typographyTokens,
    modeMap,
    (raw) => TypographyTokenId.make(raw),
  );

  const typed = mergeThemeTokens(file.themeTokens, payload.themeTokens, modeMap);

  const adoptedMode =
    existingModes.length === 0 && file.themeMode === undefined && payload.themeMode !== undefined
      ? modeMap.get(payload.themeMode)
      : file.themeMode;

  const next: DesignFile = {
    ...Struct.omit(file, [
      "themeModes",
      "themeMode",
      "colorTokens",
      "numberVariables",
      "typographyTokens",
      "themeTokens",
    ]),
    ...(nextModes.length > 0 && { themeModes: nextModes }),
    ...(adoptedMode !== undefined && { themeMode: adoptedMode }),
    ...(colors.items.length > 0 && { colorTokens: colors.items }),
    ...(numbers.items.length > 0 && { numberVariables: numbers.items }),
    ...(typography.items.length > 0 && { typographyTokens: typography.items }),
    ...(typed.items.length > 0 && { themeTokens: typed.items }),
  };

  if (!isDesign(next))
    return yield* new ThemeTransferError({ reason: "Pasted theme produced an invalid document." });

  const result: ThemePasteResult = {
    design: next,
    summary: {
      modesAdded: addedModes.length,
      modesMatched,
      colorTokens: colors.added,
      numberVariables: numbers.added,
      typographyTokens: typography.added,
      themeTokens: typed.added,
      renamed: colors.renamed + numbers.renamed + typography.renamed + typed.renamed,
    },
  };

  return result;
});
