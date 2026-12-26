const heicBrands = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "heim",
  "heis",
  "hevm",
  "hevs",
  "mif1",
  "msf1",
]);

const heifNativeBrands = new Set([...heicBrands, "avif", "avis"]);

function readFourCc(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

/**
 * Inspect an ISO-BMFF `ftyp` box and return its recognized HEIC/HEIF brand when present.
 * Returns `"heif"` for `mif1`/`msf1`, `"heic"` for HEVC-branded still/sequence items, or undefined.
 */
export function detectHeicBrand(
  bytes: Uint8Array,
  allowAvif = false,
): "image/heic" | "image/heif" | undefined {
  if (bytes.byteLength < 12) return undefined;

  const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
    0,
    false,
  );

  if (boxSize < 12 || boxSize > Math.min(bytes.byteLength, 512)) return undefined;

  if (readFourCc(bytes, 4) !== "ftyp") return undefined;

  const allowed = allowAvif ? heifNativeBrands : heicBrands;
  const brands: string[] = [readFourCc(bytes, 8)];

  for (let offset = 16; offset + 4 <= boxSize; offset += 4) {
    brands.push(readFourCc(bytes, offset));
  }

  let hasMif = false;

  for (const brand of brands) {
    if (!allowed.has(brand)) continue;

    if (brand === "mif1" || brand === "msf1" || brand === "avif" || brand === "avis") {
      hasMif = true;
    } else {
      return "image/heic";
    }
  }

  return hasMif ? "image/heif" : undefined;
}
