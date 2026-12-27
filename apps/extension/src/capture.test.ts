import {
  decodeWebSnapshot,
  type WebSnapshotElementNode,
  type WebSnapshotNode,
} from "@draftroom/core";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  captureElement,
  captureFullPage,
  captureViewport,
  elementLabel,
  snapshotUiAttribute,
  type CaptureDomDocument,
  type CaptureDomElement,
  type CaptureDomNode,
  type CaptureDomRect,
  type CaptureDomText,
  type CaptureDomWindow,
  type CaptureStyleDeclaration,
} from "./capture.ts";

function makeRect(x: number, y: number, width: number, height: number): CaptureDomRect {
  return { left: x, top: y, width, height, right: x + width, bottom: y + height };
}

function makeCss(
  overrides: Partial<CaptureStyleDeclaration> & {
    readonly lineClamp?: string;
    readonly textWrap?: string;
    readonly fontOpticalSizing?: string;
    readonly paintOrder?: string;
  } = {},
): CaptureStyleDeclaration {
  const propMap = new Map<string, string>([
    ["-webkit-line-clamp", overrides.lineClamp ?? ""],
    ["line-clamp", overrides.lineClamp ?? ""],
    ["text-wrap", overrides.textWrap ?? ""],
    ["font-optical-sizing", overrides.fontOpticalSizing ?? ""],
    ["paint-order", overrides.paintOrder ?? ""],
  ]);

  return {
    display: "block",
    position: "static",
    visibility: "visible",
    opacity: "1",
    flexDirection: "row",
    flexWrap: "nowrap",
    flexGrow: "0",
    alignItems: "normal",
    alignSelf: "auto",
    alignContent: "normal",
    justifyContent: "normal",
    rowGap: "normal",
    columnGap: "normal",
    gridTemplateColumns: "none",
    gridTemplateRows: "none",
    gridAutoFlow: "row",
    gridAutoColumns: "auto",
    gridAutoRows: "auto",
    gridColumnStart: "auto",
    gridColumnEnd: "auto",
    gridRowStart: "auto",
    gridRowEnd: "auto",
    paddingTop: "0px",
    paddingRight: "0px",
    paddingBottom: "0px",
    paddingLeft: "0px",
    minWidth: "0px",
    maxWidth: "none",
    minHeight: "0px",
    maxHeight: "none",
    backgroundColor: "rgba(0, 0, 0, 0)",
    backgroundImage: "none",
    backgroundBlendMode: "normal",
    backgroundSize: "auto",
    backgroundPosition: "0% 0%",
    backgroundRepeat: "repeat",
    backgroundClip: "border-box",
    borderTopWidth: "0px",
    borderTopStyle: "none",
    borderTopColor: "rgb(0, 0, 0)",
    borderRightWidth: "0px",
    borderRightStyle: "none",
    borderRightColor: "rgb(0, 0, 0)",
    borderBottomWidth: "0px",
    borderBottomStyle: "none",
    borderBottomColor: "rgb(0, 0, 0)",
    borderLeftWidth: "0px",
    borderLeftStyle: "none",
    borderLeftColor: "rgb(0, 0, 0)",
    borderTopLeftRadius: "0px",
    borderTopRightRadius: "0px",
    borderBottomRightRadius: "0px",
    borderBottomLeftRadius: "0px",
    outlineWidth: "0px",
    outlineStyle: "none",
    outlineColor: "rgb(0, 0, 0)",
    outlineOffset: "0px",
    boxShadow: "none",
    filter: "none",
    backdropFilter: "none",
    mixBlendMode: "normal",
    transform: "none",
    overflow: "visible",
    overflowX: "visible",
    overflowY: "visible",
    color: "rgb(15, 23, 42)",
    fontFamily: '"Inter", sans-serif',
    fontSize: "16px",
    fontWeight: "400",
    fontStyle: "normal",
    lineHeight: "24px",
    letterSpacing: "0px",
    textAlign: "left",
    textTransform: "none",
    textDecorationLine: "none",
    textDecorationColor: "rgb(15, 23, 42)",
    textDecorationStyle: "solid",
    textDecorationThickness: "auto",
    textUnderlineOffset: "auto",
    textOverflow: "clip",
    whiteSpace: "normal",
    wordBreak: "normal",
    overflowWrap: "normal",
    verticalAlign: "baseline",
    fontVariationSettings: "normal",
    fontFeatureSettings: "normal",
    fontVariantLigatures: "normal",
    fontVariantNumeric: "normal",
    fontVariantCaps: "normal",
    webkitTextFillColor: "rgb(15, 23, 42)",
    webkitTextStrokeWidth: "0px",
    webkitTextStrokeColor: "rgb(15, 23, 42)",
    objectFit: "cover",
    zIndex: "auto",
    content: "none",
    width: "0px",
    height: "0px",
    top: "auto",
    left: "auto",
    right: "auto",
    bottom: "auto",
    ...overrides,
    getPropertyValue: (prop: string) => propMap.get(prop) ?? "",
    getPropertyPriority: () => "",
  };
}

