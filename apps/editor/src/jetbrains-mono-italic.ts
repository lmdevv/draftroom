import css from "@fontsource-variable/jetbrains-mono/wght-italic.css?raw";
import license from "@fontsource-variable/jetbrains-mono/LICENSE?raw";
import cyrillicExt from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-cyrillic-ext-wght-italic.woff2?inline";
import cyrillic from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-cyrillic-wght-italic.woff2?inline";
import greek from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-greek-wght-italic.woff2?inline";
import vietnamese from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-vietnamese-wght-italic.woff2?inline";
import latinExt from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-ext-wght-italic.woff2?inline";
import latin from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-italic.woff2?inline";
import { embedFont } from "./export-fonts.ts";

/** Load just this face and its unicode subsets for standalone output. */
export const font = embedFont(
  css,
  license,
  new Map([
    ["./files/jetbrains-mono-cyrillic-ext-wght-italic.woff2", cyrillicExt],
    ["./files/jetbrains-mono-cyrillic-wght-italic.woff2", cyrillic],
    ["./files/jetbrains-mono-greek-wght-italic.woff2", greek],
    ["./files/jetbrains-mono-vietnamese-wght-italic.woff2", vietnamese],
    ["./files/jetbrains-mono-latin-ext-wght-italic.woff2", latinExt],
    ["./files/jetbrains-mono-latin-wght-italic.woff2", latin],
  ]),
);
