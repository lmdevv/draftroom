import type { CSSProperties } from "react";
import { Effect, Predicate } from "effect";
import {
  defaultContentSlot,
  flowAxis,
  googleFamilyName,
  hasStack,
  isGoogleFamily,
  isInstanceContentSlot,
  isOwnContentSlot,
  isShaderFill,
  segmentText,
  typographyOf,
  variantValue,
  visibleStroke,
  type ComponentId,
  type ComponentProp,
  type Layer,
  type LayerId,
  type ShaderSurface,
} from "@draftroom/core";
import { innerRadius } from "./borders.ts";
import { exportGradientCss, formatExportColor } from "./code-color.ts";
import {
  buildLayerPresentation,
  buildRunPresentation,
  type ElementPresentation,
  type StyleEntry,
} from "./code-style.ts";
import {
  collectVisibleSubtree,
  HtmlFailure,
  type LinkedComponentTarget,
  type LinkedPropValue,
} from "./export-html.ts";
import type { Scene } from "./geometry.ts";
import {
  embedGoogleFaces,
  trackGoogleExportFace,
  type GoogleExportFace,
} from "./google-fonts-export.ts";
import { pathArtwork } from "./path-art.tsx";
import { sizedContours } from "./path-geometry.ts";
import { prepareShaderAssets } from "./shader-gl.ts";
import { formatShaderReactElement, shaderReactLink } from "./shader-react.ts";
import { shaderMetadata, shaderMinLivePixelRatio, shaderSurface } from "./shader-render.ts";
import { webFontFor, type WebFamily } from "./web-fonts.ts";

/** Deduplicated import statement metadata emitted for linked components and live shaders. */
type CodeImport = {
  readonly importPath: string;
  readonly exportName: string;
  readonly isDefault: boolean;
  readonly localName: string;
};

/** Options controlling idiomatic copied JSX output. */
export type CopyCodeOptions = {
  /** Secret-free deep link to the exported layer, omitted when absent. */
  readonly link?: string;
  /** Timestamp used for the header comment date; defaults to the current date. */
  readonly now?: Date;
  /** File-wide linked component map for emitting component tags and imports. */
  readonly linkedComponents?: ReadonlyMap<ComponentId, LinkedComponentTarget>;
  /** Emit live `@paper-design/shaders-react` elements instead of rasterized fallbacks. */
  readonly liveShaders?: boolean;
  /** Optional shader rasterizer override (useful in pure unit tests). */
  readonly shader?: ShaderSurface;
};

/** Result of formatting one branch as a self-contained idiomatic React/Tailwind component. */
export type FormattedCode = {
  readonly code: string;
  readonly imports: readonly CodeImport[];
};

/** Options controlling downloadable TSX/Tailwind files and `export_jsx_component`. */
export type IdiomaticComponentOptions = CopyCodeOptions & {
  /** Optional variant frames for multi-variant components. */
  readonly variants?: readonly { readonly scene: Scene; readonly frame: Layer }[];
  /** Emit a named function (e.g. `StatusBadge`) instead of an anonymous default export. */
  readonly named?: boolean;
  /** Embed offline `@font-face` rules when bundled or Google fonts are used. */
  readonly embedFonts?: boolean;
};

/** Result of generating an idiomatic component module. */
type ExportedComponentCode = {
  readonly code: string;
  readonly missingFonts: readonly string[];
  readonly componentName: string;
  readonly imports: readonly CodeImport[];
};

const monthNames = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const jsIdentifier = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** Escape a value for a JS single-quoted string literal, guarding script-closing sequences. */
function singleQuote(value: string): string {
  return (
    "'" +
    value
      .replaceAll("\\", "\\\\")
      .replaceAll("'", "\\'")
      .replaceAll("\n", "\\n")
      .replaceAll("\r", "\\r")
      .replaceAll("\t", "\\t")
      .replaceAll("\u2028", "\\u2028")
      .replaceAll("\u2029", "\\u2029")
      .replaceAll("<", "\\u003c")
      .replaceAll(">", "\\u003e") +
    "'"
  );
}

