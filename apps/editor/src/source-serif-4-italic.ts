import css from "@fontsource-variable/source-serif-4/wght-italic.css?raw";
import license from "@fontsource-variable/source-serif-4/LICENSE?raw";
import cyrillicExt from "@fontsource-variable/source-serif-4/files/source-serif-4-cyrillic-ext-wght-italic.woff2?inline";
import cyrillic from "@fontsource-variable/source-serif-4/files/source-serif-4-cyrillic-wght-italic.woff2?inline";
import greek from "@fontsource-variable/source-serif-4/files/source-serif-4-greek-wght-italic.woff2?inline";
import vietnamese from "@fontsource-variable/source-serif-4/files/source-serif-4-vietnamese-wght-italic.woff2?inline";
import latinExt from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-ext-wght-italic.woff2?inline";
import latin from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-italic.woff2?inline";
import { embedFont } from "./export-fonts.ts";

/** Load just this face and its unicode subsets for standalone output. */
export const font = embedFont(
  css,
  license,
  new Map([
    ["./files/source-serif-4-cyrillic-ext-wght-italic.woff2", cyrillicExt],
    ["./files/source-serif-4-cyrillic-wght-italic.woff2", cyrillic],
    ["./files/source-serif-4-greek-wght-italic.woff2", greek],
    ["./files/source-serif-4-vietnamese-wght-italic.woff2", vietnamese],
    ["./files/source-serif-4-latin-ext-wght-italic.woff2", latinExt],
    ["./files/source-serif-4-latin-wght-italic.woff2", latin],
  ]),
);
