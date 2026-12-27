/** Validate embedded raster image data URIs allowed in fills and CSS masks. */
export function isRasterDataUrl(src: string): boolean {
  const prefix =
    /^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/|webp;base64,UklGR|gif;base64,R0lGOD[dl]h)/.test(
      src,
    );

  if (!prefix) return false;
  const payload = src.slice(src.indexOf(",") + 1);

  return payload.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(payload);
}
