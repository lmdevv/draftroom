import css from "@fontsource-variable/jetbrains-mono/index.css?raw";
import license from "@fontsource-variable/jetbrains-mono/LICENSE?raw";
import cyrillicExt from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-cyrillic-ext-wght-normal.woff2?inline";
import cyrillic from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-cyrillic-wght-normal.woff2?inline";
import greek from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-greek-wght-normal.woff2?inline";
import vietnamese from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-vietnamese-wght-normal.woff2?inline";
import latinExt from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-ext-wght-normal.woff2?inline";
import latin from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?inline";
import { embedFont } from "./export-fonts.ts";

/** Load just this face and its unicode subsets for standalone output. */
export const font = embedFont(
  css,
  license,
  new Map([
    ["./files/jetbrains-mono-cyrillic-ext-wght-normal.woff2", cyrillicExt],
    ["./files/jetbrains-mono-cyrillic-wght-normal.woff2", cyrillic],
    ["./files/jetbrains-mono-greek-wght-normal.woff2", greek],
    ["./files/jetbrains-mono-vietnamese-wght-normal.woff2", vietnamese],
    ["./files/jetbrains-mono-latin-ext-wght-normal.woff2", latinExt],
    ["./files/jetbrains-mono-latin-wght-normal.woff2", latin],
  ]),
);
