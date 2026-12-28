import { expect, test, type Page } from "@playwright/test";
import { decodeWebSnapshot, type WebSnapshotNode } from "@draftroom/core";
import { Effect } from "effect";
import {
  copySnapshot,
  launchSnapshotBrowser,
  snapshotToast,
  startSnapshot,
  type SnapshotBrowser,
} from "./snapshot-browser.ts";
import { startSnapshotFixtureServer } from "./snapshot-extension-fixture.ts";

test.describe.configure({ mode: "parallel" });

let site: { readonly baseUrl: string; readonly close: () => Promise<void> };

let browser: SnapshotBrowser;

let page: Page;

test.beforeAll(async () => {
  site = await startSnapshotFixtureServer();
  browser = await launchSnapshotBrowser();
});

test.beforeEach(async () => {
  page = await browser.context.newPage();
});

test.afterEach(() => page.close());

test.afterAll(async () => {
  await browser.close();
  await site.close();
});

const secret = "quimby larkspur";

const leaked = /quimby|larkspur/i;

const pixel =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOwqj7yHwAE5QJ5Vx2pCwAAAABJRU5ErkJggg==";

type Case = {
  readonly html: string;
  /** Script of the page. `secret` holds the words that must stay on the page. */
  readonly script?: string;
  /** What must not be in the copy, when it is not the secret itself. */
  readonly leak?: RegExp;
  /** What the copy still has to hold. */
  readonly keeps?: RegExp;
};

/** Pages by what stands on them. */
const cases = (pages: Readonly<Record<string, Case>>) => Object.entries(pages);

