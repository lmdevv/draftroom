import css from "@fontsource/paper-mono/800.css?raw";
import license from "@fontsource/paper-mono/LICENSE?raw";
import extra from "@fontsource/paper-mono/files/paper-mono-extra-800-normal.woff2?inline";
import latin from "@fontsource/paper-mono/files/paper-mono-latin-800-normal.woff2?inline";
import { embedFont } from "./export-fonts.ts";

/** Load just this weight and its unicode subsets for standalone output. */
export const font = embedFont(
  css,
  license,
  new Map([
    ["./files/paper-mono-extra-800-normal.woff2", extra],
    ["./files/paper-mono-latin-800-normal.woff2", latin],
  ]),
);
