import { Struct } from "effect";
import type { CSSProperties } from "react";
import {
  automaticLineHeightCss,
  themeTokenCssPrefix,
  themeTokenValue,
  tokenValue,
  type DesignFile,
  type ThemeModeId,
  type ThemeToken,
  type TypographyToken,
} from "@draftroom/core";
import { declarations } from "./export-html.ts";
import { cssFontFamily, textBox, typeStyle } from "./typography.ts";

/** Every scope supplies every overflow field to reset inherited clamps and ellipses. */
export function tokenTypeStyle(value: TypographyToken["value"]): CSSProperties {
  return {
    fontSize: value.fontSize,
    ...typeStyle(value.typography),
    overflow: "visible",
    whiteSpace: "pre-wrap",
    textOverflow: "clip",
    display: "block",
    WebkitLineClamp: "none",
    WebkitBoxOrient: "horizontal",
    ...Struct.omit(textBox(value.typography), ["maxHeight"]),
  };
}

/** Format a resolved `ThemeToken` value into its CSS custom property value. */
function formatThemeTokenCssValue(
  token: ThemeToken,
  modeId: ThemeModeId | null | undefined,
): string {
  const resolved = themeTokenValue(token, modeId);

  switch (token.kind) {
    case "opacity":
      return String(resolved) + "%";
    case "radius":
    case "spacing":
    case "container":
    case "breakpoint":
    case "fontSize":
      return String(resolved) + "px";
    case "fontWeight":
      return String(resolved);
    case "fontFamily":
      return cssFontFamily(
        token.overrides?.find((entry) => entry.modeId === modeId)?.value ?? token.value,
      );
    case "lineHeight": {
      const value = token.overrides?.find((entry) => entry.modeId === modeId)?.value ?? token.value;

      return value === "auto" ? automaticLineHeightCss : value;
    }

    case "letterSpacing": {
      const value = token.overrides?.find((entry) => entry.modeId === modeId)?.value ?? token.value;

      if (value.endsWith("%")) {
        return String(Number((Number.parseFloat(value) / 100).toFixed(6))) + "em";
      }

      return value.endsWith("px") ? value : value + "px";
    }
  }

  return token satisfies never;
}

function property(
  prefix: string,
  token: { id: string; alias?: string },
  value: string,
  suffix = "",
) {
  const name = (id: string) => "--" + prefix + "-" + id + suffix;
  const css = token.alias === undefined ? value : "var(" + name(token.alias) + ")";

  return "  " + name(token.id) + ": " + css + ";";
}

function scopeDeclarations(file: DesignFile, modeId: ThemeModeId | undefined): string[] {
  const lines: string[] = [];

  for (const token of file.colorTokens ?? []) {
    lines.push(property("color", token, tokenValue(token, modeId)));
  }

  for (const token of file.themeTokens ?? []) {
    lines.push(
      property(themeTokenCssPrefix[token.kind], token, formatThemeTokenCssValue(token, modeId)),
    );
  }

  for (const variable of file.numberVariables ?? []) {
    lines.push(property("number", variable, String(tokenValue(variable, modeId)) + "px"));
  }

  for (const token of file.typographyTokens ?? []) {
    for (const [key, value] of declarations(tokenTypeStyle(tokenValue(token, modeId))))
      lines.push(property("type", token, value, "-" + key.replace(/^-webkit-/, "")));
  }

  return lines;
}

function formatRule(selector: string, lines: readonly string[]): string {
  return [selector + " {", ...lines, "}"].join("\n");
}

/**
 * Serialize design tokens into complete CSS custom property scopes for `:root`,
 * `[data-theme="base"]`, and each declared theme mode for nested scope isolation.
 */
export function themeCss(file: DesignFile): string {
  const rootLines = scopeDeclarations(file, file.themeMode);

  if (rootLines.length === 0) return "";

  const blocks = [
    formatRule(":root", rootLines),
    formatRule('[data-theme="base"]', scopeDeclarations(file, undefined)),
  ];

  for (const mode of file.themeModes ?? []) {
    blocks.push(formatRule('[data-theme="' + mode.id + '"]', scopeDeclarations(file, mode.id)));
  }

  return blocks.join("\n\n");
}

/** Serialize the active document tokens as a Tailwind v4 `@theme` CSS block. */
export function tailwindThemeCss(file: DesignFile): string {
  const lines: string[] = [];

  for (const token of file.colorTokens ?? []) {
    lines.push(property("color", token, tokenValue(token, file.themeMode)));
  }

  for (const token of file.themeTokens ?? []) {
    // Tailwind copies these into media and container queries, where var() has no meaning.
    const literal = token.kind === "breakpoint" || token.kind === "container";

    lines.push(
      property(
        themeTokenCssPrefix[token.kind],
        literal ? { id: token.id } : token,
        formatThemeTokenCssValue(token, file.themeMode),
      ),
    );
  }

  if (lines.length === 0) return "";

  return formatRule("@theme", lines);
}
