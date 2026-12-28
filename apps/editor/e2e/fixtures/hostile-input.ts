import { initialWebSnapshotStyle, webSnapshotClipboardMarker } from "@draftroom/core";

/** Numbers that look random and are the same for the same seed. */
type Dice = {
  /** A whole number below a limit. */
  readonly below: (limit: number) => number;
  readonly pick: <A>(items: readonly [A, ...A[]]) => A;
  readonly chance: (share: number) => boolean;
};

function diceFor(seed: number): Dice {
  let state = (seed * 2_654_435_761) >>> 0;

  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };

  return {
    below: (limit) => Math.floor(next() * limit),
    pick: (items) => items[Math.floor(next() * items.length)] ?? items[0],
    chance: (share) => next() < share,
  };
}

const evil = "https://evil.invalid/";

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOwqj7yHwAE5QJ5Vx2pCwAAAABJRU5ErkJggg==";

const times = <A>(count: number, make: (index: number) => A) =>
  Array.from({ length: count }, (_, index) => make(index));

/** Mostly a few, and now and then very many. */
function amount(dice: Dice, most: number): number {
  return dice.chance(0.12) ? dice.below(most) : dice.below(6);
}

const functions = [
  "color-mix(in srgb, ",
  "COLOR-MIX(in oklab,",
  "c\\6flor-mix(in srgb, ",
  "color-mix(/*)*/in srgb, ",
  "rgb(",
  "calc(",
  "var(--a, ",
  "light-dark(",
  "linear-gradient(red, ",
  "image-set(",
  "url(",
  "u\\72l(",
  "drop-shadow(0 0 ",
  "blur(",
  "min(1px, ",
  "path('",
  "((",
] as const;

const words = [
  "red",
  "rgb(1 2 3 / 40%)",
  "oklch(0.7 0.1 200)",
  "lab(50 20 30)",
  "currentcolor",
  "none",
  "auto",
  "10px",
  "1e308px",
  "-5%",
  "NaN",
  `url(${evil}a.png)`,
  `url("${png}")`,
  "linear-gradient(90deg, red, blue 40%, transparent)",
  "radial-gradient(circle at 10% 20%, lab(50 20 30), #000)",
  "0 1px 2px rgba(0, 0, 0, 0.3)",
  "blur(4px)",
  "/*",
  "*/",
  '"',
  "\\",
  "}",
  ";",
  "!important",
] as const;

/** A CSS value of random parts, sometimes nested deep or without an end. */
function cssValue(dice: Dice): string {
  if (dice.chance(0.4)) return dice.pick(words);

  if (dice.chance(0.35)) {
    const depth = amount(dice, 200);

    return (
      dice.pick(functions).repeat(depth) +
      dice.pick(words) +
      (dice.chance(0.5) ? ")".repeat(depth) : "")
    );
  }

  return times(1 + amount(dice, 60), () => dice.pick(words)).join(dice.pick([", ", " ", ""]));
}

const drawnParts = [
  '<rect width="9" height="9"/>',
  '<circle cx="5" cy="5" r="4" fill="url(#a1)"/>',
  '<path d="M0 0L9 9A5 5 0 0 1 3 4Z" stroke="red" marker-mid="url(#a2)"/>',
  '<text y="9">Word</text>',
  '<use href="#a1"/>',
  '<use href="#a2"/>',
  '<use href="#a3"/>',
  '<image href="' + png + '" width="4" height="4"/>',
  `<image href="${evil}b.png" width="4" height="4"/>`,
  '<g opacity="0.5" transform="rotate(20) scale(2)"><rect width="3" height="3"/></g>',
  "<script>alert(1)</script>",
  "<foreignObject><p>x</p></foreignObject>",
] as const;

const containers = ["g", "symbol", "pattern", "marker", "mask", "clipPath", "defs"] as const;

const effects = [
  '<feTurbulence baseFrequency="0.9" numOctaves="200"/>',
  '<feGaussianBlur stdDeviation="400"/>',
  '<feMorphology operator="dilate" radius="400"/>',
  '<feFlood flood-color="red"/>',
] as const;

