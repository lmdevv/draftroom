import { LayerId } from "@draftroom/core";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { prepareMcpCall } from "./mcp.ts";
import { staticJsx } from "./static-jsx.ts";

it("keeps literal content separate from JSX entities and escapes markup once", () => {
  const source = `(<>
    <p layer-name="Tea &amp; cake">
      Tea &amp; cake
      at {4}{" <five> &amp; "}
    </p>
    {/* no output */}
    <x-paper-clone node-id={'a"b'} />
    <x-draftroom-clone node-id="hero" data-draftroom-locked />
  </>)`;

  expect(Effect.runSync(staticJsx(source))).toBe(
    '<p layer-name="Tea &amp; cake">Tea &amp; cake at 4 &lt;five> &amp;amp; </p>' +
      '<x-paper-clone node-id="a&quot;b"></x-paper-clone>' +
      '<x-draftroom-clone node-id="hero" data-draftroom-locked=""></x-draftroom-clone>',
  );
});

it("serializes inline styles in declaration order with React units", () => {
  const source = `<div style={{ display: "flex", gap: 9, flex: 1, opacity: 0.7 }}>
    <p style={{fontSize: 20, fontWeight: 650, lineHeight: 1.4, letterSpacing: -1}}>Go<br/>now</p>
  </div>`;

  expect(Effect.runSync(staticJsx(source))).toBe(
    '<div style="display:flex;gap:9px;flex:1;opacity:0.7"><p style="font-size:20px;font-weight:650;line-height:1.4;letter-spacing:-1px">Go<br>now</p></div>',
  );
});

it.each([
  "<Button />",
  "<Icons.Flag />",
  "<script>text</script>",
  "<div></article>",
  "<p />; <span />",
  "const msg = 1; <p>{msg}</p>",
  "<div>{...values}</div>",
  "<p>{String(5)}</p>",
  "<><p>OK</p><p>{value}</p></>",
  "<div {...props} />",
  "<div id='a' id='b' />",
  "<div style={{paddingTop:5,'padding-top':7}}/>",
  "<br>oops</br>",
  "<div onClick='action' />",
  "<div dangerouslySetInnerHTML={{__html:'<p>ok</p>'}} />",
  "<div style={{color:'red;display:none'}}/>",
  "<div style={theme}/>",
  "<input value={state.name} />",
  "<></>",
])("rejects unsupported input atomically: %s", (source) => {
  expect(Effect.runSync(Effect.isFailure(staticJsx(source)))).toBe(true);
});

it("compiles PascalCase component instances with static literal props when allowComponents is enabled", () => {
  const source = `<div style={{ display: "flex", gap: 8 }}>
    <Badge layer-name="Primary badge" variant="Solid" label="Live" showDot={true} count={3} />
    <Chip component-id="chip-1" active />
  </div>`;

  expect(Effect.runSync(staticJsx(source, { allowComponents: true }))).toBe(
    '<div style="display:flex;gap:8px">' +
      '<x-draftroom-instance component-name="Badge" layer-name="Primary badge" data-props="{&quot;variant&quot;:&quot;Solid&quot;,&quot;label&quot;:&quot;Live&quot;,&quot;showDot&quot;:true,&quot;count&quot;:3}"></x-draftroom-instance>' +
      '<x-draftroom-instance component-name="Chip" component-id="chip-1" data-props="{&quot;active&quot;:true}"></x-draftroom-instance>' +
      "</div>",
  );
});

it.each([
  "<Badge onClick='nope' />",
  "<Badge {...spread} />",
  "<Badge label={expr()} />",
  "<Badge label='a' label='b' />",
  "<Badge header={<div>a</div>} header={<div>b</div>} />",
  "<Badge children={<div>a</div>}><div>b</div></Badge>",
  "<Icons.Badge />",
])("rejects unsupported component instance syntax: %s", (source) => {
  expect(Effect.runSync(Effect.isFailure(staticJsx(source, { allowComponents: true })))).toBe(true);
});

