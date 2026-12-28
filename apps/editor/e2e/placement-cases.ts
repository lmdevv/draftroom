import type { PlacementCase } from "./placement-fixture.ts";

type Dice = {
  /** A whole number from `min` to `max`. */
  readonly int: (min: number, max: number) => number;
  readonly pick: <const T>(options: readonly [T, ...T[]]) => T;
  readonly chance: (share: number) => boolean;
};

/** The same seed always gives the same throws, so a failing case can be repeated. */
export function diceOf(seed: number): Dice {
  let state = seed >>> 0;

  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };

  return {
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (options) => options[Math.floor(next() * options.length)] ?? options[0],
    chance: (share) => next() < share,
  };
}

type Flow = "row" | "column" | "wrap" | "grid" | "free";

/** CSS declarations. A later one replaces an earlier one, as in a style attribute. */
type Css = readonly string[];

const px = (value: number) => `${String(value)}px`;

function length(dice: Dice): string {
  return dice.pick([
    px(dice.int(2, 40)),
    px(-dice.int(2, 25)),
    `${String(dice.int(1, 12))}%`,
    `${String(dice.int(2, 20) / 10)}em`,
    `${String(dice.int(2, 20) / 10)}rem`,
    `calc(${String(dice.int(2, 10))}% + ${px(dice.int(1, 9))})`,
    `clamp(4px, ${String(dice.int(1, 10))}%, 30px)`,
    `max(1em, ${px(dice.int(2, 10))})`,
  ]);
}

function margins(dice: Dice): Css {
  if (dice.chance(0.4)) return [];

  if (dice.chance(0.2))
    return [`margin-inline-start:${length(dice)}`, `margin-block-end:${length(dice)}`];

  return ["top", "right", "bottom", "left"].flatMap((side) =>
    dice.chance(0.45) ? [`margin-${side}:${dice.chance(0.2) ? "auto" : length(dice)}`] : [],
  );
}

/** A layer comes closer only where its container has a perspective. Elsewhere nothing shows it. */
function moves(dice: Dice, deep: boolean): Css {
  if (deep && dice.chance(0.4)) return ["translate:4px 0 60px"];

  if (dice.chance(0.7)) return [];

  return [
    dice.chance(0.5)
      ? "translate:" + dice.pick(["10px 5px", "-20% 0", "1rem", "50% 50%", "0 calc(1em - 30%)"])
      : "transform:" +
        dice.pick([
          "translate(10px, 5px)",
          "translateX(-50%)",
          "translateY(1em)",
          "translate(calc(50% - 4px), 2px)",
          "translate(30px, 0) rotate(90deg)",
          "translate(-50%, -50%) rotate(45deg)",
          "rotate(30deg) translate(20px, 0)",
          "translateX(30px) scaleX(-1)",
        ]),
  ];
}

function limits(dice: Dice): Css {
  if (dice.chance(0.65)) return [];

  return [
    dice.pick([
      "min-width:90px",
      "min-width:25%",
      "max-width:15%",
      "max-width:2.5rem",
      "min-height:60px",
      "min-height:4rem",
      "max-height:35px",
      "max-height:15%",
    ]),
  ];
}

/** Whether flex sizing can make the layer smaller. */
const shrinks = (flow: Flow, place: Css) =>
  flow !== "grid" && flow !== "free" && !place.includes("flex-shrink:0");

/**
 * Whether the layer always has room for padding and borders. The canvas draws them in a box of
 * their own, so it does not take them off before it divides missing room, and it can draw a layer
 * smaller than its border.
 */
const roomy = (flow: Flow, place: Css) =>
  !shrinks(flow, place) && !place.some((style) => style.startsWith("max-"));

/** Room around the content. The place of a free child starts inside the border. */
function edges(dice: Dice, flow: Flow, place: Css): Css {
  if (dice.chance(0.6) || !roomy(flow, place)) return [];

  return dice.chance(0.6)
    ? [`border:${px(dice.int(1, 9))} solid #111827`]
    : [
        "border:0 solid #111827",
        `border-width:${px(dice.int(0, 9))} ${px(dice.int(0, 6))} ${px(dice.int(0, 9))} ${px(dice.int(0, 12))}`,
      ];
}