/** A drawing with parts that use each other, long lists and filters. */
function svgFor(dice: Dice): string {
  const levels = amount(dice, 14);
  const width = 1 + dice.below(12);

  const parts = times(levels, (level) => {
    const tag = dice.pick(containers);

    const inner =
      dice.chance(0.6) && level > 0
        ? `<use href="#a${String(level - 1)}"/>`.repeat(width)
        : dice.pick(drawnParts);

    return `<${tag} id="a${String(level)}" width="1" height="1">${inner}</${tag}>`;
  }).join("");

  const filter = dice.chance(0.2)
    ? `<filter id="f">${times(amount(dice, 300), () => dice.pick(effects)).join("")}</filter><rect width="24" height="24" filter="url(#f)"/>`
    : "";

  const style = dice.chance(0.3) ? `<style>rect{fill:${cssValue(dice)}}</style>` : "";
  const depth = amount(dice, 300);
  const list = times(amount(dice, 7_000), () => dice.pick(drawnParts)).join("");

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">' +
    `<defs>${parts}</defs>${filter}${style}${"<g>".repeat(depth)}${list}` +
    `<use href="#a${String(levels - 1)}" style="fill:${cssValue(dice).replaceAll('"', "'").replaceAll("&", "")}"/>` +
    "</g>".repeat(depth) +
    "</svg>"
  );
}

const styleNames: readonly [string, ...string[]] = [
  "backgroundImage",
  ...Object.keys(initialWebSnapshotStyle),
  "clipPath",
  "maskImage",
  "textShadow",
  "outlineColor",
  "writingMode",
  "textIndent",
];

const layoutValues: readonly (readonly [string, readonly [string, ...string[]]])[] = [
  ["display", ["block", "flex", "grid", "inline", "inline-block", "none"]],
  ["position", ["static", "absolute", "relative", "fixed"]],
  ["flexWrap", ["nowrap", "wrap"]],
  ["whiteSpace", ["normal", "pre", "pre-wrap", "pre-line"]],
  ["zIndex", ["auto", "-1", "2"]],
  ["flexGrow", ["0", "1"]],
  ["gridTemplateColumns", ["none", "10px 10px", "10px ".repeat(600).trim()]],
];

const tags = [
  "DIV",
  "P",
  "SPAN",
  "IMG",
  "INPUT",
  "SELECT",
  "TABLE",
  "TR",
  "TD",
  "A",
  "MARK",
] as const;

const strange = [0, -1, 1e300, null, "x", [], {}, true, "\u0000", 5_000] as const;

function rectFor(dice: Dice) {
  return dice.chance(0.02)
    ? [dice.pick(strange), 0, 9, 9]
    : [dice.below(900), dice.below(900), dice.below(300), dice.below(80)];
}

/** Cut, repeat or swap parts of a text, as a damaged or edited clipboard would. */
function mutate(text: string, dice: Dice): string {
  let next = text;

  for (let round = 0; round < 1 + dice.below(3); round += 1) {
    const from = dice.below(next.length);
    const to = Math.min(next.length, from + dice.below(60));
    const part = next.slice(from, to);

    next =
      next.slice(0, from) +
      dice.pick(["", part + part, part.repeat(dice.below(50)), "}", "0", '"', "[", "\\u0028"]) +
      next.slice(to);
  }

  return next;
}

/** A clipboard snapshot. Most are valid, so that they get past the first check. */
function snapshotFor(dice: Dice): string {
  const count = dice.chance(0.1) ? 1 + dice.below(4_900) : 1 + dice.below(40);

  const styles = times(1 + Math.min(count, amount(dice, 900)), () => {
    const style = new Map<string, string>();

    for (const [name, values] of layoutValues)
      if (dice.chance(0.3)) style.set(name, dice.pick(values));

    for (let left = dice.below(3); left > 0; left -= 1)
      style.set(dice.pick(styleNames), cssValue(dice).slice(0, 4_000));

    return Object.fromEntries(style);
  });

  const elements: number[] = [0];
  let lines = 0;

  const linesFor = () => {
    const wanted = dice.chance(0.02) ? dice.below(9_000) : dice.below(4);
    lines += wanted;

    return lines > 20_000 ? [] : times(wanted, () => rectFor(dice));
  };

  const nodes = times(count, (index) => {
    if (index === 0)
      return { kind: "element", parent: -1, style: 0, rect: [0, 0, 900, 900], tagName: "DIV" };

    const place = {
      parent: elements[Math.max(0, elements.length - 1 - dice.below(12))] ?? 0,
      style: dice.below(styles.length),
      rect: rectFor(dice),
    };

    const kind = dice.below(10);

    if (kind < 4)
      return {
        kind: "text",
        ...place,
        text: dice.pick(["Word ", "a", " ", "\n", "عربي", "x ".repeat(dice.below(200))]),
        ...(dice.chance(0.4) && { lines: linesFor().map((rect, at) => [at, rect]) }),
      };

    if (kind === 4) return { kind: "break", ...place };

    if (kind === 5 && dice.chance(0.4)) return { kind: "svg", ...place, markup: svgFor(dice) };
    elements.push(index);

    return {
      kind: "element",
      ...place,
      tagName: dice.pick(tags),
      ...(dice.chance(0.2) && { lines: linesFor() }),
      ...(dice.chance(0.1) && { image: 0 }),
      ...(dice.chance(0.1) && { inputType: dice.pick(["checkbox", "range", "color", "text"]) }),
      ...(dice.chance(0.1) && { inputText: "Name", inputColor: cssValue(dice).slice(0, 4_000) }),
      ...(dice.chance(0.05) && { rotation: dice.below(720) - 360 }),
    };
  });

  const wire = JSON.stringify({
    version: 1,
    mode: dice.pick(["element", "page", "viewport"]),
    viewportWidth: 900,
    contentHeight: 900,
    htmlBackgroundColor: cssValue(dice).slice(0, 4_000),
    htmlBackgroundImage: cssValue(dice).slice(0, 4_000),
    omissions: dice.chance(0.2) ? ["Visit evil.test"] : [],
    styles,
    images: [{ src: png, width: 1, height: 1 }],
    nodes,
  });

  return webSnapshotClipboardMarker + "1\n" + (dice.chance(0.3) ? mutate(wire, dice) : wire);
}