async function open({ html, script = "" }: Case): Promise<void> {
  await page.route("**/case", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><meta charset="utf-8"><title>Case</title><body style="background:#fff">${html}<p>Words that stay</p><script>{const secret=${JSON.stringify(secret)};${script}}</script>`,
    }),
  );
  await page.goto(site.baseUrl + "/case", { waitUntil: "domcontentloaded" });
}

/** Copy what is under a point of the page, also inside a frame. */
async function pickAt(x: number, y: number): Promise<{ readonly text: string; note: string }> {
  await startSnapshot(browser, page);
  await page.mouse.move(x - 4, y);
  await page.mouse.move(x, y);
  await page.mouse.click(x, y);
  let note = "";
  await expect.poll(async () => (note = await snapshotToast(page))).toContain("Copied");

  return { text: await page.evaluate(() => navigator.clipboard.readText()), note };
}

const fieldNote =
  "Text in fields was not copied, but the copy can show how long it is. If the page shows your " +
  "text anywhere else, it may be copied. Check a copy of a private page before you share it.";

const editor = (inner: string) => `<div contenteditable style="width:400px">${inner}</div>`;

const typedPlaces = cases({
  "an element that can be edited": { html: editor(`a <b>${secret}</b>`) },
  "plain text only": { html: `<div contenteditable="plaintext-only">${secret}</div>` },
  "-webkit-user-modify": { html: `<div style="-webkit-user-modify:read-write">${secret}</div>` },
  "a frame in design mode": {
    html: `<iframe id="f" width="300" height="60"></iframe>`,
    script: `f.contentDocument.body.innerHTML='<p>'+secret+'</p>';f.contentDocument.designMode='on'`,
  },
  "a link in an editor": {
    html: editor(`see <a href="https://private.test/quimby/larkspur?x=quimby">here</a>`),
  },
  "an email address in an editor": {
    html: editor(`see <a href="mailto:quimby@private.test">here</a>`),
  },
  "a chip with a label": {
    html: editor(`hi <span contenteditable="false" aria-label="${secret}">chip</span>`),
    leak: /quimby|larkspur|chip/,
  },
  "names, titles and data of parts": {
    html: editor(
      `<p id="quimby" class="larkspur" title="${secret}" data-x="${secret}">Dear doctor</p>`,
    ),
    leak: /quimby|larkspur|doctor/,
  },
  "a pasted picture": {
    html: editor(`see <img src="${pixel}" width="40" height="40">`),
    leak: /iVBORw0KGgo|data:image/,
  },
  "a pasted picture that did not load": {
    html: editor(`see <img alt="${secret}" src="https://x.invalid/quimby.png" width=40 height=40>`),
  },
  "a drawing in an editor": {
    html: editor(`<svg width="200" height="40"><text y="20">${secret}</text></svg>`),
  },
  "a background in an editor": {
    html: editor(`<p style="background:url('${pixel}');height:30px">x</p>`),
    leak: /iVBORw0KGgo/,
  },
  "a font name in an editor": {
    html: editor(`<p style="font-family:'${secret}'">x</p>`),
  },
  "generated content": {
    html: `<style>.m::after{content:attr(data-v)} li{list-style-type:"larkspur"}</style>${editor(`<span class="m" data-v="${secret}">x</span><ul><li>x</li></ul>`)}`,
  },
  "a large first letter": {
    html: `<style>p.l::first-letter{font-size:40px}</style>${editor(`<p class="l">${secret}</p>`)}`,
  },
  "a shadow tree in an editor": {
    html: editor(`<x-a id="x"></x-a>`),
    script: `x.attachShadow({mode:'open'}).innerHTML='<p>'+secret+'</p>'`,
  },
  "CodeMirror 5": {
    html: `<div class="CodeMirror" style="position:relative;height:60px"><textarea style="position:absolute;opacity:0;width:1px;height:1px"></textarea><div class="CodeMirror-lines"><pre class="CodeMirror-line">${secret}</pre></div></div>`,
  },
  "CodeMirror 6": {
    html: `<div class="cm-editor"><div class="cm-content"><div class="cm-line">${secret}</div></div></div>`,
  },
  Monaco: {
    html: `<div class="monaco-editor"><div class="view-lines"><div class="view-line">${secret}</div></div></div>`,
  },
  Ace: {
    html: `<div class="ace_editor"><div class="ace_content"><div class="ace_line">${secret}</div></div></div>`,
  },
  ProseMirror: { html: `<div class="ProseMirror"><p>${secret}</p></div>` },
  Quill: { html: `<div class="ql-editor"><p>${secret}</p></div>` },
  "boxes of a one-time code": {
    html: `<div data-input-otp-container style="position:relative;display:flex">${["7", "3", "9", "1"].map((digit) => `<div style="width:20px">${digit}</div>`).join("")}<input id="i" autocomplete="one-time-code" data-input-otp maxlength="4" style="position:absolute;inset:0;opacity:0"></div>`,
    script: `i.value='7391'`,
    leak: /"text":"[7391]"/,
  },
  "a see-through field over its own drawing": {
    html: `<div style="position:relative"><span>7</span><span>3</span><input id="i" style="position:absolute;inset:0;color:transparent;background:none;border:0"></div>`,
    script: `i.value='73'`,
    leak: /"text":"[73]"/,
  },
  "role textbox": { html: `<div role="textbox">${secret}</div>` },
  "role searchbox": { html: `<div role="searchbox">${secret}</div>` },
  "role combobox": { html: `<div role="combobox" tabindex="0">${secret}</div>` },
  "a button with the role combobox": {
    html: `<button role="combobox" aria-label="Fruit, ${secret}">${secret}</button>`,
  },
  "role spinbutton": { html: `<div role="spinbutton">${secret}</div>` },
});

for (const [name, item] of typedPlaces)
  test(`typed content stays on the page: ${name}`, async () => {
    await open(item);
    const { text, note } = await copySnapshot(browser, page, "Full page");
    expect(text).toContain("Words that stay");
    expect(text).not.toMatch(item.leak ?? leaked);
    expect(note).toContain(fieldNote);
  });

const picked = cases({
  "a frame in design mode": {
    html: `<iframe id="f" width="300" height="100" style="position:fixed;left:0;top:0;border:0"></iframe>`,
    script: `f.contentDocument.body.innerHTML='<p style="margin:0;height:60px">'+secret+'</p>';f.contentDocument.designMode='on'`,
  },
  "a frame with an editable body": {
    html: `<iframe id="f" width="300" height="100" style="position:fixed;left:0;top:0;border:0"></iframe>`,
    script: `f.contentDocument.body.innerHTML='<p style="margin:0;height:60px">'+secret+'</p>';f.contentDocument.body.contentEditable='true'`,
  },
  "a shadow tree in an editor": {
    html: `<div contenteditable style="position:fixed;left:0;top:0;width:300px"><x-a id="x" style="display:block"></x-a></div>`,
    script: `x.attachShadow({mode:'open'}).innerHTML='<p style="margin:0;height:60px">'+secret+'</p>'`,
  },
  "a line of a code editor": {
    html: `<div class="CodeMirror" style="position:fixed;left:0;top:0;width:300px"><pre style="margin:0;height:60px">${secret}</pre></div>`,
  },
});

for (const [name, item] of picked)
  test(`typed content stays on the page when a part is picked: ${name}`, async () => {
    await open(item);
    const { text, note } = await pickAt(30, 30);
    expect(text).not.toMatch(leaked);
    expect(note).toContain(fieldNote);
  });

/** The text with every readable `%20` written out, so that an encoded text is found too. */
const plain = (text: string) =>
  text.replaceAll(/(?:%[0-7][0-9a-f])+/gi, (letters) => decodeURIComponent(letters));

function nodesIn(node: WebSnapshotNode): readonly WebSnapshotNode[] {
  return [node, ...(node.kind === "element" ? node.children.flatMap(nodesIn) : [])];
}

test("only known properties of a place for typing leave the page", async () => {
  await open({
    html: `<div id="root" role="textbox" class="a" aria-label="a" style="width:300px;filter:blur(1px);mask-image:linear-gradient(red,blue);clip-path:circle(90%)"><table><tr><td rowspan="2"><a href="https://a.test/">x</a></td></tr></table><input type="checkbox" checked><progress value="0.5"></progress><img src="${pixel}" width="9" height="9"><svg width="9" height="9"><rect width="9" height="9"/></svg><ul><li>x</ul><ol><li>x</ol></div>`,
  });
  const { text } = await copySnapshot(browser, page, "#root");
  const { body } = await Effect.runPromise(decodeWebSnapshot(text));
  const nodes = nodesIn(body);
  expect(nodes.length).toBeGreaterThan(8);

  expect(
    Array.from(new Set(nodes.flatMap((node) => Object.keys(node))))
      .filter(
        (key) => !["kind", "rect", "style", "children", "tagName", "text", "lines"].includes(key),
      )
      .toSorted(),
  ).toEqual(["name"]);

  const names = nodes.flatMap((node) => ("name" in node ? [node.name] : []));
  expect(Array.from(new Set(names)).toSorted()).toEqual(["Bullet", "Typed text"]);

  for (const { style } of nodes)
    expect([style.filter, style.maskImage, style.clipPath, style.backgroundImage]).toEqual([
      "none",
      undefined,
      undefined,
      "none",
    ]);
});

const repeated = cases({
  "a heading": {
    html: `<input id="i" type="search"><h1 id="h"></h1>`,
    script: `i.value=secret;h.textContent='Results for '+secret.toUpperCase()`,
    keeps: /Results for/,
  },
  "an output element": {
    html: `<input id="i"><output id="o"></output>`,
    script: `i.value=secret;o.value=secret`,
  },
  "a placeholder": {
    html: `<input id="i" placeholder="${secret}">`,
    script: `i.value=secret`,
  },
  "a link and its label": {
    html: `<input id="i" name="q"><a href="/list?query=quimby+larkspur&page=2" aria-label="Next for ${secret}">Next</a><a href="/tags/quimby%20larkspur">Tag</a>`,
    script: `i.value=secret`,
    keeps: /page=2/,
  },
  "generated content": {
    html: `<style>.m::after{content:attr(data-v)}</style><label class="m" data-v="${secret}"><input id="i"></label>`,
    script: `i.value=secret`,
  },
  "a drawing": {
    html: `<input id="i"><svg width="200" height="40"><text y="20">Hello ${secret}</text></svg>`,
    script: `i.value=secret`,
    keeps: /Hello/,
  },
  "a preview of several lines": {
    html: `<textarea id="i"></textarea><p>${secret}</p><p>larkspur again</p>`,
    script: `i.value='first\\n'+secret+'\\nlarkspur'`,
    keeps: /again/,
  },
  "the title of the page": {
    html: `<input id="i">`,
    script: `i.value=secret;document.title='Search: '+secret`,
  },
  "a preview outside of an editor": {
    html: `${editor(secret)}<p>You wrote ${secret}</p>`,
    keeps: /You wrote/,
  },
  "a preview of a frame in design mode": {
    html: `<iframe id="f" width="300" height="60"></iframe><p>${secret}</p>`,
    script: `f.contentDocument.body.innerHTML='<p>'+secret+'</p>';f.contentDocument.designMode='on'`,
  },
  "a field in a shadow tree": {
    html: `<x-a id="x"></x-a><p>${secret}</p>`,
    script: `x.attachShadow({mode:'open'}).innerHTML='<input>';x.shadowRoot.querySelector('input').value=secret`,
  },
});

const field = (value: string, rest: string) =>
  `<input id="i" value="${value}"><div style="width:600px">${rest}</div>`;

const drawing = (inner: string) =>
  `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='40'>${inner}</svg>`;

const changed = cases({
  "a card number without spaces": {
    html: field("4929 1744 0288 6135", "Card 4929174402886135"),
    leak: /4929|1744|0288|6135/,
    keeps: /Card/,
  },
  "a card number in groups": {
    html: field("4929174402886135", "<p>4929 1744 0288 6135</p>ending 6135"),
    leak: /4929|1744|0288|6135/,
    keeps: /ending/,
  },
  "a phone number": {
    html: field("4155550137", "We call (415) 555-0137"),
    leak: /415\D|555|0137/,
    keeps: /We call/,
  },
  "four digits as an amount and a time": {
    html: field("0615", "<p>Total $0,615.00</p>At 06:15"),
    leak: /0,615|06:15/,
    keeps: /Total/,
  },
  "the end of a card number in pairs": {
    html: field("4929174402886135", "ending 61 35, <b>Visa</b><b>6135</b>, VISA6135"),
    leak: /61 35|6135/,
    keeps: /VISA/,
  },
  "a name that touches the word before it": {
    html: field(secret, `<span>Hello</span><span style="margin-left:4px">Quimby</span>`),
    keeps: /Hello/,
  },
  "a name that touches a word in a drawing": {
    html: field(
      secret,
      `<svg width="200" height="40"><text y="20"><tspan>Hello</tspan><tspan dx="4">Quimby</tspan></text></svg>`,
    ),
    keeps: /Hello/,
  },
  "a user name without its strokes": {
    html: field("Łukasz Sørvik", "Try lukasz/sorvik"),
    leak: /lukasz|sorvik/i,
    keeps: /Try/,
  },
  "a first name in a greeting": {
    html: field(secret, "Hi Quimby, welcome"),
    keeps: /Hi samplete?, welcome|Hi sample, welcome/,
  },
  "text without its Markdown": {
    html: `<textarea id="i"></textarea><p>Meet <b>Quimby Larkspur</b> at <i>noon</i></p>`,
    script: `i.value='Meet **Quimby Larkspur** at _noon_'`,
    leak: /quimby|larkspur|noon/i,
  },
  "another apostrophe": {
    html: `<textarea id="i"></textarea><p>Quimby can’t visit Larkspur</p>`,
    script: `i.value="Quimby can't visit Larkspur"`,
  },
  "the start of a long text": {
    html: `<textarea id="i"></textarea><p>Quimby walked over to buy lark…</p>`,
    script: `i.value='Quimby walked over to buy larkspur and tea'`,
    leak: /quimby|walked|lark/i,
  },
  "accents in other characters": {
    html: `<input id="i"><p id="o"></p>`,
    script: `i.value='Químby Lärkspur';o.textContent=i.value.normalize('NFD')`,
    leak: /mby|rkspur/i,
  },
  "a name of two letters": { html: field("李明", "你好 李明 先生"), leak: /李|明/, keeps: /你好/ },
  "a list of its words": {
    html: field(secret, "<ul><li>Quimby</li><li>Larkspur</li></ul>"),
  },
  "a box for every letter": {
    html: field(
      "quimby",
      `<div style="display:flex">${Array.from("quimby", (letter) => `<div style="width:20px">${letter}</div>`).join("")}</div>`,
    ),
    leak: /"text":"[quiby]"/,
  },
  "an email link": { html: field(secret, `<a href="mailto:quimby.l@private.test">Mail</a>`) },
  "a label and generated content": {
    html: `<style>.m::after{content:"Hi " attr(data-t)}</style>${field(secret, `<button aria-label="Remove Quimby">x</button><b class="m" data-t="Larkspur">x</b>`)}`,
  },
  "many lines": {
    html: `<textarea id="i"></textarea><pre id="o" style="font-size:4px"></pre>`,
    script: `i.value=Array.from({length:300},(_,n)=>'row'+n+' quimby'+n).join('\\n');o.textContent=i.value`,
  },
  "many fields": {
    html: `<div id="g"></div><p id="o"></p>`,
    script: `for(let n=0;n<260;n++){const i=document.createElement('input');i.size=3;i.value=(1000+n)+'quimby';g.append(i)}o.textContent=[...g.children].map(x=>x.value).join(' | ')`,
  },
  "names inside a picture": {
    html: field(
      secret,
      `<img width="200" height="40" src="${drawing(`<linearGradient id='quimby'><stop stop-color='red'/></linearGradient><g id='${secret}' class='${secret}' font-family='${secret}'><rect width='9' height='9' fill='url(%23quimby)'/></g>`)}">`,
    ),
    keeps: /fill=\\"url\(#name-1\)\\"/,
  },
  "a field in a closed shadow tree": {
    html: `<div id="x"></div><p>Hi ${secret}</p>`,
    script: `x.attachShadow({mode:'closed'}).innerHTML='<input value="'+secret+'">'`,
  },
});

for (const [name, item] of changed)
  test(`text of a field is hidden in another form: ${name}`, async () => {
    await open(item);
    const { text, note } = await copySnapshot(browser, page, "Full page");
    expect(text).toMatch(item.keeps ?? /Words that stay/);
    expect(plain(text)).not.toMatch(item.leak ?? leaked);
    expect(note).toContain(fieldNote);
  });

test("the name of a picked file is typed text", async () => {
  await open({
    html: `<input id="i" type="file"><p id="o"></p><p id="n"></p>`,
    script: `i.onchange=()=>{o.textContent=i.files[0].name;n.textContent=i.files[0].name.split('.')[0]}`,
  });
  await page.locator("#i").setInputFiles({
    name: secret + ".pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("x"),
  });
  await expect(page.locator("#n")).toHaveText(secret);
  const { text, note } = await copySnapshot(browser, page, "Full page");
  expect(text).toContain("Choose file");
  expect(text).not.toMatch(leaked);
  expect(note).toContain(fieldNote);
});

test("a picture that a site drew from a typed text stays on the page", async () => {
  await page.route("**/initials?*", (route) =>
    route.fulfill({
      contentType: "image/png",
      body: Buffer.from(pixel.split(",")[1] ?? "", "base64"),
    }),
  );
  await open({
    html: field(
      secret,
      `<img width="40" height="40" src="/initials?name=Quimby"><div style="width:40px;height:40px;background:url(/initials?name=larkspur)"></div><img width="40" height="40" src="/initials?size=40">`,
    ),
  });
  await page.waitForLoadState("load");
  const { text } = await copySnapshot(browser, page, "Full page");
  const { body } = await Effect.runPromise(decodeWebSnapshot(text));

  const pictures = nodesIn(body).filter(
    (node) => node.kind === "element" && (node.image ?? node.backgroundAsset) !== undefined,
  );

  expect(pictures).toHaveLength(1);
});

async function copyWithDrawing(value: string): Promise<string> {
  await open({
    html: field(
      value,
      `<div style="width:200px;height:40px;background:url(&quot;${drawing(`<text y='20'>${value}</text>`)}&quot;)"></div>`,
    ),
  });

  return (await copySnapshot(browser, page, "Full page")).text;
}

test("a background drawing with a typed text is copied without it", async () => {
  const first = await copyWithDrawing(secret);
  const second = await copyWithDrawing("Wendyx Marigold");
  // The copy holds the drawing as a picture, where only its pixels could show the text.
  expect(first).toContain("data:image/");
  expect(second).toBe(first);
});

for (const [name, html] of Object.entries({
  "a field": `<input id="i">`,
  "a field of several lines": `<textarea id="i"></textarea>`,
  "a password": `<input id="i" type="password">`,
  "a line of an editor": `<div id="i" contenteditable style="width:400px"></div>`,
}))
  test(`the message is there and the length is not: ${name}`, async () => {
    await open({ html });
    await page.locator("#i").fill("Li");
    const short = await copySnapshot(browser, page, "Full page");
    await page.locator("#i").fill(secret);
    const long = await copySnapshot(browser, page, "Full page");
    expect(long.text).toBe(short.text);
    expect(long.text).toMatch(/Sample text|••••••••/);
    expect(short.note).toContain(fieldNote);
    expect(long.note).toContain(fieldNote);
  });

test("the message stays away when nothing was typed", async () => {
  await open({
    html: `<input placeholder="Name"><textarea></textarea><div contenteditable></div>`,
  });
  const { note } = await copySnapshot(browser, page, "Full page");
  expect(note).not.toContain("Text in fields");
});

test("the label of a chosen option is a choice and not typed text", async () => {
  await open({
    html: `<select><option>None</option><option selected>Quimby fever</option></select><p>You chose Quimby fever</p>`,
  });
  const { text, note } = await copySnapshot(browser, page, "Full page");
  expect(text).not.toMatch(leaked);
  expect(note).toContain("choices in forms");
  expect(note).not.toContain("Text in fields");
});

test("a short value leaves ordinary words alone", async () => {
  await open({ html: field("the", "Lift them with the other") });
  const { text } = await copySnapshot(browser, page, "Full page");
  expect(text).toContain("Lift them with sam other");
});

test("the color behind a page does not tell what was chosen", async () => {
  await open({
    html: `<style>body:has(#a:checked){background:rgb(1,2,3)!important;color:rgb(4,5,6)} html:has(#a:checked){background:rgb(7,8,9)}</style><input id="a" type="checkbox">`,
  });
  const before = await copySnapshot(browser, page, "Full page");
  await page.locator("#a").check();
  const after = await copySnapshot(browser, page, "Full page");
  expect(after.text).not.toMatch(/rgb\((?:1, 2, 3|7, 8, 9)\)/);
  expect(after.text).toBe(before.text);
});

