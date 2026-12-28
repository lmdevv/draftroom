import { describe, expect, it } from "vitest";
import {
  cleanCss,
  hasStyleRules,
  isScriptUrl,
  mixesTooDeep,
  nestsColorMixes,
  splitCssLayers,
} from "./clean-css.ts";

const png = "data:image/png;base64,iVBORw0KGgoAAAAN";

describe("cleanCss", () => {
  it("keeps gradients and pictures in the text and removes every other address", () => {
    const { css, omissions } = cleanCss(
      `@import url("https://evil.test/a.css"); @import "b.css" screen;
.a { background: linear-gradient(90deg, red, blue), url("${png}"); }
.b { background: url(https://evil.test/x); } .c { cursor: url('javascript:evil()'), auto; }`,
    );

    expect(css).toContain("linear-gradient(90deg, red, blue)");
    expect(css).toContain(png);
    expect(css).not.toMatch(/evil|@import|b\.css/);
    expect(omissions).toEqual(["external stylesheets", "external assets", "scripts"]);
  });

  it.each([
    "u\\72l(https://evil.test/x)",
    "\\75 rl(https://evil.test/x)",
    "URL( 'https://evil.test/x' )",
    "url(https://evil.test/x",
    'image-set("https://evil.test/x" 1x)',
    '-webkit-image-set(url("https://evil.test/x") 1x)',
    "-webkit-cross-fade(url(https://evil.test/x), linear-gradient(red, blue), 50%)",
    'image("https://evil.test/x")',
    '@im\\port "https://evil.test/x";',
    "url(/* */https://evil.test/x)",
    '"\\"" url(https://evil.test/x)',
  ])("removes the address in %s", (css) => {
    expect(cleanCss(css).css).not.toContain("evil.test");
  });

  it.each(["url(", "u\\72l(", "@import ", "/*", '"', "\\", "image-set(", "url('", "((((", "a{"])(
    "reads a megabyte of %s in time proportional to its length",
    (part) => {
      const css = part.repeat(Math.ceil(1_000_000 / part.length));
      const from = performance.now();
      cleanCss(css);
      hasStyleRules(css);
      splitCssLayers(css);
      expect(performance.now() - from).toBeLessThan(3_000);
    },
  );
});

/** Color mixes that stand inside each other in a text. */
function mixDepth(css: string): number {
  let deepest = 0;
  const open: boolean[] = [];

  for (const [part] of css.matchAll(/[\w-]*\(|\)/g)) {
    if (part === ")") open.pop();
    else open.push(part === "color-mix(");
    deepest = Math.max(deepest, open.filter(Boolean).length);
  }

  return deepest;
}

const read = (...sheets: readonly string[]) => mixesTooDeep(sheets.map((sheet) => cleanCss(sheet)));

describe("what takes a browser minutes", () => {
  const mix = "color-mix(in srgb, ";

  it.each([
    mix.repeat(100) + "1",
    `a { color: ${mix.repeat(100)}1 }`,
    `a { background: linear-gradient(${mix.repeat(30)}1)) }`,
    `a { color: ${"color\\-mix(in srgb, ".repeat(100)}1 }`,
    `a { --x: "\n; color: ${mix.repeat(100)}1 }`,
  ])("keeps few color mixes inside each other: %#", (css) => {
    expect(mixDepth(cleanCss(css).css.replaceAll("\\", ""))).toBeLessThanOrEqual(4);
  });

  it("keeps usual color mixes and nested rules as they are", () => {
    const css =
      ".a { color: color-mix(in oklab, color-mix(in srgb, red, var(--b) 20%) 50%, blue); &:hover, &:focus { & b { color: red } } @media (width > 9px) { color: blue } }";

    expect(cleanCss(css).css).toBe(css);
  });

  it("finds nested color mixes that variables build", () => {
    const chain = (length: number) =>
      Array.from(
        { length },
        (_, index) => `--m${String(index + 1)}: ${mix}var(--m${String(index)}), red)`,
      );

    expect(read(`a { ${chain(40).join(";")} }`)).toBe(true);
    expect(read(...chain(40).toReversed())).toBe(true);
    expect(read(`--a: ${mix}var(--b), red)`, `--b: var( --\\61 )`)).toBe(true);
    expect(read(`a { ${chain(3).join(";")} }`)).toBe(false);
    expect(read("--a: var(--b)", "--b: var(--a)", `--c: ${mix}var(--a), red)`)).toBe(false);
  });

  it("drops rules that multiply the selectors around them", () => {
    const deep = "p,b{&,&,& &{".repeat(12) + "color:red" + "}}".repeat(12) + " i { color: blue }";
    const { css } = cleanCss(deep);
    expect(css).toContain("@none");
    expect(css).toContain("i { color: blue }");
  });

  it("sees an address after a string that ends with its line", () => {
    expect(cleanCss('a { b: "x\n; background: url(https://evil.test/x) }').css).not.toContain(
      "evil.test",
    );
  });
});

