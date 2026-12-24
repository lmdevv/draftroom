import italicCss from "@fontsource-variable/inter/wght-italic.css?raw";
import cyrillicExtItalic from "@fontsource-variable/inter/files/inter-cyrillic-ext-wght-italic.woff2?inline";
import cyrillicItalic from "@fontsource-variable/inter/files/inter-cyrillic-wght-italic.woff2?inline";
import greekExtItalic from "@fontsource-variable/inter/files/inter-greek-ext-wght-italic.woff2?inline";
import greekItalic from "@fontsource-variable/inter/files/inter-greek-wght-italic.woff2?inline";
import vietnameseItalic from "@fontsource-variable/inter/files/inter-vietnamese-wght-italic.woff2?inline";
import latinExtItalic from "@fontsource-variable/inter/files/inter-latin-ext-wght-italic.woff2?inline";
import latinItalic from "@fontsource-variable/inter/files/inter-latin-wght-italic.woff2?inline";
import { inlineFontUrls, licenseComment } from "./export-fonts.ts";

const assets: ReadonlyMap<string, string> = new Map([
  ["./files/inter-cyrillic-ext-wght-italic.woff2", cyrillicExtItalic],
  ["./files/inter-cyrillic-wght-italic.woff2", cyrillicItalic],
  ["./files/inter-greek-ext-wght-italic.woff2", greekExtItalic],
  ["./files/inter-greek-wght-italic.woff2", greekItalic],
  ["./files/inter-vietnamese-wght-italic.woff2", vietnameseItalic],
  ["./files/inter-latin-ext-wght-italic.woff2", latinExtItalic],
  ["./files/inter-latin-wght-italic.woff2", latinItalic],
]);

export const font = { css: inlineFontUrls(italicCss, assets), license: licenseComment };
