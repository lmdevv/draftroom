/** Result of reading markup that may hold only escaped text and `br` elements. */
export type BreakText =
  | { readonly kind: "text"; readonly text: string }
  /** The markup creates an element or comment other than `br`. */
  | { readonly kind: "markup" }
  /** A named character reference outside the common set, which only a full HTML parser resolves. */
  | { readonly kind: "unknownEntity"; readonly name: string };

// Latin-1 names in code point order from U+00A0. HTML also accepts them without a semicolon.
const latinNames = (
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg " +
  "plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 " +
  "iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml " +
  "Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave " +
  "Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil " +
  "egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde " +
  "ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml"
).split(" ");

const legacyEntities: ReadonlyMap<string, string> = new Map([
  ...latinNames.map((name, index) => [name, String.fromCodePoint(0xa0 + index)] as const),
  ["amp", "&"],
  ["AMP", "&"],
  ["lt", "<"],
  ["LT", "<"],
  ["gt", ">"],
  ["GT", ">"],
  ["quot", '"'],
  ["QUOT", '"'],
  ["COPY", "\u00a9"],
  ["REG", "\u00ae"],
]);

// Bounds the prefix search on long unterminated names.
const longestLegacyName = Math.max(...Array.from(legacyEntities.keys(), (name) => name.length));

// Alternating names and characters. These need their semicolon.
const symbolList = (
  "apos ' OElig Œ oelig œ Scaron Š scaron š Yuml Ÿ fnof ƒ circ ˆ tilde ˜ Alpha Α Beta Β " +
  "Gamma Γ Delta Δ Epsilon Ε Zeta Ζ Eta Η Theta Θ Iota Ι Kappa Κ Lambda Λ Mu Μ Nu Ν Xi Ξ " +
  "Omicron Ο Pi Π Rho Ρ Sigma Σ Tau Τ Upsilon Υ Phi Φ Chi Χ Psi Ψ Omega Ω alpha α beta β " +
  "gamma γ delta δ epsilon ε zeta ζ eta η theta θ iota ι kappa κ lambda λ mu μ nu ν xi ξ " +
  "omicron ο pi π rho ρ sigmaf ς sigma σ tau τ upsilon υ phi φ chi χ psi ψ omega ω thetasym " +
  "ϑ upsih ϒ piv ϖ ensp \u2002 emsp \u2003 thinsp \u2009 zwnj \u200c zwj \u200d lrm \u200e " +
  "rlm \u200f ndash – mdash — lsquo ‘ rsquo ’ sbquo ‚ ldquo “ rdquo ” bdquo „ dagger † " +
  "Dagger ‡ bull • hellip … permil ‰ prime ′ Prime ″ lsaquo ‹ rsaquo › oline ‾ frasl ⁄ euro " +
  "€ image ℑ weierp ℘ real ℜ trade ™ alefsym ℵ larr ← uarr ↑ rarr → darr ↓ harr ↔ crarr ↵ " +
  "lArr ⇐ uArr ⇑ rArr ⇒ dArr ⇓ hArr ⇔ forall ∀ part ∂ exist ∃ empty ∅ nabla ∇ isin ∈ notin " +
  "∉ ni ∋ prod ∏ sum ∑ minus − lowast ∗ radic √ prop ∝ infin ∞ ang ∠ and ∧ or ∨ cap ∩ cup ∪ " +
  "int ∫ there4 ∴ sim ∼ cong ≅ asymp ≈ ne ≠ equiv ≡ le ≤ ge ≥ sub ⊂ sup ⊃ nsub ⊄ sube ⊆ " +
  "supe ⊇ oplus ⊕ otimes ⊗ perp ⊥ sdot ⋅ lceil ⌈ rceil ⌉ lfloor ⌊ rfloor ⌋ lang ⟨ rang ⟩ " +
  "loz ◊ spades ♠ clubs ♣ hearts ♥ diams ♦"
).split(" ");

const symbolEntities: ReadonlyMap<string, string> = new Map(
  symbolList.flatMap((name, index) => {
    const character = symbolList[index + 1];

    return index % 2 === 0 && character !== undefined ? [[name, character] as const] : [];
  }),
);

// Numeric references to C1 controls mean the Windows-1252 character. "." keeps the control.
const windows1252 = "€.‚ƒ„…†‡ˆ‰Š‹Œ.Ž..‘’“”•–—˜™š›œ.žŸ";

function numericReference(code: number): string {
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\ufffd";
  const mapped = code >= 0x80 && code <= 0x9f ? windows1252.charAt(code - 0x80) : ".";

  return mapped === "." ? String.fromCodePoint(code) : mapped;
}

