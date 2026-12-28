import {
  SafeUrl,
  forbiddenWebSnapshotTags,
  isRasterDataUrl,
  type WebSnapshotDocument,
  type WebSnapshotElementNode,
  type WebSnapshotNode,
  type WebSnapshotOmission,
  type WebSnapshotStyle,
} from "@draftroom/core";
import {
  cleanCss,
  cleanSvg,
  cleanSvgAddress,
  hasStyleRules,
  heavyDrawings,
  isInlineUrl,
  isScriptUrl,
  measurePage,
  mixesTooDeep,
  withoutMixes,
  type CleanCss,
} from "@draftroom/page-snapshot";
import { Effect, Schema } from "effect";
import { calmDirections } from "./direction-work.ts";
import { maskPasswords } from "./html-clean.ts";
import { readsSlowly, slowStyles } from "./import-limits.ts";
import { SnapshotImportError } from "./snapshot-convert.ts";
import { ownSheets, showPage, waitingMedia } from "./snapshot-styles.ts";

/** Document without scripts and outside addresses, ready for the offline iframe. */
type PreparedSnapshotDocument = {
  readonly srcdoc: string;
  readonly title: string | undefined;
  readonly omissions: readonly WebSnapshotOmission[];
};

/** Elements of a page file that are laid out. A copy holds far fewer. */
const mostElements = 20_000;

/** Browsers lay out deeper elements by calling themselves again and again, until they crash. */
const deepestElement = 200;

/** A browser counts a longer list from its end once for every item. */
const longestReversedList = 2_000;

const snapshotCsp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;";

const draftroomMarkers =
  /data-draftroom-|layer-name\s*=|data-final-line|x-paper-clone|x-draftroom-clone/i;

const frameTags = new Set(["IFRAME", "FRAME", "FRAMESET", "OBJECT", "EMBED", "APPLET", "PORTAL"]);

const mediaTags = new Set(["VIDEO", "AUDIO", "CANVAS"]);

const addressAttributes = new Set(["src", "poster", "data", "background"]);

const linkAttributes = new Set(["href", "xlink:href", "action", "formaction"]);

/**
 * Detect whether pasted or opened HTML is a stylesheet-backed web snapshot rather than a
 * Draftroom round-trip export or plain inline-styled snippet.
 */
export function isWebSnapshotMarkup(source: string): boolean {
  if (draftroomMarkers.test(source)) return false;
  const lower = source.toLowerCase();
  let at = lower.indexOf("<style");

  while (at !== -1) {
    const open = lower.indexOf(">", at);
    const close = open === -1 ? -1 : lower.indexOf("</style>", open);

    if (close === -1) return false;

    if (hasStyleRules(source.slice(open + 1, close))) return true;
    at = lower.indexOf("<style", close);
  }

  return false;
}

const linkElements = new Set(["a", "area"]);

const svgNamespace = "http://www.w3.org/2000/svg";

