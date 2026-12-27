import { Scanner } from "@tailwindcss/oxide";
import { Effect } from "effect";
import { parseSync } from "oxc-parser";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import {
  ColorTokenId,
  ComponentId,
  ComponentPropId,
  LayerId,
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
import { tailwindClassesToCss, twPadding, twRadius, twSize, twSpacing } from "./code-tailwind.ts";
import { indexScene } from "./geometry.ts";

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
    const css = tailwindClassesToCss(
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
});
