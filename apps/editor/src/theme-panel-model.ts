import { Predicate } from "effect";
import {
  themeTokenCssPrefix,
  themeTokenValue,
  tokenValue,
  type DesignFile,
  type ThemeModeId,
  type ThemeToken,
  type ThemeTokenKind,
  type TokenMoveDirection,
  type TokenRef,
} from "@draftroom/core";
import { fontFamilyLabel } from "./font-menu-model.ts";
import { formatThemeTokenDisplay } from "./token-binding-select.tsx";

/** Uniform pixel height for both group headings and token rows in the virtualized list. */
export const themeRowHeight = 28;

/** Number of extra rows rendered above and below the visible scroll window. */
const themeOverscanRows = 12;

/** Token kinds available from the + / Create token menu. */
export type MenuTokenKind = "color" | ThemeTokenKind;

/** All foldable group keys shown in the unified Theme tab list. */
export type TokenGroupKey = MenuTokenKind | "typography" | "number";

export type KindDescriptor = {
  readonly kind: MenuTokenKind;
  readonly label: string;
  readonly prefix: string;
  readonly badge: string;
};

/** Exact 3-group, 11-kind Tailwind CSS 4 menu structure matching Paper's Theme tab. */
export const tokenKindGroups: readonly {
  readonly id: string;
  readonly label: string;
  readonly items: readonly KindDescriptor[];
}[] = [
  {
    id: "appearance",
    label: "Appearance",
    items: [
      { kind: "color", label: "Color", prefix: "--color-*", badge: "" },
      { kind: "opacity", label: "Opacity", prefix: "--opacity-*", badge: "%" },
      { kind: "radius", label: "Radius", prefix: "--radius-*", badge: "╭" },
    ],
  },
  {
    id: "layout",
    label: "Layout",
    items: [
      { kind: "spacing", label: "Spacing", prefix: "--spacing-*", badge: "↔" },
      { kind: "container", label: "Container", prefix: "--container-*", badge: "□" },
      { kind: "breakpoint", label: "Breakpoint", prefix: "--breakpoint-*", badge: "⇔" },
    ],
  },
  {
    id: "typography",
    label: "Typography",
    items: [
      { kind: "fontFamily", label: "Font family", prefix: "--font-*", badge: "Aa" },
      { kind: "fontWeight", label: "Font weight", prefix: "--font-weight-*", badge: "B" },
      { kind: "fontSize", label: "Font size", prefix: "--text-*", badge: "T" },
      { kind: "lineHeight", label: "Line height", prefix: "--leading-*", badge: "↕" },
      { kind: "letterSpacing", label: "Letter spacing", prefix: "--tracking-*", badge: "AV" },
    ],
  },
];

const allKindDescriptors: readonly KindDescriptor[] = tokenKindGroups.flatMap(
  (group) => group.items,
);

export const descriptorByKind = new Map<MenuTokenKind, KindDescriptor>(
  allKindDescriptors.map((item) => [item.kind, item]),
);

type GroupMeta = {
  readonly key: TokenGroupKey;
  readonly label: string;
  readonly prefix: string;
  readonly badge: string;
};

const groupOrder: readonly GroupMeta[] = [
  ...allKindDescriptors.map((item): GroupMeta => ({
    key: item.kind,
    label: item.label,
    prefix: item.prefix,
    badge: item.badge,
  })),
  { key: "typography", label: "Type styles", prefix: "--type-*", badge: "Ag" },
  { key: "number", label: "Number variables", prefix: "--number-*", badge: "#" },
];

/** Stable string key for selection, focus, and React keying of a `TokenRef`. */
export function tokenKey(ref: TokenRef): string {
  return ref.family + ":" + ref.id;
}

/** Pre-indexed token row data built once per `(design, modeId)` for instant search and scroll. */
export type TokenEntry = {
  readonly key: string;
  readonly ref: TokenRef;
  readonly groupKey: TokenGroupKey;
  readonly name: string;
  /** Displayed on the right of the row. Empty for colors. */
  readonly displayValue: string;
  readonly swatchColor?: string;
  readonly swatchOpacity?: number;
  readonly badge?: string;
  readonly aliasName?: string;
  readonly hasModeOverride: boolean;
  readonly indexInGroup: number;
  readonly groupSize: number;
  readonly searchText: string;
};

/** One rendered row in the flat virtualized token list. */
export type TokenRow =
  | {
      readonly rowKind: "group";
      readonly key: string;
      readonly groupKey: TokenGroupKey;
      readonly label: string;
      readonly prefix: string;
      readonly count: number;
      readonly collapsed: boolean;
    }
  | {
      readonly rowKind: "token";
      readonly key: string;
      readonly entry: TokenEntry;
    };

