import { Struct } from "effect";
import type { CSSProperties } from "react";
import {
  tokenValue,
  type DesignFile,
  type ThemeModeId,
  type TypographyToken,
} from "@draftroom/core";
import { declarations } from "./export-html.ts";
import { textBox, typeStyle } from "./typography.ts";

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

function typographyDeclarations(
  id: TypographyToken["id"],
  value: TypographyToken["value"],
): string[] {
  return Array.from(
    declarations(tokenTypeStyle(value)),
    ([property, cssValue]) =>
      "  --type-" + id + "-" + property.replace(/^-webkit-/, "") + ": " + cssValue + ";",
  );
}

function scopeDeclarations(file: DesignFile, modeId: ThemeModeId | undefined): string[] {
  const lines: string[] = [];

  for (const token of file.colorTokens ?? []) {
    lines.push("  --color-" + token.id + ": " + tokenValue(token, modeId) + ";");
  }

  for (const variable of file.numberVariables ?? []) {
    lines.push("  --number-" + variable.id + ": " + String(tokenValue(variable, modeId)) + "px;");
  }

  for (const token of file.typographyTokens ?? []) {
    lines.push(...typographyDeclarations(token.id, tokenValue(token, modeId)));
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
