import { Scanner } from "@tailwindcss/oxide";
import { Effect, Schema } from "effect";
import { parseSync } from "oxc-parser";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import {
  ColorTokenId,
  ComponentId,
  ComponentPropId,
  LayerId,
  LocalFamily,
  SafeUrl,
  newLayer,
  typographyOf,
  type Layer,
} from "@draftroom/core";
import {
  exportIdiomaticComponent,
  formatCommentDate,
  formatCopiedCode,
  formatHeaderComment,
  formatJsxText,
} from "./code-export.ts";
import { linkedSizeWarnings } from "./export-html.ts";
import { readTailwindClasses, twPadding, twRadius, twSize, twSpacing } from "./code-tailwind.ts";
import { indexScene } from "./geometry.ts";
import { jsxToHtml } from "./import-jsx.ts";
import { staticJsx } from "../server/static-jsx.ts";

const fixedDate = new Date(2026, 11, 27);

const tailwindTheme = `
@theme {
  --spacing: 0.25rem;
  --color-white: #fff;
  --color-black: #000;
  --radius-xs: 0.125rem;
  --radius-sm: 0.25rem;
  --radius-md: 0.375rem;
  --radius-lg: 0.5rem;
  --radius-xl: 0.75rem;
  --radius-2xl: 1rem;
  --radius-3xl: 1.5rem;
  --radius-4xl: 2rem;
  --font-weight-thin: 100;
  --font-weight-extralight: 200;
  --font-weight-light: 300;
  --font-weight-normal: 400;
  --font-weight-medium: 500;
  --font-weight-semibold: 600;
  --font-weight-bold: 700;
  --font-weight-extrabold: 800;
  --font-weight-black: 900;
}
`;

async function compileTailwindFromTsx(tsx: string): Promise<string> {
  const candidates = new Scanner({}).scanFiles([{ extension: "tsx", content: tsx }]);
  const tw = await compile(tailwindTheme + "\n@tailwind utilities;");

  return tw.build(candidates);
}

function assertValidTsx(code: string, name = "sample.tsx") {
  const parsed = parseSync(name, code);
  expect(parsed.errors).toEqual([]);
}

function sceneOf(...layers: readonly Layer[]) {
  return indexScene({ version: 1, name: "Spec", layers });
}

const inter17Semi = {
  ...typographyOf({ bold: false }),
  family: "Inter Variable" as const,
  weight: 600,
  lineHeight: "auto",
  letterSpacing: "0px",
};

describe("header comment and date formatting", () => {
  it("formats product, secret-free link and date, and neutralizes comment-closing sequences", () => {
    expect(formatCommentDate(fixedDate)).toBe("on Dec 27, 2026");

    expect(formatHeaderComment(undefined, fixedDate)).toBe(
      ["/**", " * from Draftroom", " * on Dec 27, 2026", " */"].join("\n"),
    );

    const linked = formatHeaderComment(
      "https://draftroom.example/app?token=secret123#room=r1&token=leak&page=p1&node=n1",
      fixedDate,
    );

    expect(linked).not.toContain("secret123");
    expect(linked).not.toContain("leak");
    expect(linked).toContain("room=r1");
    expect(linked).toContain("page=p1");
    expect(linked).toContain("node=n1");

    const hostile = formatHeaderComment("https://example.test/a*/alert(1)\n*/evil", fixedDate);
    expect(hostile.indexOf("*/")).toBe(hostile.length - 2);
    assertValidTsx(hostile + "\nexport default function () { return <div />; }\n");
  });
});

describe("code-tailwind helpers", () => {
  it("uses v4 spacing scale with quarters, size-* squares, padding shorthands, and named radii", () => {
    expect(twSpacing(0)).toBe("0");
    expect(twSpacing(80)).toBe("20");
    expect(twSpacing(538)).toBe("134.5");
    expect(twSpacing(65)).toBe("16.25");
    expect(twSpacing(-43)).toBe("-10.75");
    expect(twSpacing(13.5)).toBeUndefined();

    expect(twSize(60, 60)).toEqual(["size-15"]);
    expect(twSize(80, 120)).toEqual(["w-20", "h-30"]);
    expect(twSize("max-content", undefined)).toEqual(["w-max"]);

    expect(twPadding(0, 0, 0, 0)).toEqual([]);
    expect(twPadding(65, 65, 65, 65)).toEqual(["p-16.25"]);
    expect(twPadding(0, 20, 0, 20)).toEqual(["px-5"]);
    expect(twPadding(12, 0, 12, 0)).toEqual(["py-3"]);

    expect(twRadius(0, false)).toEqual([]);
    expect(twRadius(12, false)).toEqual(["rounded-xl"]);
    expect(twRadius(0, true)).toEqual(["rounded-[50%]"]);
    expect(twRadius({ topLeft: 8, topRight: 8, bottomRight: 0, bottomLeft: 0 }, false)).toEqual([
      "rounded-t-lg",
    ]);
  });

  it("decodes emitted Tailwind utilities back into CSS declarations", () => {
    const { css, ignored } = readTailwindClasses(
      "flex overflow-clip items-center gap-16.25 px-5 w-134.5 bg-white rounded-xl opacity-50 border-t border-t-[#000000] text-[17px]/5.5 font-semibold italic",
    );

    expect(css.get("display")).toBe("flex");
    expect(css.get("overflow")).toBe("clip");
    expect(css.get("align-items")).toBe("center");
    expect(css.get("gap")).toBe("65px");
    expect(css.get("padding-left")).toBe("20px");
    expect(css.get("padding-right")).toBe("20px");
    expect(css.get("width")).toBe("538px");
    expect(css.get("background-color")).toBe("#FFFFFF");
    expect(css.get("border-radius")).toBe("12px");
    expect(css.get("opacity")).toBe("0.5");
    expect(css.get("border-top-width")).toBe("1px");
    expect(css.get("border-top-color")).toBe("#000000");
    expect(css.get("font-size")).toBe("17px");
    expect(css.get("line-height")).toBe("22px");
    expect(css.get("font-weight")).toBe("600");
    expect(css.get("font-style")).toBe("italic");
    expect(ignored).toEqual([]);
  });

  it.each([
    [
      "bg-[url(https://example.com/a_b.png)]",
      "background-image",
      "url(https://example.com/a_b.png)",
    ],
    ["bg-[linear-gradient(90deg,red,blue)]", "background-image", "linear-gradient(90deg,red,blue)"],
    ["bg-[#123456]", "background-color", "#123456"],
  ])("reads %s as a %s", (name, property, value) => {
    expect([...readTailwindClasses(name).css]).toEqual([[property, value]]);
  });
});