/** An unterminated name resolves its longest legacy prefix. An unknown terminated one is undefined. */
function namedReference(name: string, terminated: boolean): string | undefined {
  if (terminated) return legacyEntities.get(name) ?? symbolEntities.get(name);

  for (let end = Math.min(name.length, longestLegacyName); end > 1; end -= 1) {
    const legacy = legacyEntities.get(name.slice(0, end));

    if (legacy !== undefined) return legacy + name.slice(end);
  }

  return "&" + name;
}

const reference = /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([A-Za-z][A-Za-z0-9]*)(;?))/g;

function decodeReferences(raw: string): BreakText {
  let text = "";
  let offset = 0;

  for (const match of raw.matchAll(reference)) {
    const [whole, hex, decimal, name] = match;
    text += raw.slice(offset, match.index);
    offset = match.index + whole.length;

    if (hex !== undefined) text += numericReference(Number.parseInt(hex, 16));
    else if (decimal !== undefined) text += numericReference(Number.parseInt(decimal, 10));
    else if (name !== undefined) {
      const resolved = namedReference(name, match[4] === ";");

      if (resolved === undefined) return { kind: "unknownEntity", name };
      text += resolved;
    }
  }

  return { kind: "text", text: text + raw.slice(offset) };
}

/** Index just past the ">" that closes a tag, honouring quoted attribute values. */
function tagEnd(source: string, start: number): number | undefined {
  let state: "names" | "beforeValue" | "bareValue" | '"' | "'" = "names";
  let named = false;

  for (let index = start; index < source.length; index += 1) {
    const char = source.charAt(index);

    if (state === '"' || state === "'") {
      if (char === state) state = "names";
      continue;
    }

    if (char === ">") return index + 1;
    const space = /[\t\n\f ]/.test(char);

    if (state === "beforeValue") {
      if (space) continue;
      state = char === '"' || char === "'" ? char : "bareValue";
      named = false;
    } else if (state === "bareValue") {
      if (space) state = "names";
    } else if (char === "=" && named) state = "beforeValue";
    else if (char === "/") named = false;
    else if (!space) named = true;
  }

  return undefined;
}

// The parser drops these start tags inside a fragment instead of creating an element.
const ignoredTags: ReadonlySet<string> = new Set(["html", "head", "body", "frame", "frameset"]);

// Table parts create elements only while no other start tag came before them.
const tableTags: ReadonlySet<string> = new Set([
  "caption",
  "col",
  "colgroup",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
]);

/**
 * Read text content the way a browser parses it as an HTML fragment, without a DOM.
 *
 * Text may use character references and `br`. Stray end tags and an unfinished trailing tag
 * disappear, and a "<" that opens no tag is literal, exactly as in a browser.
 */
export function readBreakText(html: string): BreakText {
  const source = html.replace(/\r\n?/g, "\n");
  let text = "";
  let offset = 0;
  let inBody = false;

  while (offset < source.length) {
    const found = source.indexOf("<", offset);
    const open = found < 0 ? source.length : found;
    const chunk = decodeReferences(source.slice(offset, open));

    if (chunk.kind !== "text") return chunk;
    text += chunk.text.replaceAll("\0", "");

    if (found < 0) break;

    const [, slash = "", name = ""] =
      /^<(\/?)([A-Za-z][^\t\n\f />]*)?/.exec(source.slice(open)) ?? [];

    const next = source.charAt(open + 1 + slash.length);

    if (name === "") {
      if (slash === "/" && next === ">") offset = open + 3;
      else if (/^<!doctype/i.test(source.slice(open, open + 9))) {
        const close = source.indexOf(">", open);
        offset = close < 0 ? source.length : close + 1;
      } else if (next === "!" || next === "?" || (slash === "/" && next !== "")) {
        return { kind: "markup" };
      } else {
        text += "<" + slash;
        offset = open + 1 + slash.length;
      }

      continue;
    }

    const end = tagEnd(source, open + 1 + slash.length + name.length);

    if (end === undefined) break;
    offset = end;
    const element = name.toLowerCase();

    if (slash === "/") {
      if (inBody && element === "p") return { kind: "markup" };

      if (inBody && element === "br") text += "\n";
    } else if (element === "br") {
      text += "\n";
      inBody = true;
    } else if (ignoredTags.has(element)) inBody = true;
    else if (!(inBody && tableTags.has(element))) {
      return { kind: "markup" };
    }
  }

  return { kind: "text", text };
}