/** Overlaps are common, because of negative margins and translations. */
function depth(dice: Dice): Css {
  return dice.chance(0.65) ? [] : [`z-index:${String(dice.int(0, 5))}`];
}

/**
 * `flex: 1` is left out: it becomes Fill, which may go below its content. Only some layers with flex
 * sizing say how they shrink, because CSS shrinks by default. A layer without any flex sizing says
 * that it does not shrink, because the canvas never shrinks those.
 */
function flexing(dice: Dice, side: "width" | "height"): Css {
  const rigid = "flex-shrink:0";

  if (dice.chance(0.4)) return [rigid];

  const shrink = dice.chance(0.3) ? [rigid] : [];

  return dice.pick([
    ["flex-grow:" + dice.pick(["1", "2", "0.5", "3"]), ...shrink],
    ["flex:" + dice.pick(["2", "1 1 50px", "3 0 40px", "0 1 90px", "1 2 20%"])],
    ["flex-shrink:" + dice.pick(["1", "2", "3"]), `${side}:${px(dice.int(100, 220))}`],
    ["flex-basis:" + dice.pick(["80px", "30%", "auto", "calc(20% + 10px)", "5rem"]), ...shrink],
  ]);
}

const aligns = ["flex-start", "center", "flex-end", "stretch"] as const;

/** How a container lays out its children. */
type Setting = {
  readonly flow: Flow;
  readonly align: (typeof aligns)[number];
  /** Whether it has a perspective. */
  readonly deep: boolean;
};

const settingOf = (dice: Dice, flow: Flow): Setting => ({
  flow,
  align: dice.pick(aligns),
  deep: dice.chance(0.2),
});

/** Styles that place a layer in a parent with this flow. */
function placing(dice: Dice, { flow, deep }: Setting): Css {
  const shared = [...margins(dice), ...moves(dice, deep), ...limits(dice), ...depth(dice)];

  if (flow === "free")
    return [
      ...shared,
      "position:absolute",
      `left:${px(dice.int(0, 150))}`,
      `top:${px(dice.int(0, 100))}`,
    ];

  const inFlow = [
    ...shared,
    ...(dice.chance(0.3) ? [`order:${String(dice.int(-2, 3))}`] : []),
    ...(dice.chance(0.4)
      ? [
          "align-self:" +
            dice.pick(["center", "flex-end", "flex-start", "baseline", "end", "stretch"]),
        ]
      : []),
  ];

  if (flow === "grid")
    return [
      ...inFlow,
      ...(dice.chance(0.4) ? ["justify-self:" + dice.pick(["center", "end", "start"])] : []),
    ];

  return [...inFlow, ...flexing(dice, flow === "column" ? "height" : "width")];
}

function container(dice: Dice, { flow, align, deep }: Setting): Css {
  const view = deep ? ["perspective:300px"] : [];

  if (flow === "free") return [...view, "position:relative"];

  const spacing = [
    ...view,
    "align-items:" + align,
    `gap:${px(dice.int(0, 14))}`,
    `padding:${px(dice.int(0, 16))}`,
  ];

  if (flow === "grid")
    return [
      ...spacing,
      "display:grid",
      "grid-template-columns:" +
        dice.pick([
          "repeat(2, minmax(0, 1fr))",
          "100px minmax(0, 1fr)",
          "repeat(3, minmax(0, 1fr))",
        ]),
      "grid-auto-rows:" + dice.pick(["60px", "80px"]),
    ];

  return [
    ...spacing,
    "display:flex",
    "flex-direction:" + (flow === "column" ? "column" : "row"),
    "justify-content:" + dice.pick(["flex-start", "center", "flex-end", "space-between"]),
    ...(flow === "wrap"
      ? ["flex-wrap:wrap", "align-content:" + dice.pick(["flex-start", "center"])]
      : []),
  ];
}

const alignOf = (css: Css) => css.find((style) => style.startsWith("align-self:"));

const flows = ["row", "column", "wrap", "grid", "free"] as const;

const colors = ["#ef4444", "#3b82f6", "#10b981", "#f59e0b", "#6366f1"] as const;