it("compiles component instance children, named JSX slot props, and explicit null clears", () => {
  const source = `<Card header={<p>Top</p>} footer={null}><div style={{ width: 40, height: 20 }}>Body</div></Card>`;

  expect(Effect.runSync(staticJsx(source, { allowComponents: true }))).toBe(
    '<x-draftroom-instance component-name="Card">' +
      '<x-draftroom-slot name="header"><p>Top</p></x-draftroom-slot>' +
      '<x-draftroom-slot name="footer" cleared="true"></x-draftroom-slot>' +
      '<x-draftroom-slot name="children"><div style="width:40px;height:20px">Body</div></x-draftroom-slot>' +
      "</x-draftroom-instance>",
  );
});

it("compiles component TSX modules with ReactNode slots and default fallbacks for round-tripping", () => {
  const source = `import type { ReactNode } from "react";

export type CardProps = {
  children?: ReactNode;
  header?: ReactNode;
};

export default function Card(props: CardProps = {}) {
  return (
    <>
      <style>{styles}</style>
      <div layer-name="Card" style={{ width: 240, height: 160 }}>
        <div layer-name="Header" style={{ width: 240, height: 40 }}>
          {props.header ?? (
            <>
              <p style={{ fontSize: 16 }}>Default Header</p>
            </>
          )}
        </div>
        <div layer-name="Body" style={{ width: 240, height: 120 }}>{props.children}</div>
      </div>
    </>
  );
}

const styles = "";`;

  const html = Effect.runSync(
    staticJsx(source, { allowComponents: true, allowComponentSlots: true }),
  );

  expect(html).toContain('data-content-slot="header"');
  expect(html).toContain("Default Header");
  expect(html).toContain('data-content-slot="children"');
});

const slotOptions = { allowComponents: true, allowComponentSlots: true } as const;

it.each([
  ["===", "{props.header === undefined ? (<p>Default</p>) : props.header}"],
  ["=== with parentheses", "{props.header === undefined ? (<><p>Default</p></>) : (props.header)}"],
  ["??", "{props.header ?? (<p>Default</p>)}"],
])("reads the default content of a slot written with %s", (_name, slot) => {
  const source = `export default function Card(props) {
    return <div><div layer-name="Header">${slot}</div></div>;
  }`;

  expect(Effect.runSync(staticJsx(source, slotOptions))).toContain(
    '<div layer-name="Header" data-content-slot="header"><p>Default</p></div>',
  );
});

const slotReasonOf = (markup: string) =>
  Effect.runSync(
    staticJsx(`export default function Card(props) { return ${markup}; }`, slotOptions).pipe(
      Effect.match({ onFailure: ({ reason }) => reason, onSuccess: () => undefined }),
    ),
  );

it("says how to write a slot that has other content beside it", () => {
  const reason =
    "Give the slot {props.children} an element of its own, such as <div>{props.children}</div>";

  expect(slotReasonOf("<div><p>Title</p>{props.children}</div>")).toBe(reason);
  expect(slotReasonOf("<><p>Title</p>{props.children}</>")).toBe(reason);
});

it("refuses a condition that shows another prop than it checks", () => {
  expect(
    slotReasonOf("<div><div>{props.a === undefined ? (<p>x</p>) : props.b}</div></div>"),
  ).toBeTypeOf("string");
});

it("refuses deep conditions in a component before the native parser runs", () => {
  const deep = "a === undefined ? b : ".repeat(20_000);

  expect(slotReasonOf("<div><div>{" + deep + "1}</div></div>")).toBeTypeOf("string");
});

const reasonOf = (source: string) =>
  Effect.runSync(
    staticJsx(source, { allowComponents: true }).pipe(
      Effect.match({ onFailure: ({ reason }) => reason, onSuccess: () => undefined }),
    ),
  );

const nest = (before: string, inner: string, after: string, levels = 20_000) =>
  before.repeat(levels) + inner + after.repeat(levels);

