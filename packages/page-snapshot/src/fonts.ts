const genericFamilies = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "math",
  "emoji",
  "fangsong",
  "-apple-system",
  "blinkmacsystemfont",
]);

/** Names of a font stack without their quotes. A quoted name may hold a comma. */
export function fontNames(stack: string): readonly string[] {
  return Array.from(stack.matchAll(/"([^"]*)"|'([^']*)'|([^,"']+)/g), (match) =>
    (match[1] ?? match[2] ?? match[3] ?? "").trim(),
  ).filter((name) => name !== "");
}

const quoted = (name: string) =>
  genericFamilies.has(name.toLowerCase()) ? name : '"' + name.replaceAll('"', "") + '"';

const sample = "mmmmmmmmmmlliWQ@#0189";

/** Characters that only an icon font can draw. */
export function isIconText(text: string): boolean {
  return /^[\s\uE000-\uF8FF\u{F0000}-\u{10FFFD}]+$/u.test(text) && text.trim() !== "";
}

export type FontMetrics = { readonly ascent: number; readonly height: number };

/** Answers questions about the fonts of a page without loading one. */
export type Fonts = {
  /** The stack from the first name that this browser has, because that is what the page shows. */
  readonly used: (stack: string, doc: Document) => string;
  readonly metrics: (style: CSSStyleDeclaration) => FontMetrics;
  readonly width: (text: string, style: CSSStyleDeclaration) => number;
};

export const fontCss = (style: CSSStyleDeclaration) =>
  style.fontStyle + " " + style.fontWeight + " " + style.fontSize + " " + style.fontFamily;

/** Whether a page declares the font itself, and whether the browser has loaded it. */
function pageFont(name: string, doc: Document): boolean | undefined {
  const { fonts } = doc;

  if (!("values" in fonts)) return undefined;
  let declared = false;

  for (const face of fonts.values()) {
    if (face.family.replace(/^["']|["']$/g, "").toLowerCase() !== name.toLowerCase()) continue;

    if (face.status === "loaded") return true;
    declared = true;
  }

  return declared ? false : undefined;
}

export function readFonts(): Fonts {
  const context = new OffscreenCanvas(1, 1).getContext("2d");
  const installed = new Map<string, boolean>();
  const stacks = new Map<string, string>();
  const sizes = new Map<string, FontMetrics>();

  const widthOf = (text: string, font: string) => {
    if (context === null) return 0;
    context.font = font;

    return context.measureText(text).width;
  };

  const isInstalled = (name: string) => {
    let known = installed.get(name);

    if (known === undefined) {
      known = ["monospace", "serif"].some(
        (other) =>
          widthOf(sample, "72px " + quoted(name) + ", " + other) !==
          widthOf(sample, "72px " + other),
      );

      installed.set(name, known);
    }

    return known;
  };

  return {
    used: (stack, doc) => {
      const known = stacks.get(stack);

      if (known !== undefined) return known;
      const names = fontNames(stack);

      const first = names.findIndex(
        (name) =>
          genericFamilies.has(name.toLowerCase()) || (pageFont(name, doc) ?? isInstalled(name)),
      );

      const used = first <= 0 ? stack : names.slice(first).map(quoted).join(", ");
      stacks.set(stack, used);

      return used;
    },
    metrics: (style) => {
      const font = fontCss(style);
      const known = sizes.get(font);

      if (known !== undefined) return known;
      const size = Number.parseFloat(style.fontSize);
      let read = { ascent: size, height: size * 1.2 };

      if (context !== null) {
        context.font = font;
        const { fontBoundingBoxAscent, fontBoundingBoxDescent } = context.measureText("x");
        const ascent = Math.round(fontBoundingBoxAscent);
        read = { ascent, height: ascent + Math.round(fontBoundingBoxDescent) };
      }

      sizes.set(font, read);

      return read;
    },
    width: (text, style) => {
      const spacing = Number.parseFloat(style.letterSpacing);

      return widthOf(text, fontCss(style)) + (spacing > 0 ? spacing * text.length : 0);
    },
  };
}
