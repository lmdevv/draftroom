import { formatExportColor } from "./code-color.ts";
import { importColor } from "./import-paint.ts";

const variableStart = /var\(\s*--(?!color-)[\w-]+\s*,\s*/y;

/** Index after a quoted string that starts here, or the end of the text. */
function afterQuote(css: string, start: number): number {
  const quote = css[start];
  let index = start + 1;

  while (index < css.length && css[index] !== quote) index += css[index] === "\\" ? 2 : 1;

  return Math.min(index + 1, css.length);
}

const fadedColor =
  /color-mix\(in [a-z\d-]+, ?(?:#[\da-f]+|(?:color|oklch)\([^()]*\)) [\d.]+%, ?transparent\)/gi;

/** Browsers round a mixed color to whole channels, so write its opacity as the alpha instead. */
function fadeColors(css: string): string {
  return css.replaceAll(fadedColor, (mix) => {
    const paint = importColor(mix);

    return paint === undefined ? mix : formatExportColor(paint.color, paint.opacity);
  });
}

/**
 * Replace each `var(--name, value)` by its value, because a pasted layer needs one. Colors stay,
 * since their reader handles the variable itself.
 */
export function withoutVariables(css: string): string {
  if (!css.includes("var(")) return css;
  const parts: string[] = [];
  // For every open parenthesis, whether it belongs to a variable that goes away.
  const open: boolean[] = [];
  let index = 0;
  let kept = 0;

  const keepUntil = (end: number) => {
    parts.push(css.slice(kept, end));
  };

  while (index < css.length) {
    const char = css[index];
    variableStart.lastIndex = index;
    const start = char === "v" ? variableStart.exec(css)?.[0] : undefined;

    if (start !== undefined) {
      keepUntil(index);
      open.push(true);
      index += start.length;
      kept = index;
    } else if (char === '"' || char === "'") index = afterQuote(css, index);
    else {
      if (char === "(") open.push(false);
      else if (char === ")" && open.pop() === true) {
        keepUntil(index);
        kept = index + 1;
      }

      index += 1;
    }
  }

  keepUntil(css.length);

  return fadeColors(parts.join("").trim());
}
