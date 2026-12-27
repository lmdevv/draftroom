import { Struct } from "effect";
import {
  ColorTokenId,
  NumberVariableId,
  ThemeTokenId,
  TypographyTokenId,
  mapThemeTokenMeta,
  numberProperties,
  tokenBindingProperties,
  type ColorToken,
  type NumberVariable,
  type ThemeToken,
  type ThemeTokenKind,
  type TypographyToken,
} from "./model.ts";
import { dropLostOverrideTokens } from "./components.ts";
import { detachNumber, detachTokenBinding, mapPages } from "./token-links.ts";
import type { DesignFile } from "./pages.ts";

/** Identifies a single token across Draftroom's four token stores without duplicating state. */
export type TokenRef =
  | { readonly family: "color"; readonly id: ColorTokenId }
  | { readonly family: "theme"; readonly kind: ThemeTokenKind; readonly id: ThemeTokenId }
  | { readonly family: "typography"; readonly id: TypographyTokenId }
  | { readonly family: "number"; readonly id: NumberVariableId };

/** Relative reorder operation applied to one or more selected tokens within their group. */
export type TokenMoveDirection = "up" | "down" | "first" | "last";

/** Result of duplicating one or more tokens in a single document step. */
export type DuplicateTokensResult = {
  readonly design: DesignFile;
  readonly created: readonly TokenRef[];
};

function reorderSequence<Item extends { readonly id: string }>(
  items: readonly Item[],
  selected: ReadonlySet<string>,
  direction: TokenMoveDirection,
) {
  if (items.length <= 1 || selected.size === 0) return { items, changed: false };

  let anySelected = false;

  for (const item of items) {
    if (selected.has(item.id)) {
      anySelected = true;
      break;
    }
  }

  if (!anySelected) return { items, changed: false };

  const next = [...items];

  if (direction === "up") {
    for (let i = 1; i < next.length; i += 1) {
      const prev = next[i - 1];
      const curr = next[i];

      if (
        prev !== undefined &&
        curr !== undefined &&
        selected.has(curr.id) &&
        !selected.has(prev.id)
      ) {
        next[i - 1] = curr;
        next[i] = prev;
      }
    }
  } else if (direction === "down") {
    for (let i = next.length - 2; i >= 0; i -= 1) {
      const curr = next[i];
      const after = next[i + 1];

      if (
        curr !== undefined &&
        after !== undefined &&
        selected.has(curr.id) &&
        !selected.has(after.id)
      ) {
        next[i] = after;
        next[i + 1] = curr;
      }
    }
  } else if (direction === "first") {
    const picked: Item[] = [];
    const rest: Item[] = [];

    for (const item of next) {
      if (selected.has(item.id)) picked.push(item);
      else rest.push(item);
    }

    next.splice(0, next.length, ...picked, ...rest);
  } else {
    const picked: Item[] = [];
    const rest: Item[] = [];

    for (const item of next) {
      if (selected.has(item.id)) picked.push(item);
      else rest.push(item);
    }

    next.splice(0, next.length, ...rest, ...picked);
  }

  let changed = false;

  for (let i = 0; i < items.length; i += 1) {
    if (next[i] !== items[i]) {
      changed = true;
      break;
    }
  }

  return changed ? { items: next, changed: true } : { items, changed: false };
}

/**
 * Reorder one or more selected tokens within their respective token groups in one atomic update.
 * Returns the original `DesignFile` reference when nothing moved.
 */
