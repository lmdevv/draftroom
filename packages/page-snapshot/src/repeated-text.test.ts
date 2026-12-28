import { describe, expect, it } from "vitest";
import { repeatedText } from "./repeated-text.ts";

/** What is left of a page text when a person typed something into a field. */
const hide = (typed: string | readonly string[], shown: string) =>
  repeatedText({ texts: [typed].flat(), more: false }).hide(shown);

/** Words that only repeat after a long time. */
const words = (count: number, seed: number) =>
  Array.from({ length: count }, (_, index) => ((index * seed) % 46_656).toString(36)).join(" ");

describe("repeatedText", () => {
  it.each([
    [
      "a card number without its spaces",
      "4929 1744 0288 6135",
      "4929174402886135",
      "sampletextsample",
    ],
    ["a card number in groups", "4929174402886135", "4929 1744 0288 6135", "samp lete xtsa mple"],
    ["the last digits of a card", "4929174402886135", "6135", "samp"],
    ["a phone number", "4155550137", "(415) 555-0137", "(samp letextsa"],
    ["an amount", "7391582", "7,391,582", "sampletex"],
    ["a first name", "Vexmorph Quiltbane", "Vexmorph", "samplete"],
    ["a last name with an s", "Vexmorph Quiltbane", "Quiltbane’s", "sampletex’s"],
    [
      "a text without its Markdown",
      "Meet **Vexmorph** at _Yodel_ now",
      "Meet Vexmorph at Yodel now",
      "samp letextsa mp letex tsa",
    ],
    ["another apostrophe", "Vexmorph can't go", "Vexmorph can’t go", "samplete xtsam pl"],
    [
      "the start of a text",
      "Vexmorph walked over to buy seventy three turnips",
      "Vexmorph walked over to buy seven…",
      "samplete xtsamp lete xt sam plete…",
    ],
    ["the start of a word", "Vexmorph Quiltbane", "Vexmor…", "sample…"],
    ["accents as characters of their own", "Véxmorph", "Ve\u0301xmorph", "sampletex"],
    ["no accents", "Véxmörph", "vexmorph", "samplete"],
    ["capitals of a sharp s", "Vexstraße", "VEXSTRASSE", "sampletext"],
    ["wide letters", "Vexmorph", "Ｖｅｘｍｏｒｐｈ", "samplete"],
    ["letters with spaces", "Vexmorph", "V e x m o r p h", "s a m p l e t e"],
    [
      "letters with invisible spaces",
      "Vexmorph",
      "V\u200Be\u200Bx\u200Bm\u200Bo\u200Br\u200Bp\u200Bh",
      "sampletextsampl",
    ],
    ["an address", "Vexmorph Quiltbane", "/find/vexmorph-quiltbane", "/find/sampletextsamplete"],
    ["a name of two letters", "李明", "李明", "sa"],
    ["a Korean name in single signs", "민준", "민준".normalize("NFD"), "sample"],
    ["a short name", "Lam", "LAM", "sam"],
    ["a name with initials", "J. Li", "J. Li", "sa mp"],
    ["a code of four digits in boxes", "4929", "4 9 2 9", "s a m p"],
    ["four digits as an amount", "1234", "$1,234.00", "$sampl.00"],
    ["four digits with a point", "7350", "7.350 €", "sampl €"],
    ["four digits as a time", "0615", "06:15", "sampl"],
    ["the last digits of a card in pairs", "4929174402886135", "61 35", "sa mp"],
    ["digits behind letters", "4929174402886135", "VISA6135", "VISAsamp"],
    ["a word in front of a number", "Walter Whitcomb", "Walter2", "sample2"],
    ["a name without its year", "anna1985", "Anna", "samp"],
    ["letters with a stroke", "Łukasz Sørvik", "lukasz/sorvik", "sampletextsam"],
    ["letters of two letters", "Þórđur Æskœl", "thordur aeskoel", "samplet extsamp"],
    ["a dot that is missing", "Yıldız", "yildiz", "sample"],
    ["a short name with a vowel sign", "राम", "राम", "sam"],
    ["a Korean name with its ending", "주문 김서윤 확인", "김서윤님", "sam님"],
    ["a word in single letters", "Lisbon street", "L i s b o n", "s a m p l e"],
  ])("hides %s", (_name, typed, shown, hidden) => {
    expect(hide(typed, "Hello " + shown)).toBe("Hello " + hidden);
  });

  it("keeps the length, the spaces and the words around", () => {
    expect(hide("Vexmorph Quiltbane", "Hi Vexmorph, welcome")).toBe("Hi samplete, welcome");
    expect(hide("4155550137", "Call (415) 555-0137 now")).toBe("Call (samp letextsa now");
  });

  it.each([
    ["the", "lift them other the", "lift them other sam"],
    ["Lam", "Lampery and Lam", "Lampery and sam"],
    ["1000", "10000 or 1000", "10000 or samp"],
    ["cat dog", "concatenate dogma", "concatenate dogma"],
    ["on", "on and on", "on and on"],
    ["1234", "12\n34 or 12, 345", "12\n34 or 12, 345"],
    [
      "안녕하세요 문의 드립니다",
      "로그인 하시면 확인할 수 있습니다",
      "로그인 하시면 확인할 수 있습니다",
    ],
    ["", "nothing typed", "nothing typed"],
    ["**", "a ** b", "a ** b"],
  ])("leaves ordinary words when a person typed “%s”", (typed, shown, kept) => {
    expect(hide(typed, shown)).toBe(kept);
  });

  it("finds a text that runs through several elements", () => {
    const { hideTogether } = repeatedText({ texts: ["Vexmorph"], more: false });
    expect(hideTogether(["Hi ", "V", "\n", "ex", "\n", "morph", "!"])).toEqual([
      "Hi ",
      "s",
      "\n",
      "am",
      "\n",
      "plete",
      "!",
    ]);
  });

  it("finds a word that touches the text of the next element", () => {
    const { hideTogether } = repeatedText({ texts: ["Walter Whitcomb", "6135"], more: false });
    expect(hideTogether(["Hello", "Walter", "Visa", "6135", "Whit", "comb", "s"])).toEqual([
      "Hello",
      "sample",
      "Visa",
      "samp",
      "samp",
      "lete",
      "s",
    ]);
    expect(hideTogether(["Walters"])).toEqual(["Walters"]);
  });

  it("tells a whole text from one of its words", () => {
    const { isIn, isWholeIn } = repeatedText({ texts: ["red shoes"], more: false });
    expect([isIn("/photos/shoes.jpg"), isWholeIn("/photos/shoes.jpg")]).toEqual([true, false]);
    expect([isIn("/initials/red-shoes"), isWholeIn("/initials/red-shoes")]).toEqual([true, true]);
  });

  it("hides everything when there is too much to look for", () => {
    const { hide: hideAll, isIn } = repeatedText({ texts: [], more: true });
    expect(hideAll("Any word 12")).toBe("sam plet ex");
    expect([isIn("a"), isIn(" – ")]).toEqual([true, false]);
  });

  it("looks for a long text in a long page without a pause", () => {
    const start = performance.now();
    const search = repeatedText({ texts: [words(120_000, 7_919)], more: false });
    search.hide(words(400_000, 104_729));
    expect(performance.now() - start).toBeLessThan(4_000);
  });
});
