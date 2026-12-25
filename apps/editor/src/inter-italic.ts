import css from "@fontsource-variable/inter/wght-italic.css?raw";
import license from "@fontsource-variable/inter/LICENSE?raw";
import cyrillicExt from "@fontsource-variable/inter/files/inter-cyrillic-ext-wght-italic.woff2?inline";
import cyrillic from "@fontsource-variable/inter/files/inter-cyrillic-wght-italic.woff2?inline";
import greekExt from "@fontsource-variable/inter/files/inter-greek-ext-wght-italic.woff2?inline";
import greek from "@fontsource-variable/inter/files/inter-greek-wght-italic.woff2?inline";
import vietnamese from "@fontsource-variable/inter/files/inter-vietnamese-wght-italic.woff2?inline";
import latinExt from "@fontsource-variable/inter/files/inter-latin-ext-wght-italic.woff2?inline";
import latin from "@fontsource-variable/inter/files/inter-latin-wght-italic.woff2?inline";
import { embedFont } from "./export-fonts.ts";

/** Load just this face and its unicode subsets for standalone output. */
export const font = embedFont(
  css,
  license,
  new Map([
    ["./files/inter-cyrillic-ext-wght-italic.woff2", cyrillicExt],
    ["./files/inter-cyrillic-wght-italic.woff2", cyrillic],
    ["./files/inter-greek-ext-wght-italic.woff2", greekExt],
    ["./files/inter-greek-wght-italic.woff2", greek],
    ["./files/inter-vietnamese-wght-italic.woff2", vietnamese],
    ["./files/inter-latin-ext-wght-italic.woff2", latinExt],
    ["./files/inter-latin-wght-italic.woff2", latin],
  ]),
);
