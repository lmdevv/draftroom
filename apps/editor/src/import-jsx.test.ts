import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { LayerId, newLayer, typographyOf, type Layer } from "@draftroom/core";
import { formatCopiedCode } from "./code-export.ts";
import { indexScene } from "./geometry.ts";
import { isJsxComponentSource, jsxToHtml } from "./import-jsx.ts";
import { staticJsx } from "../server/static-jsx.ts";

const fixedDate = new Date(2026, 11, 27);

const nested = (depth: number) => '<div className="w-20">'.repeat(depth) + "</div>".repeat(depth);

describe("import-jsx round-trip parsing", () => {
  it("recognizes copied components and bare JSX while leaving raw HTML untouched", () => {
    expect(isJsxComponentSource('<div style="width:80px">Hi</div>')).toBe(false);
    expect(isJsxComponentSource("<!doctype html><html><body></body></html>")).toBe(false);
    expect(
      isJsxComponentSource(
        "/**\n * from Draftroom\n */\nexport default function () {\n  return <div />;\n}",
      ),
    ).toBe(true);
    expect(isJsxComponentSource('<div className="w-20 h-30 bg-white" />')).toBe(true);
    expect(isJsxComponentSource("<div style={{ width: '80px' }} />")).toBe(true);
  });

  it("converts copied React CSS and Tailwind components into clean HTML preserving styles and text", () => {
    const stack: Layer = {
      ...newLayer(LayerId.make("stack"), "Frame", { x: 0, y: 0, width: 538, height: 60 }),
      fill: "#ffffff",
      overflow: "hidden",
      widthSizing: { mode: "fixed", min: null, max: null },
      heightSizing: { mode: "hug", min: null, max: null },
      layout: {
        direction: "row",
        align: "center",
        justify: "start",
        gap: 16,
        padding: 0,
        paddingSides: { right: 20, bottom: 0, left: 20 },
      },
    };

    const label: Layer = {
      ...newLayer(LayerId.make("label"), "Text", { x: 0, y: 0, width: 120, height: 22 }, stack.id),
      fill: "#000000",
      fontSize: 17,
      typography: {
        ...typographyOf({ bold: false }),
        family: "Inter Variable",
        weight: 600,
        lineHeight: "auto",
        letterSpacing: "0px",
      },
      widthSizing: { mode: "hug", min: null, max: null },
      heightSizing: { mode: "hug", min: null, max: null },
      text: "  Hello & <b>\nLine 2\n",
    };

    const scene = indexScene({ version: 1, name: "Roundtrip", layers: [stack, label] });
    const reactCode = formatCopiedCode(scene, stack, "inline", { now: fixedDate }).code;
    const twCode = formatCopiedCode(scene, stack, "tailwind", { now: fixedDate }).code;

    const reactHtml = jsxToHtml(reactCode);
    expect(reactHtml).toBeDefined();
    expect(reactHtml).toContain("display:flex");
    expect(reactHtml).toContain("padding-inline:20px");
    expect(reactHtml).toContain("width:538px");
    expect(reactHtml).toContain("  Hello &amp; &lt;b&gt;<br>Line 2<br>&#8203;");

    const twHtml = jsxToHtml(twCode);
    expect(twHtml).toBeDefined();
    expect(twHtml).toContain("display:flex");
    expect(twHtml).toContain("padding-left:20px");
    expect(twHtml).toContain("padding-right:20px");
    expect(twHtml).toContain("width:538px");
    expect(twHtml).toContain("font-size:17px");
    expect(twHtml).toContain("line-height:22px");
    expect(twHtml).toContain("  Hello &amp; &lt;b&gt;<br>Line 2<br>&#8203;");

    // Server staticJsx (used by MCP write_jsx / write_html(format: "jsx")) also accepts both!
    const serverReact = Effect.runSync(staticJsx(reactCode));
    expect(serverReact).toContain("display:flex");
    expect(serverReact).toContain("width:538px");

    const serverTw = Effect.runSync(staticJsx(twCode));
    expect(serverTw).toContain("display:flex");
    expect(serverTw).toContain("width:538px");
    expect(serverTw).toContain("font-size:17px");
  });

  it.each([
    ["block comments", "/**/".repeat(5000) + "x"],
    ["comment lines before CSS", "/* step */\n".repeat(5000) + ".card { color: red }"],
    ["unfinished comments", "/*".repeat(5000)],
    ["unfinished braces", "<div style={{" + "{".repeat(5000)],
  ])("rejects a long run of %s", (_name, source) => {
    // The time once doubled with each comment, so this would never end.
    expect(jsxToHtml(source)).toBeUndefined();
  });

  it.each([
    ["prose", "import taxes are rising this year"],
    ["prose with a tag", "export default function keys return <enter> twice"],
    ["Python", "import os\nimport sys\n\nprint(os.name)"],
    ["CSS", "/* card */\n.card { color: red }"],
    ["plain JavaScript", 'import { a } from "./a";\nexport default function () {\n  a();\n}'],
    [
      "a React module",
      'import { useState } from "react";\n\nexport default function Counter() {\n  const [n, setN] = useState(0);\n\n  return <button className="p-4" onClick={() => setN(n + 1)}>{n}</button>;\n}',
    ],
    [
      "a named component without state",
      'export default function Card() {\n  return <div className="p-4">Hi</div>;\n}',
    ],
  ])("leaves %s to the other paste formats", (_name, source) => {
    expect(isJsxComponentSource(source)).toBe(false);
  });

  it("reads a downloaded component with props, variants and imports", () => {
    const html = jsxToHtml(
      [
        "/**",
        " * from Draftroom",
        " * on Dec 27, 2026",
        " */",
        'import { Dot as Dot2 } from "./ui/dot";',
        "export type BadgeProps = {",
        '  "Label"?: string;',
        '  "Tone"?: "calm" | "loud";',
        "};",
        "",
        "export default function Badge(props: BadgeProps = {}) {",
        '  if ((props["Tone"] ?? "calm") === "loud") return <div style={{ color: "red" }} />;',
        "  return (",
        "    <div style={{ display: 'flex' }}>",
        '      {(props["Dot"] ?? false) && (',
        "        <Dot2 size={4} />",
        "      )}",
        "      <div style={{ width: '40px' }}>",
        '        {props["Label"] ?? "Fish & {chips}"}',
        "      </div>",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );

    expect(html).toBe(
      '<!--copied-code--><div style="display:flex">' +
        '<x-draftroom-instance hidden="" component-name="Dot" data-props="{&quot;size&quot;:4}"></x-draftroom-instance>' +
        '<div style="width:40px">Fish &amp; {chips}</div></div>',
    );
  });

  it("reads attributes and text as a JSX compiler does", () => {
    expect(jsxToHtml('<a style={{}} href="https://example.com/?a&amp;amp;b\\c">x</a>')).toContain(
      'href="https://example.com/?a&amp;amp;b\\c"',
    );
    expect(jsxToHtml("<p className=\"p-4\">a{'\\t'}b&nbsp;\n  c</p>")).toContain(
      ">a\tb\u00a0 c</p>",
    );
  });

  it("names the classes and attributes that no layer can hold", () => {
    expect(jsxToHtml('<div className="animate-pulse w-20 hover:bg-red-500" />')).toBe(
      '<!--copied-code--><div style="width:80px" data-draftroom-ignored="animate-pulse hover:bg-red-500"></div>',
    );
    expect(jsxToHtml('<div className="w-20">{items.map((item) => item.name)}</div>')).toContain(
      "<x-draftroom-omitted>",
    );
  });

  it("reads 128 nested elements and refuses more", () => {
    expect(jsxToHtml(nested(128))).toBeDefined();
    expect(jsxToHtml(nested(129))).toBeUndefined();
    expect(jsxToHtml(nested(100_000))).toBeUndefined();
  });
});
