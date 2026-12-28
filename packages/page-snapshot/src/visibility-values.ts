/** Less than this is no more than a trace of color. */
export const faintest = 0.05;

/** How much of a color covers what is behind it, from a computed value. */
export function alphaOf(color: string): number {
  if (color === "" || color === "transparent") return 0;
  const alpha = /^rgba\([^)]*,\s*([\d.e-]+)\)$|\/\s*([\d.e-]+)(%?)\s*\)$/i.exec(color);

  if (alpha === null) return 1;
  const value = Number(alpha[1] ?? alpha[2]);

  return alpha[3] === "%" ? value / 100 : value;
}