for (const [name, item] of repeated)
  test(`text of a field is hidden where the page repeats it: ${name}`, async () => {
    await open(item);
    const { text, note } = await copySnapshot(browser, page, "Full page");
    expect(text).toMatch(item.keeps ?? /Words that stay/);
    expect(plain(text)).not.toMatch(leaked);
    expect(note).toContain(fieldNote);
  });

test("a part of the page hides what a field outside of the part holds", async () => {
  await open({
    html: `<input id="i"><div id="root" style="width:300px">Results for ${secret}</div>`,
    script: `i.value=secret`,
  });
  const { text } = await copySnapshot(browser, page, "#root");
  expect(text).toContain("Results for");
  expect(text).not.toMatch(leaked);
});

const choices = `<style>
  input:checked + span { background: rgb(1, 2, 3); color: rgb(4, 5, 6); text-decoration: line-through }
  .card { border: 2px solid transparent; padding: 4px; display: block }
  .card:has(:checked) { border-color: rgb(7, 8, 9); background: rgb(7, 8, 9) }
  .track { display: inline-block; width: 30px; height: 16px; background: #ccc }
  .track::after { content: ""; display: block; width: 14px; height: 14px; background: #fff }
  :checked + .track { background: rgb(10, 11, 12) }
  :checked + .track::after { transform: translateX(14px) }
  .tick { display: none }
  :checked ~ .tick { display: inline-block }
  [aria-checked="true"] { background: rgb(13, 14, 15) }
</style><div id="root" style="width:300px">
  <label><input id="a" type="checkbox"><span>I agree</span></label>
  <label class="card"><input id="b" type="radio">Large plan</label>
  <div><input id="c" type="checkbox"><i class="track"></i><svg class="tick" width="12" height="12"><path d="M0 6l4 4 8-8"/></svg></div>
  <button id="d" role="switch" aria-checked="false">Newsletter</button>
  <select id="e"><option>First</option><option>Second</option></select>
</div>`;

