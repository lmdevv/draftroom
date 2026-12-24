import normalCss from "@fontsource-variable/inter/index.css?raw";
import cyrillicExtNormal from "@fontsource-variable/inter/files/inter-cyrillic-ext-wght-normal.woff2?inline";
import cyrillicNormal from "@fontsource-variable/inter/files/inter-cyrillic-wght-normal.woff2?inline";
import greekExtNormal from "@fontsource-variable/inter/files/inter-greek-ext-wght-normal.woff2?inline";
import greekNormal from "@fontsource-variable/inter/files/inter-greek-wght-normal.woff2?inline";
import vietnameseNormal from "@fontsource-variable/inter/files/inter-vietnamese-wght-normal.woff2?inline";
import latinExtNormal from "@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2?inline";
import latinNormal from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline";
import { inlineFontUrls, licenseComment } from "./export-fonts.ts";

const assets: ReadonlyMap<string, string> = new Map([
  ["./files/inter-cyrillic-ext-wght-normal.woff2", cyrillicExtNormal],
  ["./files/inter-cyrillic-wght-normal.woff2", cyrillicNormal],
  ["./files/inter-greek-ext-wght-normal.woff2", greekExtNormal],
  ["./files/inter-greek-wght-normal.woff2", greekNormal],
  ["./files/inter-vietnamese-wght-normal.woff2", vietnameseNormal],
  ["./files/inter-latin-ext-wght-normal.woff2", latinExtNormal],
  ["./files/inter-latin-wght-normal.woff2", latinNormal],
]);

export const font = { css: inlineFontUrls(normalCss, assets), license: licenseComment };
