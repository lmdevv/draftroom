import { describe, expect, it } from "vitest";
import { cleanCss, hasStyleRules, isScriptUrl, splitCssLayers } from "./clean-css.ts";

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
