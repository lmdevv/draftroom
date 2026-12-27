/** Read a CSS length in pixels. Any other unit gives undefined. */
export function pixels(value: string): number | undefined {
  if (!/^-?(?:\d+\.?\d*|\.\d+)px$/.test(value)) return undefined;
  const n = Number.parseFloat(value);

  return Number.isFinite(n) ? n : undefined;
}
