import css from "@fontsource-variable/inter/index.css?raw";
import license from "@fontsource-variable/inter/LICENSE?raw";
import cyrillicExt from "@fontsource-variable/inter/files/inter-cyrillic-ext-wght-normal.woff2?inline";
import cyrillic from "@fontsource-variable/inter/files/inter-cyrillic-wght-normal.woff2?inline";
import greekExt from "@fontsource-variable/inter/files/inter-greek-ext-wght-normal.woff2?inline";
import greek from "@fontsource-variable/inter/files/inter-greek-wght-normal.woff2?inline";
import vietnamese from "@fontsource-variable/inter/files/inter-vietnamese-wght-normal.woff2?inline";
import latinExt from "@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2?inline";
import latin from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline";
import { embedFont } from "./export-fonts.ts";

/** Load just this face and its unicode subsets for standalone output. */
export const font = embedFont(
  css,
  license,
  new Map([
    ["./files/inter-cyrillic-ext-wght-normal.woff2", cyrillicExt],
    ["./files/inter-cyrillic-wght-normal.woff2", cyrillic],
    ["./files/inter-greek-ext-wght-normal.woff2", greekExt],
    ["./files/inter-greek-wght-normal.woff2", greek],
    ["./files/inter-vietnamese-wght-normal.woff2", vietnamese],
    ["./files/inter-latin-ext-wght-normal.woff2", latinExt],
    ["./files/inter-latin-wght-normal.woff2", latin],
  ]),
);