test("the look of a page does not tell what was chosen", async () => {
  await open({ html: choices });
  const before = await copySnapshot(browser, page, "#root");
  await page.evaluate(() => {
    for (const input of document.querySelectorAll("input")) input.checked = true;
    document.querySelector("#d")?.setAttribute("aria-checked", "true");
    const select = document.querySelector("select");

    if (select !== null) select.selectedIndex = 1;
  });
  const after = await copySnapshot(browser, page, "#root");

  for (const label of ["I agree", "Large plan", "Newsletter", "First"])
    expect(after.text).toContain(label);
  expect(after.text).toBe(before.text);
  expect(after.note).toContain("choices in forms");
});

test("a step of a React form that comes back does not tell its choices", async ({ baseURL }) => {
  await page.route("**/react-steps", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><div id="app"></div><script type="module" src="/e2e/fixtures/react-steps.ts"></script>',
    }),
  );
  await page.goto(baseURL + "/react-steps");
  await expect(page.locator("#ill")).toBeVisible();
  const before = await copySnapshot(browser, page, "#root");
  await page.locator("#ill").check();
  await page.locator("#plan-b").check();
  await page.locator("#pick").selectOption("Two");
  await page.locator("#go").click();
  await page.locator("#go").click();
  await expect(page.locator("#ill")).toBeChecked();
  // The button would keep the ring of the keyboard focus.
  await page.locator("#go").blur();

  // React writes the choice into the default value.
  expect(
    await page.locator("#ill").evaluate((input: HTMLInputElement) => input.defaultChecked),
  ).toBe(true);
  expect((await copySnapshot(browser, page, "#root")).text).toBe(before.text);
});