/** Escape a value for a JS double-quoted string literal, guarding script-closing sequences. */
function doubleQuote(value: string): string {
  return JSON.stringify(value).replace(
    /[<>\u2028\u2029]/g,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

function sanitizeCommentValue(value: string): string {
  return value
    .replaceAll(/[\r\n]+/g, " ")
    .replaceAll("*/", "* /")
    .trim();
}

const linkParams = new Set(["file", "room", "server", "page", "node"]);

/** Keep what opens the layer. A secret can sit in any other part, or inside the server address. */
function openingParams(raw: string): string {
  const kept = new URLSearchParams();

  for (const [name, value] of new URLSearchParams(raw)) {
    if (!linkParams.has(name)) continue;
    const address = name === "server" && URL.canParse(value) ? new URL(value) : undefined;
    kept.append(
      name,
      address === undefined
        ? value
        : address.protocol + "//" + address.host + address.pathname.replace(/\/$/, ""),
    );
  }

  return kept.toString();
}

/** Drop every part of a link that could carry a secret, whatever its name. */
function sanitizeLink(link: string | undefined): string | undefined {
  const trimmed = link?.trim();

  if (trimmed === undefined || !URL.canParse(trimmed)) return undefined;
  const url = new URL(trimmed);
  url.username = "";
  url.password = "";
  url.search = openingParams(url.search);
  url.hash = openingParams(url.hash.slice(1));

  return sanitizeCommentValue(url.toString());
}

/** Format a date as `on Dec 27, 2026`. */
export function formatCommentDate(date: Date): string {
  const month = monthNames[date.getMonth()] ?? "Jan";

  return "on " + month + " " + String(date.getDate()) + ", " + String(date.getFullYear());
}

/** Format the block comment header (`from Draftroom`, optional secret-free link, date). */
export function formatHeaderComment(link: string | undefined, now: Date = new Date()): string {
  const safeLink = sanitizeLink(link);

  const lines = [
    "/**",
    " * from Draftroom",
    ...(safeLink !== undefined ? [" * " + safeLink] : []),
    " * " + sanitizeCommentValue(formatCommentDate(now)),
    " */",
  ];

  return lines.join("\n");
}

/** Derive a valid PascalCase React component identifier from a layer name. */
function cleanComponentIdentifier(name: string): string {
  const parts = name
    .replaceAll(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);

  if (parts.length === 0) return "Component";

  const pascal = parts.map((part) => (part[0]?.toUpperCase() ?? "") + part.slice(1)).join("");

  return /^[A-Za-z_$]/.test(pascal) ? pascal : "Component" + pascal;
}

class ImportCollector {
  private readonly byKey = new Map<string, CodeImport>();
  private readonly usedNames = new Set<string>();

  constructor(reserved: readonly string[] = []) {
    for (const name of reserved) this.usedNames.add(name);
  }

  register(link: {
    readonly importPath: string;
    readonly exportName: string;
    readonly isDefault?: boolean;
  }): string {
    const isDefault = link.isDefault === true;
    const key = link.importPath + "\0" + (isDefault ? "default" : "named") + "\0" + link.exportName;
    const existing = this.byKey.get(key);

    if (existing !== undefined) return existing.localName;
    let localName = link.exportName;
    let suffix = 2;

    while (this.usedNames.has(localName)) {
      localName = link.exportName + String(suffix);
      suffix += 1;
    }

    this.usedNames.add(localName);
    this.byKey.set(key, {
      importPath: link.importPath,
      exportName: link.exportName,
      isDefault,
      localName,
    });

    return localName;
  }

  entries(): readonly CodeImport[] {
    return Array.from(this.byKey.values());
  }

  lines(): readonly string[] {
    return Array.from(this.byKey.values(), ({ importPath, exportName, isDefault, localName }) => {
      if (isDefault) return "import " + localName + " from " + doubleQuote(importPath) + ";";

      if (localName === exportName)
        return "import { " + exportName + " } from " + doubleQuote(importPath) + ";";

      return (
        "import { " + exportName + " as " + localName + " } from " + doubleQuote(importPath) + ";"
      );
    });
  }
}

function formatStyleObject(entries: readonly StyleEntry[]): string {
  const parts = entries.map(([key, value]) => {
    const k = jsIdentifier.test(key) ? key : singleQuote(key);
    const v = Predicate.isNumber(value) ? String(value) : singleQuote(value);

    return k + ": " + v;
  });

  return "{ " + parts.join(", ") + " }";
}

function formatJsxAttr(name: string, value: string): string {
  // JSX decodes entities in a quoted attribute, so an ampersand that would start one is escaped.
  if (!/["\n\r]/.test(value)) return name + '="' + value.replaceAll(/&(?=#?\w+;)/g, "&amp;") + '"';

  return name + "={" + singleQuote(value) + "}";
}

function formatPresentationAttrs(presentation: ElementPresentation): string[] {
  const attrs: string[] = [];

  if (presentation.className !== undefined && presentation.className !== "") {
    attrs.push(formatJsxAttr("className", presentation.className));
  }

  if (presentation.style !== undefined && presentation.style.length > 0) {
    attrs.push("style={" + formatStyleObject(presentation.style) + "}");
  }

  return attrs;
}

function escapeJsxLineSegment(segment: string): string {
  if (segment === "") return "";

  if (/^[ \t]+$/.test(segment)) return "{" + singleQuote(segment) + "}";

  const lead = /^[ \t]+/.exec(segment)?.[0] ?? "";
  const trail = /[ \t]+$/.exec(segment.slice(lead.length))?.[0] ?? "";
  const middle = segment.slice(lead.length, segment.length - trail.length);

  const escapedMiddle = middle
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("{", "&#123;")
    .replaceAll("}", "&#125;")
    .replaceAll("\t", "{'\\t'}")
    // Compilers drop these around text, and some of them end a line.
    .replaceAll(/^\s+|\s+$|[\r\v\f\u2028\u2029]/g, (gap) =>
      Array.from(gap, (char) =>
        char === "\u00a0" ? "&nbsp;" : "&#" + String(char.codePointAt(0)) + ";",
      ).join(""),
    );

  return (
    (lead !== "" ? "{" + singleQuote(lead) + "}" : "") +
    escapedMiddle +
    (trail !== "" ? "{" + singleQuote(trail) + "}" : "")
  );
}

/**
 * Format plain text for JSX children using `<br />` or another line break, HTML entities, space
 * expressions, and a zero-width-space entity (`&#8203;`) so trailing blank lines preserve their exact height.
 */
export function formatJsxText(text: string, lineBreak = "<br />"): string {
  if (text === "") return "&#8203;";
  const lines = text.split("\n");
  const rendered = lines.map(escapeJsxLineSegment).join(lineBreak);

  return text.endsWith("\n") ? rendered + "&#8203;" : rendered;
}

function formatJsxRunText(text: string, lineBreak: string): string {
  if (text === "") return "";

  return text.split("\n").map(escapeJsxLineSegment).join(lineBreak);
}

function formatLinkedProps(entries: readonly LinkedPropValue[]): string {
  const parts: string[] = [];
  const spread: string[] = [];

  for (const { name, value } of entries) {
    if (jsIdentifier.test(name)) {
      if (Predicate.isBoolean(value)) parts.push(name + "={" + String(value) + "}");
      else parts.push(formatJsxAttr(name, value));
    } else {
      const encoded = Predicate.isBoolean(value) ? String(value) : doubleQuote(value);
      spread.push(doubleQuote(name) + ": " + encoded);
    }
  }

  if (spread.length > 0) parts.push("{...{" + spread.join(", ") + "}}");

  return parts.join(" ");
}

function findSlotLayer(
  scene: Scene,
  instance: Layer,
  mainId: LayerId,
  slot: LayerId,
): Layer | undefined {
  if (slot === mainId) return instance;
  const stack: Layer[] = [...(scene.children.get(instance.id) ?? [])];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined || current.sourceNodeId === undefined) continue;

    if (current.sourceNodeId === slot) return current;
    const children = scene.children.get(current.id);

    if (children === undefined) continue;

    for (const child of children) stack.push(child);
  }

  return undefined;
}

function collectInstanceSlotFrames(scene: Scene, instance: Layer): readonly Layer[] {
  const result: Layer[] = [];
  const stack: Layer[] = [...(scene.children.get(instance.id) ?? [])].toReversed();

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined || current.sourceNodeId === undefined) continue;

    if (isInstanceContentSlot(current)) result.push(current);
    const children = scene.children.get(current.id);

    if (children === undefined) continue;

    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];

      if (child !== undefined) stack.push(child);
    }
  }

  return result;
}