type FakeNodeSpec =
  | { readonly kind: "text"; readonly text: string; readonly rect: CaptureDomRect }
  | {
      readonly kind: "element";
      readonly tagName: string;
      readonly attrs?: Readonly<Record<string, string>>;
      readonly rect: CaptureDomRect;
      readonly css?: Parameters<typeof makeCss>[0];
      readonly beforeCss?: Parameters<typeof makeCss>[0];
      readonly afterCss?: Parameters<typeof makeCss>[0];
      readonly children?: readonly FakeNodeSpec[];
      readonly shadowChildren?: readonly FakeNodeSpec[];
      readonly value?: string;
      readonly defaultValue?: string;
      readonly placeholder?: string;
      readonly type?: string;
      readonly checked?: boolean;
      readonly defaultChecked?: boolean;
      readonly options?: readonly {
        readonly text: string;
        readonly defaultSelected?: boolean;
        readonly selected?: boolean;
      }[];
      readonly hidden?: boolean;
      readonly currentSrc?: string;
      readonly alt?: string;
      readonly naturalWidth?: number;
      readonly naturalHeight?: number;
      readonly complete?: boolean;
      readonly iframeBody?: Extract<FakeNodeSpec, { readonly kind: "element" }>;
      readonly crossOriginIframe?: boolean;
    };

