import license from "@fontsource-variable/inter/LICENSE?raw";

const fontUrlPattern = /url\(\s*(['"]?)([^)'"]+?)\1\s*\)/g;

export const licenseComment = `/*\n${license.trim().replaceAll("*/", "* /")}\n*/`;

export function inlineFontUrls(css: string, assets: ReadonlyMap<string, string>): string {
  let replaced = 0;

  const inlined = css.trim().replace(fontUrlPattern, (match, quote: string, target: string) => {
    const dataUrl = assets.get(target);

    if (dataUrl === undefined || !dataUrl.startsWith("data:")) {
      throw new Error(`Missing inlined Inter font asset for ${match}`);
    }

    replaced += 1;

    return `url(${quote}${dataUrl}${quote})`;
  });

  if (replaced !== assets.size) {
    throw new Error(
      `Expected ${String(assets.size)} Inter font URLs in stylesheet, replaced ${String(replaced)}`,
    );
  }

  return inlined;
}