// Each of these ended the process in the native parser, so only the scan before it can answer.
it.each([
  ["elements", nest("<div>", "x", "</div>")],
  ["slot prop elements", nest("<Card header={", "<p>x</p>", "} />")],
  ["unclosed elements", nest("<div>", "", "")],
  ["elements in attributes", nest("<p id=", "<i/>", "/>")],
  ["parentheses", nest("(", "<p>x</p>", ")")],
  ["parentheses in a value", "<p>{" + nest("(", "1", ")") + "}</p>"],
  ["objects", "<p style={" + nest("{a:", "1", "}") + "}/>"],
  ["arrays", "<p>{" + nest("[", "", "]") + "}</p>"],
  ["arrow functions", "<p>{" + nest("a=>", "1", "") + "}</p>"],
  ["conditions", "<p>{" + nest("a?b:", "1", "") + "}</p>"],
  ["template substitutions", "<p>{" + nest("`${", "1", "}`") + "}</p>"],
  ["statements", nest("{", "", "}")],
  ["signs behind commas", "<Tag {...{a:" + nest("-(1,", "1", ")") + "}}/>"],
  ["words split by odd spaces", "<p>{" + nest("typeof\u00a0", "a", "") + "}</p>"],
  [
    "elements after a commented closing tag",
    '<p><i></i /*>{"*/>' + nest("<b>", "", "</b>") + '"}</p>',
  ],
])("refuses deep %s before the native parser runs", (_name, source) => {
  expect(reasonOf(source)).toBeTypeOf("string");
});

it("gives every JSX tool the typed error for JSX that is too deep", () => {
  const jsx = nest("<div>", "x", "</div>");
  const target = { targetNodeId: LayerId.make("board"), mode: "insert-children" } as const;

  const codes = [
    prepareMcpCall({ name: "write_jsx", arguments: { ...target, jsx } }),
    prepareMcpCall({ name: "write_html", arguments: { ...target, html: jsx, format: "jsx" } }),
    prepareMcpCall({ name: "write_jsx_component", arguments: { name: "Deep", jsx } }),
  ].map((prepared) => Effect.runSync(Effect.flip(prepared)));

  expect(codes).toEqual([
    expect.objectContaining({ _tag: "InvalidJSX", reason: "JSX exceeds the import nesting limit" }),
    expect.objectContaining({ _tag: "InvalidJSX", reason: "JSX exceeds the import nesting limit" }),
    expect.objectContaining({ _tag: "InvalidJSX", reason: "JSX exceeds the import nesting limit" }),
  ]);
});

it("accepts 128 levels and any number of siblings", () => {
  expect(reasonOf(nest("<div>", "x", "</div>", 128))).toBeUndefined();
  expect(reasonOf(nest("<div>", "x", "</div>", 129))).toBe("JSX exceeds the import nesting limit");
  expect(reasonOf("<div>" + "<p id='a'>{-1}</p>".repeat(20_000) + "</div>")).toBeUndefined();
  expect(
    reasonOf(
      "<Tag {...{" +
        Array.from({ length: 500 }, (_, i) => '"p ' + String(i) + '": -1').join() +
        "}}/>",
    ),
  ).toBeUndefined();
});

it("leaves brackets and tags alone inside strings, comments and text", () => {
  const open = "<div>({[".repeat(300);

  const source = [
    "// " + open,
    "/* " + open + " */ (",
    "  <p // " + open,
    '    id="' + open + "\" aria-label='its' /* " + open + " */",
    String.raw`    layer-name={"\"` + open + '"}',
    '    style={{ color: "red", /* ' + open + " */ width: 1e+2 }}",
    "  >",
    `    call(fn[0]) it's 5 "quoted {/* ` + open + " */}",
    "    {`" + open + String.raw`\` $ {` + "`}",
    `    {"Map<string, Array<T>>"}{((-0.5))}`,
    "  </ p /* > */>",
    ") /* " + open + " */ ;",
  ].join("\n");

  const text = open.replaceAll("<", "&lt;");

  expect(Effect.runSync(staticJsx(source))).toBe(
    `<p id="${text}" aria-label="its" layer-name="&quot;${text}" style="color:red;width:100px">` +
      `call(fn[0]) it's 5 &quot;quoted ${text}` +
      "` $ {Map&lt;string, Array&lt;T>>-0.5</p>",
  );
});

it("decodes entities in text, attributes and component props like a JSX compiler", () => {
  const encoded =
    "&copy; caf&eacute; &#169;&#xE9; &hearts;&Alpha;&nbsp;&amp;lt; &copy &nope; &toString;";

  const decoded = "© café ©é ♥Α\u00a0&lt; &copy &nope; &toString;";
  const html = decoded.replaceAll("&", "&amp;");

  expect(
    Effect.runSync(
      staticJsx(`<p layer-name="${encoded}">${encoded}<Tag label="${encoded}" /></p>`, {
        allowComponents: true,
      }),
    ),
  ).toBe(
    `<p layer-name="${html}">${html}<x-draftroom-instance component-name="Tag" data-props="{&quot;label&quot;:&quot;${html}&quot;}"></x-draftroom-instance></p>`,
  );
});