function buildFixtureDom(options: {
  readonly title: string;
  readonly url: string;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly scrollX?: number;
  readonly scrollY?: number;
  readonly htmlCss?: Parameters<typeof makeCss>[0];
  readonly bodySpec: Extract<FakeNodeSpec, { readonly kind: "element" }>;
}) {
  const styles = new WeakMap<CaptureDomElement, CaptureStyleDeclaration>();
  const beforeStyles = new WeakMap<CaptureDomElement, CaptureStyleDeclaration>();
  const afterStyles = new WeakMap<CaptureDomElement, CaptureStyleDeclaration>();
  const textRects = new WeakMap<CaptureDomNode, CaptureDomRect>();
  const noneCss = makeCss({ content: "none", display: "none" });

  const win: CaptureDomWindow = {
    location: { href: options.url },
    innerWidth: options.viewportWidth,
    innerHeight: options.viewportHeight,
    scrollX: options.scrollX ?? 0,
    scrollY: options.scrollY ?? 0,
    getComputedStyle: (el, pseudo) => {
      if (pseudo === "::before") return beforeStyles.get(el) ?? noneCss;

      if (pseudo === "::after") return afterStyles.get(el) ?? noneCss;

      return styles.get(el) ?? makeCss();
    },
    matchMedia: () => ({ matches: false }),
  };

  let bodyEl: (CaptureDomElement & { readonly scrollHeight: number }) | null = null;

  const docElement: CaptureDomElement & {
    readonly scrollWidth: number;
    readonly scrollHeight: number;
  } = {
    nodeType: 1,
    namespaceURI: "http://www.w3.org/1999/xhtml",
    tagName: "HTML",
    localName: "html",
    ownerDocument: null,
    childNodes: [],
    shadowRoot: null,
    scrollWidth: options.viewportWidth,
    scrollHeight: options.bodySpec.rect.height,
    getBoundingClientRect: () =>
      makeRect(0, 0, options.viewportWidth, options.bodySpec.rect.height),
    getAttribute: () => null,
    hasAttribute: () => false,
    matches: () => false,
  };

  styles.set(docElement, makeCss(options.htmlCss));

  const doc: CaptureDomDocument = {
    title: options.title,
    baseURI: options.url,
    styleSheets: [],
    documentElement: docElement,
    get body() {
      return bodyEl;
    },
    defaultView: win,
    createRange: () => {
      let target: CaptureDomNode | undefined;

      return {
        selectNodeContents: (node) => {
          target = node;
        },
        getBoundingClientRect: () =>
          (target !== undefined ? textRects.get(target) : undefined) ?? makeRect(0, 0, 0, 0),
      };
    },
    createElement: () => {
      throw new Error("Unexpected DOM createElement call in fixture");
    },
  };

  function instantiateElement(
    spec: Extract<FakeNodeSpec, { readonly kind: "element" }>,
    ownerDoc: CaptureDomDocument,
  ): CaptureDomElement & { readonly scrollHeight: number } {
    const attrs = new Map<string, string>(Object.entries(spec.attrs ?? {}));
    const childNodes = (spec.children ?? []).map((child) => instantiate(child, ownerDoc));

    const shadowRoot =
      spec.shadowChildren !== undefined
        ? { childNodes: spec.shadowChildren.map((child) => instantiate(child, ownerDoc)) }
        : null;

    let iframeDoc: CaptureDomDocument | null = null;
    let iframeWin: CaptureDomWindow | null = null;

    if (spec.iframeBody !== undefined) {
      const nested = buildFixtureDom({
        title: "Inner Frame",
        url: options.url,
        viewportWidth: spec.rect.width,
        viewportHeight: spec.rect.height,
        bodySpec: spec.iframeBody,
      });

      iframeDoc = nested.doc;
      iframeWin = nested.win;
    }

    const selectOptions = (spec.options ?? []).map((opt) => ({
      textContent: opt.text,
      defaultSelected: opt.defaultSelected === true,
      selected: opt.selected === true,
    }));

    const selectedOptions = selectOptions.filter((opt) => opt.selected);

    const el: CaptureDomElement & { readonly scrollHeight: number } = {
      nodeType: 1,
      namespaceURI: "http://www.w3.org/1999/xhtml",
      tagName: spec.tagName.toUpperCase(),
      localName: spec.tagName.toLowerCase(),
      ownerDocument: ownerDoc,
      childNodes,
      shadowRoot,
      hidden: spec.hidden === true,
      style: {
        getPropertyValue: () => "",
        getPropertyPriority: () => "",
      },
      offsetWidth: spec.rect.width,
      offsetHeight: spec.rect.height,
      scrollHeight: spec.rect.height,
      getBoundingClientRect: () => spec.rect,
      getAttribute: (name) => attrs.get(name) ?? null,
      hasAttribute: (name) => attrs.has(name),
      matches: () => false,
      type: spec.type ?? "text",
      value: spec.value ?? "",
      defaultValue: spec.defaultValue ?? "",
      placeholder: spec.placeholder ?? "",
      checked: spec.checked === true,
      defaultChecked: spec.defaultChecked === true,
      options: selectOptions,
      selectedOptions,
      currentSrc: spec.currentSrc ?? "",
      alt: spec.alt ?? "",
      width: spec.rect.width,
      height: spec.rect.height,
      naturalWidth: spec.naturalWidth ?? 0,
      naturalHeight: spec.naturalHeight ?? 0,
      complete: spec.complete === true,
      ...(iframeDoc !== null &&
        iframeWin !== null && { contentDocument: iframeDoc, contentWindow: iframeWin }),
    };

    if (spec.crossOriginIframe === true) {
      Object.defineProperty(el, "contentDocument", {
        get() {
          throw new Error("Blocked cross-origin frame");
        },
      });
    }

    styles.set(el, makeCss(spec.css));

    if (spec.beforeCss !== undefined) beforeStyles.set(el, makeCss(spec.beforeCss));

    if (spec.afterCss !== undefined) afterStyles.set(el, makeCss(spec.afterCss));

    return el;
  }

  function instantiate(spec: FakeNodeSpec, ownerDoc: CaptureDomDocument): CaptureDomNode {
    if (spec.kind === "text") {
      const node: CaptureDomText & { readonly nodeName: string } = {
        nodeType: 3,
        nodeName: "#text",
        data: spec.text,
      };

      textRects.set(node, spec.rect);

      return node;
    }

    return instantiateElement(spec, ownerDoc);
  }

  const rootBody = instantiateElement(options.bodySpec, doc);
  bodyEl = rootBody;

  return { doc, win, body: rootBody };
}