function collectComponentSlotNames(scene: Scene, root: Layer): readonly string[] {
  const names: string[] = [];
  const stack: Layer[] = [...(scene.children.get(root.id) ?? [])].toReversed();

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined || current.instanceOf !== undefined) continue;

    if (isOwnContentSlot(current) && current.contentSlot !== undefined) {
      names.push(current.contentSlot);
      continue;
    }

    const children = scene.children.get(current.id);

    if (children === undefined) continue;

    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];

      if (child !== undefined) stack.push(child);
    }
  }

  return names;
}

function propAccess(name: string): string {
  return jsIdentifier.test(name) ? "props." + name : "props[" + doubleQuote(name) + "]";
}

function resolveInstanceProps(
  scene: Scene,
  instance: Layer,
  main: Layer,
): readonly LinkedPropValue[] {
  const result: LinkedPropValue[] = [];

  for (const prop of main.componentProps ?? []) {
    if (prop.kind === "variant") {
      result.push({ name: prop.name, value: variantValue(instance, prop) });
      continue;
    }

    const slotLayer = findSlotLayer(scene, instance, main.id, prop.slot);

    if (prop.kind === "text") {
      result.push({
        name: prop.name,
        value: slotLayer?.text ?? instance.overrides?.[prop.slot]?.text ?? "",
      });
      continue;
    }

    const hidden = slotLayer?.hidden ?? instance.overrides?.[prop.slot]?.hidden ?? false;
    result.push({ name: prop.name, value: !hidden });
  }

  return result;
}

function subtreeContainsText(
  scene: Scene,
  root: Layer,
  definitions: readonly ComponentProp[],
): boolean {
  const stack: Layer[] = [root];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined) break;

    if (current.kind === "Text") return true;

    for (const child of scene.children.get(current.id) ?? []) {
      const booleanBound = definitions.some(
        (prop) => prop.kind === "boolean" && prop.slot === (child.slotId ?? child.id),
      );

      if (!child.hidden || booleanBound) stack.push(child);
    }
  }

  return false;
}

function hasPositionedChildOf(
  scene: Scene,
  node: Layer,
  definitions: readonly ComponentProp[],
): boolean {
  for (const child of scene.children.get(node.id) ?? []) {
    const booleanBound = definitions.some(
      (prop) => prop.kind === "boolean" && prop.slot === (child.slotId ?? child.id),
    );

    if (child.hidden && !booleanBound) continue;

    if (flowAxis(node, child) === undefined) return true;
  }

  return false;
}

