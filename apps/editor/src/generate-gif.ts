import { encode } from "effect/encoding/Base64";
import { artDirection, type Artwork } from "./artwork.ts";
import { encodeGif } from "./gif-encoder.ts";

const turn = Math.PI * 2;

/** Rasterize directly into palette indices, sampling one period without a duplicate last frame. */
export function generateGif(input: Artwork): string {
  const { width, height, frames } = input;
  const { colors, words, random } = artDirection(input);

  const motion =
    input.motion !== "auto"
      ? input.motion
      : /waves?|tide|ocean|sunset/.test(words)
        ? "tide"
        : /rings?|pulse|ripple/.test(words)
          ? "ripple"
          : "orbit";

  const phase = random() * turn;
  const count = 3 + Math.floor(random() * 5);
  const unit = Math.min(width, height);

  const cx = width / 2,
    cy = height / 2;

  const stars = Array.from({ length: 28 }, () => ({
    x: width * random(),
    y: height * random(),
    r: unit * (0.002 + 0.006 * random()),
  }));

  function render(index: number) {
    const pixels = new Uint8Array(width * height);
    const t = (turn * index) / frames + phase;

    function disc(x: number, y: number, r: number, color: number) {
      const end = Math.min(height, Math.ceil(y + r));

      for (let row = Math.max(0, Math.floor(y - r)); row < end; row++) {
        const dx = Math.sqrt(Math.max(0, r * r - (row + 0.5 - y) ** 2));

        const left = Math.max(0, Math.round(x - dx)),
          right = Math.min(width, Math.round(x + dx));

        if (left < right) pixels.fill(color, row * width + left, row * width + right);
      }
    }

    if (motion === "tide") {
      disc(
        cx + 0.12 * unit * Math.cos(t),
        height * 0.43 + unit * 0.06 * Math.sin(t),
        unit * 0.17,
        2,
      );

      for (let band = 0; band < 5; band++) {
        for (let x = 0; x < width; x++) {
          const angle = (x / width) * turn + t + band * 1.25;

          const y = Math.round(
            height *
              (0.48 + band * 0.1 + 0.05 * Math.sin(angle) + 0.022 * Math.cos(angle * 2 + phase)),
          );

          for (let row = y; row < height; row++) pixels[row * width + x] = band + 3;
        }
      }
    } else if (motion === "ripple") {
      const step = unit / (count * 1.5);
      const offset = (t / turn) % 1;

      for (let i = Math.ceil(Math.hypot(cx, cy) / step); i >= 0; i--) {
        disc(
          cx + 0.04 * unit * Math.cos(t),
          cy + 0.04 * unit * Math.sin(t),
          (i + offset) * step,
          7,
        );
        disc(
          cx + 0.04 * unit * Math.cos(t),
          cy + 0.04 * unit * Math.sin(t),
          (i + offset - 0.32) * step,
          3,
        );
      }

      disc(cx, cy, unit * 0.105, 2);
    } else {
      pixels.fill(7);

      for (const star of stars) disc(star.x, star.y, star.r, 1);
      disc(cx, cy, unit * 0.39, 5);
      disc(cx, cy, unit * 0.385, 7);
      disc(cx, cy, unit * 0.24, 6);
      disc(cx, cy, unit * 0.2, 4);
      disc(cx, cy, unit * 0.16, 2);

      for (let i = 0; i < count; i++) {
        // A distinct lead satellite breaks rotational symmetry even for two-frame loops.
        const scale = i === 0 ? 1.35 : 0.85;

        for (let j = 10; j >= 0; j--) {
          const angle = t + (turn * i) / count - j * 0.045;
          disc(
            cx + Math.cos(angle) * unit * 0.388,
            cy + Math.sin(angle) * unit * 0.388,
            unit * scale * (0.058 - 0.004 * j),
            j === 0 ? (i === 0 ? 2 : 1) : 3 + Math.floor(j / 3),
          );
        }
      }
    }

    return pixels;
  }

  return "data:image/gif;base64," + encode(encodeGif({ ...input, palette: colors, render }));
}