function collectElementNodes(root: WebSnapshotNode): readonly WebSnapshotElementNode[] {
  const elements: WebSnapshotElementNode[] = [];

  if (root.kind === "element") {
    elements.push(root);

    for (const child of root.children) elements.push(...collectElementNodes(child));
  }

  return elements;
}

describe("live DOM capture engine", () => {
  it("omits passwords, user-typed form values, hidden fields, scripts, and tracking parameters while keeping placeholders and pseudo-elements", () => {
    const fixture = buildFixtureDom({
      title: "Checkout Form",
      url: "https://shop.example/checkout?utm_source=ad&step=2&fbclid=xyz",
      viewportWidth: 800,
      viewportHeight: 600,
      bodySpec: {
        kind: "element",
        tagName: "BODY",
        rect: makeRect(0, 0, 800, 600),
        children: [
          {
            kind: "element",
            tagName: "FORM",
            attrs: { class: "ga-track-form checkout-card" },
            rect: makeRect(40, 40, 360, 280),
            css: { backgroundColor: "rgb(255, 255, 255)" },
            beforeCss: {
              content: '"Step 2"',
              display: "block",
              position: "absolute",
              left: "12px",
              top: "8px",
              width: "64px",
              height: "20px",
              color: "rgb(99, 70, 237)",
            },
            children: [
              { kind: "element", tagName: "SCRIPT", rect: makeRect(0, 0, 0, 0) },
              {
                kind: "element",
                tagName: "INPUT",
                type: "hidden",
                value: "csrf-secret-token",
                rect: makeRect(0, 0, 0, 0),
              },
              {
                kind: "element",
                tagName: "INPUT",
                type: "password",
                attrs: { id: "pwd" },
                value: "super-secret-password",
                placeholder: "Password",
                rect: makeRect(56, 80, 240, 40),
              },
              {
                kind: "element",
                tagName: "INPUT",
                type: "email",
                attrs: { id: "email" },
                value: "alice@private.test",
                defaultValue: "",
                placeholder: "you@example.com",
                rect: makeRect(56, 132, 240, 40),
              },
              {
                kind: "element",
                tagName: "TEXTAREA",
                attrs: { id: "note" },
                value: "User typed private note",
                defaultValue: "",
                placeholder: "Delivery notes",
                rect: makeRect(56, 184, 240, 64),
              },
              {
                kind: "element",
                tagName: "SELECT",
                attrs: { id: "plan" },
                rect: makeRect(56, 256, 180, 36),
                options: [
                  { text: "Starter", defaultSelected: true, selected: false },
                  { text: "Enterprise", defaultSelected: false, selected: true },
                ],
              },
              {
                kind: "element",
                tagName: "A",
                attrs: { href: "https://shop.example/terms?utm_campaign=footer&ref=1" },
                rect: makeRect(56, 300, 80, 20),
                children: [{ kind: "text", text: "Terms", rect: makeRect(56, 300, 80, 20) }],
              },
              {
                kind: "element",
                tagName: "DIV",
                attrs: { [snapshotUiAttribute]: "picker" },
                rect: makeRect(0, 0, 100, 40),
              },
            ],
          },
        ],
      },
    });

    const formEl = fixture.body.childNodes[0];

    if (formEl === undefined || !("tagName" in formEl)) throw new Error("Missing form");
    expect(elementLabel(formEl)).toBe("form.checkout-card");

    const captured = captureElement(formEl);
    expect(captured.encoded).not.toContain("super-secret-password");
    expect(captured.encoded).not.toContain("alice@private.test");
    expect(captured.encoded).not.toContain("User typed private note");
    expect(captured.encoded).not.toContain("csrf-secret-token");
    expect(captured.encoded).not.toContain("Enterprise");
    expect(captured.encoded).not.toContain("utm_source");
    expect(captured.encoded).not.toContain("fbclid");
    expect(captured.encoded).not.toContain("utm_campaign");

    const decoded = Effect.runSync(decodeWebSnapshot(captured.encoded));
    expect(decoded.sourceUrl).toBe("https://shop.example/checkout?step=2");
    expect(decoded.omissions).toEqual(
      expect.arrayContaining(["scripts", "password values", "typed form values"]),
    );

    const elements = collectElementNodes(decoded.body);
    expect(elements.find((el) => el.name === "pwd")?.inputText).toBe("Password");
    expect(elements.find((el) => el.name === "email")?.inputText).toBe("you@example.com");
    expect(elements.find((el) => el.name === "note")?.inputText).toBe("Delivery notes");
    expect(elements.find((el) => el.name === "plan")?.inputText).toBe("Starter");
    expect(elements.find((el) => el.tagName === "A")?.href).toBe(
      "https://shop.example/terms?ref=1",
    );
    expect(elements.some((el) => el.pseudo === "before")).toBe(true);
    expect(elements.some((el) => el.inputType === "hidden")).toBe(false);
  });

  it("captures shadow DOM children, same-origin iframes, viewport clipping, and full-page scroll offsets", () => {
    const fixture = buildFixtureDom({
      title: "Complex Page",
      url: "http://localhost:5231/demo",
      viewportWidth: 640,
      viewportHeight: 400,
      scrollX: 0,
      scrollY: 300,
      bodySpec: {
        kind: "element",
        tagName: "BODY",
        rect: makeRect(0, 0, 640, 1200),
        children: [
          {
            kind: "element",
            tagName: "DIV",
            attrs: { id: "shadow-host" },
            rect: makeRect(20, 20, 200, 80),
            shadowChildren: [
              {
                kind: "element",
                tagName: "P",
                attrs: { id: "inside-shadow" },
                rect: makeRect(28, 28, 160, 24),
                children: [{ kind: "text", text: "Shadow text", rect: makeRect(28, 28, 160, 24) }],
              },
            ],
          },
          {
            kind: "element",
            tagName: "IFRAME",
            attrs: { id: "local-frame" },
            rect: makeRect(20, 120, 260, 120),
            iframeBody: {
              kind: "element",
              tagName: "BODY",
              rect: makeRect(0, 0, 260, 120),
              css: { backgroundColor: "rgb(248, 250, 252)" },
              children: [
                {
                  kind: "element",
                  tagName: "P",
                  attrs: { id: "iframe-copy" },
                  rect: makeRect(10, 10, 120, 24),
                  children: [
                    { kind: "text", text: "Same origin", rect: makeRect(10, 10, 120, 24) },
                  ],
                },
              ],
            },
          },
          {
            kind: "element",
            tagName: "IFRAME",
            attrs: { id: "remote-frame" },
            rect: makeRect(300, 120, 200, 120),
            crossOriginIframe: true,
          },
          {
            kind: "element",
            tagName: "DIV",
            attrs: { id: "below-fold" },
            rect: makeRect(20, 700, 200, 80),
            css: { backgroundColor: "rgb(226, 232, 240)" },
          },
        ],
      },
    });

    const viewport = captureViewport(fixture.doc, fixture.win);
    const viewportDecoded = Effect.runSync(decodeWebSnapshot(viewport.encoded));
    const viewportNames = collectElementNodes(viewportDecoded.body).map((node) => node.name);

    expect(viewportNames).toContain("inside-shadow");
    expect(viewportNames).toContain("iframe-copy");
    expect(viewportNames).not.toContain("below-fold");
    expect(viewportDecoded.omissions).toContain("cross-origin frames");

    const fullPage = captureFullPage(fixture.doc, fixture.win);
    const fullDecoded = Effect.runSync(decodeWebSnapshot(fullPage.encoded));

    const belowFold = collectElementNodes(fullDecoded.body).find(
      (node) => node.name === "below-fold",
    );

    // Full page compensates for window.scrollY = 300 so document coordinates stay stable.
    expect(belowFold?.rect.y).toBe(1000);
  });
});
