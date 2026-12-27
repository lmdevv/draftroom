import { Effect } from "effect";
import { expect, it } from "vitest";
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
  "<Badge>child</Badge>",
  "<Badge onClick='nope' />",
  "<Badge {...spread} />",
  "<Badge label={expr()} />",
  "<Badge label='a' label='b' />",
  "<Icons.Badge />",
])("rejects unsupported component instance syntax: %s", (source) => {
  expect(Effect.runSync(Effect.isFailure(staticJsx(source, { allowComponents: true })))).toBe(true);
});