const box = (style: string) => `<div style="width:200px;height:40px;${style}">${secret}</div>`;

const unseen = cases({
  "almost no opacity": { html: box("opacity:.01") },
  "two layers of low opacity": {
    html: `<div style="opacity:.1">${box("opacity:.1")}</div>`,
  },
  "a filter without opacity": { html: box("filter:opacity(0)") },
  "letters without color": { html: box("color:transparent") },
  "a clip of no size": { html: box("clip-path:circle(0)") },
  "a mask without color": {
    html: box("mask-image:linear-gradient(transparent,transparent)"),
  },
  "a tiny scale": { html: box("transform:scale(.001)") },
  "a cover": {
    html: `<div style="position:relative;width:200px;height:40px">${secret}<div style="position:absolute;inset:0;background:#fff"></div></div>`,
  },
  "a closed answer": {
    html: `<details><summary>Question</summary>${secret}<p>${secret}</p></details>`,
    keeps: /Question/,
  },
  "until it is found": { html: `<div hidden="until-found">${secret}<p>${secret}</p></div>` },
  "content that is not drawn": { html: box("content-visibility:hidden") },
  "clear text in a drawing": {
    html: `<svg width="200" height="40"><rect width="9" height="9"/><text opacity="0" y="20">${secret}</text><text fill="none" y="20">${secret}</text><g opacity=".01"><text y="20">${secret}</text></g></svg>`,
    keeps: /<rect/,
  },
  "text beside its drawing": {
    html: `<svg width="200" height="40"><rect width="9" height="9"/><text x="-900" y="20">${secret}</text></svg>`,
    keeps: /<rect/,
  },
  "clear text in a picture": {
    html: `<img width="40" height="40" src='data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><text opacity="0">${secret}</text><rect width="9" height="9"/></svg>'>`,
    keeps: /<rect/,
  },
});