const cssNames = [
  "color",
  "background",
  "background-image",
  "width",
  "margin",
  "display",
  "columns",
  "font",
  "transform",
  "filter",
  "box-shadow",
  "--a",
  "--b",
  "grid-template-columns",
  "border-radius",
] as const;

const htmlTags = [
  "div",
  "p",
  "span",
  "b",
  "li",
  "ol reversed",
  "td",
  "button",
  "x-paper-clone",
] as const;

const quoted = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

const declarations = (dice: Dice) =>
  times(1 + dice.below(4), () => dice.pick(cssNames) + ":" + cssValue(dice)).join(";");

/** Markup of a page or a copied part. */
function htmlFor(dice: Dice): string {
  const depth = amount(dice, 400);

  const items = times(amount(dice, 6_000), () => {
    const tag = dice.pick(htmlTags);
    const style = dice.chance(0.3) ? ` style="${quoted(declarations(dice))}"` : "";

    return `<${tag}${style}>Word</${tag.split(" ")[0] ?? ""}>`;
  }).join("");

  const drawing = dice.chance(0.3) ? svgFor(dice) : "";

  const picture = dice.chance(0.2)
    ? `<img src="data:image/svg+xml,${encodeURIComponent(svgFor(dice))}">`
    : "";

  return `<div style="${quoted(declarations(dice))}">${"<div>".repeat(depth)}${items}${drawing}${picture}${"</div>".repeat(depth)}</div>`;
}

const selectors = [
  "*",
  "div",
  "* *",
  "p ~ p",
  ":has(b)",
  "p:has(~ b)",
  ".a > b",
  "li:nth-child(2n + 1 of li)",
  "p::before",
  ":not(b)",
  "a, b",
] as const;

function sheetFor(dice: Dice): string {
  const rules = times(1 + amount(dice, 3_000), () => {
    const nested = dice.chance(0.05) ? amount(dice, 20) : 0;

    return (
      dice.pick(selectors) +
      "{" +
      "a,b{".repeat(nested) +
      declarations(dice).replaceAll(/["\\{}]|\/\*/g, "") +
      (dice.chance(0.1) ? `;content:"${"x".repeat(amount(dice, 20_000))}"` : "") +
      "}".repeat(nested + 1)
    );
  });

  return "<style>.a{color:red}" + rules.join("") + "</style>";
}

/** Which import reads the text. */
export type Hostile = {
  readonly kind: "snapshot" | "page" | "html" | "svg";
  readonly text: string;
};

/** Input for one import that tries to stop it, break it or make it load something. */
export function hostileInput(seed: number): Hostile {
  const dice = diceFor(seed);
  const kind = dice.below(10);

  if (kind < 5) return { kind: "snapshot", text: snapshotFor(dice) };

  if (kind < 7) return { kind: "page", text: "<!doctype html>" + sheetFor(dice) + htmlFor(dice) };

  if (kind < 9) {
    const html = htmlFor(dice);

    return { kind: "html", text: dice.chance(0.3) ? mutate(html, dice) : html };
  }

  const svg = svgFor(dice);

  return { kind: "svg", text: dice.chance(0.3) ? mutate(svg, dice) : svg };
}
