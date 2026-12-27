import { defaultShaderFill } from "./shaders.ts";
import { LayerId, newLayer, type Layer } from "./index.ts";

/** The same seed always gives the same run, so a failure names the run to repeat. */
export function randomFrom(seed: number) {
  let state = seed;

  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };

  return {
    below: (limit: number) => Math.floor(next() * limit),
    chance: (share: number) => next() < share,
    pick: <Item>(items: readonly Item[]): Item | undefined =>
      items[Math.floor(next() * items.length)],
  };
}

export type Random = ReturnType<typeof randomFrom>;

const kinds = ["Frame", "Frame", "Rectangle", "Ellipse", "Text", "Path"] as const;

let made = 0;

/** A valid layer with some of the optional fields that layers have. */
function randomLayer(random: Random, frames: readonly LayerId[]): Layer {
  const kind = random.pick(kinds) ?? "Rectangle";
  const box = { x: random.below(900), y: random.below(900), width: 40, height: 30 };
  const parent = random.chance(0.6) ? (random.pick(frames) ?? null) : null;
  made += 1;

  return revised(random, newLayer(LayerId.make("layer-" + String(made)), kind, box, parent));
}

/** Change one thing about a layer in a way that the schema accepts. */
function revised(random: Random, layer: Layer): Layer {
  switch (random.below(9)) {
    case 0:
      return { ...layer, x: random.below(9000) / 7, y: -random.below(900) };
    case 1:
      return { ...layer, name: 'Name "' + String(random.below(99)) + '" \u2028 ü\n' };
    case 2:
      return { ...layer, fill: defaultShaderFill("mesh-gradient") };
    case 3:
      return {
        ...layer,
        shadows: [
          {
            x: 1,
            y: 2,
            blur: 3,
            spread: 0,
            color: "#101010",
            opacity: 1,
            inset: false,
            visible: true,
          },
        ],
      };
    case 4:
      return { ...layer, otherStyles: { "word-spacing": String(random.below(9)) + "px" } };
    case 5:
      return layer.kind === "Text"
        ? { ...layer, text: "Hello", runs: [{ start: 0, end: 2, bold: true }] }
        : { ...layer, opacity: random.below(100) / 100 };
    case 6:
      return layer.kind === "Frame"
        ? {
            ...layer,
            layout: { direction: "row", gap: 4, padding: 2, align: "start", justify: "center" },
          }
        : { ...layer, blendMode: "multiply" };
    case 7:
      return layer.parent === null ? layer : { ...layer, pins: null };
    default:
      return { ...layer, fill: "#" + String(100_000 + random.below(899_999)) };
  }
}

/** Change one thing about a layer in a way that the schema refuses or has to repair. */
function broken(random: Random, layer: Layer): Layer {
  switch (random.below(9)) {
    case 0:
      return { ...layer, opacity: 1.5 };
    case 1:
      return { ...layer, width: 0 };
    case 2:
      return { ...layer, x: Number.NaN };
    case 3:
      return { ...layer, fill: "no color" };
    case 4:
      return { ...layer, parent: LayerId.make("nobody") };
    case 5:
      return { ...layer, runs: [{ start: 0, end: 99, bold: true }] };
    case 6:
      return { ...layer, contentSlot: "children", parent: null };
    case 7: {
      const stray = { ...layer, stray: { left: "behind" } };

      return stray;
    }

    default: {
      const { scale: _scale, fit: _fit, ...fill } = defaultShaderFill("mesh-gradient");

      return { ...layer, fill };
    }
  }
}

export function randomLayers(random: Random, count: number): readonly Layer[] {
  const layers: Layer[] = [];
  const frames: LayerId[] = [];

  while (layers.length < count) {
    const layer = randomLayer(random, frames);
    layers.push(layer);

    if (layer.kind === "Frame") frames.push(layer.id);
  }

  return layers;
}

/** The next version of a page: usually valid, sometimes not. Most layers stay the same objects. */
export function randomRevision(random: Random, layers: readonly Layer[]): readonly Layer[] {
  const at = random.below(layers.length);
  const layer = layers[at];

  if (layer === undefined) return randomLayers(random, 5);

  switch (random.below(8)) {
    case 0:
      return layers.toSpliced(at, 1, broken(random, layer));
    case 1:
      return layers.toSpliced(random.below(layers.length), 0, layer);
    case 2:
      return layers.toSpliced(at, 1);
    case 3:
      return layers.toSpliced(at, 1).toSpliced(random.below(layers.length), 0, layer);
    case 4:
      return [
        ...layers,
        randomLayer(
          random,
          layers.flatMap((item) => (item.kind === "Frame" ? [item.id] : [])),
        ),
      ];
    default:
      return layers.toSpliced(at, 1, revised(random, layer));
  }
}