describe("copied-code samples", () => {
  it("sample 1: 80x120 rectangle with radial gradient", async () => {
    const rect: Layer = {
      ...newLayer(LayerId.make("rect"), "Rectangle", { x: 40, y: 60, width: 80, height: 120 }),
      fill: {
        kind: "radial",
        radius: { x: 75, y: 50 },
        x: 50,
        y: 50,
        mix: "oklab",
        stops: [
          { position: 0, color: "#a4a4a4", opacity: 1 },
          { position: 74.8, color: "#dddddd", opacity: 1 },
        ],
      },
    };

    const scene = sceneOf(rect);
    const tw = formatCopiedCode(scene, rect, "tailwind", { now: fixedDate }).code;
    const react = formatCopiedCode(scene, rect, "inline", { now: fixedDate }).code;

    assertValidTsx(tw);
    assertValidTsx(react);

    expect(tw).toBe(
      [
        "/**",
        " * from Draftroom",
        " * on Dec 27, 2026",
        " */",
        "export default function () {",
        `  return <div className="w-20 h-30" style={{ backgroundImage: 'radial-gradient(ellipse 75% 50% at 50% 50% in oklab, #A4A4A4 0%, #DDDDDD 74.8%)' }} />;`,
        "}",
        "",
      ].join("\n"),
    );

    expect(react).toBe(
      [
        "/**",
        " * from Draftroom",
        " * on Dec 27, 2026",
        " */",
        "export default function () {",
        `  return <div style={{ backgroundImage: 'radial-gradient(ellipse 75% 50% at 50% 50% in oklab, #A4A4A4 0%, #DDDDDD 74.8%)', boxSizing: 'border-box', height: '120px', width: '80px' }} />;`,
        "}",
        "",
      ].join("\n"),
    );

    const css = await compileTailwindFromTsx(tw);
    expect(css).toContain(".w-20");
    expect(css).toContain(".h-30");
  });

  it("sample 2: standalone text (Inter, 17px, 600, auto line height, hugs content)", async () => {
    const label: Layer = {
      ...newLayer(LayerId.make("label"), "Text", { x: 10, y: 20, width: 160, height: 44 }),
      fill: "#000000",
      fontSize: 17,
      typography: inter17Semi,
      widthSizing: { mode: "hug", min: null, max: null },
      heightSizing: { mode: "hug", min: null, max: null },
      text: "Harbor pass\nValid until Sunday",
    };

    const scene = sceneOf(label);
    const tw = formatCopiedCode(scene, label, "tailwind", { now: fixedDate }).code;
    const react = formatCopiedCode(scene, label, "inline", { now: fixedDate }).code;

    assertValidTsx(tw);
    assertValidTsx(react);

    expect(tw).toContain(
      `className="w-max text-black font-['Inter_Variable',system-ui] font-semibold whitespace-pre-wrap text-[17px]/5.5"`,
    );
    expect(tw).toContain("Harbor pass<br />Valid until Sunday");

    expect(react).toContain(
      `style={{ boxSizing: 'border-box', color: '#000000', fontFamily: '"Inter Variable", system-ui', fontSize: '17px', fontWeight: 600, lineHeight: '22px', whiteSpace: 'pre-wrap', width: 'max-content' }}`,
    );
    expect(react).not.toContain("height:");

    const css = await compileTailwindFromTsx(tw);
    expect(css).toContain("width: max-content");
    expect(css).toContain("font-size: 17px");
    expect(css).toContain("line-height: calc(var(--spacing) * 5.5)");
  });

  it("sample 3: row stack with clip, gap/padding 65, centered, outline, top border, shadows, blur, gradient child", async () => {
    const stack: Layer = {
      ...newLayer(LayerId.make("stack"), "Frame", { x: 0, y: 0, width: 210, height: 250 }),
      fill: "#ffffff",
      overflow: "hidden",
      widthSizing: { mode: "hug", min: null, max: null },
      heightSizing: { mode: "hug", min: null, max: null },
      layout: { direction: "row", align: "center", justify: "start", gap: 65, padding: 65 },
      border: {
        width: 1,
        color: "#000000",
        sides: {
          right: { width: 0, color: "#000000" },
          bottom: { width: 0, color: "#000000" },
          left: { width: 0, color: "#000000" },
        },
      },
      outline: { width: 1, color: "#000000", style: "solid", enabled: true },
      shadows: [
        {
          x: 0,
          y: 2,
          blur: 3,
          spread: 0,
          color: "#000000",
          opacity: 0.2,
          inset: true,
          visible: true,
        },
        {
          x: 0,
          y: 2,
          blur: 3,
          spread: 0,
          color: "#000000",
          opacity: 0.2,
          inset: false,
          visible: true,
        },
      ],
      filters: [{ kind: "blur", target: "layer", visible: true, value: 4, unit: "px" }],
    };

    const child: Layer = {
      ...newLayer(
        LayerId.make("child"),
        "Rectangle",
        { x: 0, y: 0, width: 80, height: 120 },
        stack.id,
      ),
      fill: {
        kind: "linear",
        angle: 180,
        mix: "oklab",
        stops: [
          { position: -62.5, color: "#a4a4a4", opacity: 1 },
          { position: 162.5, color: "#dddddd", opacity: 1 },
        ],
      },
    };

    const scene = sceneOf(stack, child);
    const tw = formatCopiedCode(scene, stack, "tailwind", { now: fixedDate }).code;
    const react = formatCopiedCode(scene, stack, "inline", { now: fixedDate }).code;

    assertValidTsx(tw);
    assertValidTsx(react);

    expect(tw).toContain("flex");
    expect(tw).not.toContain("flex-row");
    expect(tw).not.toContain("relative");
    expect(tw).toContain("overflow-clip");
    expect(tw).toContain("items-center");
    expect(tw).toContain("gap-16.25");
    expect(tw).toContain("p-16.25");
    expect(tw).toContain("filter-[blur(4px)]");
    expect(tw).toContain("[box-shadow:#00000033_0px_2px_3px_inset,#00000033_0px_2px_3px]");
    expect(tw).toContain("bg-white");
    expect(tw).toContain("border-t border-t-[#000000]");
    expect(tw).toContain("[outline:1px_solid_#000000]");
    expect(tw).toContain(
      `<div className="shrink-0 w-20 h-30" style={{ backgroundImage: 'linear-gradient(180deg in oklab, #A4A4A4 -62.5%, #DDDDDD 162.5%)' }} />`,
    );

    expect(react).toContain(
      `alignItems: 'center', backgroundColor: '#FFFFFF', borderTopColor: '#000000', borderTopStyle: 'solid', borderTopWidth: '1px', boxShadow: '#00000033 0px 2px 3px inset, #00000033 0px 2px 3px', boxSizing: 'border-box', display: 'flex', filter: 'blur(4px)', gap: 65, outline: '1px solid #000000', overflow: 'clip', padding: '65px'`,
    );
    expect(react).toContain(
      `backgroundImage: 'linear-gradient(180deg in oklab, #A4A4A4 -62.5%, #DDDDDD 162.5%)', boxSizing: 'border-box', flexShrink: 0, height: '120px', width: '80px'`,
    );

    const css = await compileTailwindFromTsx(tw);
    expect(css).toContain("filter: blur(4px)");
    expect(css).toContain("box-shadow: #00000033 0px 2px 3px inset,#00000033 0px 2px 3px");
    expect(css).toContain("outline: 1px solid #000000");
  });

  it("sample 4: free frame with fixed size, positioned rotated/ellipse/nested/text children", async () => {
    const root: Layer = {
      ...newLayer(LayerId.make("root"), "Frame", { x: 0, y: 0, width: 260, height: 180 }),
      fill: "#ffffff",
      overflow: "hidden",
    };

    const turned: Layer = {
      ...newLayer(
        LayerId.make("turned"),
        "Rectangle",
        { x: 20, y: 20, width: 60, height: 60 },
        root.id,
      ),
      fill: "#dddddd",
      radius: 12,
      opacity: 0.5,
      rotation: 15,
      border: {
        width: 1,
        color: "#000000",
        sides: {
          right: { width: 0, color: "#000000" },
          bottom: { width: 0, color: "#000000" },
          left: { width: 0, color: "#000000" },
        },
      },
    };

    const oval: Layer = {
      ...newLayer(
        LayerId.make("oval"),
        "Ellipse",
        { x: 100, y: 20, width: 60, height: 30 },
        root.id,
      ),
      fill: "#dddddd",
      shadows: [
        {
          x: 0,
          y: 2,
          blur: 3,
          spread: 0,
          color: "#000000",
          opacity: 0.2,
          inset: false,
          visible: true,
        },
      ],
    };

    const nested: Layer = {
      ...newLayer(
        LayerId.make("nested"),
        "Frame",
        { x: 20, y: 100, width: 100, height: 40 },
        root.id,
      ),
      fillEnabled: false,
      overflow: "hidden",
    };

    const inner: Layer = {
      ...newLayer(
        LayerId.make("inner"),
        "Rectangle",
        { x: 10, y: 10, width: 30, height: 20 },
        nested.id,
      ),
      fill: "#dddddd",
    };

    const label: Layer = {
      ...newLayer(
        LayerId.make("label"),
        "Text",
        { x: 141, y: 110, width: 90, height: 22 },
        root.id,
      ),
      fill: "#000000",
      fontSize: 17,
      typography: inter17Semi,
      widthSizing: { mode: "hug", min: null, max: null },
      heightSizing: { mode: "hug", min: null, max: null },
      text: "Hello & <b>",
    };

    const scene = sceneOf(root, turned, oval, nested, inner, label);
    const tw = formatCopiedCode(scene, root, "tailwind", { now: fixedDate }).code;
    const react = formatCopiedCode(scene, root, "inline", { now: fixedDate }).code;

    assertValidTsx(tw);
    assertValidTsx(react);

    // Requirement 5: root free frame keeps its fixed size (260x180 -> w-65 h-45)
    expect(tw).toContain("wrap-anywhere antialiased relative w-65 h-45 overflow-clip bg-white");
    // Rotated square uses size-15, rounded-xl, opacity-50, and inline rotate style
    expect(tw).toContain("size-15");
    expect(tw).toContain("rounded-xl");
    expect(tw).toContain("opacity-50");
    expect(tw).toContain("style={{ rotate: '15deg' }}");
    // Ellipse
    expect(tw).toContain("rounded-[50%]");
    expect(tw).toContain("left-25 top-5 w-15 h-7.5");
    // Nested frame (absolute, so no relative!)
    expect(tw).toContain('<div className="absolute left-5 top-25 w-25 h-10 overflow-clip">');
    expect(tw).toContain('<div className="absolute left-2.5 top-2.5 w-7.5 h-5 bg-[#DDDDDD]" />');
    // Text without line breaks omits whitespace-pre-wrap and escapes entities
    expect(tw).toContain("left-35.25 top-27.5 w-max");
    expect(tw).toContain("Hello &amp; &lt;b&gt;");
    expect(tw).not.toContain("whitespace-pre-wrap");

    // React root has text-rendering hints sorted case-insensitively
    expect(react).toContain(
      "height: '180px', MozOsxFontSmoothing: 'grayscale', overflow: 'clip', overflowWrap: 'anywhere', position: 'relative', WebkitFontSmoothing: 'antialiased', width: '260px'",
    );

    const css = await compileTailwindFromTsx(tw);
    expect(css).toContain("border-radius: 50%");
    expect(css).toContain("overflow-wrap: anywhere");
  });

  it("sample 5: path and underlined centered italic text", async () => {
    const root: Layer = {
      ...newLayer(LayerId.make("root"), "Frame", { x: 0, y: 0, width: 420, height: 260 }),
      fill: "#ffffff",
    };

    const vector: Layer = {
      ...newLayer(
        LayerId.make("tri"),
        "Path",
        { x: 135, y: -43, width: 256, height: 256 },
        root.id,
      ),
      fillEnabled: false,
      border: { width: 1, color: "#000000" },
      path: {
        width: 256,
        height: 256,
        closed: false,
        fillRule: "evenodd",
        lineCap: "butt",
        lineJoin: "miter",
        nodes: [
          { x: 94, y: 113 },
          { x: 125, y: 63 },
          { x: 64, y: 64 },
        ],
      },
    };

    const label: Layer = {
      ...newLayer(LayerId.make("copy"), "Text", { x: 20, y: 149, width: 140, height: 22 }, root.id),
      fill: "#000000",
      fontSize: 17,
      typography: {
        ...inter17Semi,
        align: "center",
        italic: true,
        letterSpacing: "1%",
        decoration: "underline",
      },
      widthSizing: { mode: "hug", min: null, max: null },
      heightSizing: { mode: "hug", min: null, max: null },
      text: "Italic link",
    };

    const scene = sceneOf(root, vector, label);
    const tw = formatCopiedCode(scene, root, "tailwind", { now: fixedDate }).code;
    const react = formatCopiedCode(scene, root, "inline", { now: fixedDate }).code;

    assertValidTsx(tw);
    assertValidTsx(react);

    expect(tw).toContain('<svg viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg"');
    expect(tw).toContain(
      '<path fillRule="evenodd" d="M 94 113 L 125 63 L 64 64" fill="none" stroke="#000000" />',
    );
    expect(tw).not.toContain("strokeWidth");
    expect(tw).not.toContain("strokeLinecap");
    expect(tw).not.toContain("strokeLinejoin");
    expect(tw).toContain("left-5 top-37.25 w-max");
    expect(tw).toContain("italic");
    expect(tw).toContain("text-center");
    expect(tw).toContain("tracking-[0.01em]");
    expect(tw).toContain("underline");

    expect(react).toContain("left: 135");
    expect(react).toContain("top: -43");
    expect(react).toContain("letterSpacing: '0.01em'");
    expect(react).toContain("textAlign: 'center'");
    expect(react).toContain("textDecoration: 'underline'");
  });

  it("sample 6: row stack, fixed width 538, fitted height, padding 0 20, fill/fixed/hidden children", async () => {
    const root: Layer = {
      ...newLayer(LayerId.make("row"), "Frame", { x: 0, y: 0, width: 538, height: 40 }),
      fill: "#ffffff",
      overflow: "hidden",
      widthSizing: { mode: "fixed", min: null, max: null },
      heightSizing: { mode: "hug", min: null, max: null },
      layout: {
        direction: "row",
        align: "center",
        justify: "start",
        gap: 0,
        padding: 0,
        paddingSides: { right: 20, bottom: 0, left: 20 },
      },
    };

    const filler: Layer = {
      ...newLayer(
        LayerId.make("fill"),
        "Rectangle",
        { x: 0, y: 0, width: 100, height: 40 },
        root.id,
      ),
      fill: "#dddddd",
      widthSizing: { mode: "fill", min: null, max: null },
      heightSizing: { mode: "fill", min: null, max: null },
    };

    const fixed: Layer = {
      ...newLayer(
        LayerId.make("fixed"),
        "Rectangle",
        { x: 0, y: 0, width: 60, height: 40 },
        root.id,
      ),
      fill: "#dddddd",
    };

    const hidden: Layer = {
      ...newLayer(
        LayerId.make("hidden"),
        "Rectangle",
        { x: 0, y: 0, width: 40, height: 40 },
        root.id,
      ),
      fill: "#ff0000",
      hidden: true,
    };

    const scene = sceneOf(root, filler, fixed, hidden);
    const tw = formatCopiedCode(scene, root, "tailwind", { now: fixedDate }).code;
    const react = formatCopiedCode(scene, root, "inline", { now: fixedDate }).code;

    assertValidTsx(tw);
    assertValidTsx(react);

    expect(tw).toContain("w-134.5 flex overflow-clip items-center px-5 bg-white");
    expect(tw).toContain('<div className="flex-1 self-stretch bg-[#DDDDDD]" />');
    expect(tw).toContain('<div className="shrink-0 w-15 h-10 bg-[#DDDDDD]" />');
    expect(tw).not.toContain("#FF0000");

    expect(react).toContain("paddingInline: '20px'");
    expect(react).toContain("width: '538px'");
    expect(react).not.toContain("height: '40px', overflow");
    expect(react).toContain(
      "alignSelf: 'stretch', backgroundColor: '#DDDDDD', boxSizing: 'border-box', flex: 1",
    );
    expect(react).not.toContain("#FF0000");
  });
});

