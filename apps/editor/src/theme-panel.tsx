import "./theme-panel.css";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUp,
  Palette,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Predicate, Schema } from "effect";
import {
  ColorTokenId,
  isLineHeight,
  isTypeMetric,
  ThemeTokenId,
  themeTokenCssPrefix,
  themeTokenValue,
  tokenValue,
  Typography,
  type ColorToken,
  type DesignFile,
  type NumberVariable,
  type NumberVariableId,
  type NumericThemeTokenKind,
  type ThemeMode,
  type ThemeToken,
  type ThemeTokenCommand,
  type ThemeTokenKind,
  type TypographyToken,
} from "@draftroom/core";
import { ColorPicker } from "./color-picker.tsx";
import { DesktopFonts } from "./desktop-bridge.ts";
import { FontMenu } from "./font-menu.tsx";
import { collectFileFamilies, fontFamilyLabel } from "./font-menu-model.ts";
import { NumberField, SelectField, type Choice } from "./inspector-fields.tsx";
import { session } from "./session.ts";
import { tokenId } from "./token-controls.tsx";
import { formatThemeTokenDisplay } from "./token-binding-select.tsx";

const isFontFamily = Schema.is(Typography.fields.family);

type MenuTokenKind = "color" | ThemeTokenKind;

type KindDescriptor = {
  readonly kind: MenuTokenKind;
  readonly label: string;
  readonly prefix: string;
  readonly badge: string;
};

const tokenKindGroups: readonly {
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

const descriptorByKind = new Map<MenuTokenKind, KindDescriptor>(
  allKindDescriptors.map((item) => [item.kind, item]),
);

const weightPresets: readonly Choice<string>[] = [
  { value: "100", label: "100 Thin" },
  { value: "200", label: "200 Extra light" },
  { value: "300", label: "300 Light" },
  { value: "400", label: "400 Regular" },
  { value: "500", label: "500 Medium" },
  { value: "600", label: "600 Semibold" },
  { value: "700", label: "700 Bold" },
  { value: "800", label: "800 Extra bold" },
  { value: "900", label: "900 Black" },
];

const convertKindOptions: readonly Choice<"number" | NumericThemeTokenKind>[] = [
  { value: "number", label: "Number (untyped)" },
  { value: "spacing", label: "Spacing (--spacing-*)" },
  { value: "radius", label: "Radius (--radius-*)" },
  { value: "container", label: "Container (--container-*)" },
  { value: "breakpoint", label: "Breakpoint (--breakpoint-*)" },
  { value: "opacity", label: "Opacity (--opacity-*)" },
  { value: "fontSize", label: "Font size (--text-*)" },
  { value: "fontWeight", label: "Font weight (--font-weight-*)" },
];

type TokenDraft =
  | {
      readonly mode: "create";
      readonly kind: "color";
      readonly name: string;
      readonly value: string;
    }
  | {
      readonly mode: "edit";
      readonly kind: "color";
      readonly id: ColorTokenId;
      readonly name: string;
      readonly value: string;
      readonly alias: ColorTokenId | "";
      readonly hadAlias: boolean;
      readonly hasOverride: boolean;
    }
  | {
      readonly mode: "create";
      readonly kind: ThemeTokenKind;
      readonly name: string;
      readonly value: ThemeToken["value"];
    }
  | {
      readonly mode: "edit";
      readonly kind: ThemeTokenKind;
      readonly id: ThemeTokenId;
      readonly name: string;
      readonly value: ThemeToken["value"];
      readonly alias: ThemeTokenId | "";
      readonly hadAlias: boolean;
      readonly hasOverride: boolean;
    }
  | {
      readonly mode: "edit";
      readonly kind: "number";
      readonly id: NumberVariableId;
      readonly name: string;
      readonly value: number;
      readonly targetKind: "number" | NumericThemeTokenKind;
      readonly hasOverride: boolean;
    };

function defaultDraft(kind: MenuTokenKind): TokenDraft {
  switch (kind) {
    case "color":
      return { mode: "create", kind: "color", name: "", value: "#3b82f6" };
    case "opacity":
      return { mode: "create", kind: "opacity", name: "", value: 50 };
    case "radius":
      return { mode: "create", kind: "radius", name: "", value: 8 };
    case "spacing":
      return { mode: "create", kind: "spacing", name: "", value: 16 };
    case "container":
      return { mode: "create", kind: "container", name: "", value: 448 };
    case "breakpoint":
      return { mode: "create", kind: "breakpoint", name: "", value: 768 };
    case "fontFamily":
      return { mode: "create", kind: "fontFamily", name: "", value: "Inter Variable" };
    case "fontWeight":
      return { mode: "create", kind: "fontWeight", name: "", value: 600 };
    case "fontSize":
      return { mode: "create", kind: "fontSize", name: "", value: 16 };
    case "lineHeight":
      return { mode: "create", kind: "lineHeight", name: "", value: "1.5" };
    case "letterSpacing":
      return { mode: "create", kind: "letterSpacing", name: "", value: "0%" };
  }

  return kind satisfies never;
}

function buildDefineCommand(
  kind: ThemeTokenKind,
  id: ThemeTokenId,
  name: string,
  value: ThemeToken["value"],
): ThemeTokenCommand | undefined {
  switch (kind) {
    case "opacity":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "opacity", id, name, value }
        : undefined;
    case "radius":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "radius", id, name, value }
        : undefined;
    case "spacing":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "spacing", id, name, value }
        : undefined;
    case "container":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "container", id, name, value }
        : undefined;
    case "breakpoint":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "breakpoint", id, name, value }
        : undefined;
    case "fontWeight":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "fontWeight", id, name, value }
        : undefined;
    case "fontSize":
      return Predicate.isNumber(value)
        ? { kind: "define", tokenKind: "fontSize", id, name, value }
        : undefined;
    case "fontFamily":
      return isFontFamily(value)
        ? {
            kind: "define",
            tokenKind: "fontFamily",
            id,
            name,
            value,
          }
        : undefined;
    case "lineHeight":
      return Predicate.isString(value)
        ? { kind: "define", tokenKind: "lineHeight", id, name, value }
        : undefined;
    case "letterSpacing":
      return Predicate.isString(value)
        ? { kind: "define", tokenKind: "letterSpacing", id, name, value }
        : undefined;
  }

  return kind satisfies never;
}

