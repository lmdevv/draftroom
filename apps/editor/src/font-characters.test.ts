import { describe, expect, it } from "vitest";
import { mirrorPartners, neededCharacters } from "./font-characters.ts";

describe("neededCharacters", () => {
  // Without these, a subset drew text differently than the whole font.
  it.each([
    ["other letter cases", "ß", ["SS"]],
    ["both forms of a final sigma, wherever texts are cut", "ΟΔΟΣ", ["ς", "σ"]],
    ["capitals of digraphs at the start of a word", "ǆ ǉ ǌ ǳ", ["ǅǈǋǲ"]],
    ["a letter without one of its two accents", "\u1ebf \u1ed9", ["\u00ea", "\u1ecd", "\u0301"]],
    [
      "a letter with its first and third mark",
      "a\u0323\u0331\u0302",
      ["\u1ea1", "\u00e2", "\u1ead"],
    ],
    ["letters composed from typed accents", "e\u0301", ["\u00e9", "\u00c9"]],
    ["syllables composed from typed Hangul letters", "\u1112\u1161\u11ab", ["\ud55c"]],
    ["both parts of the Thai and Lao vowel am", "\u0e33 \u0eb3", ["\u0e4d\u0e32", "\u0ecd\u0eb2"]],
    ["raised marks of old Thai fonts", "\u0e1b\u0e48", ["\uf70a\uf71a\uf88b"]],
    ["the first part of Khmer vowels", "\u1780\u17be", ["\u17c1"]],
    [
      "Bengali and Hindi letters with a dot below",
      "\u09af\u09bc \u0915\u093c",
      ["\u09df", "\u0958"],
    ],
    ["the sign that joins Indic letters", "\u0915\u0937", ["\u094d"]],
    ["joined Arabic letters", "\u0644\u0627", ["\ufefb", "\ufedf"]],
    ["ready-made Hebrew letters", "\u05e9\u05c1", ["\ufb2a"]],
    ["the other side of mirrored signs", "› « ≤ ⟨ 「 ∈", ["‹", "»", "≥", "⟩", "」", "∋"]],
    ["vertical forms of punctuation", "\u300c\u3002", ["\ufe41", "\ufe12"]],
    ["punctuation that is measured together", "\u3002", ["\uff0c\uff1a"]],
    ["hyphens, dots, spaces and emphasis marks", "a", ["-\u2010\u2026 \u25cc\u2022\u25cf\ufe45"]],
  ])("includes %s", (_name, text, expected) => {
    const characters = neededCharacters(text);

    for (const character of expected.join("")) expect(characters).toContain(character);
  });

  it("does not depend on how the text is cut or repeated", () => {
    const text = "Ấẽ ọ Harbor שּׁ ΟΔΟΣ ";
    expect(neededCharacters(text.repeat(2000))).toBe(neededCharacters(text));
  });

  it("knows a partner for every mirrored sign that Unicode pairs", () => {
    expect(mirrorPartners.size).toBe(428);

    for (const [sign, partner] of mirrorPartners) {
      expect(mirrorPartners.get(partner)).toBe(sign);
      expect(sign + partner).toMatch(/^\p{Bidi_Mirrored}{2}$/u);
    }
  });
});