/** Build pre-indexed entries for every token in `design`, ordered by group then stored order. */
export function buildTokenEntries(
  design: DesignFile,
  modeId: ThemeModeId | undefined,
): readonly TokenEntry[] {
  const entries: TokenEntry[] = [];

  // 1. Color tokens
  const colors = design.colorTokens ?? [];
  const colorNameById = new Map(colors.map((t) => [t.id, t.name]));

  for (let i = 0; i < colors.length; i += 1) {
    const token = colors[i];

    if (token === undefined) continue;
    const resolved = tokenValue(token, modeId);
    const ref: TokenRef = { family: "color", id: token.id };

    const aliasName = token.alias === undefined ? undefined : colorNameById.get(token.alias);

    const hasModeOverride =
      modeId !== undefined && token.overrides?.some((entry) => entry.modeId === modeId) === true;

    entries.push({
      key: tokenKey(ref),
      ref,
      groupKey: "color",
      name: token.name,
      displayValue: "",
      swatchColor: resolved,
      ...(aliasName !== undefined && { aliasName }),
      hasModeOverride,
      indexInGroup: i,
      groupSize: colors.length,
      searchText: (
        token.name +
        " --color-" +
        token.name +
        " --color-" +
        token.id +
        " color " +
        resolved
      ).toLowerCase(),
    });
  }

  // 2. Typed ThemeTokens grouped in canonical descriptor order
  const typed = design.themeTokens ?? [];
  const typedNameById = new Map(typed.map((t) => [t.id, t.name]));
  const typedByKind = new Map<ThemeTokenKind, ThemeToken[]>();

  for (const token of typed) {
    let bucket = typedByKind.get(token.kind);

    if (bucket === undefined) {
      bucket = [];
      typedByKind.set(token.kind, bucket);
    }

    bucket.push(token);
  }

  for (const descriptor of allKindDescriptors) {
    if (descriptor.kind === "color") continue;
    const kind = descriptor.kind;
    const items = typedByKind.get(kind);

    if (items === undefined || items.length === 0) continue;
    const prefix = "--" + themeTokenCssPrefix[kind] + "-";

    for (let i = 0; i < items.length; i += 1) {
      const token = items[i];

      if (token === undefined) continue;
      const display = formatThemeTokenDisplay(token, modeId);
      const rawVal = themeTokenValue(token, modeId);
      const ref: TokenRef = { family: "theme", kind, id: token.id };
      const aliasName = token.alias === undefined ? undefined : typedNameById.get(token.alias);

      const hasModeOverride =
        modeId !== undefined && token.overrides?.some((entry) => entry.modeId === modeId) === true;

      entries.push({
        key: tokenKey(ref),
        ref,
        groupKey: kind,
        name: token.name,
        displayValue: display,
        ...(kind === "opacity"
          ? { swatchOpacity: Predicate.isNumber(rawVal) ? rawVal / 100 : 1 }
          : { badge: descriptor.badge }),
        ...(aliasName !== undefined && { aliasName }),
        hasModeOverride,
        indexInGroup: i,
        groupSize: items.length,
        searchText: (
          token.name +
          " " +
          prefix +
          token.name +
          " " +
          prefix +
          token.id +
          " " +
          descriptor.label +
          " " +
          display
        ).toLowerCase(),
      });
    }
  }

  // 3. Draftroom composite typography tokens
  const types = design.typographyTokens ?? [];
  const typeNameById = new Map(types.map((t) => [t.id, t.name]));

  for (let i = 0; i < types.length; i += 1) {
    const token = types[i];

    if (token === undefined) continue;
    const resolved = tokenValue(token, modeId);
    const ref: TokenRef = { family: "typography", id: token.id };
    const display = String(resolved.fontSize) + " px · " + String(resolved.typography.weight);
    const aliasName = token.alias === undefined ? undefined : typeNameById.get(token.alias);

    const hasModeOverride =
      modeId !== undefined && token.overrides?.some((entry) => entry.modeId === modeId) === true;

    entries.push({
      key: tokenKey(ref),
      ref,
      groupKey: "typography",
      name: token.name,
      displayValue: display,
      badge: "Ag",
      ...(aliasName !== undefined && { aliasName }),
      hasModeOverride,
      indexInGroup: i,
      groupSize: types.length,
      searchText: (
        token.name +
        " --type-" +
        token.name +
        " --type-" +
        token.id +
        " type styles typography " +
        display +
        " " +
        fontFamilyLabel(resolved.typography.family)
      ).toLowerCase(),
    });
  }

  // 4. Draftroom legacy number variables
  const numbers = design.numberVariables ?? [];
  const numberNameById = new Map(numbers.map((t) => [t.id, t.name]));

  for (let i = 0; i < numbers.length; i += 1) {
    const token = numbers[i];

    if (token === undefined) continue;
    const resolved = tokenValue(token, modeId);
    const ref: TokenRef = { family: "number", id: token.id };
    const display = String(resolved) + " px";
    const aliasName = token.alias === undefined ? undefined : numberNameById.get(token.alias);

    const hasModeOverride =
      modeId !== undefined && token.overrides?.some((entry) => entry.modeId === modeId) === true;

    entries.push({
      key: tokenKey(ref),
      ref,
      groupKey: "number",
      name: token.name,
      displayValue: display,
      badge: "#",
      ...(aliasName !== undefined && { aliasName }),
      hasModeOverride,
      indexInGroup: i,
      groupSize: numbers.length,
      searchText: (
        token.name +
        " --number-" +
        token.name +
        " --number-" +
        token.id +
        " number variables " +
        display
      ).toLowerCase(),
    });
  }

  return entries;
}