for (const [name, item] of unseen)
  test(`text that nobody sees stays on the page: ${name}`, async () => {
    await open(item);
    const { text } = await copySnapshot(browser, page, "Full page");
    expect(text).toMatch(item.keeps ?? /Words that stay/);
    expect(text).not.toMatch(leaked);
  });

const titles = [
  ["quimby@private.test - Inbox", undefined],
  ["Reset 8f3c2a91d7e64b05", undefined],
  ["Order 4111 1111 of quimby", undefined],
  ["3f2504e0-4f89-41d3-9a0c-0305e82c3301", undefined],
  ["Prices for 2026", "Prices for 2026"],
] as const;

for (const [title, kept] of titles)
  test(`the title of a page ${kept === undefined ? "with a secret stays" : "is copied"}: ${title}`, async () => {
    await open({ html: "", script: `document.title=${JSON.stringify(title)}` });
    const { text } = await copySnapshot(browser, page, "Full page");
    const snapshot = Effect.runSync(decodeWebSnapshot(text));
    expect(snapshot.title).toBe(kept);

    if (kept === undefined) expect(text).not.toContain(title);
  });

test("text that a person can see stays in the copy", async () => {
  await open({
    html: `<h1 style="color:transparent;background:linear-gradient(red,blue);background-clip:text">Painted</h1>
      <h2 style="color:transparent;-webkit-text-stroke:1px red">Outlined</h2>
      <h3 style="color:transparent;text-shadow:0 0 2px red">Shadowed</h3>
      <div style="position:relative;height:40px"><div style="position:absolute;inset:0;background:#eee"></div><p style="position:relative;pointer-events:none">Above</p></div>
      <div style="position:relative;height:40px"><p style="opacity:.4">Pale</p><span style="position:absolute;left:0;top:0;width:9px;height:9px;background:red"></span></div>
      <header style="position:fixed;left:0;top:0;width:100%;height:120px;background:#fff">Header</header>
      <details open><summary>Question</summary>Answer</details>
      <div style="visibility:hidden"><p style="visibility:visible">Shown again</p></div>
      <div style="height:3000px"></div><section style="content-visibility:auto">Far below</section>`,
  });
  const { text } = await copySnapshot(browser, page, "Full page");

  for (const words of [
    "Painted",
    "Outlined",
    "Shadowed",
    "Above",
    "Pale",
    "Header",
    "Answer",
    "Shown again",
    "Far below",
  ])
    expect(text).toContain(words);
});

