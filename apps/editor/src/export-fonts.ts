const fontUrlPattern = /url\(\s*(['"]?)([^)'"]+?)\1\s*\)/g;

/** Check the package stylesheet against its inlined assets before exporting offline. */
export function embedFont(css: string, license: string, assets: ReadonlyMap<string, string>) {
  const used = new Set<string>();

  const inlined = css.trim().replace(fontUrlPattern, (match, quote: string, target: string) => {
    const dataUrl = assets.get(target);

    if (dataUrl === undefined || !dataUrl.startsWith("data:")) {
      throw new Error(`Missing inlined font asset for ${match}`);
    }

    used.add(target);

    return `url(${quote}${dataUrl}${quote})`;
  });

  if (used.size !== assets.size) {
    throw new Error(
      `Expected ${String(assets.size)} font URLs in stylesheet, replaced ${String(used.size)}`,
    );
  }

  return { css: inlined, license: `/*\n${license.trim().replaceAll("*/", "* /")}\n*/` };
}