function focusInput(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}

function matchesSearch(
  needle: string,
  name: string,
  prefix: string,
  kindLabel: string,
  formattedValue: string,
): boolean {
  if (needle === "") return true;
  const hay = (name + " " + prefix + " " + kindLabel + " " + formattedValue).toLowerCase();

  return hay.includes(needle);
}

/** Interactive 11-kind Tailwind v4 design tokens browser and editor inside the Theme tab. */
export function ThemeTokensSection({
  design,
  activeMode,
  googleFontsEnabled,
}: {
  readonly design: DesignFile;
  readonly activeMode: ThemeMode | undefined;
  readonly googleFontsEnabled: boolean;
}) {
  const localFamilies = useContext(DesktopFonts);
  const fileFamilies = useMemo(() => collectFileFamilies(design), [design]);
  const modeId = activeMode?.id ?? design.themeMode;

  const colors = design.colorTokens ?? [];
  const typed = design.themeTokens ?? [];
  const numbers = design.numberVariables ?? [];
  const types = design.typographyTokens ?? [];

  const totalCount = colors.length + typed.length + numbers.length + types.length;
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [draft, setDraft] = useState<TokenDraft>();
  const [error, setError] = useState<string>();

  const plusRef = useRef<HTMLButtonElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [menuPos, setMenuPos] = useState({ left: 8, top: 80 });

  useLayoutEffect(() => {
    if (menuAnchor === null) return undefined;

    function place() {
      if (menuAnchor === null) return;
      const rect = menuAnchor.getBoundingClientRect();
      const menuWidth = menuRef.current?.offsetWidth ?? 218;
      const menuHeight = menuRef.current?.offsetHeight ?? 390;
      const minTop = 62;
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8));

      const top =
        rect.bottom + 4 + menuHeight <= window.innerHeight - 8
          ? Math.max(minTop, rect.bottom + 4)
          : Math.max(
              minTop,
              Math.min(rect.top - menuHeight - 4, window.innerHeight - menuHeight - 8),
            );

      setMenuPos({ left: Math.round(left), top: Math.round(top) });
    }

    place();
    window.addEventListener("resize", place);

    return () => window.removeEventListener("resize", place);
  }, [menuAnchor]);

  useEffect(() => {
    if (menuAnchor === null) return undefined;

    function onPointerDown(event: PointerEvent) {
      const target = event.target;

      if (
        target instanceof Node &&
        (menuRef.current?.contains(target) === true || menuAnchor?.contains(target) === true)
      )
        return;
      setMenuAnchor(null);
    }

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setMenuAnchor(null);
    }

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menuAnchor]);

  function openKind(kind: MenuTokenKind) {
    setMenuAnchor(null);
    setError(undefined);
    setDraft(defaultDraft(kind));
  }

  function closeDraft() {
    setDraft(undefined);
    setError(undefined);
  }

  function startEditColor(token: ColorToken) {
    setError(undefined);
    setDraft({
      mode: "edit",
      kind: "color",
      id: token.id,
      name: token.name,
      value: tokenValue(token, modeId),
      alias: token.alias ?? "",
      hadAlias: token.alias !== undefined,
      hasOverride:
        activeMode !== undefined &&
        token.overrides?.some((entry) => entry.modeId === activeMode.id) === true,
    });
  }

  function startEditThemeToken(token: ThemeToken) {
    setError(undefined);
    setDraft({
      mode: "edit",
      kind: token.kind,
      id: token.id,
      name: token.name,
      value: themeTokenValue(token, modeId),
      alias: token.alias ?? "",
      hadAlias: token.alias !== undefined,
      hasOverride:
        activeMode !== undefined &&
        token.overrides?.some((entry) => entry.modeId === activeMode.id) === true,
    });
  }

  function startEditNumber(variable: NumberVariable) {
    setError(undefined);
    setDraft({
      mode: "edit",
      kind: "number",
      id: variable.id,
      name: variable.name,
      value: tokenValue(variable, modeId),
      targetKind: "number",
      hasOverride:
        activeMode !== undefined &&
        variable.overrides?.some((entry) => entry.modeId === activeMode.id) === true,
    });
  }

  function submitDraft() {
    if (draft === undefined) return;
    const trimmed = draft.name.trim();

    if (trimmed === "") {
      setError("Enter a token name.");

      return;
    }

    if (draft.kind === "color") {
      const problem =
        draft.mode === "create"
          ? session.colorToken({
              kind: "define",
              id: ColorTokenId.make(tokenId(trimmed)),
              name: trimmed,
              value: draft.value,
            })
          : draft.alias !== "" || draft.hadAlias
            ? session.colorToken({
                kind: "alias",
                id: draft.id,
                name: trimmed,
                target: draft.alias === "" ? null : draft.alias,
              })
            : session.colorToken({
                kind: "edit",
                id: draft.id,
                name: trimmed,
                value: draft.value,
                ...(activeMode !== undefined && { modeId: activeMode.id }),
              });

      if (problem !== undefined) setError(problem);
      else closeDraft();

      return;
    }

    if (draft.kind === "number") {
      if (draft.targetKind !== "number") {
        const problem = session.convertNumberVariableKind({
          kind: "convert",
          id: draft.id,
          targetKind: draft.targetKind,
        });

        if (problem !== undefined) setError(problem);
        else closeDraft();

        return;
      }

      const problem = session.numberVariable({
        kind: "edit",
        id: draft.id,
        name: trimmed,
        value: draft.value,
        ...(activeMode !== undefined && { modeId: activeMode.id }),
      });

      if (problem !== undefined) setError(problem);
      else closeDraft();

      return;
    }

    // Typed ThemeToken kinds
    if (draft.kind === "lineHeight" && !isLineHeight(String(draft.value).trim())) {
      setError("Enter auto or a positive line height (number, px, or %).");

      return;
    }

    if (
      draft.kind === "letterSpacing" &&
      !isTypeMetric("letterSpacing", String(draft.value).trim())
    ) {
      setError("Enter a valid letter spacing (px or %).");

      return;
    }

    const cleanValue =
      draft.kind === "lineHeight" || draft.kind === "letterSpacing"
        ? String(draft.value).trim()
        : draft.value;

    if (draft.mode === "create") {
      const command = buildDefineCommand(
        draft.kind,
        ThemeTokenId.make(tokenId(trimmed)),
        trimmed,
        cleanValue,
      );

      if (command === undefined) {
        setError("Enter a valid token value.");

        return;
      }

      const problem = session.themeToken(command);

      if (problem !== undefined) setError(problem);
      else closeDraft();

      return;
    }

    const problem =
      draft.alias !== "" || draft.hadAlias
        ? session.themeToken({
            kind: "alias",
            id: draft.id,
            name: trimmed,
            target: draft.alias === "" ? null : draft.alias,
          })
        : session.themeToken({
            kind: "edit",
            id: draft.id,
            name: trimmed,
            value: cleanValue,
            ...(activeMode !== undefined && { modeId: activeMode.id }),
          });

    if (problem !== undefined) setError(problem);
    else closeDraft();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    closeDraft();
  }

  const needle = query.trim().toLowerCase();

  const filteredColors = colors.filter((token) =>
    matchesSearch(needle, token.name, "--color-" + token.id, "Color", tokenValue(token, modeId)),
  );

  const filteredTypedByKind = new Map<ThemeTokenKind, readonly ThemeToken[]>();

  for (const descriptor of allKindDescriptors) {
    if (descriptor.kind === "color") continue;
    const kind = descriptor.kind;
    const prefix = "--" + themeTokenCssPrefix[kind] + "-";

    const matching = typed.filter(
      (token) =>
        token.kind === kind &&
        matchesSearch(
          needle,
          token.name,
          prefix + token.id,
          descriptor.label,
          formatThemeTokenDisplay(token, modeId),
        ),
    );

    if (matching.length > 0) filteredTypedByKind.set(kind, matching);
  }

  const filteredNumbers = numbers.filter((token) =>
    matchesSearch(
      needle,
      token.name,
      "--number-" + token.id,
      "Number variables",
      String(tokenValue(token, modeId)) + " px",
    ),
  );

  const filteredTypes = types.filter((token) => {
    const resolved = tokenValue(token, modeId);

    return matchesSearch(
      needle,
      token.name,
      "--type-" + token.id,
      "Type styles",
      String(resolved.fontSize) + " px " + fontFamilyLabel(resolved.typography.family),
    );
  });

  const visibleCount =
    filteredColors.length +
    Array.from(filteredTypedByKind.values()).reduce((sum, items) => sum + items.length, 0) +
    filteredNumbers.length +
    filteredTypes.length;

  const isEmpty = totalCount === 0;
  const isFiltering = needle !== "";

  function toggleMenu(anchor: HTMLElement | null) {
    setMenuAnchor((current) => (current === anchor ? null : anchor));
  }

  const draftDescriptor =
    draft === undefined || draft.kind === "number" ? undefined : descriptorByKind.get(draft.kind);

  const sameKindAliases =
    draft === undefined || draft.mode !== "edit"
      ? []
      : draft.kind === "color"
        ? colors.filter((token) => token.id !== draft.id)
        : draft.kind === "number"
          ? []
          : typed.filter((token) => token.kind === draft.kind && token.id !== draft.id);

  return (
    <div className="theme-tokens-panel">
      <div className="theme-tokens-header">
        <h2>Tokens</h2>
        <span className="theme-token-count" data-testid="token-count">
          {isFiltering ? String(visibleCount) + " / " + String(totalCount) : totalCount}
        </span>
        <button
          type="button"
          className="fill-toggle"
          title="Search tokens"
          aria-label="Search tokens"
          aria-pressed={searchOpen}
          onClick={() => {
            if (searchOpen) {
              setSearchOpen(false);
              setQuery("");
            } else {
              setSearchOpen(true);
              queueMicrotask(() => searchInputRef.current?.focus());
            }
          }}
        >
          <Search />
        </button>
        <button
          ref={plusRef}
          type="button"
          className="fill-toggle"
          title="Add token"
          aria-label="Add token"
          aria-haspopup="menu"
          aria-expanded={menuAnchor !== null && menuAnchor === plusRef.current}
          onClick={() => toggleMenu(plusRef.current)}
        >
          <Plus />
        </button>
      </div>

      {searchOpen ? (
        <div className="theme-tokens-search">
          <Search aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="search"
            aria-label="Filter tokens"
            placeholder="Search tokens…"
            value={query}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setQuery("");
                setSearchOpen(false);
              }
            }}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          {query !== "" ? (
            <button
              type="button"
              aria-label="Clear search"
              title="Clear search"
              onClick={() => {
                setQuery("");
                searchInputRef.current?.focus();
              }}
            >
              <X />
            </button>
          ) : null}
        </div>
      ) : null}

      {draft !== undefined ? (
        <form
          className="theme-token-editor"
          onSubmit={(event) => {
            event.preventDefault();
            submitDraft();
          }}
        >
          <div className="theme-token-editor-head">
            <strong>
              {draft.mode === "create" ? "New " : "Edit "}
              {draft.kind === "number" ? "Number variable" : (draftDescriptor?.label ?? draft.kind)}
            </strong>
            <code>{draft.kind === "number" ? "--number-*" : (draftDescriptor?.prefix ?? "")}</code>
          </div>

          <label className="field">
            <span>Name</span>
            <input
              ref={focusInput}
              aria-label="Token name"
              placeholder="e.g. md, accent, sans"
              value={draft.name}
              onKeyDown={handleKeyDown}
              onChange={(event) => {
                setError(undefined);
                setDraft({ ...draft, name: event.currentTarget.value });
              }}
            />
          </label>

          {draft.kind === "number" ? (
            <SelectField<"number" | NumericThemeTokenKind>
              label="Token kind"
              value={draft.targetKind}
              options={convertKindOptions}
              onChange={(targetKind) => {
                setError(undefined);
                setDraft({ ...draft, targetKind });
              }}
            />
          ) : null}

          {draft.mode === "edit" && draft.kind !== "number" && sameKindAliases.length > 0 ? (
            <SelectField<string>
              label="Alias of"
              value={draft.alias}
              options={[
                { value: "", label: "Independent" },
                ...sameKindAliases.map((token) => ({ value: token.id, label: token.name })),
              ]}
              onChange={(nextAlias) => {
                setError(undefined);

                if (draft.kind === "color") {
                  setDraft({
                    ...draft,
                    alias: nextAlias === "" ? "" : ColorTokenId.make(nextAlias),
                  });
                } else {
                  setDraft({
                    ...draft,
                    alias: nextAlias === "" ? "" : ThemeTokenId.make(nextAlias),
                  });
                }
              }}
            />
          ) : null}

          {draft.mode === "edit" &&
          draft.kind !== "number" &&
          (draft.alias !== "" || draft.hadAlias) ? (
            <small>
              {draft.alias !== ""
                ? "Follows the linked token in every mode."
                : "Save to unlink and edit independently."}
            </small>
          ) : draft.kind === "number" && draft.targetKind !== "number" ? (
            <small>
              Converts this legacy number variable into a typed token. Compatible layer bindings
              migrate automatically.
            </small>
          ) : (
            <>
              {draft.mode === "edit" && activeMode !== undefined ? (
                <>
                  <small>Editing value for {activeMode.name}.</small>
                  {draft.hasOverride ? (
                    <button
                      type="button"
                      className="reset-mode"
                      onClick={() => {
                        let problem: string | undefined;

                        if (draft.kind === "color") {
                          problem = session.colorToken({
                            kind: "reset",
                            id: draft.id,
                            modeId: activeMode.id,
                          });
                        } else if (draft.kind === "number") {
                          problem = session.numberVariable({
                            kind: "reset",
                            id: draft.id,
                            modeId: activeMode.id,
                          });
                        } else {
                          problem = session.themeToken({
                            kind: "reset",
                            id: draft.id,
                            modeId: activeMode.id,
                          });
                        }

                        if (problem !== undefined) setError(problem);
                        else closeDraft();
                      }}
                    >
                      Reset to Base
                    </button>
                  ) : null}
                </>
              ) : null}

              {draft.kind === "color" ? (
                <ColorPicker
                  label="Token value"
                  value={draft.value}
                  onCommit={(value) => {
                    setError(undefined);
                    setDraft({ ...draft, value });
                  }}
                />
              ) : draft.kind === "opacity" ? (
                <NumberField
                  label="Token value"
                  caption="Opacity"
                  percentage
                  min={0}
                  max={100}
                  value={Predicate.isNumber(draft.value) ? draft.value : 50}
                  onCommit={(value) => {
                    setError(undefined);
                    setDraft({ ...draft, value });
                  }}
                />
              ) : draft.kind === "radius" || draft.kind === "spacing" || draft.kind === "number" ? (
                <NumberField
                  label="Token value"
                  caption="Pixels"
                  min={0}
                  value={Predicate.isNumber(draft.value) ? draft.value : 0}
                  onCommit={(value) => {
                    setError(undefined);
                    setDraft({ ...draft, value });
                  }}
                />
              ) : draft.kind === "container" ||
                draft.kind === "breakpoint" ||
                draft.kind === "fontSize" ? (
                <NumberField
                  label="Token value"
                  caption="Pixels"
                  min={1}
                  value={Predicate.isNumber(draft.value) ? draft.value : 16}
                  onCommit={(value) => {
                    setError(undefined);
                    setDraft({ ...draft, value });
                  }}
                />
              ) : draft.kind === "fontFamily" ? (
                <FontMenu
                  value={isFontFamily(draft.value) ? draft.value : "Inter Variable"}
                  fileFamilies={fileFamilies}
                  localFamilies={localFamilies}
                  googleFontsEnabled={googleFontsEnabled}
                  onChange={(family) => {
                    setError(undefined);
                    setDraft({ ...draft, value: family });
                  }}
                />
              ) : draft.kind === "fontWeight" ? (
                <>
                  <SelectField
                    label="Weight preset"
                    value={
                      weightPresets.some((p) => p.value === String(draft.value))
                        ? String(draft.value)
                        : undefined
                    }
                    options={weightPresets}
                    onChange={(next) => {
                      setError(undefined);
                      setDraft({ ...draft, value: Number(next) });
                    }}
                  />
                  <NumberField
                    label="Token value"
                    caption="Weight"
                    integer
                    min={1}
                    max={1000}
                    value={Predicate.isNumber(draft.value) ? draft.value : 400}
                    onCommit={(value) => {
                      setError(undefined);
                      setDraft({ ...draft, value });
                    }}
                  />
                </>
              ) : (
                <label className="field">
                  <span>{draft.kind === "lineHeight" ? "Leading" : "Tracking"}</span>
                  <input
                    aria-label="Token value"
                    placeholder={
                      draft.kind === "lineHeight" ? "1.5, 24px, 150%, auto" : "-2.5% or 0.5px"
                    }
                    value={String(draft.value)}
                    onKeyDown={handleKeyDown}
                    onChange={(event) => {
                      setError(undefined);
                      setDraft({ ...draft, value: event.currentTarget.value });
                    }}
                  />
                </label>
              )}
            </>
          )}

          {error !== undefined ? <p role="alert">{error}</p> : null}

          <div className="theme-token-editor-actions">
            {draft.mode === "edit" ? (
              <button
                type="button"
                title="Delete token"
                aria-label="Delete token"
                onClick={() => {
                  let problem: string | undefined;

                  if (draft.kind === "color") {
                    problem = session.colorToken({ kind: "delete", id: draft.id });
                  } else if (draft.kind === "number") {
                    problem = session.numberVariable({ kind: "delete", id: draft.id });
                  } else {
                    problem = session.themeToken({ kind: "delete", id: draft.id });
                  }

                  if (problem !== undefined) setError(problem);
                  else closeDraft();
                }}
              >
                <Trash2 />
              </button>
            ) : null}
            <button type="button" onClick={closeDraft}>
              Cancel
            </button>
            <button type="submit" disabled={!draft.name.trim()}>
              Save token
            </button>
          </div>
        </form>
      ) : null}

      {isEmpty && draft === undefined ? (
        <div className="left-empty">
          <Palette aria-hidden="true" />
          <h2>No tokens yet</h2>
          <p>Create tokens for colors, spacing, radius, and typography, or start with a preset.</p>
          <div className="theme-empty-actions">
            <button
              ref={createRef}
              type="button"
              className="left-action"
              aria-haspopup="menu"
              aria-expanded={menuAnchor !== null && menuAnchor === createRef.current}
              onClick={() => toggleMenu(createRef.current)}
            >
              Create token
            </button>
            <button
              type="button"
              className="left-action-secondary"
              onClick={() => session.applyStarterTheme()}
            >
              Use starter theme
            </button>
          </div>
        </div>
      ) : isFiltering && visibleCount === 0 ? (
        <div className="theme-search-empty">
          <p>No tokens matching “{query.trim()}”.</p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              searchInputRef.current?.focus();
            }}
          >
            Clear search
          </button>
        </div>
      ) : (
        <>
          {filteredColors.length > 0 ? (
            <section className="theme-token-section" data-token-kind="color">
              <div className="theme-token-section-head">
                <h3>Color</h3>
                <code>--color-*</code>
              </div>
              <ul className="theme-token-rows">
                {filteredColors.map((token, index) => {
                  const value = tokenValue(token, modeId);

                  return (
                    <li key={token.id} className="theme-token-row">
                      <button
                        type="button"
                        className="theme-token-main"
                        onClick={() => startEditColor(token)}
                      >
                        <i className="theme-token-swatch" style={{ background: value }} />
                        <span className="theme-token-name">{token.name}</span>
                        <small className="theme-token-value">{value}</small>
                      </button>
                      <div className="theme-token-row-actions">
                        {!isFiltering && filteredColors.length > 1 ? (
                          <>
                            <button
                              type="button"
                              aria-label={"Move " + token.name + " up"}
                              disabled={index === 0}
                              onClick={() =>
                                session.colorToken({
                                  kind: "reorder",
                                  id: token.id,
                                  index: index - 1,
                                })
                              }
                            >
                              <ArrowUp />
                            </button>
                            <button
                              type="button"
                              aria-label={"Move " + token.name + " down"}
                              disabled={index === filteredColors.length - 1}
                              onClick={() =>
                                session.colorToken({
                                  kind: "reorder",
                                  id: token.id,
                                  index: index + 1,
                                })
                              }
                            >
                              <ArrowDown />
                            </button>
                          </>
                        ) : null}
                        <button
                          type="button"
                          aria-label={"Edit " + token.name}
                          onClick={() => startEditColor(token)}
                        >
                          <Pencil />
                        </button>
                        <button
                          type="button"
                          aria-label={"Delete " + token.name}
                          onClick={() => session.colorToken({ kind: "delete", id: token.id })}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {allKindDescriptors.map((descriptor) => {
            if (descriptor.kind === "color") return null;
            const kind = descriptor.kind;
            const items = filteredTypedByKind.get(kind);

            if (items === undefined || items.length === 0) return null;

            return (
              <section key={kind} className="theme-token-section" data-token-kind={kind}>
                <div className="theme-token-section-head">
                  <h3>{descriptor.label}</h3>
                  <code>{descriptor.prefix}</code>
                </div>
                <ul className="theme-token-rows">
                  {items.map((token, index) => {
                    const display = formatThemeTokenDisplay(token, modeId);
                    const rawVal = themeTokenValue(token, modeId);

                    return (
                      <li key={token.id} className="theme-token-row">
                        <button
                          type="button"
                          className="theme-token-main"
                          onClick={() => startEditThemeToken(token)}
                        >
                          {kind === "opacity" ? (
                            <i className="theme-token-swatch theme-token-swatch-opacity">
                              <span
                                style={{
                                  opacity: Predicate.isNumber(rawVal) ? rawVal / 100 : 1,
                                }}
                              />
                            </i>
                          ) : (
                            <span className="theme-token-badge" aria-hidden="true">
                              {descriptor.badge}
                            </span>
                          )}
                          <span className="theme-token-name">{token.name}</span>
                          <small className="theme-token-value">{display}</small>
                        </button>
                        <div className="theme-token-row-actions">
                          {!isFiltering && items.length > 1 ? (
                            <>
                              <button
                                type="button"
                                aria-label={"Move " + token.name + " up"}
                                disabled={index === 0}
                                onClick={() =>
                                  session.themeToken({
                                    kind: "reorder",
                                    id: token.id,
                                    index: index - 1,
                                  })
                                }
                              >
                                <ArrowUp />
                              </button>
                              <button
                                type="button"
                                aria-label={"Move " + token.name + " down"}
                                disabled={index === items.length - 1}
                                onClick={() =>
                                  session.themeToken({
                                    kind: "reorder",
                                    id: token.id,
                                    index: index + 1,
                                  })
                                }
                              >
                                <ArrowDown />
                              </button>
                            </>
                          ) : null}
                          <button
                            type="button"
                            aria-label={"Edit " + token.name}
                            onClick={() => startEditThemeToken(token)}
                          >
                            <Pencil />
                          </button>
                          <button
                            type="button"
                            aria-label={"Delete " + token.name}
                            onClick={() => session.themeToken({ kind: "delete", id: token.id })}
                          >
                            <Trash2 />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}

          {filteredTypes.length > 0 ? (
            <section className="theme-token-section" data-token-kind="typography">
              <div className="theme-token-section-head">
                <h3>Type styles</h3>
                <code>--type-*</code>
              </div>
              <ul className="theme-token-rows">
                {filteredTypes.map((token: TypographyToken) => {
                  const { fontSize, typography } = tokenValue(token, modeId);

                  return (
                    <li key={token.id} className="theme-token-row">
                      <div className="theme-token-main">
                        <span className="theme-token-badge" aria-hidden="true">
                          Ag
                        </span>
                        <span className="theme-token-name">{token.name}</span>
                        <small className="theme-token-value">
                          {fontSize} px · {typography.weight}
                        </small>
                      </div>
                      <div className="theme-token-row-actions">
                        <button
                          type="button"
                          aria-label={"Delete " + token.name}
                          onClick={() => session.typographyToken({ kind: "delete", id: token.id })}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {filteredNumbers.length > 0 ? (
            <section className="theme-token-section" data-token-kind="number">
              <div className="theme-token-section-head">
                <h3>Number variables</h3>
                <code>--number-*</code>
              </div>
              <ul className="theme-token-rows">
                {filteredNumbers.map((token, index) => (
                  <li key={token.id} className="theme-token-row">
                    <button
                      type="button"
                      className="theme-token-main"
                      onClick={() => startEditNumber(token)}
                    >
                      <span className="theme-token-badge" aria-hidden="true">
                        #
                      </span>
                      <span className="theme-token-name">{token.name}</span>
                      <small className="theme-token-value">{tokenValue(token, modeId)} px</small>
                    </button>
                    <div className="theme-token-row-actions">
                      {!isFiltering && filteredNumbers.length > 1 ? (
                        <>
                          <button
                            type="button"
                            aria-label={"Move " + token.name + " up"}
                            disabled={index === 0}
                            onClick={() =>
                              session.numberVariable({
                                kind: "reorder",
                                id: token.id,
                                index: index - 1,
                              })
                            }
                          >
                            <ArrowUp />
                          </button>
                          <button
                            type="button"
                            aria-label={"Move " + token.name + " down"}
                            disabled={index === filteredNumbers.length - 1}
                            onClick={() =>
                              session.numberVariable({
                                kind: "reorder",
                                id: token.id,
                                index: index + 1,
                              })
                            }
                          >
                            <ArrowDown />
                          </button>
                        </>
                      ) : null}
                      <button
                        type="button"
                        aria-label={"Edit " + token.name}
                        onClick={() => startEditNumber(token)}
                      >
                        <Pencil />
                      </button>
                      <button
                        type="button"
                        aria-label={"Delete " + token.name}
                        onClick={() => session.numberVariable({ kind: "delete", id: token.id })}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      {menuAnchor !== null
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label="Token kinds"
              className="theme-kind-menu"
              style={{ left: menuPos.left, top: menuPos.top }}
            >
              {tokenKindGroups.map((group) => (
                <fieldset key={group.id} aria-label={group.label} className="theme-kind-group">
                  <div className="theme-kind-group-label">{group.label}</div>
                  {group.items.map((item) => (
                    <button
                      key={item.kind}
                      type="button"
                      role="menuitem"
                      data-token-kind={item.kind}
                      onClick={() => openKind(item.kind)}
                    >
                      <span>{item.label}</span>
                      <code>{item.prefix}</code>
                    </button>
                  ))}
                </fieldset>
              ))}
              {!isEmpty ? (
                <fieldset aria-label="Presets" className="theme-kind-group">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuAnchor(null);
                      session.applyStarterTheme();
                    }}
                  >
                    <span>Use starter theme</span>
                    <Sparkles size={12} aria-hidden="true" />
                  </button>
                </fieldset>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
