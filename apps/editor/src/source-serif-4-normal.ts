import css from "@fontsource-variable/source-serif-4/index.css?raw";
import license from "@fontsource-variable/source-serif-4/LICENSE?raw";
import cyrillicExt from "@fontsource-variable/source-serif-4/files/source-serif-4-cyrillic-ext-wght-normal.woff2?inline";
import cyrillic from "@fontsource-variable/source-serif-4/files/source-serif-4-cyrillic-wght-normal.woff2?inline";
import greek from "@fontsource-variable/source-serif-4/files/source-serif-4-greek-wght-normal.woff2?inline";
import vietnamese from "@fontsource-variable/source-serif-4/files/source-serif-4-vietnamese-wght-normal.woff2?inline";
import latinExt from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-ext-wght-normal.woff2?inline";
import latin from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2?inline";
import { embedFont } from "./export-fonts.ts";

/** Load just this face and its unicode subsets for standalone output. */
export const font = embedFont(
  css,
  license,
  new Map([
    ["./files/source-serif-4-cyrillic-ext-wght-normal.woff2", cyrillicExt],
    ["./files/source-serif-4-cyrillic-wght-normal.woff2", cyrillic],
    ["./files/source-serif-4-greek-wght-normal.woff2", greek],
    ["./files/source-serif-4-vietnamese-wght-normal.woff2", vietnamese],
    ["./files/source-serif-4-latin-ext-wght-normal.woff2", latinExt],
    ["./files/source-serif-4-latin-wght-normal.woff2", latin],
  ]),
);