describe("isScriptUrl", () => {
  it("sees through spaces and capitals", () => {
    for (const address of ["javascript:x", " JaVa\nScript:x", "vbscript:x", "data:text/html,x"])
      expect(isScriptUrl(address)).toBe(true);

    for (const address of ["https://example.test/javascript:", "#a", png, "mailto:a@b.test"])
      expect(isScriptUrl(address)).toBe(false);
  });
});

describe("hasStyleRules", () => {
  it("finds rules besides comments and fonts", () => {
    expect(hasStyleRules("/* .a { color: red } */ @font-face { font-family: x }")).toBe(false);
    expect(hasStyleRules(".a {}")).toBe(false);
    expect(hasStyleRules("@font-face { font-family: x } .a { color: red }")).toBe(true);
    expect(hasStyleRules("@media print { .a { color: red } }")).toBe(true);
  });
});

const nested = (open: string, close = ")") => open.repeat(20) + "red" + close.repeat(20);

describe("markup that a browser reads for minutes", () => {
  it.each([
    ["plain", nested("color-mix(in srgb, ")],
    ["without an end", nested("color-mix(in srgb, ", "")],
    ["capital letters", nested("COLOR-Mix(in srgb, ")],
    ["escaped letters", nested("c\\6f lor-m\\69x(in srgb, ")],
    ["numbered letters", nested("&#99;olor-mi&#x78;(in srgb, ")],
    ["a named bracket", nested("color-mix&lpar;in srgb, ")],
    ["a numbered escape", nested("&#92;63 olor-mix(in srgb, ")],
    ["brackets in comments", nested("color-mix(/*)*/in srgb, ")],
    ["escaped brackets", nested("color-mix(\\) in srgb, ")],
    ["other functions between", nested("light-dark(color-mix(in srgb, ", "))")],
  ])("finds mixes inside each other: %s", (_name, css) => {
    expect(nestsColorMixes(`<p style="color:${css}">`)).toBe(true);
  });

  it("accepts pages with many mixes beside each other", () => {
    const sheet =
      "a { color: color-mix(in srgb, var(--a, rgb(1 2 3)) 20%, transparent); } /* :) */ ";

    expect(nestsColorMixes(sheet.repeat(5_000))).toBe(false);
    expect(nestsColorMixes("color-mix() ".repeat(5_000))).toBe(false);
    expect(nestsColorMixes("color-mix(in srgb, color-mix(in srgb, red, blue), red)")).toBe(false);
  });

  it("cleans drawings in addresses", () => {
    const svg = "data:image/svg+xml,%3Csvg/%3E";
    const swap = (address: string) => (address === svg ? "data:image/svg+xml,new" : undefined);
    expect(cleanCss(`url(${svg})`, swap).css).toBe('url("data:image/svg+xml,new")');
    expect(cleanCss(`image-set("${svg}" 1x)`, swap).css).toContain("svg+xml,new");
    expect(cleanCss(`url("data:image/SVG+xml,x"), red`, swap).css).toBe("none, red");
    expect(cleanCss(`url(${svg})`).css).toBe(`url(${svg})`);
  });
});
