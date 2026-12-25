import { genericFontFamilies } from "@draftroom/core";
import { webFontFor } from "./web-fonts.ts";

export type LocalFace = { readonly family: string; readonly style: string };

type WebFace = LocalFace & { readonly weight: string };

type Face = { readonly style: string; readonly weight: string | null };

const generics = new Set<string>(genericFontFamilies);

// The Local Font Access API supplies style names, not numeric weights.
const weights = new Map<string, string>([
  ["thin", "100"],
  ["hairline", "100"],
  ["extralight", "200"],
  ["ultralight", "200"],
  ["light", "300"],
  ["regular", "400"],
  ["normal", "400"],
  ["book", "400"],
  ["roman", "400"],
  ["plain", "400"],
  ["medium", "500"],
  ["semibold", "600"],
  ["demibold", "600"],
  ["demi", "600"],
  ["bold", "700"],
  ["extrabold", "800"],
  ["ultrabold", "800"],
  ["black", "900"],
  ["heavy", "900"],
]);

function localWeight(style: string) {
  const normalized = style.toLowerCase().replace(/[\s_-]+/g, "");

  if (normalized === "italic" || normalized === "oblique") return "400";

  return weights.get(normalized.replace(/(italic|oblique)$/, "")) ?? null;
}

function unquote(family: string) {
  return family
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .trim();
}

function lookup(entries: readonly (WebFace | LocalFace)[], key: string) {
  let family: string | undefined;
  const faces = new Map<string, Face>();

  for (const entry of entries) {
    const name = unquote(entry.family);

    if (name.toLowerCase() !== key) continue;
    family ??= name;
    const style = entry.style.trim();
    const weight = "weight" in entry ? entry.weight : localWeight(style);
    faces.set(JSON.stringify([style, weight]), { style, weight });
  }

  return family === undefined ? undefined : { family, faces: [...faces.values()] };
}

type FontFamilyInfo = {
  readonly family: string;
  readonly source: "web" | "generic" | "local" | "missing";
  readonly faces: readonly Face[];
  readonly localFontsChecked: boolean;
};

export function fontFamilyInfo(
  family: string,
  web: readonly WebFace[],
  local: readonly LocalFace[] | null,
): FontFamilyInfo {
  const requested = unquote(family);
  const key = requested.toLowerCase();
  const localFontsChecked = local !== null;
  const canonical = webFontFor(requested)?.toLowerCase();

  const webHit =
    lookup(web, key) ??
    (canonical !== undefined && canonical !== key ? lookup(web, canonical) : undefined);

  if (webHit) return { ...webHit, source: "web", localFontsChecked };

  if (generics.has(key)) return { family: key, source: "generic", faces: [], localFontsChecked };
  const installed = local === null ? undefined : lookup(local, key);

  if (installed) return { ...installed, source: "local", localFontsChecked };

  return { family: requested, source: "missing", faces: [], localFontsChecked };
}