describe("text escaping, tokens, linked components, and component props", () => {
  it("escapes JSX entities, preserves leading/trailing/repeated spaces and trailing blank lines", () => {
    expect(formatJsxText('Ferry {"A"} <br> & co')).toBe(
      'Ferry &#123;"A"&#125; &lt;br&gt; &amp; co',
    );
    expect(formatJsxText("  lead   mid  ")).toBe("{'  '}lead   mid{'  '}");
    expect(formatJsxText("Line 1\n")).toBe("Line 1<br />&#8203;");
    expect(formatJsxText("Line 1\n\n")).toBe("Line 1<br /><br />&#8203;");
    expect(formatJsxText("")).toBe("&#8203;");
    expect(formatJsxText("   ")).toBe("{'   '}");
  });

  it("keeps color token CSS variable references in both React CSS and Tailwind v4", async () => {
    const token = ColorTokenId.make("brand-teal");

    const box: Layer = {
      ...newLayer(LayerId.make("box"), "Rectangle", { x: 0, y: 0, width: 100, height: 60 }),
      fill: "#22646f",
      fillToken: token,
      fillOpacity: 0.4,
    };

    const scene = sceneOf(box);
    const react = formatCopiedCode(scene, box, "inline", { now: fixedDate }).code;
    const tw = formatCopiedCode(scene, box, "tailwind", { now: fixedDate }).code;

    expect(react).toContain(
      "color-mix(in srgb, var(--color-brand-teal, #22646F) 40%, transparent)",
    );
    expect(tw).toContain("bg-[color-mix(in_srgb,var(--color-brand-teal,#22646F)_40%,transparent)]");

    const css = await compileTailwindFromTsx(tw);
    expect(css).toContain("var(--color-brand-teal,#22646F)");
  });

  it("disambiguates colliding linked component imports and compiles component props cleanly", async () => {
    const compA = ComponentId.make("comp-a");
    const compB = ComponentId.make("comp-b");
    const propTitle = ComponentPropId.make("p-title");
    const propShow = ComponentPropId.make("p-show");

    const mainA: Layer = {
      ...newLayer(LayerId.make("main-a"), "Frame", { x: 0, y: 0, width: 100, height: 32 }),
      name: "Badge",
      componentId: compA,
      componentLink: { importPath: "./ui/badge", exportName: "Badge" },
    };

    const mainB: Layer = {
      ...newLayer(LayerId.make("main-b"), "Frame", { x: 0, y: 0, width: 100, height: 32 }),
      name: "BadgeAlt",
      componentId: compB,
      componentLink: { importPath: "./alt/badge", exportName: "Badge" },
    };

    const root: Layer = {
      ...newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 200, height: 80 }),
      name: "Status Card",
      componentId: ComponentId.make("card-comp"),
      componentProps: [
        { id: propTitle, kind: "text", name: "Title", slot: LayerId.make("title") },
        { id: propShow, kind: "boolean", name: "Show icon", slot: LayerId.make("dot") },
      ],
      layout: { direction: "row", align: "center", justify: "start", gap: 8, padding: 12 },
    };

    const dot: Layer = {
      ...newLayer(LayerId.make("dot"), "Ellipse", { x: 0, y: 0, width: 10, height: 10 }, root.id),
      fill: "#22c55e",
    };

    const title: Layer = {
      ...newLayer(LayerId.make("title"), "Text", { x: 0, y: 0, width: 80, height: 20 }, root.id),
      text: "Ready",
      fill: "#000000",
    };

    const instA: Layer = {
      ...newLayer(LayerId.make("inst-a"), "Frame", { x: 0, y: 0, width: 60, height: 24 }, root.id),
      instanceOf: compA,
    };

    const instB: Layer = {
      ...newLayer(LayerId.make("inst-b"), "Frame", { x: 0, y: 0, width: 60, height: 24 }, root.id),
      instanceOf: compB,
    };

    const linked = new Map([
      [compA, { main: mainA, link: { importPath: "./ui/badge", exportName: "Badge" } }],
      [compB, { main: mainB, link: { importPath: "./alt/badge", exportName: "Badge" } }],
    ]);

    const scene = sceneOf(root, dot, title, instA, instB);

    const exported = await Effect.runPromise(
      exportIdiomaticComponent(scene, root, "tailwind", {
        now: fixedDate,
        named: true,
        linkedComponents: linked,
      }),
    );

    assertValidTsx(exported.code, "StatusCard.tsx");
    expect(exported.componentName).toBe("StatusCard");
    expect(exported.code).toContain('import { Badge } from "./ui/badge";');
    expect(exported.code).toContain('import { Badge as Badge2 } from "./alt/badge";');
    expect(exported.code).toContain("<Badge />");
    expect(exported.code).toContain("<Badge2 />");
    expect(exported.code).toContain("export type StatusCardProps = {");
    expect(exported.code).toContain('props["Title"] ?? "Ready"');
    expect(exported.code).toContain('props["Show icon"] ?? true');
  });

  it("names the linked components that lose their own size", () => {
    const component = ComponentId.make("card");
    const size = { x: 0, y: 0, width: 100, height: 40 };
    const root = newLayer(LayerId.make("page"), "Frame", { ...size, width: 400 });

    const main: Layer = {
      ...newLayer(LayerId.make("card"), "Frame", size),
      componentId: component,
    };

    const instance = (name: string, more: Partial<Layer>): Layer => ({
      ...newLayer(LayerId.make(name), "Frame", size, root.id),
      name,
      instanceOf: component,
      ...more,
    });

    const scene = sceneOf(
      root,
      instance("Plain", {}),
      instance("Painted", { overrides: { [main.id]: { opacity: 0.5 } } }),
      instance("Wide", { width: 180, overrides: { [main.id]: { width: 180 } } }),
      instance("Tall", { height: 90, overrides: { [main.id]: { height: 90 } } }),
    );

    const linked = new Map([
      [component, { main, link: { importPath: "./card", exportName: "Card" } }],
    ]);

    expect(linkedSizeWarnings(scene, root, linked)).toEqual([
      "The code does not have the own size of Wide, Tall, because a linked component takes its size from your project. Set it there.",
    ]);
    expect(linkedSizeWarnings(scene, root, new Map())).toEqual([]);
  });
});