it("reads literal spread props, the form exported code uses for names with spaces", () => {
  const source = `<Tag tone={"Dark"} {...{"Show dot": false, 'aria-label': "Mine", count: -2}} />`;

  expect(Effect.runSync(staticJsx(source, { allowComponents: true }))).toBe(
    '<x-draftroom-instance component-name="Tag" data-props="{&quot;tone&quot;:&quot;Dark&quot;,&quot;Show dot&quot;:false,&quot;aria-label&quot;:&quot;Mine&quot;,&quot;count&quot;:-2}"></x-draftroom-instance>',
  );
});

it.each([
  "<Tag {...props} />",
  "<Tag {...{ ...props }} />",
  "<Tag {...{ [name]: 1 }} />",
  "<Tag {...{ label }} />",
  "<Tag {...{ label: value() }} />",
  "<Tag label='a' {...{ label: 'b' }} />",
  "<Tag {...{ label: 'b' }} label='a' />",
])("rejects a spread it cannot read whole: %s", (source) => {
  expect(reasonOf(source)).toBeTypeOf("string");
});

it("accepts the paths, links and borders of copied code", () => {
  const source = `/**
 * from Draftroom
 */
import { Badge as Badge2 } from "./ui/badge";
export default function () {
  return (
    <div style={{ width: '200px' }}>
      <svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg" overflow="visible" style={{ width: '10px' }}>
        <foreignObject width={10} height={10}>
          <div style={{ width: '100%' }} />
        </foreignObject>
        <path fillRule="evenodd" d="M0 0L10 10" fill="none" stroke="#FF0000" strokeWidth={2} strokeLinecap="round" />
      </svg>
      <div><a href="https://example.com/?a=1&amp;amp;b" rel="noopener noreferrer">Docs</a></div>
      <span aria-hidden="true" style={{ position: 'absolute' }} />
      <Badge2 />
    </div>
  );
}`;

  expect(Effect.runSync(staticJsx(source, { allowComponents: true }))).toBe(
    '<!--copied-code--><div style="width:200px">' +
      '<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg" overflow="visible" style="width:10px">' +
      '<foreignObject width="10" height="10"><div style="width:100%"></div></foreignObject>' +
      '<path fill-rule="evenodd" d="M0 0L10 10" fill="none" stroke="#FF0000" stroke-width="2" stroke-linecap="round"></path></svg>' +
      '<div><a href="https://example.com/?a=1&amp;amp;b" rel="noopener noreferrer">Docs</a></div>' +
      '<span aria-hidden="true" style="position:absolute"></span>' +
      '<x-draftroom-instance component-name="Badge"></x-draftroom-instance></div>',
  );
});

it.each([
  '<a href="javascript:alert(1)">x</a>',
  '<a href="&#106;avascript:alert(1)">x</a>',
  '<a href=" https://example.com">x</a>',
  '<a href="data:text/html,x">x</a>',
  "<a href={url}>x</a>",
  '<a href="https://example.com" target="_blank">x</a>',
  '<div href="https://example.com" />',
  '<svg href="https://example.com" />',
  '<svg onLoad="alert(1)" />',
  "<svg><script>alert(1)</script></svg>",
  '<svg><use href="#a" /></svg>',
  '<svg><image href="https://example.com/a.png" /></svg>',
  '<svg><animate attributeName="d" /></svg>',
  '<path fill="url(https://example.com/a.svg#b)" />',
  '<path stroke="URL (#b)" />',
  '<path filter="blur(2px)" />',
  '<iframe src="https://example.com" />',
  '<img src="https://example.com/a.png" onError="alert(1)" />',
])("still refuses what a drawing or link could run or load: %s", (source) => {
  expect(Effect.runSync(Effect.isFailure(staticJsx(source, { allowComponents: true })))).toBe(true);
});

it("passes on the names of classes it cannot use", () => {
  expect(Effect.runSync(staticJsx('<div className="w-20 animate-pulse" />'))).toBe(
    '<div data-draftroom-ignored="animate-pulse" style="width:80px"></div>',
  );
});