const addresses = cases({
  "a mask": {
    html: `<div style="width:90px;height:40px;background:red;mask-image:url(https://x.invalid/a.svg?k=quimby)">x</div>`,
  },
  "a filter and a clip": {
    html: `<div style="width:90px;height:40px;background:red;filter:url(https://x.invalid/a.svg?k=quimby#a);clip-path:url(https://x.invalid/a.svg?k=quimby#a)">x</div>`,
  },
  "names in a grid": {
    html: `<div style="display:grid;grid-template-columns:[quimby] 1fr [larkspur]"><i style="grid-column:quimby">x</i></div>`,
  },
  "a picture with an email address": {
    html: `<img alt="quimby@private.test" src="https://x.invalid/a.png" width="40" height="40">`,
  },
  "a picture of a search": {
    html: `<img src="https://x.invalid/a.png?q=quimby" width="40" height="40">`,
  },
  "a link that resets a password": { html: `<a href="https://a.test/reset/quimby">x</a>` },
  "a link with a short parameter": { html: `<a href="https://a.test/?t=quimby">x</a>` },
});

for (const [name, item] of addresses)
  test(`addresses lose what is private: ${name}`, async () => {
    await open(item);
    const { text } = await copySnapshot(browser, page, "Full page");
    expect(text).toContain("Words that stay");
    expect(text).not.toMatch(leaked);
  });