const slotPart = (id: string, parent: Layer, extra: Partial<Layer> = {}): Layer => ({
  ...newLayer(LayerId.make(id), "Frame", { x: 0, y: 0, width: 200, height: 60 }, parent.id),
  name: id,
  ...extra,
});

const words = (text: string, parent: Layer, extra: Partial<Layer> = {}): Layer => ({
  ...newLayer(LayerId.make(text), "Text", { x: 0, y: 0, width: 80, height: 20 }, parent.id),
  text,
  ...extra,
});

describe("content slots in copied code", () => {
  const card = ComponentId.make("card");

  const main: Layer = {
    ...newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 200, height: 160 }),
    name: "Card",
    componentId: card,
  };

  const copy = (
    scene: ReturnType<typeof sceneOf>,
    root: Layer,
    styles: "inline" | "tailwind",
    named = true,
  ) =>
    Effect.runPromise(
      exportIdiomaticComponent(scene, root, styles, {
        now: fixedDate,
        named,
        linkedComponents: new Map([
          [card, { main, link: { importPath: "./card", exportName: "Card" } }],
        ]),
      }),
    ).then(({ code }) => code);

  it.each(["inline", "tailwind"] as const)(
    "shows the default of a slot only when nobody passed the prop, with %s styles",
    async (styles) => {
      const body = slotPart("body", main, { contentSlot: "children" });
      const footer = slotPart("footer", main, { contentSlot: "Page footer" });

      const scene = sceneOf(
        main,
        body,
        words("Default text", body),
        footer,
        words("Default end", footer),
      );

      const code = await copy(scene, main, styles);

      assertValidTsx(code);
      expect(code).toContain("{props.children === undefined ? (");
      expect(code).toContain('{props["Page footer"] === undefined ? (');
      expect(code).not.toContain("??");

      const html = Effect.runSync(
        staticJsx(code, { allowComponents: true, allowComponentSlots: true }),
      );

      expect(html).toContain('data-content-slot="children"');
      expect(html).toContain('data-content-slot="Page footer"');
      expect(html).toContain("Default text");

      // A paste reads only code without a name, because a name belongs to somebody's project.
      const unnamed = await copy(scene, main, styles, false);
      expect(jsxToHtml(unnamed)).toContain("Default text");
    },
  );

  it("passes null for a slot that is empty or shows nothing", async () => {
    const page = slotPart("page", main, { parent: null });
    const instance = slotPart("instance", page, { instanceOf: card });

    const slot = (name: string, contentSlot: string, cleared: boolean) =>
      slotPart(name, instance, {
        contentSlot,
        sourceNodeId: LayerId.make(name.replace("instance/", "")),
        ...(cleared && { contentSlotCleared: true as const }),
      });

    const emptied = slot("instance/body", "children", true);
    const footer = slot("instance/footer", "footer", false);

    const code = await copy(
      sceneOf(page, instance, emptied, footer, words("Hidden", footer, { hidden: true })),
      page,
      "tailwind",
    );

    expect(code).toContain("<Card footer={null}>{null}</Card>");
  });
});