export type VisibleTokenView = {
  readonly rows: readonly TokenRow[];
  readonly visibleTokenKeys: readonly string[];
  readonly matchCount: number;
};

/**
 * Filter pre-indexed entries by `query`, apply foldable group state (always expanding groups while
 * searching so matches are immediately visible), and return a flat row sequence for virtualization.
 */
export function buildVisibleRows(
  entries: readonly TokenEntry[],
  query: string,
  collapsedGroups: ReadonlySet<TokenGroupKey>,
): VisibleTokenView {
  const needle = query.trim().toLowerCase();
  const filtering = needle !== "";

  const grouped = new Map<TokenGroupKey, TokenEntry[]>();
  let matchCount = 0;

  for (const entry of entries) {
    if (filtering && !entry.searchText.includes(needle)) continue;
    matchCount += 1;
    let bucket = grouped.get(entry.groupKey);

    if (bucket === undefined) {
      bucket = [];
      grouped.set(entry.groupKey, bucket);
    }

    bucket.push(entry);
  }

  const rows: TokenRow[] = [];
  const visibleTokenKeys: string[] = [];

  for (const meta of groupOrder) {
    const items = grouped.get(meta.key);

    if (items === undefined || items.length === 0) continue;
    const collapsed = !filtering && collapsedGroups.has(meta.key);

    rows.push({
      rowKind: "group",
      key: "group:" + meta.key,
      groupKey: meta.key,
      label: meta.label,
      prefix: meta.prefix,
      count: items.length,
      collapsed,
    });

    if (collapsed) continue;

    for (const entry of items) {
      rows.push({ rowKind: "token", key: entry.key, entry });
      visibleTokenKeys.push(entry.key);
    }
  }

  return { rows, visibleTokenKeys, matchCount };
}

/** Compute a contiguous range of visible token keys between `anchorKey` and `targetKey`. */
export function selectRange(
  visibleTokenKeys: readonly string[],
  anchorKey: string | undefined,
  targetKey: string,
): ReadonlySet<string> {
  const targetIndex = visibleTokenKeys.indexOf(targetKey);

  if (targetIndex === -1) return new Set();
  const anchorIndex = anchorKey === undefined ? targetIndex : visibleTokenKeys.indexOf(anchorKey);

  if (anchorIndex === -1) return new Set([targetKey]);
  const lo = Math.min(anchorIndex, targetIndex);
  const hi = Math.max(anchorIndex, targetIndex);

  return new Set(visibleTokenKeys.slice(lo, hi + 1));
}

/** Check whether moving `selectedKeys` in `direction` would change at least one group's order. */
export function canMoveSelection(
  entries: readonly TokenEntry[],
  selectedKeys: ReadonlySet<string>,
  direction: TokenMoveDirection,
): boolean {
  if (selectedKeys.size === 0) return false;

  const grouped = new Map<TokenGroupKey, TokenEntry[]>();

  for (const entry of entries) {
    let bucket = grouped.get(entry.groupKey);

    if (bucket === undefined) {
      bucket = [];
      grouped.set(entry.groupKey, bucket);
    }

    bucket.push(entry);
  }

  for (const items of grouped.values()) {
    if (items.length <= 1) continue;

    if (direction === "up" || direction === "first") {
      let seenUnselected = false;

      for (const item of items) {
        if (selectedKeys.has(item.key)) {
          if (seenUnselected) return true;
        } else {
          seenUnselected = true;
        }
      }
    } else {
      let seenUnselected = false;

      for (let i = items.length - 1; i >= 0; i -= 1) {
        const item = items[i];

        if (item === undefined) continue;

        if (selectedKeys.has(item.key)) {
          if (seenUnselected) return true;
        } else {
          seenUnselected = true;
        }
      }
    }
  }

  return false;
}

/** Human-readable header label matching Paper's count row (`No tokens`, `1 token`, `84 tokens`). */
export function formatTokenCountLabel(total: number): string {
  if (total === 0) return "No tokens";

  return total === 1 ? "1 token" : String(total) + " tokens";
}

/** Inclusive-start, exclusive-end virtualized window over the flat token rows. */
export type RowWindow = { readonly start: number; readonly end: number };

/** Compute the inclusive-start, exclusive-end virtualized window over `rows`. */
export function visibleRowWindow(
  totalRows: number,
  scrollTop: number,
  viewportHeight: number,
): RowWindow {
  if (totalRows === 0) return { start: 0, end: 0 };
  const height = viewportHeight > 0 ? viewportHeight : 600;
  const start = Math.max(0, Math.floor(scrollTop / themeRowHeight) - themeOverscanRows);

  const end = Math.min(
    totalRows,
    Math.ceil((scrollTop + height) / themeRowHeight) + themeOverscanRows,
  );

  return { start, end };
}