/** Whether an attribute of a drawing holds a CSS value that can name an address. */
const isCss = (value: string) => /^[^:]*(?:\(|\\)/.test(value);

/** Clean one attribute in place. */
function cleanAttribute(
  element: Element,
  attribute: Attr,
  omissions: Set<WebSnapshotOmission>,
): void {
  const name = attribute.name.toLowerCase();
  const value = attribute.value.trim();
  const drop = () => element.removeAttribute(attribute.name);
  // Only a link waits for a click. A picture or a part of a drawing loads its address at once.
  const loads = name.endsWith("href") && !linkElements.has(element.localName);

  if (name.startsWith("on")) {
    omissions.add("scripts");
    drop();
  } else if (name === "style" || (element.namespaceURI === svgNamespace && isCss(value))) {
    const cleaned = cleanCss(value, (address) => cleanSvgAddress(address, omissions));

    for (const item of cleaned.omissions) omissions.add(item);
    element.setAttribute(attribute.name, cleaned.css);
  } else if (name === "srcset") {
    if (value !== "") omissions.add("external images");
    drop();
  } else if (linkAttributes.has(name) && !loads) {
    if (!isScriptUrl(value)) return;
    omissions.add("scripts");
    drop();
  } else if (addressAttributes.has(name) || loads) {
    if (/^\s*data:image\/svg/i.test(value)) {
      const drawing = cleanSvgAddress(value.trim(), omissions);

      if (drawing === undefined) drop();
      else element.setAttribute(attribute.name, drawing);

      return;
    }

    if (value !== "" && isInlineUrl(value)) return;
    drop();

    if (value === "") return;
    const picture = element.localName === "img" ? "external images" : "external assets";
    omissions.add(isScriptUrl(value) ? "scripts" : picture);
  }
}

/** Cut a page where it holds more, or nests deeper, than a browser can lay out at once. */
function limitTree(body: HTMLElement, omissions: Set<WebSnapshotOmission>): void {
  const waiting: { readonly element: Element; readonly depth: number }[] = [
    { element: body, depth: 0 },
  ];

  let elements = 0;

  for (let entry = waiting.pop(); entry !== undefined; entry = waiting.pop()) {
    const { element, depth } = entry;
    elements += 1;

    if (elements > mostElements || depth > deepestElement) {
      omissions.add(
        elements > mostElements ? "the part beyond the size limit" : "deeply nested elements",
      );
      element.remove();
      continue;
    }

    for (const child of Array.from(element.children).toReversed())
      waiting.push({ element: child, depth: depth + 1 });
  }
}

/**
 * Read a page without running or showing it. Brackets that do not match, such as in an article
 * about CSS, only cost the page its mixed colors.
 */
function parsePage(source: string, omissions: Set<WebSnapshotOmission>): Document | undefined {
  const slow = readsSlowly(source);
  const readable = slow ? source.replaceAll(/color-mix\(/gi, "none(") : source;

  if (slow) omissions.add("slow styles");

  return slow && readsSlowly(readable)
    ? undefined
    : new DOMParser().parseFromString(readable, "text/html");
}

/**
 * Take everything out of a page that runs, loads or embeds something, or that would freeze a
 * browser. Its style sheets wait until {@link showPage} has looked at their rules.
 *
 * @returns Nothing when even reading the page would take too long.
 */
export function prepareSnapshotDocument(source: string): PreparedSnapshotDocument | undefined {
  const omissions = new Set<WebSnapshotOmission>();
  const parsed = parsePage(source, omissions);

  if (parsed === undefined) return undefined;
  const title = parsed.title.trim();
  const styles: CleanCss[] = [];
  maskPasswords(parsed);

  for (const node of heavyDrawings(parsed)) {
    omissions.add("oversized SVG elements");
    node.remove();
  }

  for (const node of Array.from(parsed.querySelectorAll("script"))) {
    omissions.add("scripts");
    node.remove();
  }

  for (const node of Array.from(parsed.querySelectorAll("noscript, base, meta"))) node.remove();

  // An animation could give an address back after the cleaning.
  for (const node of Array.from(parsed.querySelectorAll("animate, set")))
    if (/href$/i.test(node.getAttribute("attributeName") ?? "")) node.remove();

  for (const node of Array.from(parsed.querySelectorAll("link"))) {
    if ((node.getAttribute("href") ?? "").trim() !== "") omissions.add("external stylesheets");
    node.remove();
  }

  for (const node of Array.from(parsed.querySelectorAll("style"))) {
    const cleaned = cleanCss(node.textContent, (address) => cleanSvgAddress(address, omissions));

    for (const item of cleaned.omissions) omissions.add(item);

    if (cleaned.css.trim() !== "") styles.push(cleaned);
    node.remove();
  }

  limitTree(parsed.body, omissions);
  const words = parsed.createTreeWalker(parsed.body, NodeFilter.SHOW_TEXT);

  while (words.nextNode() !== null) {
    const { currentNode: text } = words;
    const written = text.nodeValue ?? "";
    // A line of a page can have breaks in its source.
    const calm = calmDirections(written.replaceAll("\n", " "));

    if (calm === written.replaceAll("\n", " ")) continue;
    text.nodeValue = calm ?? "";

    if (calm === undefined) omissions.add("the part beyond the size limit");
  }

  for (const element of Array.from(parsed.querySelectorAll("*"))) {
    const tag = element.localName.toUpperCase();

    if (frameTags.has(tag) || mediaTags.has(tag)) {
      omissions.add(frameTags.has(tag) ? "embedded frames" : "unsupported media");
      element.remove();
      continue;
    }

    for (const attribute of Array.from(element.attributes))
      cleanAttribute(element, attribute, omissions);

    if (tag === "OL" && element.childElementCount > longestReversedList)
      element.removeAttribute("reversed");
  }

  const written = Array.from(parsed.querySelectorAll("[style]"), (element) =>
    cleanCss(element.getAttribute("style") ?? ""),
  );

  const deep = mixesTooDeep([...styles, ...written]);

  if (deep) {
    omissions.add("slow styles");

    for (const element of parsed.querySelectorAll("[style]"))
      element.setAttribute("style", withoutMixes(element.getAttribute("style") ?? ""));
  }

  const policy = parsed.createElement("meta");
  policy.setAttribute("http-equiv", "Content-Security-Policy");
  policy.setAttribute("content", snapshotCsp);

  const sheetOf = (css: string, media: string) => {
    const sheet = parsed.createElement("style");
    sheet.textContent = css;
    sheet.media = media;

    return sheet;
  };

  parsed.head.replaceChildren(
    policy,
    ...ownSheets.map((css) => sheetOf(css, "all")),
    ...styles.map(({ css }) => sheetOf(deep ? withoutMixes(css) : css, waitingMedia)),
  );

  return {
    srcdoc: "<!doctype html>\n" + parsed.documentElement.outerHTML,
    title: title === "" ? undefined : title,
    omissions: Array.from(omissions),
  };
}

/** Render a page in an offline iframe without scripts and measure what it shows. */
export const measureSandbox = Effect.fn("snapshot.measure")(function* (
  source: string,
  viewport: { readonly width: number; readonly height: number },
) {
  if (!("document" in globalThis))
    return yield* new SnapshotImportError({
      reason: "Web snapshot capture requires a browser environment.",
    });

  const prepared = prepareSnapshotDocument(source);

  if (prepared === undefined) return yield* new SnapshotImportError({ reason: slowStyles });

  const measured = yield* Effect.acquireUseRelease(
    Effect.tryPromise({
      try: () =>
        new Promise<HTMLIFrameElement>((resolve, reject) => {
          const iframe = document.createElement("iframe");
          // Strictly forbid scripts, forms, popups, and top navigation.
          iframe.setAttribute("sandbox", "allow-same-origin");
          iframe.setAttribute("aria-hidden", "true");
          iframe.setAttribute("tabindex", "-1");
          iframe.style.position = "fixed";
          iframe.style.left = "-20000px";
          iframe.style.top = "0";
          iframe.style.width = String(viewport.width) + "px";
          iframe.style.height = String(viewport.height) + "px";
          iframe.style.border = "0";
          iframe.style.visibility = "hidden";
          iframe.style.pointerEvents = "none";
          iframe.srcdoc = prepared.srcdoc;
          iframe.addEventListener("load", () => resolve(iframe), { once: true });

          iframe.addEventListener("error", () => reject(new Error("Sandbox load failed")), {
            once: true,
          });
          document.body.append(iframe);
        }),
      catch: () =>
        new SnapshotImportError({ reason: "Could not initialize sandbox for snapshot." }),
    }),
    (iframe) =>
      Effect.tryPromise({
        try: async () => {
          const { contentDocument, contentWindow } = iframe;

          if (contentDocument === null || contentWindow === null) return undefined;
          const slow = showPage(contentDocument);
          // Pictures only have a size once they are decoded.
          await Promise.all(
            Array.from(contentDocument.images, (image) => image.decode().catch(() => undefined)),
          );
          await contentDocument.fonts.ready;

          const page = await measurePage(contentDocument, contentWindow, {
            source: "file",
            mode: "page",
          });

          return page === undefined || !slow
            ? page
            : { ...page, omissions: [...page.omissions, "slow styles"] };
        },
        catch: () => new SnapshotImportError({ reason: "Could not measure web snapshot layout." }),
      }),
    (iframe) => Effect.sync(() => iframe.remove()),
  );

  if (measured === undefined)
    return yield* new SnapshotImportError({ reason: "Could not measure web snapshot layout." });

  const { title: _title, ...page } = measured;

  return {
    ...page,
    ...(prepared.title !== undefined && { title: prepared.title.slice(0, 256) }),
    omissions: Array.from(new Set([...prepared.omissions, ...measured.omissions])),
  } satisfies WebSnapshotDocument;
});

/** Letters of the values that can hold long lists, for all elements of a snapshot together. */
const mostStyleLetters = 4_000_000;

/** Values that a browser or the importer reads function by function. */
const listStyles = [
  "backgroundImage",
  "boxShadow",
  "textShadow",
  "filter",
  "backdropFilter",
  "clipPath",
  "maskImage",
] as const;

/**
 * Clean a snapshot from the clipboard again. Any page can write to the clipboard, so nothing in it
 * is known to come from the extension.
 */
export function cleanSnapshot(doc: WebSnapshotDocument): WebSnapshotDocument {
  const omissions = new Set<string>(doc.omissions);
  const drawings = new Set<WebSnapshotOmission>();
  let letters = mostStyleLetters;

  const cleaned = (css: string) => {
    if (!/[(\\@/]/.test(css)) return css;
    const { css: safe, omissions: found } = cleanCss(css, () => undefined);

    for (const item of found) omissions.add(item);

    return safe;
  };

  const styles = new Map<WebSnapshotStyle, WebSnapshotStyle>();

  const cleanStyle = (style: WebSnapshotStyle): WebSnapshotStyle => {
    const changed = Object.entries(style).flatMap(([name, value]) => {
      const safe = cleaned(value);

      return safe === value ? [] : [[name, safe] as const];
    });

    return changed.length === 0 ? style : Object.assign({ ...style }, Object.fromEntries(changed));
  };

  const styleOf = (style: WebSnapshotStyle): WebSnapshotStyle => {
    const safe = styles.get(style) ?? cleanStyle(style);
    styles.set(style, safe);
    // Elements share styles in a snapshot, but every layer gets its own copy.
    const length = listStyles.reduce((sum, name) => sum + (safe[name]?.length ?? 0), 0);

    if (length <= letters) {
      letters -= length;

      return safe;
    }

    omissions.add("slow styles");
    const { clipPath: _clip, maskImage: _mask, textShadow: _shadow, ...rest } = safe;

    return {
      ...rest,
      backgroundImage: "none",
      boxShadow: "none",
      filter: "none",
      backdropFilter: "none",
    };
  };

  const elementOf = (node: WebSnapshotElementNode): WebSnapshotElementNode => {
    const { image, backgroundAsset, href, inputColor, ...rest } = node;
    const picture = image !== undefined && isRasterDataUrl(image.src) ? image : undefined;

    const background =
      backgroundAsset !== undefined && isRasterDataUrl(backgroundAsset.src)
        ? backgroundAsset
        : undefined;

    return {
      ...rest,
      style: styleOf(node.style),
      children: node.children.flatMap(nodesOf),
      ...(inputColor !== undefined && { inputColor: cleaned(inputColor) }),
      ...(picture !== undefined && { image: picture }),
      ...(background !== undefined && { backgroundAsset: background }),
      ...(Schema.is(SafeUrl)(href) && { href }),
    };
  };

  const nodesOf = (node: WebSnapshotNode): readonly WebSnapshotNode[] => {
    if (node.kind === "text" || node.kind === "break")
      return [{ ...node, style: styleOf(node.style) }];

    if (node.kind === "svg") {
      const markup = cleanSvg(node.markup, drawings);

      return markup === undefined ? [] : [{ ...node, markup, style: styleOf(node.style) }];
    }

    if (forbiddenWebSnapshotTags.has(node.tagName) || mediaTags.has(node.tagName)) {
      omissions.add(node.tagName === "SCRIPT" ? "scripts" : "embedded frames");

      return [];
    }

    return [elementOf(node)];
  };

  const body = elementOf(doc.body);

  return {
    ...doc,
    htmlBackgroundColor: cleaned(doc.htmlBackgroundColor),
    htmlBackgroundImage: cleaned(doc.htmlBackgroundImage),
    ...(doc.backdropColor !== undefined && { backdropColor: cleaned(doc.backdropColor) }),
    body,
    omissions: Array.from(omissions.union(drawings)),
  };
}
