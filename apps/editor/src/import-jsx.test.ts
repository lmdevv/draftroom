import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { LayerId, newLayer, typographyOf, type Layer } from "@draftroom/core";
import { formatCopiedCode } from "./code-export.ts";
import { indexScene } from "./geometry.ts";
import { isJsxComponentSource, jsxToHtml } from "./import-jsx.ts";
import { staticJsx } from "../server/static-jsx.ts";

const fixedDate = new Date(2026, 11, 27);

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
});