export function reorderTokens(
  file: DesignFile,
  refs: readonly TokenRef[],
  direction: TokenMoveDirection,
): DesignFile {
  if (refs.length === 0) return file;

  const colorIds = new Set<string>();
  const typeIds = new Set<string>();
  const numberIds = new Set<string>();
  const themeIdsByKind = new Map<ThemeTokenKind, Set<string>>();

  for (const ref of refs) {
    if (ref.family === "color") colorIds.add(ref.id);
    else if (ref.family === "typography") typeIds.add(ref.id);
    else if (ref.family === "number") numberIds.add(ref.id);
    else {
      let bucket = themeIdsByKind.get(ref.kind);

      if (bucket === undefined) {
        bucket = new Set<string>();
        themeIdsByKind.set(ref.kind, bucket);
      }

      bucket.add(ref.id);
    }
  }

  let changed = false;
  let nextColors = file.colorTokens;

  if (nextColors !== undefined && colorIds.size > 0) {
    const moved = reorderSequence(nextColors, colorIds, direction);

    if (moved.changed) {
      nextColors = moved.items;
      changed = true;
    }
  }

  let nextTypes = file.typographyTokens;

  if (nextTypes !== undefined && typeIds.size > 0) {
    const moved = reorderSequence(nextTypes, typeIds, direction);

    if (moved.changed) {
      nextTypes = moved.items;
      changed = true;
    }
  }

  let nextNumbers = file.numberVariables;

  if (nextNumbers !== undefined && numberIds.size > 0) {
    const moved = reorderSequence(nextNumbers, numberIds, direction);

    if (moved.changed) {
      nextNumbers = moved.items;
      changed = true;
    }
  }

  let nextTyped = file.themeTokens;

  if (nextTyped !== undefined && themeIdsByKind.size > 0) {
    let working = nextTyped;

    for (const [kind, ids] of themeIdsByKind) {
      const slice = working.filter((item) => item.kind === kind);
      const moved = reorderSequence(slice, ids, direction);

      if (!moved.changed) continue;
      changed = true;
      let cursor = 0;

      working = working.map((item) =>
        item.kind === kind ? (moved.items[cursor++] ?? item) : item,
      );
    }

    nextTyped = working;
  }

  if (!changed) return file;

  return {
    ...file,
    ...(nextColors !== undefined && { colorTokens: nextColors }),
    ...(nextTypes !== undefined && { typographyTokens: nextTypes }),
    ...(nextNumbers !== undefined && { numberVariables: nextNumbers }),
    ...(nextTyped !== undefined && { themeTokens: nextTyped }),
  };
}

/**
 * Delete one or more tokens across all families in one atomic step.
 * Bound layers detach while retaining their resolved values, and surviving aliases unlink safely.
 */