function pathNeedsOverflowVisible(layer: Layer): boolean {
  if (layer.path === undefined) return false;
  const line = visibleStroke(layer.border);

  if (line === undefined || line.width <= 0) return false;
  // A pointed corner reaches up to four times half the stroke, the default miter limit.
  const margin = (layer.path.lineJoin === "miter" ? 2 : 1) * line.width;

  for (const contour of sizedContours(layer.path, layer)) {
    for (const node of contour.nodes) {
      const points = [
        { x: node.x, y: node.y },
        ...(node.incoming ? [{ x: node.x + node.incoming.x, y: node.y + node.incoming.y }] : []),
        ...(node.outgoing ? [{ x: node.x + node.outgoing.x, y: node.y + node.outgoing.y }] : []),
      ];

      for (const pt of points) {
        if (
          pt.x < margin ||
          pt.y < margin ||
          pt.x > layer.width - margin ||
          pt.y > layer.height - margin
        )
          return true;
      }
    }
  }

  return false;
}

function formatPathElement(
  node: Layer,
  outerPresentation: ElementPresentation,
  depth: number,
  shader: ShaderSurface,
): string {
  const path = node.path;

  if (path === undefined) return "";
  const pad = "  ".repeat(depth);
  const { viewport, surface, ink } = pathArtwork(node, path);

  const svgAttrs = [
    formatJsxAttr("viewBox", viewport.viewBox),
    'xmlns="http://www.w3.org/2000/svg"',
    ...(pathNeedsOverflowVisible(node) ? ['overflow="visible"'] : []),
    ...formatPresentationAttrs(outerPresentation),
  ];

  const pathAttrs: string[] = [];

  if (ink.fillRule !== "nonzero") pathAttrs.push(formatJsxAttr("fillRule", ink.fillRule));
  pathAttrs.push(formatJsxAttr("d", ink.d));

  const fillColor =
    ink.fill === "none" || ink.fill === "transparent" ? ink.fill : formatExportColor(ink.fill, 1);

  pathAttrs.push(formatJsxAttr("fill", fillColor));

  if (ink.fill !== "none" && ink.fill !== "transparent" && ink.fillOpacity !== 1) {
    pathAttrs.push("fillOpacity={" + String(ink.fillOpacity) + "}");
  }

  if (ink.stroke !== "none" && ink.strokeWidth > 0) {
    pathAttrs.push(formatJsxAttr("stroke", formatExportColor(ink.stroke, 1)));

    if (ink.strokeWidth !== 1) pathAttrs.push("strokeWidth={" + String(ink.strokeWidth) + "}");

    if (ink.strokeOpacity !== 1)
      pathAttrs.push("strokeOpacity={" + String(ink.strokeOpacity) + "}");

    if (ink.strokeLinecap !== "butt")
      pathAttrs.push(formatJsxAttr("strokeLinecap", ink.strokeLinecap));

    if (ink.strokeLinejoin !== "miter")
      pathAttrs.push(formatJsxAttr("strokeLinejoin", ink.strokeLinejoin));

    if (ink.vectorEffect !== undefined)
      pathAttrs.push(formatJsxAttr("vectorEffect", ink.vectorEffect));
  }

  const children: string[] = [];

  if (surface !== undefined) {
    // Re-resolve gradient stops to uppercase hex when single gradient fill on path
    const entries: StyleEntry[] = [];

    const bgImg =
      !hasStack(node) &&
      !Predicate.isString(node.fill) &&
      node.fill.kind !== "image" &&
      !isShaderFill(node.fill)
        ? exportGradientCss(node.fill, node.fillOpacity ?? 1)
        : surface.backgroundImage;

    const raster =
      !hasStack(node) && isShaderFill(node.fill)
        ? shader(node.fill, { width: node.width, height: node.height }, node.fillOpacity ?? 1)
        : undefined;

    const rawSurface: CSSProperties = {
      ...surface,
      ...(bgImg !== undefined && { backgroundImage: bgImg }),
      ...(raster !== undefined && raster),
    };

    for (const [k, v] of Object.entries(rawSurface).toSorted(
      ([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()) || a.localeCompare(b),
    )) {
      if (Predicate.isString(v) || Predicate.isNumber(v)) entries.push([k, v]);
    }

    children.push(
      pad +
        "  <foreignObject width={" +
        String(node.width) +
        "} height={" +
        String(node.height) +
        "}>",
      pad + "    <div style={" + formatStyleObject(entries) + "} />",
      pad + "  </foreignObject>",
    );
  }

  children.push(pad + "  <path " + pathAttrs.join(" ") + " />");

  return [pad + "<svg " + svgAttrs.join(" ") + ">", ...children, pad + "</svg>"].join("\n");
}

function serializeBranch(
  scene: Scene,
  root: Layer,
  styleMode: "inline" | "tailwind",
  collector: ImportCollector,
  options: {
    readonly definitions: readonly ComponentProp[];
    readonly emitContentSlots?: boolean;
    readonly linkedComponents?: ReadonlyMap<ComponentId, LinkedComponentTarget>;
    readonly liveShaders: boolean;
    readonly shader: ShaderSurface;
  },
  baseDepth: number,
): string {
  const { definitions, emitContentSlots = false, linkedComponents, liveShaders, shader } = options;
  const rootHasText = subtreeContainsText(scene, root, definitions);

  function findBinding(layer: Layer, kind: "text" | "boolean") {
    return definitions.find(
      (prop) => prop.kind === kind && prop.slot === (layer.slotId ?? layer.id),
    );
  }

  function emitNode(node: Layer, parent: Layer | undefined, depth: number): string {
    const pad = "  ".repeat(depth);

    if (node.instanceOf !== undefined && linkedComponents !== undefined) {
      const target = linkedComponents.get(node.instanceOf);

      if (target !== undefined) {
        const localName = collector.register(target.link);
        const attrParts: string[] = [];
        const formatted = formatLinkedProps(resolveInstanceProps(scene, node, target.main));

        if (formatted.length > 0) attrParts.push(formatted);

        const slotFrames = collectInstanceSlotFrames(scene, node);

        let childrenSlot:
          | {
              readonly cleared: boolean;
              readonly children: readonly Layer[];
              readonly slotFrame: Layer;
            }
          | undefined;

        const spreadSlots: string[] = [];

        for (const slotFrame of slotFrames) {
          const slotName = slotFrame.contentSlot;

          if (slotName === undefined) continue;

          const own = (scene.children.get(slotFrame.id) ?? []).filter(
            (child) => child.sourceNodeId === undefined,
          );

          const custom = own.filter((child) => !child.hidden);

          if (own.length === 0 && slotFrame.contentSlotCleared !== true) continue;

          if (slotName.toLowerCase() === defaultContentSlot) {
            childrenSlot = {
              cleared: custom.length === 0,
              children: custom,
              slotFrame,
            };
            continue;
          }

          const expr =
            custom.length === 0
              ? "null"
              : custom.length === 1 && custom[0] !== undefined
                ? emitNode(custom[0], slotFrame, depth + 1).trimStart()
                : "<>\n" +
                  custom.map((child) => emitNode(child, slotFrame, depth + 2)).join("\n") +
                  "\n" +
                  pad +
                  "  </>";

          if (jsIdentifier.test(slotName)) attrParts.push(slotName + "={" + expr + "}");
          else spreadSlots.push(doubleQuote(slotName) + ": " + expr);
        }

        if (spreadSlots.length > 0) attrParts.push("{...{" + spreadSlots.join(", ") + "}}");

        const openingTag =
          attrParts.length === 0 ? "<" + localName : "<" + localName + " " + attrParts.join(" ");

        if (childrenSlot === undefined) return pad + openingTag + " />";

        if (childrenSlot.cleared) return pad + openingTag + ">{null}</" + localName + ">";

        const body = childrenSlot.children.map((child) =>
          emitNode(child, childrenSlot.slotFrame, depth + 1),
        );

        return [pad + openingTag + ">", ...body, pad + "</" + localName + ">"].join("\n");
      }
    }

    const emitLiveShader =
      liveShaders &&
      node.path === undefined &&
      node.kind !== "Text" &&
      !hasStack(node) &&
      node.fillEnabled !== false &&
      node.group !== true &&
      isShaderFill(node.fill);

    const presentation = buildLayerPresentation(
      node,
      {
        scene,
        parent,
        isRoot: parent === undefined,
        subtreeHasText: parent === undefined ? rootHasText : false,
        hasPositionedChild: hasPositionedChildOf(scene, node, definitions),
        liveShader: emitLiveShader,
        shader,
      },
      styleMode,
    );

    if (node.path !== undefined) {
      return formatPathElement(node, presentation.outer, depth, shader);
    }

    const outerAttrs = formatPresentationAttrs(presentation.outer);

    // The picture alone cannot be edited, so its settings come along for pasting the code back.
    if (
      !emitLiveShader &&
      !hasStack(node) &&
      node.fillEnabled !== false &&
      node.group !== true &&
      isShaderFill(node.fill)
    )
      outerAttrs.push(
        formatJsxAttr("data-draftroom-shader", shaderMetadata(node.fill, node.fillOpacity)),
      );
    const openOuter = outerAttrs.length > 0 ? "<div " + outerAttrs.join(" ") : "<div";

    const liveShaderLine =
      emitLiveShader && isShaderFill(node.fill)
        ? pad +
          "  " +
          formatShaderReactElement(collector.register(shaderReactLink(node.fill)), {
            fill: node.fill,
            opacity: node.fillOpacity ?? 1,
            radius: innerRadius(node),
          })
        : undefined;

    const overlayLine =
      presentation.overlay !== undefined
        ? pad +
          "  <span " +
          ['aria-hidden="true"', ...formatPresentationAttrs(presentation.overlay)].join(" ") +
          " />"
        : undefined;

    if (node.kind === "Text") {
      const type = typographyOf(node);
      const textBinding = findBinding(node, "text");
      let textBody: string;

      // Text on one line shows a line break as a space, on the canvas too.
      const lineBreak = type.overflow === "ellipsis" ? "{'\\n'}" : "<br />";

      if (node.runs && node.runs.length > 0) {
        const segments = segmentText(node.text, node.runs).map((run) => {
          const runPres = buildRunPresentation(run, type, styleMode);
          const content = formatJsxRunText(run.text, lineBreak);

          if (run.href !== undefined) {
            const attrs = [
              formatJsxAttr("href", run.href),
              'rel="noopener noreferrer"',
              ...formatPresentationAttrs(runPres),
            ];

            return "<a " + attrs.join(" ") + ">" + content + "</a>";
          }

          const attrs = formatPresentationAttrs(runPres);

          if (attrs.length === 0) return content;

          return "<span " + attrs.join(" ") + ">" + content + "</span>";
        });

        const joined = segments.join("") + (node.text.endsWith("\n") ? "&#8203;" : "");

        textBody =
          textBinding !== undefined
            ? "{props[" + doubleQuote(textBinding.name) + "] ?? (<>" + joined + "</>)}"
            : joined;
      } else if (textBinding !== undefined) {
        textBody =
          "{props[" + doubleQuote(textBinding.name) + "] ?? " + doubleQuote(node.text) + "}";
      } else {
        textBody = formatJsxText(node.text, lineBreak);
      }

      if (presentation.innerText !== undefined) {
        const innerAttrs = formatPresentationAttrs(presentation.innerText);
        const spanOpen = innerAttrs.length > 0 ? "<span " + innerAttrs.join(" ") + ">" : "<span>";
        const bodyLines = [pad + "  " + spanOpen + textBody + "</span>"];

        if (overlayLine !== undefined) bodyLines.push(overlayLine);

        return [pad + openOuter + ">", ...bodyLines, pad + "</div>"].join("\n");
      }

      if (overlayLine !== undefined) {
        return [pad + openOuter + ">", pad + "  " + textBody, overlayLine, pad + "</div>"].join(
          "\n",
        );
      }

      return [pad + openOuter + ">", pad + "  " + textBody, pad + "</div>"].join("\n");
    }

    if (node.kind === "Frame") {
      const rawChildren = scene.children.get(node.id) ?? [];
      const childDepth = presentation.content !== undefined ? depth + 2 : depth + 1;
      const slotName = emitContentSlots && isOwnContentSlot(node) ? node.contentSlot : undefined;
      const childLines: string[] = [];

      if (slotName !== undefined) {
        const visibleDefaults = rawChildren.filter(
          (child) => !child.hidden || findBinding(child, "boolean") !== undefined,
        );

        const slotPad = "  ".repeat(childDepth);

        // An emptied slot is null, and only a slot that nobody filled shows the default.
        if (visibleDefaults.length === 0) {
          childLines.push(slotPad + "{" + propAccess(slotName) + "}");
        } else {
          childLines.push(
            slotPad + "{" + propAccess(slotName) + " === undefined ? (",
            slotPad + "  <>",
            ...visibleDefaults.map((child) => emitNode(child, node, childDepth + 2)),
            slotPad + "  </>",
            slotPad + ") : (",
            slotPad + "  " + propAccess(slotName),
            slotPad + ")}",
          );
        }
      } else {
        for (const child of rawChildren) {
          const boolBinding = findBinding(child, "boolean");

          if (child.hidden && boolBinding === undefined) continue;

          if (boolBinding !== undefined) {
            const childPad = "  ".repeat(childDepth);

            const cond = "props[" + doubleQuote(boolBinding.name) + "] ?? " + String(!child.hidden);

            childLines.push(
              childPad + "{(" + cond + ") && (",
              emitNode(child, node, childDepth + 1),
              childPad + ")}",
            );
          } else {
            childLines.push(emitNode(child, node, childDepth));
          }
        }
      }

      const outerChildren: string[] = [];

      if (liveShaderLine !== undefined) outerChildren.push(liveShaderLine);

      if (presentation.content !== undefined) {
        const cAttrs = formatPresentationAttrs(presentation.content);
        const openContent = cAttrs.length > 0 ? "<div " + cAttrs.join(" ") : "<div";

        if (childLines.length === 0) {
          outerChildren.push(pad + "  " + openContent + " />");
        } else {
          outerChildren.push(pad + "  " + openContent + ">", ...childLines, pad + "  </div>");
        }
      } else {
        outerChildren.push(...childLines);
      }

      if (overlayLine !== undefined) outerChildren.push(overlayLine);

      if (outerChildren.length === 0) return pad + openOuter + " />";

      return [pad + openOuter + ">", ...outerChildren, pad + "</div>"].join("\n");
    }

    // Rectangle / Ellipse
    const leafChildren: string[] = [];

    if (liveShaderLine !== undefined) leafChildren.push(liveShaderLine);

    if (overlayLine !== undefined) leafChildren.push(overlayLine);

    if (leafChildren.length === 0) return pad + openOuter + " />";

    return [pad + openOuter + ">", ...leafChildren, pad + "</div>"].join("\n");
  }

  return emitNode(root, undefined, baseDepth);
}

/**
 * Purely format one layer branch as a short, idiomatic React CSS or Tailwind v4 component
 * with the Draftroom header comment, optional layer link, date, and deduplicated imports.
 */
export function formatCopiedCode(
  scene: Scene,
  node: Layer,
  styleMode: "inline" | "tailwind",
  options: CopyCodeOptions = {},
): FormattedCode {
  const collector = new ImportCollector();
  const shader = options.shader ?? shaderSurface(shaderMinLivePixelRatio);

  const body = serializeBranch(
    scene,
    node,
    styleMode,
    collector,
    {
      definitions: [],
      ...(options.linkedComponents !== undefined && { linkedComponents: options.linkedComponents }),
      liveShaders: options.liveShaders === true,
      shader,
    },
    0,
  );

  const header = formatHeaderComment(options.link, options.now);
  const importLines = collector.lines();
  const isSingleLine = !body.includes("\n");

  const returnBlock = isSingleLine
    ? ["  return " + body + ";"]
    : ["  return (", ...body.split("\n").map((line) => "    " + line), "  );"];

  const sections: string[] = [header];

  if (importLines.length > 0) sections.push(importLines.join("\n"));
  sections.push(["export default function () {", ...returnBlock, "}"].join("\n"));

  return {
    code: sections.join("\n") + "\n",
    imports: collector.entries(),
  };
}

type FaceLoader = () => Promise<{
  readonly font: { readonly css: string; readonly license: string };
}>;

const fontLoaders = {
  "Inter Variable": {
    normal: () => import("./inter-normal.ts"),
    italic: () => import("./inter-italic.ts"),
  },
  "Source Serif 4 Variable": {
    normal: () => import("./source-serif-4-normal.ts"),
    italic: () => import("./source-serif-4-italic.ts"),
  },
  "JetBrains Mono Variable": {
    normal: () => import("./jetbrains-mono-normal.ts"),
    italic: () => import("./jetbrains-mono-italic.ts"),
  },
} satisfies Record<WebFamily, Record<"normal" | "italic", FaceLoader>>;

function collectFonts(
  scene: Scene,
  root: Layer,
  styles: Set<FaceLoader>,
  googleFaces: Map<string, GoogleExportFace & { text: string }>,
) {
  for (const node of collectVisibleSubtree(scene, root)) {
    if (node.kind !== "Text") continue;
    const type = typographyOf(node);
    const family = webFontFor(type.family);

    if (family !== undefined) {
      styles.add(fontLoaders[family][type.italic === true ? "italic" : "normal"]);

      if (node.runs) {
        for (const run of node.runs) {
          if (run.italic !== undefined) {
            styles.add(fontLoaders[family][run.italic ? "italic" : "normal"]);
          }
        }
      }
    } else if (isGoogleFamily(type.family)) {
      const bare = googleFamilyName(type.family);
      trackGoogleExportFace(googleFaces, {
        family: bare,
        style: type.italic === true ? "italic" : "normal",
        weight: type.weight,
        ...(type.axes !== undefined && { axes: type.axes }),
        ...(type.opticalSizing !== undefined && { opticalSizing: type.opticalSizing }),
        text: node.text,
      });

      if (node.runs) {
        for (const run of segmentText(node.text, node.runs)) {
          const runItalic = run.italic ?? type.italic === true;

          const runWeight =
            run.weight ?? (run.bold === undefined ? type.weight : run.bold ? 800 : 400);

          if (runItalic !== (type.italic === true) || runWeight !== type.weight) {
            trackGoogleExportFace(googleFaces, {
              family: bare,
              style: runItalic ? "italic" : "normal",
              weight: runWeight,
              ...(type.axes !== undefined && { axes: type.axes }),
              ...(type.opticalSizing !== undefined && { opticalSizing: type.opticalSizing }),
              text: run.text,
            });
          }
        }
      }
    }
  }
}

/**
 * Generate a complete idiomatic React/Tailwind TSX component module for file downloads
 * and MCP `export_jsx_component`, preserving component props, variants, linked imports,
 * live shaders, and optional offline font embedding.
 */
export const exportIdiomaticComponent = Effect.fn("code.exportComponent")(function* (
  scene: Scene,
  node: Layer,
  styleMode: "inline" | "tailwind",
  options: IdiomaticComponentOptions = {},
) {
  const definitions = node.componentProps ?? [];

  const variantEntries: readonly { readonly scene: Scene; readonly frame: Layer }[] =
    options.variants ??
    (node.componentId !== undefined
      ? Array.from(scene.byId.values()).flatMap((layer) =>
          layer.variantOf === node.componentId ? [{ scene, frame: layer }] : [],
        )
      : []);

  const allEntries = [...variantEntries, { scene, frame: node }];
  const slotNames: string[] = [];
  const seenSlotNames = new Set<string>();

  for (const entry of [{ scene, frame: node }, ...variantEntries]) {
    for (const slotName of collectComponentSlotNames(entry.scene, entry.frame)) {
      const lower = slotName.toLowerCase();

      if (seenSlotNames.has(lower)) continue;
      seenSlotNames.add(lower);
      slotNames.push(slotName);
    }
  }

  const named = options.named === true || definitions.length > 0 || slotNames.length > 0;
  const fnName = cleanComponentIdentifier(node.name);
  const propsTypeName = fnName + "Props";

  if (options.liveShaders !== true) {
    for (const entry of allEntries) {
      yield* prepareShaderAssets(collectVisibleSubtree(entry.scene, entry.frame));
    }
  }

  const fontLoadSet = new Set<FaceLoader>();
  const googleFaces = new Map<string, GoogleExportFace & { text: string }>();

  if (options.embedFonts === true) {
    for (const entry of allEntries) {
      collectFonts(entry.scene, entry.frame, fontLoadSet, googleFaces);
    }
  }

  const embeddedBundled = yield* Effect.forEach(
    fontLoadSet,
    (face) =>
      Effect.tryPromise({
        try: async () => (await face()).font,
        catch: () => new HtmlFailure({ reason: "Could not embed fonts" }),
      }),
    { concurrency: 2 },
  );

  const { fonts: embeddedGoogle, missing: missingFonts } = yield* embedGoogleFaces(googleFaces);
  const allFonts = [...embeddedBundled, ...embeddedGoogle];

  const fontCss = [
    ...new Set(allFonts.flatMap((font) => (font.license === "" ? [] : [font.license]))),
    ...allFonts.map((font) => font.css),
  ].join("\n");

  const hasFontCss = fontCss.length > 0;
  const variants = variantEntries.map((entry) => entry.frame);
  const axes = definitions.filter((prop) => prop.kind === "variant");

  const collector = new ImportCollector([
    ...(named ? [fnName, propsTypeName] : []),
    ...(slotNames.length > 0 ? ["ReactNode"] : []),
  ]);

  const shader = options.shader ?? shaderSurface(shaderMinLivePixelRatio);
  const fnLines: string[] = [];

  if (definitions.length > 0 || slotNames.length > 0) {
    fnLines.push("export type " + propsTypeName + " = {");

    for (const prop of definitions) {
      const type =
        prop.kind === "variant"
          ? Array.from(
              new Set([node, ...variants].map((frame) => doubleQuote(variantValue(frame, prop)))),
            ).join(" | ")
          : { boolean: "boolean", text: "string" }[prop.kind];

      fnLines.push("  " + doubleQuote(prop.name) + "?: " + type + ";");
    }

    for (const slotName of slotNames) {
      const propKey = jsIdentifier.test(slotName) ? slotName : doubleQuote(slotName);
      fnLines.push("  " + propKey + "?: ReactNode;");
    }

    fnLines.push(
      "};",
      "",
      "export default function " + fnName + "(props: " + propsTypeName + " = {}) {",
    );
  } else {
    fnLines.push(
      named ? "export default function " + fnName + "() {" : "export default function () {",
    );
  }

  for (const entry of allEntries) {
    const { frame, scene: frameScene } = entry;

    const body = serializeBranch(
      frameScene,
      frame,
      styleMode,
      collector,
      {
        definitions,
        emitContentSlots: true,
        ...(options.linkedComponents !== undefined && {
          linkedComponents: options.linkedComponents,
        }),
        liveShaders: options.liveShaders === true,
        shader,
      },
      0,
    );

    const condition = axes
      .map(
        (axis) =>
          "(props[" +
          doubleQuote(axis.name) +
          "] ?? " +
          doubleQuote(axis.defaultValue) +
          ") === " +
          doubleQuote(variantValue(frame, axis)),
      )
      .join(" && ");

    const guard = frame === node ? "" : "if (" + condition + ") ";

    if (hasFontCss) {
      fnLines.push(
        "  " + guard + "return (",
        "    <>",
        "      <style>{styles}</style>",
        ...body.split("\n").map((line) => "      " + line),
        "    </>",
        "  );",
      );
    } else if (!body.includes("\n")) {
      fnLines.push("  " + guard + "return " + body + ";");
    } else {
      fnLines.push(
        "  " + guard + "return (",
        ...body.split("\n").map((line) => "    " + line),
        "  );",
      );
    }
  }

  fnLines.push("}");

  const header = formatHeaderComment(options.link, options.now);

  const importLines = [
    ...(slotNames.length > 0 ? ['import type { ReactNode } from "react";'] : []),
    ...collector.lines(),
  ];

  const sections: string[] = [header];

  if (importLines.length > 0) sections.push(importLines.join("\n"));
  sections.push(fnLines.join("\n"));

  if (hasFontCss) sections.push("const styles = " + doubleQuote(fontCss) + ";");

  const result: ExportedComponentCode = {
    code: sections.join("\n") + "\n",
    missingFonts,
    componentName: fnName,
    imports: collector.entries(),
  };

  return result;
});