/** A text without a width is one word, because a text that fits its content does not wrap. */
const words = ["One", "Second", "Paragraph"] as const;

const phrases = ["Two words", "Three short words", "A longer line of words that wraps"] as const;

const htmlOf = (name: string, css: Css, content: string) =>
  `<div layer-name="${name}" style="${css.join(";")}">${content}</div>`;

/**
 * The size of a box without children. Only its own `align-self: stretch` replaces a side, because
 * the import does not pass `align-items: stretch` on to children without a size.
 */
function boxSize(dice: Dice, { flow, align }: Setting, place: Css): Css {
  const width = `width:${px(dice.int(30, 120))}`;
  const height = `height:${px(dice.int(20, 70))}`;
  const own = alignOf(place);

  // Most boxes that can shrink would close completely, and a case with a closed box is left out.
  const floor =
    shrinks(flow, place) && !place.some((style) => style.startsWith("min-"))
      ? [flow === "column" ? "min-height:12px" : "min-width:12px"]
      : [];

  if (own === "align-self:stretch" && !place.some((style) => style.endsWith(":auto")))
    return [...floor, flow === "column" ? height : width];

  return flow === "free" || (own ?? align) === "stretch" || dice.chance(0.6)
    ? [...floor, width, height]
    : [...floor, width, "aspect-ratio:" + dice.pick(["1 / 1", "2 / 1", "3 / 4"])];
}

/**
 * A text says where it sits when its container stretches it. It has no limit to its height, because
 * words that reach out of their box cannot be found the same way in both drawings.
 */
function textOf(dice: Dice, name: string, { flow, align }: Setting, place: Css): string {
  const wide = dice.chance(0.6);
  const stretched = alignOf(place) === undefined && (flow === "grid" || align === "stretch");

  return htmlOf(
    name,
    [
      "line-height:24px",
      ...(wide ? [`width:${px(dice.int(60, 140))}`] : []),
      ...(stretched ? ["align-self:start"] : []),
      ...place.filter((style) => !style.startsWith("max-height")),
    ],
    dice.pick(wide ? phrases : words),
  );
}

/** Children of one container. A child is a box, a text, or a container while depth remains. */
function childrenOf(dice: Dice, name: string, setting: Setting, levels: number): string {
  const names = Array.from({ length: dice.int(2, 4) }, (_, index) => `${name}.${String(index)}`);

  return names
    .map((child) => {
      const paint = "background:" + dice.pick(colors);
      const place = placing(dice, setting);

      if (levels > 0 && dice.chance(0.4)) {
        const inner = settingOf(dice, dice.pick(flows));

        const css = [
          paint,
          ...place,
          ...edges(dice, setting.flow, place),
          `width:${px(dice.int(100, 200))}`,
          `height:${px(dice.int(60, 140))}`,
          ...(dice.chance(0.3) ? ["font-size:" + dice.pick(["10px", "20px", "24px"])] : []),
          ...container(dice, inner),
          ...(roomy(setting.flow, place) ? [] : ["padding:0"]),
          ...(setting.flow === "free" ? ["position:absolute"] : []),
        ];

        return htmlOf(child, css, childrenOf(dice, child, inner, levels - 1));
      }

      return dice.chance(0.2)
        ? textOf(dice, child, setting, place)
        : htmlOf(
            child,
            [
              paint,
              ...edges(dice, setting.flow, place),
              ...boxSize(dice, setting, place),
              ...place,
            ],
            "",
          );
    })
    .join("");
}

/** Nested rows, columns, wraps, grids and free frames with placement styles thrown at random. */
export function randomPlacementCases(seed: number, count: number): readonly PlacementCase[] {
  return Array.from({ length: count }, (_, index) => {
    const dice = diceOf(seed * 100_003 + index);
    const name = `r${String(index)}`;
    const outer = settingOf(dice, flows[index % flows.length] ?? "row");

    return {
      name,
      html: htmlOf(
        name,
        [
          `width:${px(dice.int(240, 460))}`,
          `height:${px(dice.int(140, 320))}`,
          "background:#f1f5f9",
          ...container(dice, outer),
        ],
        childrenOf(dice, name, outer, 2),
      ),
    };
  });
}
