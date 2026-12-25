import { Effect } from "effect";
import { expect, it } from "vitest";
import { staticJsx } from "./static-jsx.ts";

it("handles numeric units, negative offsets, literal templates and vendor-prefixed styles", () => {
  const html = Effect.runSync(
    staticJsx(
      '<div style={{width:1e2, left:(-10), opacity:0.75, gap:`12px`, "font-weight":600, WebkitLineClamp:2}} />',
    ),
  );

  expect(html).toBe(
    '<div style="width:100px;left:-10px;opacity:0.75;gap:12px;font-weight:600;-webkit-line-clamp:2"></div>',
  );
});

it("retains a bitmap MIME parameter in a CSS URL without accepting extra declarations", () => {
  const html = Effect.runSync(
    staticJsx("<div style={{backgroundImage:'url(\"data:image/png;base64,AAAA\")'}} />"),
  );

  expect(html).toBe(
    '<div style="background-image:url(&quot;data:image/png;base64,AAAA&quot;)"></div>',
  );
});

it.each([
  "width: value",
  "width: 10 + 2",
  "width: `${value}px`",
  "width: 1e500",
  "width: -1e500",
  "width: true",
  "width: null",
  "width: +10",
  "width: 1n",
  "width: calc()",
  "width: obj.width",
  "width: [12]",
  "width: /red/",
  "width: () => 1",
  "width: {}",
  "width: -'12'",
  "width: NaN",
  "width: Infinity",
  "...other",
  "width",
  "width() { return 10 }",
  "get width() { return 10 }",
  "set width(x) {}",
  '["width"]: 1',
  "[width]: 1",
  '0: "red"',
  '"__proto__": "x"',
  'constructor: "x"',
  'prototype: "x"',
  'toString: "x"',
  '"color; background": "red"',
  '"background_color":"red"',
  '"background--color":"red"',
  '"--accent":"red"',
  'BackgroundColor:"red"',
  'color:"blue"',
  'WebkitLineClamp: 2, "-webkit-line-clamp": 3',
  'backgroundImage: "url(data:image/png;base64,AAAA);display:none"',
])("rejects the complete style for %s", (property) => {
  const source = '<p style={{color:"red",' + property + "}}>Hi</p>";
  expect(Effect.runSync(Effect.isFailure(staticJsx(source)))).toBe(true);
});
