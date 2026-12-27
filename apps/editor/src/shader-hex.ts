/** RGB `#rrggbb` color split from its 0..100 opacity percentage. */
export type SplitShaderHex = {
  readonly rgb: string;
  readonly alphaPercent: number;
};

/** Parse an sRGB `#rrggbb` or `#rrggbbaa` hex string into RGB and 0..100 opacity percentage. */
export function splitShaderHex(hex: string): SplitShaderHex {
  const rgb = hex.slice(0, 7).toLowerCase();

  if (hex.length === 9) {
    const byte = Number.parseInt(hex.slice(7, 9), 16);

    if (Number.isFinite(byte)) {
      const percent = Math.round((byte / 255) * 1000) / 10;

      return { rgb, alphaPercent: percent };
    }
  }

  return { rgb, alphaPercent: 100 };
}

/** Combine a 6-digit `#rrggbb` hex and a 0..100 opacity percentage into `#rrggbb` or `#rrggbbaa`. */
export function joinShaderHex(rgb: string, alphaPercent: number): string {
  const cleanRgb = rgb.slice(0, 7).toLowerCase();
  const byte = Math.max(0, Math.min(255, Math.round((alphaPercent / 100) * 255)));

  if (byte >= 255) return cleanRgb;

  return cleanRgb + byte.toString(16).padStart(2, "0");
}