const ordinary = cases({
  "tags from Word": { html: "<p>Word text<o:p>&nbsp;more</o:p></p>", keeps: /Word text.*more/s },
  "a tag with an underscore": { html: "<my_tag>control</my_tag>", keeps: /control/ },
  "a tag with a very long name": {
    html: `<x-${"a".repeat(60)}>control</x-${"a".repeat(60)}>`,
    keeps: /control/,
  },
  "a progress bar without a number": {
    html: `<progress value="abc"></progress><meter min="x" max="y" value="1"></meter>`,
  },
  "a page of 70,000 pixels": {
    html: `<p>Start</p><div style="height:70000px"></div><p>${secret}</p>`,
    leak: leaked,
    keeps: /Start/,
  },
  "a page that is 17,000 pixels wide": {
    html: `<p>Start</p><div style="width:17000px;height:9px;background:#eee"></div>`,
    keeps: /Start/,
  },
  "sizes beyond any screen": {
    html: `<p>Start</p><div style="position:absolute;width:1e30px;height:1e30px;border-radius:1e30px;font-size:1e9px;transform:rotate(1e9deg)">x</div>`,
    keeps: /Start/,
  },
  "a cell over many rows": {
    html: `<table><tr><td rowspan="1e9">Cell</td></tr></table><ol start="1e99"><li value="-1e99">Item</ol>`,
    keeps: /Cell/,
  },
});

for (const [name, item] of ordinary)
  test(`an unusual page can be copied: ${name}`, async () => {
    await open(item);
    const { text, note } = await copySnapshot(browser, page, "Full page");
    expect(text).toMatch(item.keeps ?? /Words that stay/);
    expect(text).not.toMatch(item.leak ?? /NaN/);

    if (/pixels/.test(name)) expect(note).toContain("the part beyond the size limit");
    await Effect.runPromise(decodeWebSnapshot(text));
  });
