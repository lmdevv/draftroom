import type { PlacementCase } from "./placement-fixture.ts";

type Dice = {
  /** A whole number from `min` to `max`. */
  readonly int: (min: number, max: number) => number;
  readonly pick: <const T>(options: readonly [T, ...T[]]) => T;
  readonly chance: (share: number) => boolean;
};

/** The same seed always gives the same throws, so a failing case can be repeated. */
function diceOf(seed: number): Dice {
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

function moves(dice: Dice): Css {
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

/** `flex: 1` is left out: it becomes Fill, which may go below its content. */
function flexing(dice: Dice, side: "width" | "height"): Css {
  if (dice.chance(0.5)) return [];

  return dice.pick([
    ["flex-grow:" + dice.pick(["1", "2", "0.5", "3"])],
    ["flex:" + dice.pick(["2", "1 1 50px", "3 0 40px", "0 1 90px", "1 2 20%"])],
    ["flex-shrink:" + dice.pick(["1", "2", "3"]), `${side}:${px(dice.int(100, 220))}`],
    ["flex-basis:" + dice.pick(["80px", "30%", "auto", "calc(20% + 10px)", "5rem"])],
  ]);
}

/** Styles that place a layer in a parent with this flow. */
function placing(dice: Dice, flow: Flow): Css {
  const shared = [...margins(dice), ...moves(dice), ...limits(dice)];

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
      ? ["align-self:" + dice.pick(["center", "flex-end", "flex-start", "baseline", "end"])]
      : []),
  ];

  if (flow === "grid")
    return [
      ...inFlow,
      ...(dice.chance(0.4) ? ["justify-self:" + dice.pick(["center", "end", "start"])] : []),
    ];

  return [...inFlow, ...flexing(dice, flow === "column" ? "height" : "width")];
}

function container(dice: Dice, flow: Flow): Css {
  if (flow === "free") return ["position:relative"];

  const spacing = [
    "align-items:" + dice.pick(["flex-start", "center", "flex-end"]),
    `gap:${px(dice.int(0, 14))}`,
    `padding:${px(dice.int(0, 16))}`,
  ];

  if (flow === "grid")
    return [
      ...spacing,
      "display:grid",
      "grid-template-columns:" + dice.pick(["1fr 1fr", "100px 1fr", "repeat(3, 1fr)"]),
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

const flows = ["row", "column", "wrap", "grid", "free"] as const;

const colors = ["#ef4444", "#3b82f6", "#10b981", "#f59e0b", "#6366f1"] as const;

const htmlOf = (name: string, css: Css, content: string) =>
  `<div layer-name="${name}" style="${css.join(";")}">${content}</div>`;

/** Children of one container. A child is a box, or a container of its own while depth remains. */
function childrenOf(dice: Dice, name: string, flow: Flow, depth: number): string {
  const names = Array.from({ length: dice.int(2, 4) }, (_, index) => `${name}.${String(index)}`);

  return names
    .map((child) => {
      const width = `width:${px(dice.int(30, 120))}`;
      const height = `height:${px(dice.int(20, 70))}`;
      const paint = ["flex-shrink:0", "background:" + dice.pick(colors)];
      const place = placing(dice, flow);

      if (depth === 0 || dice.chance(0.6)) {
        // A side that is left out follows the other one.
        const other =
          flow === "free" || dice.chance(0.75)
            ? height
            : "aspect-ratio:" + dice.pick(["1 / 1", "2 / 1", "3 / 4"]);

        return htmlOf(child, [...paint, width, other, ...place], "");
      }

      const inner = dice.pick(flows);

      const css = [
        ...paint,
        ...place,
        `width:${px(dice.int(100, 200))}`,
        `height:${px(dice.int(60, 140))}`,
        ...(dice.chance(0.3) ? ["font-size:" + dice.pick(["10px", "20px", "24px"])] : []),
        ...container(dice, inner),
        ...(flow === "free" ? ["position:absolute"] : []),
      ];

      return htmlOf(child, css, childrenOf(dice, child, inner, depth - 1));
    })
    .join("");
}

/** Nested rows, columns, wraps, grids and free frames with placement styles thrown at random. */
export function randomPlacementCases(seed: number, count: number): readonly PlacementCase[] {
  return Array.from({ length: count }, (_, index) => {
    const dice = diceOf(seed * 100_003 + index);
    const name = `r${String(index)}`;
    const flow = flows[index % flows.length] ?? "row";

    return {
      name,
      html: htmlOf(
        name,
        [
          `width:${px(dice.int(240, 460))}`,
          `height:${px(dice.int(140, 320))}`,
          "background:#f1f5f9",
          ...container(dice, flow),
        ],
        childrenOf(dice, name, flow, 2),
      ),
    };
  });
}
