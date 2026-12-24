import type { Layer } from "@draftroom/core";
import { cssColor } from "./import-type.ts";

/** Read a normalized sRGB paint without rounding its alpha to a byte. */
export function importColor(name: string) {
  if (name === "transparent") return { color: "#000000", opacity: 0 };
  const rgba = /^rgba\((\d+, \d+, \d+), ([\d.]+)\)$/.exec(name);
  const color = cssColor(rgba ? "rgb(" + rgba[1] + ")" : name, "opaque");

  if (color === undefined) return undefined;

  return { color, opacity: rgba ? Number(rgba[2]) : 1 };
}

/** Split a CSS list without splitting its rgb() and rgba() components. */
export function paintList(body: string) {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;

  for (let i = 0; i < body.length; i++) {
    if (body[i] === "(") depth++;

    if (body[i] === ")") depth--;

    if (depth < 0 || depth > 1) return undefined;

    if (body[i] === "," && depth === 0) {
      parts.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }

  if (depth !== 0) return undefined;
  parts.push(body.slice(start).trim());

  return parts;
}

/** Accept complete, normalized pixel stacks only. Unsupported units must trigger an omission. */
export function importShadows(value: string, current: string): Layer["shadows"] {
  if (["", "none", "initial"].includes(value)) return [];
  const parts = paintList(value);

  if (!parts) return undefined;
  const shadows: NonNullable<Layer["shadows"]>[number][] = [];

  for (const part of parts) {
    const match =
      /^(?:([a-z]+|rgba?\([^)]+\)) )?(-?[\d.]+)px (-?[\d.]+)px(?: ([\d.]+)px(?: (-?[\d.]+)px)?)?( inset)?$/i.exec(
        part,
      );

    if (!match) return undefined;
    const [, name, x, y, blur, spread, inset] = match;

    const paint = importColor(name === undefined || name === "currentcolor" ? current : name);

    if (!paint) return undefined;
    shadows.push({
      ...paint,
      x: Number(x),
      y: Number(y),
      blur: Number(blur ?? 0),
      spread: Number(spread ?? 0),
      inset: inset !== undefined,
      visible: true,
    });
  }

  return shadows;
}