type Box = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

const box = (width: number, height: number, x = 0, y = 0): Box => ({ x, y, width, height });

const frame = (id: string, size: Box, parent: Layer | undefined, extra: Partial<Layer>): Layer => ({
  ...newLayer(LayerId.make(id), "Frame", size, parent?.id ?? null),
  fill: "#ffffff",
  ...extra,
});

const rect = (id: string, size: Box, parent: Layer, extra: Partial<Layer> = {}): Layer => ({
  ...newLayer(LayerId.make(id), "Rectangle", size, parent.id),
  fill: "#3366cc",
  ...extra,
});

const label = (id: string, size: Box, parent: Layer, extra: Partial<Layer>): Layer => ({
  ...newLayer(LayerId.make(id), "Text", size, parent.id),
  fill: "#112233",
  fontSize: 16,
  typography: inter17Semi,
  ...extra,
});

const packing = { align: "start", justify: "start", gap: 0, padding: 0 } as const;

const row = { direction: "row", ...packing } as const;

const sizing = (mode: "fixed" | "hug" | "fill", min: number | null = null) =>
  ({ mode, min, max: null }) as const;

const part = (percent: number) => ({ mode: "relative", percent, min: null, max: null }) as const;

const both = (root: Layer, ...rest: readonly Layer[]) => {
  const scene = sceneOf(root, ...rest);

  return {
    react: formatCopiedCode(scene, root, "inline", { now: fixedDate }).code,
    tw: formatCopiedCode(scene, root, "tailwind", { now: fixedDate }).code,
  };
};

