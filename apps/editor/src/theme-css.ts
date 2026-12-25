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
