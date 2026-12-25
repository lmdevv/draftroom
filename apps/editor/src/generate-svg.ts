import { artDirection, type Artwork } from "./artwork.ts";

const n = (x: number) => String(Math.round(x * 1000) / 1000);

function circle(name: string, x: number, y: number, r: number, fill: string) {
  return `<circle aria-label="${name}" cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}"/>`;
}

function path(name: string, d: string, fill: string) {
  return `<path aria-label="${name}" d="${d}" fill="${fill}"/>`;
}

function radial(x: number, y: number, r: number, tips: number, ratio: number, phase: number) {
  const points = Array.from({ length: 2 * tips }, (_, i) => {
    const a = phase + (i * Math.PI) / tips;
    const radius = i % 2 === 0 ? r : r * ratio;

    return n(x + Math.cos(a) * radius) + " " + n(y + Math.sin(a) * radius);
  });

  return "M" + points.join("L") + "Z";
}

/** Emit only importer-supported elements. Prompt text never becomes XML. */
export function generateSvg(input: Artwork): string {
  const { width: w, height: h } = input;
  const { words, colors, random } = artDirection(input);
  const [sky, horizon, light, bright, mid, shade, deep, dark] = colors;
  const s = Math.min(w, h);
  const x = w * (words.includes("left") ? 0.3 : words.includes("right") ? 0.7 : 0.5);
  const y = h * (words.includes("top") ? 0.3 : words.includes("bottom") ? 0.7 : 0.5);
  const phase = (random() - 0.5) * 0.38 - Math.PI / 2;
  const gradient = input.style === "poster";

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(h)}" viewBox="0 0 ${n(w)} ${n(h)}">`,
  ];

  if (gradient)
    parts.push(
      `<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset="1" stop-color="${horizon}"/></linearGradient></defs>`,
    );
  parts.push(
    `<rect aria-label="Backdrop" width="${n(w)}" height="${n(h)}" fill="${gradient ? "url(#sky)" : sky}"/>`,
  );

  function motif(cx: number, cy: number, r: number, color: string) {
    if (/circle|dot|orb/.test(words)) return circle("Disc", cx, cy, r, color);

    if (/triangle/.test(words)) return path("Triangle", radial(cx, cy, r, 3, 0.5, phase), color);

    if (/square|diamond/.test(words))
      return path(
        "Diamond",
        radial(cx, cy, r, 4, Math.SQRT1_2, phase + (words.includes("square") ? Math.PI / 4 : 0)),
        color,
      );

    if (/heart/.test(words))
      return path(
        "Heart",
        `M${n(cx)} ${n(cy + r * 0.85)}c${n(-2 * r)} ${n(-1.4 * r)} ${n(-0.6 * r)} ${n(-2.1 * r)} 0 ${n(-1.35 * r)}c${n(0.6 * r)} ${n(-0.75 * r)} ${n(2 * r)} ${n(-0.05 * r)} 0 ${n(1.35 * r)}Z`,
        color,
      );

    return path("Star", radial(cx, cy, r, words.includes("spark") ? 4 : 5, 0.44, phase), color);
  }

  if (/pattern|tiles|grid|geometric/.test(words)) {
    const cols = Math.min(10, Math.ceil((5 * w) / s)),
      rows = Math.min(10, Math.ceil((5 * h) / s));

    const size = Math.min(w / cols, h / rows);

    for (let i = 0; i < rows * cols; i++) {
      const cx = (((i % cols) + 0.5) * w) / cols,
        cy = ((Math.floor(i / cols) + 0.5) * h) / rows;

      const color = [bright, deep, light, shade][Math.floor(random() * 4)] ?? dark;
      parts.push(motif(cx, cy, size * (0.26 + 0.22 * random()), color));

      if (i % 3 === 0) parts.push(circle("Inlay", cx, cy, size * 0.07, dark));
    }
  } else if (
    /badge|seal|icon|logo|star|heart|circle|triangle|diamond|square|spark/.test(words) &&
    !/sunburst|waves/.test(words)
  ) {
    const radius = s * (0.405 + 0.055 * random());

    if (/badge|seal/.test(words)) {
      parts.push(
        path("Seal", radial(x, y, radius * 1.06, 24, 0.9, phase), dark),
        circle("Rim", x, y, radius * 0.86, light),
        circle("Medallion", x, y, radius * 0.79, mid),
      );
    } else parts.push(circle("Halo", x, y, radius, deep));
    parts.push(motif(x, y, radius * 0.59, light));
  } else {
    const cy = words.includes("sunburst") ? y : h * 0.42;
    const cx = x + (random() - 0.5) * s * 0.16;

    if (/rays|sunburst/.test(words))
      parts.push(
        path(
          "Sunburst",
          radial(cx, cy, Math.hypot(w, h), 22, (s * 0.12) / Math.hypot(w, h), phase),
          horizon,
        ),
      );

    for (let i = 0; i < 12; i++)
      parts.push(
        circle(
          "Stardust",
          random() * w,
          random() * h * 0.42,
          s * (0.002 + 0.005 * random()),
          light,
        ),
      );
    parts.push(circle("Sun", cx, cy, s * (0.13 + 0.07 * random()), light));

    if (!words.includes("sunburst") || /sea|waves|hills/.test(words)) {
      for (const [i, fill] of [bright, mid, shade, deep, dark].entries()) {
        const level = h * (0.5 + i * 0.102);
        const rise = (0.1 + 0.18 * random()) * h * (i % 2 === 0 ? 1 : -1);
        const d = `M0 ${n(level)}C${n(w * 0.38)} ${n(level + rise)} ${n(w * 0.62)} ${n(level - rise)} ${n(w)} ${n(level)}V${n(h)}H0Z`;
        parts.push(path("Wave " + n(i + 1), d, fill));
      }
    }
  }

  parts.push("</svg>");

  return parts.join("");
}