describe("copied code matches the canvas", () => {
  it("lets a filling child shrink only when its content is wider than its place", () => {
    const root = frame("root", box(300, 80), undefined, { layout: row });

    const fill = frame("fill", box(200, 80), root, {
      widthSizing: sizing("fill"),
      layout: row,
    });

    const wide = rect("wide", box(260, 40), fill);
    const narrow = rect("narrow", box(100, 40), fill);
    const side = rect("side", box(100, 40), root);

    expect(both(root, fill, wide, side).tw).toContain("flex-1 h-20 min-w-0 flex");
    expect(both(root, fill, wide, side).react).toContain("minWidth: 0,");
    expect(both(root, fill, narrow, side).tw).not.toContain("min-w-");
  });

  it("writes Relative sizes and Stretch pins as percentages, except on the copied layer", () => {
    const root = frame("root", box(300, 80), undefined, { layout: row, widthSizing: part(75) });

    const shares = {
      horizontal: { start: -5, end: 57.5 },
      vertical: { start: 0, end: 25 },
    };

    const pins = { horizontal: "scale", vertical: "scale", shares } as const;
    const half = rect("half", box(150, 40), root, { widthSizing: part(50) });

    const whole = rect("whole", box(100, 80), root, {
      widthSizing: part(33.33),
      heightSizing: part(100),
    });

    const { tw, react } = both(root, half, whole, rect("span", box(97, 64), root, { pins }));
    expect(tw).toContain("w-75 h-20");
    expect(tw).toContain("shrink-0 w-1/2 h-10");
    expect(tw).toContain("shrink-0 w-[33.33%] h-full");
    expect(tw).toContain("absolute left-[-5%] right-[57.5%] top-[0%] bottom-1/4 z-1 bg-");
    expect(react).toContain("width: '50%'");
    expect(react).toContain("right: '57.5%'");

    const { css, ignored } = readTailwindClasses("w-1/2 -left-1/4 top-full bottom-[-5%] p-1/2");
    expect(Object.fromEntries(css)).toEqual({
      width: "50%",
      left: "-25%",
      top: "100%",
      bottom: "-5%",
    });
    expect(ignored).toEqual(["p-1/2"]);
  });

  it("keeps a later sibling above an earlier one with a stacking context", () => {
    const root = frame("root", box(300, 100), undefined, { layout: row });
    const plain = rect("plain", box(80, 80), root);
    const faded = rect("faded", box(80, 80), root, { opacity: 0.9 });

    const spread = { x: 0, y: 0, blur: 0, spread: 16, color: "#cc0000", opacity: 1 };

    const shadow = { ...faded, shadows: [{ ...spread, inset: false, visible: true }] };

    expect(both(root, shadow, plain).tw).toContain('className="relative shrink-0 size-20 bg-');
    expect(both(root, shadow, plain).react).toContain("position: 'relative'");
    // Nothing reaches the sibling here, so the order cannot show.
    expect(both(root, faded, plain).tw).not.toContain("relative");
    expect(both(root, plain, shadow).tw).not.toContain("relative");
  });

  it("states the width of a fitted frame only where CSS would change it", () => {
    const hug = { widthSizing: sizing("hug"), heightSizing: sizing("hug") };

    const grid = frame("grid", box(300, 200), undefined, {
      layout: {
        ...row,
        direction: "grid",
        grid: { columns: "repeat(2, 1fr)", rows: "auto", rowGap: 0, autoFlow: "row" },
      },
    });

    const cell = frame("cell", box(60, 40), grid, { ...hug, layout: row });
    expect(both(grid, cell, rect("a", box(60, 40), cell)).tw).toContain('className="w-max flex');

    const free = frame("free", box(300, 200), undefined, {});
    const wrap = { layout: { ...row, wrap: { enabled: true, gap: 4, align: "start" } } } as const;
    const tags = frame("tags", box(360, 40, 10, 10), free, { ...hug, ...wrap });
    const items = ["a", "b", "c"].map((id) => rect(id, box(120, 40), tags));
    expect(both(free, tags, ...items).tw).toContain("w-max flex");

    const short = { ...tags, width: 120 };
    expect(both(free, short, rect("a", box(120, 40), short)).tw).not.toContain("w-max");
  });

  it("hides clamped lines in a taller box and keeps a border around cut text", () => {
    const root = frame("root", box(300, 200), undefined, {});
    const clamp = { ...inter17Semi, overflow: "clamp", lines: 2 } as const;

    const tall = label("tall", box(120, 120), root, {
      text: "One two three four",
      typography: clamp,
    });

    const short = { ...tall, text: "One\ntwo" };

    const fitted = { ...tall, heightSizing: sizing("hug") };

    expect(both(root, tall).tw).toContain(
      '<span className="line-clamp-2">One two three four</span>',
    );
    // Two short lines cannot pass the limit, so one element is enough.
    expect(both(root, short).tw).not.toContain("<span");
    expect(both(root, fitted).tw).not.toContain("<span");
    expect(both(root, fitted).tw).toContain("line-clamp-2");

    const clipped = label("clip", box(120, 40), root, {
      text: "One two three four",
      typography: { ...inter17Semi, overflow: "clip" },
      border: { width: 6, color: "#aa0000", placement: "outside" },
    });

    expect(both(root, clipped).tw).toContain(
      '<span className="block max-h-full overflow-hidden">One two three four</span>',
    );
  });

  it("writes the blend modes of fills and only the sides of a border that show", () => {
    const root = frame("root", box(300, 200), undefined, {});
    const below = [{ fill: "#ff0000", fillEnabled: true, fillOpacity: 1 }];

    const blended = both(
      root,
      rect("a", box(50, 50), root, { fillBlendMode: "multiply", fillStack: { above: [], below } }),
    );

    expect(blended.tw).toContain("[background-blend-mode:multiply,normal]");
    expect(blended.react).toContain("backgroundBlendMode: 'multiply, normal'");

    // CSS has this mode only for whole layers, so the canvas shows it as normal too.
    const lighter = both(
      root,
      rect("a", box(50, 50), root, {
        fillBlendMode: "plus-lighter",
        fillStack: { above: [], below },
      }),
    );

    expect(lighter.tw).not.toContain("blend");
    const edge = { width: 4, color: "#aa0000" };

    const open = both(
      root,
      rect("a", box(50, 50), root, {
        border: {
          ...edge,
          sides: { right: edge, bottom: { ...edge, visible: false }, left: edge },
        },
      }),
    );

    expect(open.tw).toContain("border-t-4");
    expect(open.tw).not.toMatch(/border-b\b|border-4/);
    expect(open.react).not.toContain("borderBottom");
  });

  it("writes text that every compiler and Chrome read back unchanged", () => {
    const root = frame("root", box(300, 200), undefined, {});
    const text = (extra: Partial<Layer>) => both(root, label("t", box(100, 40), root, extra)).tw;
    const ellipsis = { ...inter17Semi, overflow: "ellipsis" } as const;

    expect(text({ text: "one\ntwo", typography: ellipsis })).toContain("one{'\\n'}two");
    expect(text({ text: "\u00a0a\tb\u00a0" })).toContain("&nbsp;a{'\\t'}b&nbsp;");
    expect(text({ text: "a\tb" })).toContain("[tab-size:8]");
    expect(text({ text: "a\tb", otherStyles: { "tab-size": "2" } })).not.toContain("tab-size:8");
    expect(text({ text: "a b" })).not.toContain("tab-size");
    expect(text({ text: "long", keepWords: true })).toContain("break-keep wrap-normal");

    // Chrome would continue the word of the label before this one.
    expect(
      text({ text: "late", typography: { ...inter17Semi, transform: "capitalize" } }),
    ).toContain('<span className="block">late</span>');
  });

  it("escapes an entity in a link once and keeps underscores in Tailwind values", () => {
    const root = frame("root", box(300, 200), undefined, {});
    const href = Schema.decodeSync(SafeUrl)("https://example.com/?a&amp;b=1&c=2");

    const linked = label("t", box(100, 40), root, {
      text: "Docs",
      runs: [{ start: 0, end: 4, href }],
    });

    expect(both(root, linked).tw).toContain('href="https://example.com/?a&amp;amp;b=1&c=2"');

    const local = label("t", box(100, 40), root, {
      text: "Docs",
      typography: { ...inter17Semi, family: LocalFamily.make("local:My_Font v1.0") },
      otherStyles: { cursor: "url(https://example.com/a_b.png), pointer" },
    });

    expect(both(root, local).tw).toContain("My\\_Font_v1.0");
    expect(both(root, local).tw).toContain("[cursor:url(https://example.com/a_b.png),pointer]");
  });

  it("writes order, limits, wrap gaps, start alignment, flips and other styles", () => {
    const root = frame("root", box(300, 200), undefined, {
      layout: { ...row, gap: 12, wrap: { enabled: true, gap: 4, align: "start" } },
    });

    const pinned = rect("pin", box(20, 20, 5, 6), root, {
      pins: { horizontal: "start", vertical: "start" },
    });

    const limited = rect("lim", box(80, 40), root, {
      widthSizing: { mode: "fixed", min: 40, max: 120 },
      heightSizing: { mode: "fixed", min: 20, max: 60 },
      flipX: true,
      rotation: 15,
      otherStyles: { cursor: "pointer", "text-wrap": "nowrap" },
    });

    const fitted = frame("fit", box(20, 20), root, {
      heightSizing: sizing("hug"),
      layout: row,
    });

    const { tw, react } = both(root, pinned, limited, fitted, rect("in", box(20, 20), fitted));
    expect(tw).toContain("absolute left-1.25 top-1.5 z-1");
    expect(react).toContain("zIndex: 1");
    expect(tw).toContain("min-w-10 max-w-30 min-h-5 max-h-15");
    expect(react).toContain(
      "maxHeight: '60px', maxWidth: '120px', minHeight: '20px', minWidth: '40px'",
    );
    expect(tw).toContain("gap-y-1 gap-x-3");
    expect(react).toContain("columnGap: 12");
    expect(react).toContain("rowGap: 4");
    expect(tw).toContain("items-start");
    expect(react).toContain("alignItems: 'start'");
    expect(react).toContain("transform: 'rotate(15deg) scale(-1, 1)'");
    expect(tw).toContain("[cursor:pointer]");
    expect(tw).not.toContain("nowrap");
  });

  it("writes image origin, gradient hints, underline details and visible path tips", () => {
    const root = frame("root", box(300, 200), undefined, {});
    const src = "data:image/png;base64,iVBORw0KGgo=";
    const image = { kind: "image", src, width: 2, height: 2, fit: "cover" } as const;

    const photo = rect("photo", box(80, 60), root, {
      fill: image,
      border: { width: 6, color: "#000000" },
    });

    const blend = rect("blend", box(80, 60), root, {
      fill: {
        kind: "linear",
        angle: 90,
        stops: [
          { position: 0, color: "#ff0000", opacity: 1, hint: 25 },
          { position: 100, color: "#0000ff", opacity: 1 },
        ],
      },
    });

    const line = label("line", box(100, 40), root, {
      text: "Docs",
      typography: {
        ...inter17Semi,
        decoration: "underline",
        underline: { color: "#dc2626", thickness: 2, offset: 3, style: "wavy" },
      },
    });

    const path = (lineJoin: "miter" | "round"): Layer => ({
      ...newLayer(LayerId.make("tip"), "Path", box(100, 60), root.id),
      border: { width: 10, color: "#0f172a" },
      path: {
        width: 100,
        height: 60,
        closed: true,
        lineJoin,
        nodes: [
          { x: 50, y: 11 },
          { x: 61, y: 40 },
          { x: 39, y: 40 },
        ],
      },
    });

    const { tw, react } = both(root, photo, blend, line, path("miter"));
    expect(tw).toContain("bg-origin-border");
    expect(react).toContain("backgroundOrigin: 'border-box'");
    expect(react).toContain("#FF0000 0%, 25%, #0000FF 100%");
    expect(tw).toContain(
      "underline decoration-[#DC2626] decoration-2 underline-offset-3 decoration-wavy",
    );
    expect(react).toContain("textUnderlineOffset: '3px'");
    expect(tw).toContain('overflow="visible"');
    expect(both(root, path("round")).tw).not.toContain('overflow="visible"');
  });

  it("writes masks, stroke order and underline settings, and leaves out what is switched off", async () => {
    const root = frame("root", box(300, 200), undefined, {});
    const src = "data:image/png;base64,iVBORw0KGgo=";

    const masked = rect("masked", box(80, 60), root, {
      otherStyles: {
        "mask-image": 'url("' + src + '"), linear-gradient(black, transparent)',
        "mask-composite": "intersect",
        "mask-size": "cover",
        "clip-path": 'path("M 0 0 L 80 10 L 40 50 Z")',
      },
      otherStylesDisabled: ["mask-size"],
    });

    const line = (id: string, paint: Partial<Layer>, underline = {}) =>
      label(id, box(100, 40), root, {
        text: "Docs",
        typography: { ...inter17Semi, decoration: "underline", underline },
        ...paint,
      });

    const above = line(
      "above",
      { textStroke: { width: 2, color: "#aa0000", order: "above" } },
      { color: "#dc2626", opacity: 0.4 },
    );

    const { tw, react } = both(root, masked, above);
    expect(tw).toContain("maskImage: 'url(\"" + src + "\"), linear-gradient(black, transparent)'");
    expect(tw).toContain("[mask-composite:intersect]");
    expect(react).toContain("maskComposite: 'intersect'");

    for (const code of [tw, react]) {
      expect(code).not.toMatch(/mask-?size/i);
      expect(code).not.toMatch(/paint-?order/i);
      expect(code).toContain("#DC262666");
    }

    expect(await compileTailwindFromTsx(tw)).toContain(
      "clip-path: path('M 0 0 L 80 10 L 40 50 Z')",
    );
    const written = /\[clip-path:[^\]]+\]/.exec(tw)?.[0] ?? "";
    expect(readTailwindClasses(written).css.get("clip-path")).toBe(
      "path('M 0 0 L 80 10 L 40 50 Z')",
    );

    const below = both(root, line("below", { textStroke: { width: 2, color: "#aa0000" } }));
    expect(below.tw).toContain("[paint-order:stroke]");
    expect(below.react).toContain("paintOrder: 'stroke'");

    const plain = both(root, line("plain", {}, { color: "#dc2626", colorEnabled: false }));
    expect(plain.react).toContain("textDecoration: 'underline'");
    expect(plain.react).not.toContain("DC2626");

    const faded = both(
      root,
      line("faded", { runs: [{ start: 0, end: 4, color: "#dc2626", colorOpacity: 0.4 }] }),
    );

    expect(faded.react).toContain("#DC262666");
    expect(faded.tw).toContain("#DC262666");

    const off = both(root, line("off", {}, { color: "#dc2626", enabled: false }));
    expect(off.react).not.toContain("textDecoration");
    expect(off.tw).not.toMatch(/underline|decoration/);
  });

  it("emits color token CSS variables for every linked color in React CSS, Tailwind v4, and SVG paths", async () => {
    const ink = ColorTokenId.make("ink");
    const accent = ColorTokenId.make("accent");
    const paper = ColorTokenId.make("paper");

    const card: Layer = {
      ...newLayer(LayerId.make("card"), "Frame", { x: 0, y: 0, width: 200, height: 120 }),
      fill: "#112233",
      fillToken: ink,
      fillStack: {
        above: [
          { fill: "#cc4422", fillToken: accent, fillEnabled: true, fillOpacity: 0.5 },
          {
            fill: {
              kind: "linear",
              angle: 90,
              stops: [
                { color: "#112233", colorToken: ink, opacity: 1, position: 0 },
                { color: "#cc4422", colorToken: accent, opacity: 0.5, position: 100 },
              ],
            },
            fillEnabled: true,
            fillOpacity: 1,
          },
        ],
        below: [],
      },
      border: {
        width: 2,
        color: "#112233",
        colorToken: ink,
        sides: {
          right: { width: 3, color: "#cc4422", colorToken: accent, opacity: 0.5 },
          bottom: { width: 1, color: "#f5f5f7", colorToken: paper },
          left: { width: 0, color: "#112233" },
        },
      },
      outline: { width: 2, style: "dashed", color: "#cc4422", colorToken: accent, offset: 4 },
      shadows: [
        {
          x: 0,
          y: 4,
          blur: 8,
          spread: 0,
          inset: false,
          visible: true,
          color: "#112233",
          colorToken: ink,
          opacity: 0.5,
        },
      ],
    };

    const title: Layer = {
      ...newLayer(LayerId.make("title"), "Text", { x: 0, y: 0, width: 160, height: 40 }, card.id),
      text: "Hello world",
      fill: "#112233",
      fillToken: ink,
      textStroke: { width: 1, color: "#cc4422", colorToken: accent, opacity: 1, enabled: true },
      typography: {
        ...typographyOf(
          newLayer(LayerId.make("t0"), "Text", { x: 0, y: 0, width: 10, height: 10 }),
        ),
        decoration: "underline",
        underline: { color: "#cc4422", colorToken: accent, opacity: 0.5 },
      },
      runs: [{ start: 0, end: 5, color: "#cc4422", colorToken: accent }],
    };

    const scene = sceneOf(card, title);
    const react = formatCopiedCode(scene, card, "inline", { now: fixedDate }).code;
    const tw = formatCopiedCode(scene, card, "tailwind", { now: fixedDate }).code;

    for (const output of [react, tw]) {
      expect(output).toContain("var(--color-ink");
      expect(output).toContain("var(--color-accent");
      expect(output).toContain("var(--color-paper");
    }

    expect(react).toContain("borderTopColor: 'var(--color-ink, #112233)'");
    expect(react).toContain(
      "borderRightColor: 'color-mix(in srgb, var(--color-accent, #CC4422) 50%, transparent)'",
    );
    expect(react).toContain("outline: '2px dashed var(--color-accent, #CC4422)'");
    expect(react).toContain(
      "boxShadow: 'color-mix(in srgb, var(--color-ink, #112233) 50%, transparent) 0px 4px 8px'",
    );
    expect(react).toContain("WebkitTextStrokeColor: 'var(--color-accent, #CC4422)'");
    expect(react).toContain(
      "textDecorationColor: 'color-mix(in srgb, var(--color-accent, #CC4422) 50%, transparent)'",
    );

    const compiled = await compileTailwindFromTsx(tw);
    expect(compiled).toContain("var(--color-ink,#112233)");
    expect(compiled).toContain("var(--color-accent,#CC4422)");
    expect(compiled).toContain("var(--color-paper,#F5F5F7)");
  });

  it("keeps only what opens the layer in the header link", () => {
    const link =
      "https://ana:pass@example.com/app?invite=s1#4f0c&room=r1&token=s2&page=p1&node=n1" +
      "&server=" +
      encodeURIComponent("wss://bo:s3@example.test/sync?token=s4#s5");

    const header = formatHeaderComment(link, fixedDate);
    expect(header).toContain(
      " * https://example.com/app#room=r1&page=p1&node=n1&server=wss%3A%2F%2Fexample.test%2Fsync\n",
    );
  });
});