export function deleteTokens(file: DesignFile, refs: readonly TokenRef[]): DesignFile {
  if (refs.length === 0) return file;

  const colorIds = new Set<ColorTokenId>();
  const themeIds = new Set<ThemeTokenId>();
  const typeIds = new Set<TypographyTokenId>();
  const numberIds = new Set<NumberVariableId>();

  for (const ref of refs) {
    if (ref.family === "color") colorIds.add(ref.id);
    else if (ref.family === "theme") themeIds.add(ref.id);
    else if (ref.family === "typography") typeIds.add(ref.id);
    else numberIds.add(ref.id);
  }

  const prevColors = file.colorTokens ?? [];
  const prevTyped = file.themeTokens ?? [];
  const prevTypes = file.typographyTokens ?? [];
  const prevNumbers = file.numberVariables ?? [];

  const nextColors: ColorToken[] = [];
  let removed = 0;

  for (const token of prevColors) {
    if (colorIds.has(token.id)) {
      removed += 1;
      continue;
    }

    nextColors.push(
      token.alias !== undefined && colorIds.has(token.alias)
        ? Struct.omit(token, ["alias"])
        : token,
    );
  }

  const nextTyped: ThemeToken[] = [];

  for (const token of prevTyped) {
    if (themeIds.has(token.id)) {
      removed += 1;
      continue;
    }

    nextTyped.push(
      token.alias !== undefined && themeIds.has(token.alias)
        ? mapThemeTokenMeta(token, (base) => Struct.omit(base, ["alias"]))
        : token,
    );
  }

  const nextTypes: TypographyToken[] = [];

  for (const token of prevTypes) {
    if (typeIds.has(token.id)) {
      removed += 1;
      continue;
    }

    nextTypes.push(
      token.alias !== undefined && typeIds.has(token.alias) ? Struct.omit(token, ["alias"]) : token,
    );
  }

  const nextNumbers: NumberVariable[] = [];

  for (const token of prevNumbers) {
    if (numberIds.has(token.id)) {
      removed += 1;
      continue;
    }

    nextNumbers.push(
      token.alias !== undefined && numberIds.has(token.alias)
        ? Struct.omit(token, ["alias"])
        : token,
    );
  }

  if (removed === 0) return file;

  const pages = mapPages(file, (layer) => {
    let updated = layer;

    if (updated.fillToken !== undefined && colorIds.has(updated.fillToken)) {
      updated = Struct.omit(updated, ["fillToken"]);
    }

    if (updated.typographyToken !== undefined && typeIds.has(updated.typographyToken)) {
      updated = Struct.omit(updated, ["typographyToken"]);
    }

    if (updated.numberBindings !== undefined && numberIds.size > 0) {
      for (const property of numberProperties) {
        const bound = updated.numberBindings?.[property];

        if (bound !== undefined && numberIds.has(bound)) {
          updated = detachNumber(updated, property);
        }
      }
    }

    if (updated.tokenBindings !== undefined && themeIds.size > 0) {
      for (const property of tokenBindingProperties) {
        const bound = updated.tokenBindings?.[property];

        if (bound !== undefined && themeIds.has(bound)) {
          updated = detachTokenBinding(updated, property);
        }
      }
    }

    return updated;
  });

  const base: DesignFile = {
    ...Struct.omit(file, ["colorTokens", "themeTokens", "typographyTokens", "numberVariables"]),
    ...(nextColors.length > 0 && { colorTokens: nextColors }),
    ...(nextTyped.length > 0 && { themeTokens: nextTyped }),
    ...(nextTypes.length > 0 && { typographyTokens: nextTypes }),
    ...(nextNumbers.length > 0 && { numberVariables: nextNumbers }),
    pages,
  };

  return dropLostOverrideTokens(base);
}

function slugBase(raw: string): string {
  const parts = raw.toLowerCase().match(/[a-z0-9]+/g);

  return parts === null ? "token" : parts.join("-");
}

function nextUniqueId<Id extends string>(
  preferred: string,
  used: Set<string>,
  make: (raw: string) => Id,
): Id {
  const base = slugBase(preferred);
  let suffix = 2;
  let candidate = base + "-" + String(suffix);

  while (used.has(candidate)) {
    suffix += 1;
    candidate = base + "-" + String(suffix);
  }

  used.add(candidate);

  return make(candidate);
}

function nextUniqueName(preferred: string, usedLower: Set<string>): string {
  let suffix = 2;
  let candidate = preferred + " " + String(suffix);

  while (usedLower.has(candidate.toLowerCase())) {
    suffix += 1;
    candidate = preferred + " " + String(suffix);
  }

  usedLower.add(candidate.toLowerCase());

  return candidate;
}

/**
 * Duplicate one or more tokens in a single atomic update, inserting each copy right after its
 * original with a fresh unique name and branded ID.
 */
