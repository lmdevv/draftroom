import {
  SafeUrl,
  forbiddenWebSnapshotTags,
  isRasterDataUrl,
  type WebSnapshotDocument,
  type WebSnapshotElementNode,
  type WebSnapshotNode,
  type WebSnapshotStyle,
} from "@draftroom/core";
import {
  cleanCss,
  cleanSvg,
  hasStyleRules,
  isInlineUrl,
  isScriptUrl,
  measurePage,
} from "@draftroom/page-snapshot";
import { Effect, Schema } from "effect";
import { maskPasswords } from "./html-clean.ts";
import { SnapshotImportError } from "./snapshot-convert.ts";

/** Document without scripts and outside addresses, ready for the offline iframe. */
type PreparedSnapshotDocument = {
  readonly srcdoc: string;
  readonly title: string | undefined;
  readonly omissions: readonly string[];
};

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

/** Clean one attribute in place. */
function cleanAttribute(element: Element, attribute: Attr, omissions: Set<string>): void {
  const name = attribute.name.toLowerCase();
  const value = attribute.value.trim();
  const drop = () => element.removeAttribute(attribute.name);

  if (name.startsWith("on")) {
    omissions.add("scripts");
    drop();
  } else if (name === "style") {
    const cleaned = cleanCss(value);

    for (const item of cleaned.omissions) omissions.add(item);
    element.setAttribute("style", cleaned.css);
  } else if (name === "srcset") {
    if (value !== "") omissions.add("external images");
    drop();
  } else if (linkAttributes.has(name)) {
    if (!isScriptUrl(value)) return;
    omissions.add("scripts");
    drop();
  } else if (addressAttributes.has(name)) {
    if (value !== "" && isInlineUrl(value)) return;
    drop();

    if (value === "") return;
    const picture = element.localName === "img" ? "external images" : "external assets";
    omissions.add(isScriptUrl(value) ? "scripts" : picture);
  }
}

/** Take everything out of a page that runs, loads or embeds something. */
export function prepareSnapshotDocument(source: string): PreparedSnapshotDocument {
  const omissions = new Set<string>();
  const parsed = new DOMParser().parseFromString(source, "text/html");
  const title = parsed.title.trim();
  const styles: string[] = [];
  maskPasswords(parsed);

  for (const node of Array.from(parsed.querySelectorAll("script"))) {
    omissions.add("scripts");
    node.remove();
  }

  for (const node of Array.from(parsed.querySelectorAll("noscript, base, meta"))) node.remove();

  for (const node of Array.from(parsed.querySelectorAll("link"))) {
    if ((node.getAttribute("href") ?? "").trim() !== "") omissions.add("external stylesheets");
    node.remove();
  }

  for (const node of Array.from(parsed.querySelectorAll("style"))) {
    const cleaned = cleanCss(node.textContent);

    for (const item of cleaned.omissions) omissions.add(item);

    if (cleaned.css.trim() !== "") styles.push(cleaned.css);
    node.remove();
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
  }

  const policy = parsed.createElement("meta");
  policy.setAttribute("http-equiv", "Content-Security-Policy");
  policy.setAttribute("content", snapshotCsp);

  const sheets = ["html, body { margin: 0; padding: 0; }", ...styles].map((css) => {
    const sheet = parsed.createElement("style");
    sheet.textContent = css;

    return sheet;
  });

  parsed.head.replaceChildren(policy, ...sheets);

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
          // Pictures only have a size once they are decoded.
          await Promise.all(
            Array.from(contentDocument.images, (image) => image.decode().catch(() => undefined)),
          );
          await contentDocument.fonts.ready;

          return measurePage(contentDocument, contentWindow, { source: "file", mode: "page" });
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

/**
 * Clean a snapshot from the clipboard again. Any page can write to the clipboard, so nothing in it
 * is known to come from the extension.
 */
export function cleanSnapshot(doc: WebSnapshotDocument): WebSnapshotDocument {
  const omissions = new Set(doc.omissions);

  const cleaned = (css: string) => {
    const { css: safe, omissions: found } = cleanCss(css);

    for (const item of found) omissions.add(item);

    return safe;
  };

  const styles = new Map<WebSnapshotStyle, WebSnapshotStyle>();

  const styleOf = (style: WebSnapshotStyle): WebSnapshotStyle => {
    const known = styles.get(style);

    if (known !== undefined) return known;
    const backgroundImage = cleaned(style.backgroundImage);
    const safe = backgroundImage === style.backgroundImage ? style : { ...style, backgroundImage };
    styles.set(style, safe);

    return safe;
  };

  const elementOf = (node: WebSnapshotElementNode): WebSnapshotElementNode => {
    const { image, backgroundAsset, href, ...rest } = node;
    const picture = image !== undefined && isRasterDataUrl(image.src) ? image : undefined;

    const background =
      backgroundAsset !== undefined && isRasterDataUrl(backgroundAsset.src)
        ? backgroundAsset
        : undefined;

    return {
      ...rest,
      style: styleOf(node.style),
      children: node.children.flatMap(nodesOf),
      ...(picture !== undefined && { image: picture }),
      ...(background !== undefined && { backgroundAsset: background }),
      ...(Schema.is(SafeUrl)(href) && { href }),
    };
  };

  const nodesOf = (node: WebSnapshotNode): readonly WebSnapshotNode[] => {
    if (node.kind === "text" || node.kind === "break") return [node];

    if (node.kind === "svg") {
      const markup = cleanSvg(node.markup, omissions);

      return markup === undefined ? [] : [{ ...node, markup, style: styleOf(node.style) }];
    }

    if (forbiddenWebSnapshotTags.has(node.tagName) || mediaTags.has(node.tagName)) {
      omissions.add(node.tagName === "SCRIPT" ? "scripts" : "embedded frames");

      return [];
    }

    return [elementOf(node)];
  };

  return {
    ...doc,
    htmlBackgroundImage: cleaned(doc.htmlBackgroundImage),
    body: elementOf(doc.body),
    omissions: Array.from(omissions),
  };
}