export function duplicateTokens(
  file: DesignFile,
  refs: readonly TokenRef[],
): DuplicateTokensResult {
  if (refs.length === 0) return { design: file, created: [] };

  const colorIds = new Set<ColorTokenId>();
  const themeIds = new Set<ThemeTokenId>();
  const typeIds = new Set<TypographyTokenId>();
  const numberIds = new Set<NumberVariableId>();

  for (const ref of refs) {
    if (ref.family === "color") colorIds.add(ref.id);
    else if (ref.family === "theme") themeIds.add(ref.id);
    else if (ref.family === "typography") typeIds.add(ref.id);
    else numberIds.add(ref.id);
  }

  const created: TokenRef[] = [];

  // Color tokens
  let nextColors = file.colorTokens;

  if (nextColors !== undefined && colorIds.size > 0) {
    const usedIds = new Set<string>(nextColors.map((item) => item.id));
    const usedNames = new Set<string>(nextColors.map((item) => item.name.toLowerCase()));
    const built: ColorToken[] = [];

    for (const token of nextColors) {
      built.push(token);

      if (!colorIds.has(token.id)) continue;
      const name = nextUniqueName(token.name, usedNames);
      const id = nextUniqueId(name, usedIds, (raw) => ColorTokenId.make(raw));
      built.push({ ...token, id, name });
      created.push({ family: "color", id });
    }

    if (built.length !== nextColors.length) nextColors = built;
  }

  // Typed theme tokens
  let nextTyped = file.themeTokens;

  if (nextTyped !== undefined && themeIds.size > 0) {
    const usedIds = new Set<string>(nextTyped.map((item) => item.id));
    const usedNamesByKind = new Map<ThemeTokenKind, Set<string>>();

    for (const token of nextTyped) {
      let names = usedNamesByKind.get(token.kind);

      if (names === undefined) {
        names = new Set<string>();
        usedNamesByKind.set(token.kind, names);
      }

      names.add(token.name.toLowerCase());
    }

    const built: ThemeToken[] = [];

    for (const token of nextTyped) {
      built.push(token);

      if (!themeIds.has(token.id)) continue;
      const names = usedNamesByKind.get(token.kind) ?? new Set<string>();
      usedNamesByKind.set(token.kind, names);
      const name = nextUniqueName(token.name, names);
      const id = nextUniqueId(token.kind + "-" + name, usedIds, (raw) => ThemeTokenId.make(raw));
      built.push(mapThemeTokenMeta(token, (base) => ({ ...base, id, name })));
      created.push({ family: "theme", kind: token.kind, id });
    }

    if (built.length !== nextTyped.length) nextTyped = built;
  }

  // Typography tokens
  let nextTypes = file.typographyTokens;

  if (nextTypes !== undefined && typeIds.size > 0) {
    const usedIds = new Set<string>(nextTypes.map((item) => item.id));
    const usedNames = new Set<string>(nextTypes.map((item) => item.name.toLowerCase()));
    const built: TypographyToken[] = [];

    for (const token of nextTypes) {
      built.push(token);

      if (!typeIds.has(token.id)) continue;
      const name = nextUniqueName(token.name, usedNames);
      const id = nextUniqueId(name, usedIds, (raw) => TypographyTokenId.make(raw));
      built.push({ ...token, id, name });
      created.push({ family: "typography", id });
    }

    if (built.length !== nextTypes.length) nextTypes = built;
  }

  // Number variables
  let nextNumbers = file.numberVariables;

  if (nextNumbers !== undefined && numberIds.size > 0) {
    const usedIds = new Set<string>(nextNumbers.map((item) => item.id));
    const usedNames = new Set<string>(nextNumbers.map((item) => item.name.toLowerCase()));
    const built: NumberVariable[] = [];

    for (const token of nextNumbers) {
      built.push(token);

      if (!numberIds.has(token.id)) continue;
      const name = nextUniqueName(token.name, usedNames);
      const id = nextUniqueId(name, usedIds, (raw) => NumberVariableId.make(raw));
      built.push({ ...token, id, name });
      created.push({ family: "number", id });
    }

    if (built.length !== nextNumbers.length) nextNumbers = built;
  }

  if (created.length === 0) return { design: file, created: [] };

  return {
    design: {
      ...file,
      ...(nextColors !== undefined && { colorTokens: nextColors }),
      ...(nextTyped !== undefined && { themeTokens: nextTyped }),
      ...(nextTypes !== undefined && { typographyTokens: nextTypes }),
      ...(nextNumbers !== undefined && { numberVariables: nextNumbers }),
    },
    created,
  };
}
